import asyncio
import base64
import contextvars
import copy
import logging
import random
import re
import statistics
import time
import uuid
from collections import Counter, OrderedDict
from dataclasses import dataclass, field
from datetime import UTC, datetime

import numpy as np

from .admission import Admission
from .beat import Beat
from .competition import Competition
from .config import MODEL
from .core import (
    METERED,
    NETWORK,
    PAID_GUARD,
    APIError,
    Budget,
    Busy,
    RateLimiter,
    ReportLimiter,
    Tokens,
)
from .data import Data
from .jev import (
    Jev,
    checks,
    fingerprint_bodies,
    image_body,
    look_body,
    noul,
    probability,
    word_answer,
)
from .moderation import SafetyState, inspect, verdict
from .names import plain
from .render import stroke_hash
from .sharing import Sharing
from .storage import Persistence, make_store
from .strokes import StrokeCache, pack, unpack
from .twins import TwinIndex
from .work import PureWork

log = logging.getLogger(__name__)


@dataclass
class Round:
    started: float | None = None
    started_at: float | None = None
    won_at: float | None = None
    server_ms: int = 0
    score: int = 0
    score_reason: str | None = None
    point_counts: list = field(default_factory=list)
    cost: float = 0
    trail: list = field(default_factory=list)
    final_safety_max: float | None = None
    share_summary: dict | None = None
    share_saved: bool = False
    looks: int = 0
    consecutive: int = 0
    won: bool = False
    voided: bool = False
    naughty: bool = False
    naughty_result: dict = field(default_factory=lambda: {"flag": False})
    written: float = 0
    safety_max: float = 0
    safety_state: SafetyState = field(default_factory=SafetyState)
    last_flags: list = field(default_factory=list)
    last_answers: dict | None = None
    last_hash: str = ""
    last_icl: bool = False
    last_seq: int = -1
    last: dict | None = None
    spoken: str = ""
    latencies: list = field(default_factory=list)
    ended: dict | None = None


@dataclass
class Game:
    id: str
    mode: str
    deck_id: str
    deck: list
    targets: list
    client_id: str
    taught: dict | None
    test: bool = False
    legacy: bool = False
    icl: bool = False
    ranked: bool = False
    challenge_id: str | None = None
    created: float = field(default_factory=time.time)
    cost: float = 0
    naughty: int = 0
    inflight: bool = False
    rounds: list = field(default_factory=list)

    @property
    def over(self):
        return self.naughty >= 3 or all(
            r.ended is not None or r.won or r.voided for r in self.rounds
        )


class DrawingRecords(OrderedDict):
    def __init__(self, limit=200_000):
        super().__init__()
        self.limit = limit

    def __setitem__(self, key, value):
        super().__setitem__(key, value)
        if len(self) > self.limit:
            self.popitem(last=False)


class Service:
    def __init__(self, config, jev_factory=Jev, data=None, store=None):
        self.config = config
        self.work = PureWork(config.cpu_workers)
        self.admission = Admission(config.max_active_games)
        self.data = data or Data()
        self.budget = Budget(config.daily_cap, ip_cap=config.ip_daily_cap)
        self.tokens = Tokens(config.token_secret)
        self.rate = RateLimiter(rate=config.rate_per_second, burst=config.rate_burst)
        self.report_rate = ReportLimiter()
        self.jev = jev_factory(config, self.budget)
        self.persistence = Persistence(store or make_store(config.store), self.budget)
        self.sharing = Sharing(self)
        self.competition = Competition(self)
        self.beat = Beat(self)
        self.clock = time.monotonic
        self.index = TwinIndex(self.data.questions["fingerprint"])
        self.games = {}
        self.drawings = DrawingRecords()
        self.seed_positions = {}
        self.stroke_cache = StrokeCache(config.stroke_cache_mb * 1024 * 1024)
        self.teach = {}
        self.reported = set()
        # Only IDs live in the backlog. Strokes and pending state are journaled objects.
        self.queue = asyncio.Queue()
        self.queued_ids, self.fp_active = set(), set()
        self.fp_retries = {}
        self.closing = False
        self.fingerprint_networks = {}
        self.tasks = []
        self.stats = Counter()
        self.outcomes = Counter()
        self.flags = Counter()
        self.errors = Counter()

    async def start(self):
        await self.work.start()
        saved = await asyncio.to_thread(self.persistence.load)
        self.reported = {r["drawing_id"] for r in saved["reports"]}
        self.stats["reports"] = len(saved["reports"])
        for record in saved["teach"]:
            self.teach[record["id"]] = record
        # Last appended version wins, including fingerprint updates after a restart.
        records = {r["id"]: r for r in saved["drawings"]}
        recent = sorted(records.values(), key=lambda r: r["ts"])

        def records_to_load():
            for i, record in enumerate(self.data.seeds):
                blob = pack(record.pop("strokes"), downsample=False)
                self.seed_positions[record["id"]] = i
                self.stroke_cache.put(record["id"], blob)
                record["seed_index"] = i
                yield record
            yield from recent

        for record in records_to_load():
            record.pop("network_hash", None)
            record["reported"] = record.get("reported", False) or record["id"] in self.reported
            if record.get("source") != "quickdraw":
                record["eligible"] = (
                    record.get("eligible", True)
                    and not record.get("test", False)
                    and record.get("outcome") == "won"
                    and record.get("safety_seen") is False
                    and record.get("written_p", 1) < self.data.questions["written"]["threshold"]
                    and not record["reported"]
                )
            self.drawings[record["id"]] = record
            if record.get("eligible", True) and not record["reported"]:
                self.index.add(record)
        for record in recent:
            if record.get("fp_status") == "pending" and not record["reported"]:
                self.enqueue(record["id"])
        await asyncio.to_thread(self.sharing.load, saved["drawings"])
        await asyncio.to_thread(self.competition.load)
        self.persistence.store.start()
        self.tasks = [asyncio.create_task(self.worker()), asyncio.create_task(self.periodic())]
        # Parallel I/O uses free provider slots; pure rendering still uses the shared pool.
        for _ in range(min(max(1, self.work.workers), self.config.max_inflight) - 1):
            self.tasks.append(asyncio.create_task(self.worker()))

    async def close(self):
        # Keep shutdown bounded; unprocessed pending records are recovered on start.
        self.closing = True
        if self.tasks:
            # Wait for an active flush before cancelling its owner. A cancelled
            # to_thread write could otherwise finish after the shutdown snapshot.
            async with self.persistence.lock, self.sharing.flush_lock, self.competition.flush_lock:
                self.tasks[1].cancel()
            await asyncio.gather(self.tasks[1], return_exceptions=True)
            for task in self.tasks:
                task.cancel()
            await asyncio.gather(*self.tasks, return_exceptions=True)
        for handle in self.fp_retries.values():
            handle.cancel()
            self.queue.task_done()
        self.fp_retries.clear()
        self.fingerprint_networks.clear()
        await self.competition.flush(wait=False)
        await self.sharing.flush(wait=False)
        await self.persistence.flush(wait=False)
        try:
            await asyncio.wait_for(self.persistence.store.close(), timeout=6)
        except TimeoutError:
            log.warning("shutdown_outbox_pending")
        await self.jev.close()
        await self.work.close()

    async def periodic(self):
        tick = 0
        while True:
            await asyncio.sleep(1)
            tick += 1
            try:
                if tick % 30 == 0:
                    await self.competition.flush(wait=False)
                    await self.sharing.flush(wait=False)
                await self.persistence.flush(records=tick % 30 == 0, wait=False)
                if tick % 30:
                    continue
                self.games = {
                    k: v
                    for k, v in self.games.items()
                    if time.time() - v.created < 7200 or v.inflight
                }
                self.rate.prune()
                self.report_rate.prune()
                self.budget.prune_networks()
            except Exception as exc:
                log.error("persistence_flush_failed type=%s", type(exc).__name__)

    def intervals(self):
        multiplier = 2 if self.budget.state == "low" else 1
        return {
            "look_interval_ms": self.config.look_interval * multiplier,
            "icl_look_interval_ms": self.config.icl_interval * multiplier,
        }

    def status(self):
        return {
            **self.budget.public(),
            **self.intervals(),
            "model": MODEL,
            "decks": [
                {"id": key, "name": key.title(), "size": len(words)}
                for key, words in self.data.decks.items()
            ],
        }

    def legacy_request(self, request):
        # Temporary H-client compatibility. Remove after the new page ships;
        # LEGACY_CLIENTS=0 disables admission here without changing existing games.
        legacy = request.reveal != "round"
        if legacy and (not self.config.legacy_clients or request.mode in ("daily", "duel")):
            raise APIError(
                409, "client_update_required", "Please update the page to start this game."
            )
        return legacy

    def waiting_game(self, request):
        # HTTP middleware may return only a busy reply here. Successful admission,
        # reservations and all game creation remain on the ordinary validated route.
        self.legacy_request(request)
        self.budget.check(request.icl)
        return self.admission.enter(str(request.client_id), reserve=False)

    async def create_game(self, request):
        self.legacy_request(request)
        self.budget.check(request.icl)
        client = str(request.client_id)
        waiting = self.admission.enter(client)
        if waiting:
            return waiting
        try:
            result = await self._create_game(request)
            self.admission.admitted(client, result["game_id"])
            return result
        except BaseException:
            self.admission.release(client)
            raise

    async def _create_game(self, request):
        if self.config.loadtest:
            request = request.model_copy(update={"test": True})
        legacy = self.legacy_request(request)
        taught = None
        chosen = None
        ranked = False
        test = request.test
        icl = request.icl
        if request.mode in ("daily", "duel"):
            chosen, deck_id, icl, ranked, test = self.competition.prepare(request)
        else:
            deck_id = request.deck
        self.budget.check(icl)
        if request.mode in ("teach", "challenge"):
            record = self.active_teach(request.teach_id)
            taught = {**record, "pngs": await self.work.images(record["examples"])}
            deck_id = "everyday"
        deck = copy.deepcopy(self.data.decks[deck_id])
        if taught:
            target = {"id": taught["id"], "label": taught["name"]}
            deck.append(target)
            targets = [target]
        else:
            targets = chosen or random.sample(deck, 6)
        gid = str(uuid.uuid4())
        game = Game(
            gid,
            request.mode,
            deck_id,
            deck,
            targets,
            str(request.client_id),
            taught,
            test=test,
            legacy=legacy,
            icl=icl,
            ranked=ranked,
            challenge_id=request.challenge_id,
            rounds=[Round() for _ in targets],
        )
        self.games[gid] = game
        self.competition.begin(game)
        token = self.tokens.sign(
            {
                "game_id": gid,
                "mode": game.mode,
                "deck": deck_id,
                "icl_allowed": True,
                "teach_id": request.teach_id,
                "client_id": game.client_id,
            }
        )
        self.stats["games"] += 1
        return {
            "game_id": gid,
            "game_token": token,
            "rounds": [{"index": i, "target": w} for i, w in enumerate(targets)]
            if legacy
            else len(targets),
            **({} if legacy else {"icl": icl, "ranked": ranked}),
            "deck": deck,
            "question": self.data.questions["choice_instruction"],
            "safety_questions": [
                {k: q[k] for k in ("id", "label", "text")} for q in self.data.safety
            ]
            + [
                {"id": q["category"], "label": q["label"], "text": q["label"]}
                for q in self.data.decoys
            ],
            **self.intervals(),
            **self.budget.public(),
        }

    def game_round(self, request, *, require_started=True):
        payload = self.tokens.verify(request.game_token)
        game = self.games.get(payload["game_id"])
        if game is None or time.time() - game.created >= 7200:
            raise APIError(410, "game_expired", "Please start a new game")
        if game.challenge_id:
            self.competition.challenge_row(game.challenge_id)
        if game.taught:
            self.active_teach(game.taught["id"])
        if request.round >= len(game.rounds):
            raise APIError(422, "invalid_round", "That round is not in this game")
        if any(
            r.ended is None and (not game.legacy or (not r.won and not r.voided))
            for r in game.rounds[: request.round]
        ):
            raise APIError(409, "invalid_round", "Finish the current round first")
        if game.inflight:
            raise APIError(409, "look_inflight", "A look for this game is already in progress")
        rnd = game.rounds[request.round]
        if (
            game.mode == "daily"
            and self.competition.rows["games"][game.id]["day"] != self.budget.day
            and rnd.ended is None
        ):
            raise APIError(409, "daily_ended")
        if require_started and rnd.started is None:
            if not game.legacy:
                raise APIError(409, "round_not_started")
            # Old clients reveal locally; the first look starts internal timing.
            # An end without any look also works, for Skip/blank timeout in H.
            rnd.started = self.clock()
            rnd.started_at = self.budget.clock()
        self.admission.touch(game.id)
        return game, rnd

    def round_deck(self, game, index):
        """Use the same 50-word judging conditions as the measured classic decks."""
        if game.mode == "daily" and index == 4:
            return "tricky", self.data.decks["tricky"]
        return game.deck_id, game.deck

    def start_round(self, request):
        game, rnd = self.game_round(request, require_started=False)
        if rnd.started is None:
            if game.over:
                raise APIError(409, "game_over")
            rnd.started = self.clock()
            rnd.started_at = self.budget.clock()
        return {
            "round": request.round,
            "word": game.targets[request.round],
            "labels": self.round_deck(game, request.round)[1],
            "started_at": rnd.started_at,
            "duration_ms": 20000,
        }

    def score_look(self, game, rnd, points, received):
        if game.legacy:
            return
        if rnd.won and rnd.won_at is None:
            rnd.won_at = rnd.started_at + (received - rnd.started)
            rnd.server_ms = max(0, int((received - rnd.started) * 1000 + 0.5))
            grew = sum(b > a for a, b in zip([0] + rnd.point_counts, rnd.point_counts))
            if game.mode in ("daily", "duel") and grew < 2:
                rnd.score_reason = "too fast to be drawn"
            else:
                rnd.score = max(0, int((20000 - rnd.server_ms) / 10 + 0.5))
        rnd.point_counts.append(points)

    async def call(self, body, game=None, icl=False, rnd=None):
        if game is None:
            return await self.jev.call(body, icl=icl)
        receipts = []
        context = METERED.set(receipts)

        def check_source():
            if game.taught:
                self.active_teach(game.taught["id"])
            if game.challenge_id:
                self.competition.challenge_row(game.challenge_id)

        guard = PAID_GUARD.set(check_source)
        try:
            return await self.jev.call(body, icl=icl)
        finally:
            cost = sum(cost for _, cost in receipts)
            game.cost += cost
            if rnd is not None:
                rnd.cost += cost
            METERED.reset(context)
            PAID_GUARD.reset(guard)

    def bar(self, answers, deck, target):
        if not answers:
            answer = {"probabilities": {}, "choice": "", "confidence": 0}
        else:
            try:
                answer = word_answer(answers, deck)
                valid_ids = {w["id"] for w in deck} | {q["option"] for q in self.data.decoys}
                if answer["choice"] not in valid_ids:
                    raise ValueError()
                if not 0 <= float(answer["confidence"]) <= 1:
                    raise ValueError()
                for w in deck:
                    if not 0 <= float(answer["probabilities"][w["id"]]) <= 1:
                        raise ValueError()
            except (KeyError, TypeError, ValueError):
                raise APIError(
                    502, "jev_response", "Jev returned an incomplete choice answer"
                ) from None
        probabilities = {w["id"]: float(answer["probabilities"].get(w["id"], 0)) for w in deck}
        if answers:
            total = sum(probabilities.values())
            # A rounded distribution may put all probability on a hidden option.
            probabilities = {
                k: p / total if total else 1 / len(deck) for k, p in probabilities.items()
            }
        ranked = sorted(
            ({**w, "p": probabilities[w["id"]]} for w in deck),
            key=lambda w: (-w["p"], w["id"] != answer["choice"]),
        )
        rank = next(i for i, w in enumerate(ranked, 1) if w["id"] == target)
        return {
            "ranked": ranked[:5],
            "target": {"rank": rank, "p": ranked[rank - 1]["p"]},
            "confidence": max(0, (len(deck) * ranked[0]["p"] - 1) / (len(deck) - 1))
            if answers
            else 0,
            "choice": ranked[0]["id"] if answers else "",
        }

    def refreshed(self, result, game, rnd, seq):
        result = dict(result)
        for key in ("budget_scope", "resets_at", "message"):
            result.pop(key, None)
        result.update(seq=seq, won=rnd.won, **self.budget.public())
        result["round"] = {
            "looks": rnd.looks,
            "median_ms_jev": statistics.median(rnd.latencies) if rnd.latencies else 0,
            "voided": rnd.voided,
        }
        result["game"] = {
            **self.game_totals(game),
            "naughty_rounds": game.naughty,
            "over": game.over,
        }
        result["next_look_ms"] = self.intervals()[
            "icl_look_interval_ms" if result["judged_by"] == "examples" else "look_interval_ms"
        ]
        return result

    async def moderation_body(self, strokes, deck, deck_id, taught=None):
        png = await self.work.image(strokes)
        return (
            look_body(self.data, png, deck, deck_id, taught=taught)
            if self.data.decoys
            else image_body(png, checks(self.data))
        )

    def moderation(self, answers):
        return inspect(self.data, answers)

    @staticmethod
    def game_totals(game):
        return {
            **({} if game.legacy else {"score": sum(r.score for r in game.rounds)}),
            "cost_usd": game.cost,
            "looks": sum(r.looks for r in game.rounds),
            "naughty_rounds": game.naughty,
            "over": game.over,
        }

    def during_accusation(self, rnd, flags):
        rule = self.data.accusation
        return rnd.safety_state.observe(flags, rule["during_looks"], rule["during_floor"])

    def flag_round(self, game, rnd, naughty):
        if naughty["flag"] and not rnd.naughty:
            rnd.naughty = rnd.voided = True
            rnd.naughty_result = naughty
            rnd.won = False
            rnd.score = 0
            if rnd.last:
                rnd.last["naughty"] = naughty
            game.naughty += 1
            self.flags[naughty["category"]] += 1

    async def look(self, request):
        received = self.clock()
        game, rnd = self.game_round(request)
        deck_id, deck = self.round_deck(game, request.round)
        if game.mode in ("daily", "duel") and request.icl != game.icl:
            raise APIError(409, "examples_fixed")
        self.budget.check(request.icl)
        strokes = [s.model_dump() for s in request.strokes]
        digest = stroke_hash(strokes)
        if rnd.last and (rnd.won or rnd.voided or rnd.ended is not None):
            return self.cached(game, rnd, request.seq)
        if game.over or rnd.ended is not None:
            raise APIError(409, "game_over", "This game or round has ended")
        if rnd.looks >= 120:
            raise APIError(429, "look_limit", "This round has reached 120 looks")
        duplicate = rnd.last and rnd.last_hash == digest and rnd.last_icl == request.icl
        if request.seq <= rnd.last_seq:
            if duplicate and request.seq == rnd.last_seq:
                return self.cached(game, rnd, request.seq)
            raise APIError(409, "stale_look", "Send a new sequence number for this round")
        if duplicate:
            rnd.last_seq = request.seq
            if sum(len(s["x"]) for s in strokes) >= 2:
                rnd.looks += 1
                self.stats["looks"] += 1
                judged = rnd.last[rnd.last["judged_by"]]
                rnd.consecutive = (
                    rnd.consecutive + 1
                    if not rnd.last["written"]["flag"]
                    and judged["choice"] == game.targets[request.round]["id"]
                    else 0
                )
                rnd.won = rnd.consecutive >= 2
                naughty = self.during_accusation(rnd, rnd.last_flags)
                self.flag_round(game, rnd, naughty)
                rnd.last["naughty"] = naughty
                self.score_look(game, rnd, sum(len(s["x"]) for s in strokes), received)
            return self.cached(game, rnd, request.seq)
        game.inflight = True
        try:
            target = game.targets[request.round]["id"]
            empty = sum(len(s["x"]) for s in strokes) < 2
            results = []
            if not empty:
                png = await self.work.image(strokes)
                bodies = [look_body(self.data, png, deck, deck_id, taught=game.taught)]
                if request.icl:
                    bodies.append(
                        look_body(self.data, png, deck, deck_id, icl=True, taught=game.taught)
                    )
                # Await both, even when one fails, to meter every completed call before unlocking.
                if len(bodies) == 1:
                    results = [await self.call(bodies[0], game, rnd=rnd)]
                else:
                    results = await asyncio.gather(
                        *(self.call(b, game, icl=i > 0, rnd=rnd) for i, b in enumerate(bodies)),
                        return_exceptions=True,
                    )
                    for result in results:
                        if isinstance(result, Exception):
                            raise result
            words = self.bar(results[0].answers if results else None, deck, target)
            examples = self.bar(results[1].answers, deck, target) if len(results) > 1 else None
            written, safety, flags = (
                self.moderation(results[0].answers)
                if results
                else (
                    0,
                    [{"id": q["id"], "label": q["label"], "p": 0} for q in self.data.safety]
                    + [
                        {"id": q["category"], "label": q["label"], "p": 0} for q in self.data.decoys
                    ],
                    [],
                )
            )
            naughty = self.during_accusation(rnd, flags) if not empty else {"flag": False}
            rnd.last_flags = flags
            rnd.last_answers = results[0].answers if results else None
            writing = written >= self.data.questions["written"]["threshold"]
            judged = examples or words
            if not empty:
                rnd.looks += 1
                self.stats["looks"] += 1
                label = next(w["label"] for w in deck if w["id"] == judged["choice"])
                if not rnd.trail or rnd.trail[-1] != label:
                    rnd.trail.append(label)
                    rnd.trail = rnd.trail[-8:]
                rnd.latencies.append(max(r.ms for r in results))
                rnd.consecutive = (
                    rnd.consecutive + 1
                    if not writing and not naughty["flag"] and judged["choice"] == target
                    else 0
                )
                rnd.won = rnd.consecutive >= 2
            else:
                rnd.consecutive = 0
            self.flag_round(game, rnd, naughty)
            if not empty:
                self.score_look(game, rnd, sum(len(s["x"]) for s in strokes), received)
            rnd.written = written
            rnd.safety_max = max(rnd.safety_max, max((s["p"] for s in safety), default=0))
            speak = None
            if (
                not writing
                and not naughty["flag"]
                and judged["confidence"] >= 0.5
                and judged["choice"] != rnd.spoken
            ):
                rnd.spoken = judged["choice"]
                speak = {"label": next(w["label"] for w in deck if w["id"] == rnd.spoken)}
            response = {
                "words": words,
                "judged_by": "examples" if examples else "words",
                "speak": speak,
                "written": {"p": written, "flag": writing},
                "naughty": naughty,
                "safety": safety,
                "ms_jev": max((r.ms for r in results), default=0),
                "tokens": sum(r.tokens for r in results),
                "cost_usd": sum(r.cost for r in results),
            }
            if examples:
                response["examples"] = examples
            rnd.last_hash, rnd.last_icl = digest, request.icl
            rnd.last_seq = request.seq
            rnd.last = self.refreshed(response, game, rnd, request.seq)
            return rnd.last
        finally:
            game.inflight = False

    def cached(self, game, rnd, seq):
        result = self.refreshed(rnd.last, game, rnd, seq)
        result.update(tokens=0, cost_usd=0, ms_jev=0, speak=None)
        return result

    async def end(self, request):
        game, rnd = self.game_round(request)
        deck_id, deck = self.round_deck(game, request.round)
        if rnd.ended is not None:
            if rnd.share_summary is not None and not rnd.share_saved:
                game.inflight = True
                try:
                    await self.sharing.save_game(game)
                    rnd.share_saved = True
                finally:
                    game.inflight = False
            return {**rnd.ended, "game": self.game_totals(game)}
        if request.outcome == "won" and not rnd.won:
            raise APIError(409, "not_won", "Jev has not judged this round won")
        game.inflight = True
        if rnd.won_at is None:
            rnd.server_ms = max(0, int((self.clock() - rnd.started) * 1000 + 0.5))
        try:
            strokes = [s.model_dump() for s in request.strokes]
            unchanged = stroke_hash(strokes) == rnd.last_hash
            # An already accused round retains its strike and public verdict.
            # Final moderation does not advance the during-drawing streak or look count.
            if not rnd.naughty and game.naughty < 3:
                answers = rnd.last_answers if unchanged else None
                if (
                    answers is None
                    and self.budget.state != "resting"
                    and not self.budget.network_resting
                ):
                    result = await self.call(
                        await self.moderation_body(strokes, deck, deck_id, game.taught),
                        game,
                        rnd=rnd,
                    )
                    answers = result.answers
                if answers is not None:
                    written, safety, flags = self.moderation(answers)
                    rnd.written = written
                    rnd.final_safety_max = max((s["p"] for s in safety), default=0)
                    rnd.safety_state.seen |= bool(flags)
                    rnd.safety_max = max(rnd.safety_max, max((s["p"] for s in safety), default=0))
                    self.flag_round(game, rnd, verdict(flags, self.data.accusation["final_floor"]))
            reason = None
            if rnd.naughty:
                reason = "naughty"
            elif rnd.voided or game.naughty >= 3:
                reason = "voided"
            elif self.budget.state == "resting" or self.budget.network_resting:
                reason = "resting"
            elif rnd.written >= self.data.questions["written"]["threshold"]:
                rnd.voided = True
                rnd.won = False
                reason = "writing"
            elif sum(len(s["x"]) for s in strokes) < 8:
                reason = "too_small"
            pool_reason = (
                "test"
                if game.test
                else "not_won"
                if not rnd.won
                else "drawing_changed"
                if not unchanged
                else "safety"
                if rnd.safety_state.seen
                else None
            )
            if not rnd.won or rnd.voided:
                rnd.score = 0
            outcome = (
                "won" if rnd.won else ("timeout" if request.outcome == "won" else request.outcome)
            )
            self.outcomes["voided" if rnd.voided else outcome] += 1
            self.stats["rounds"] += 1
            if reason:
                rnd.ended = {"drawing_id": None, "stored": False, "reason": reason}
            else:
                did = str(uuid.uuid4())
                record = {
                    "id": did,
                    "ts": datetime.now(UTC).isoformat(),
                    "game_id": game.id,
                    "client_id": game.client_id,
                    "deck": deck_id,
                    "word": game.targets[request.round]["label"],
                    "mode": game.mode,
                    "legacy": game.legacy,
                    "icl": rnd.last_icl,
                    "outcome": outcome,
                    "elapsed_ms": request.elapsed_ms if game.legacy else rnd.server_ms,
                    "server_ms": rnd.server_ms,
                    "score": rnd.score,
                    "point_counts": list(rnd.point_counts),
                    "started_at": rnd.started_at,
                    "won_at": rnd.won_at,
                    "looks": rnd.looks,
                    "round_index": request.round,
                    "trail": list(rnd.trail),
                    "look_cost_usd": rnd.cost,
                    "final_safety_max": rnd.final_safety_max,
                    "teach_id": game.taught["id"] if game.taught else None,
                    "fp": "",
                    "fp_version": self.data.questions["fingerprint"]["version"],
                    "written_p": rnd.written,
                    "safety_max": rnd.safety_max,
                    "safety_seen": rnd.safety_state.seen,
                    "reported": False,
                    "source": "player",
                    "eligible": pool_reason is None,
                    "pool_reason": pool_reason,
                    "test": game.test,
                    "fingerprint_cost_usd": 0,
                    "fp_status": "pending",
                }
                await self.save_drawing(record, strokes)
                self.enqueue(did, NETWORK.get())
                self.stats["drawings_stored"] += 1
                rnd.ended = {"drawing_id": did, "stored": True, "pool": pool_reason is None}
                if pool_reason:
                    rnd.ended["pool_reason"] = pool_reason
            rnd.ended["naughty"] = rnd.naughty_result
            if not game.legacy:
                rnd.ended.update(server_ms=rnd.server_ms, score=rnd.score)
            if not game.legacy and rnd.score_reason:
                rnd.ended["score_reason"] = rnd.score_reason
            rnd.share_summary = {
                "drawing_id": rnd.ended["drawing_id"],
                "word": game.targets[request.round]["label"],
                "outcome": "voided" if rnd.voided else outcome,
                "elapsed_ms": request.elapsed_ms if game.legacy else rnd.server_ms,
                "trail": list(rnd.trail),
                "cost_usd": rnd.cost,
                "accused": rnd.naughty,
                "voided": rnd.voided,
            }
            self.competition.finish_round(game, request.round, strokes)
            await self.sharing.save_game(game)
            rnd.share_saved = True
            if game.over:
                self.admission.release(game.id)
            return {**rnd.ended, "game": self.game_totals(game)}
        finally:
            game.inflight = False

    async def save_drawing(self, record, strokes):
        blob = pack(strokes)
        await self.persistence.save_strokes(record, blob)
        self.stroke_cache.put(record["id"], blob)
        self.drawings[record["id"]] = record
        self.persistence.add("drawings", record)

    def enqueue(self, did, network=None):
        if did in self.queued_ids:
            return
        self.queued_ids.add(did)
        if network is not None:
            self.fingerprint_networks[did] = network
        self.queue.put_nowait(did)

    def retry_fingerprint(self, did, delay):
        def ready():
            self.fp_retries.pop(did, None)
            self.queue.put_nowait(did)
            # Transfer the unfinished original job to the new queue item.
            self.queue.task_done()

        self.fp_retries[did] = asyncio.get_running_loop().call_later(
            delay, ready, context=contextvars.Context()
        )

    async def worker(self):
        while not self.closing:
            if (
                self.budget.state == "resting"
                or getattr(getattr(self.jev, "limit", None), "locked", lambda: False)()
            ):
                await asyncio.sleep(0.1)
                continue
            did = await self.queue.get()
            self.fp_active.add(did)
            context = NETWORK.set(self.fingerprint_networks.get(did))
            guard = PAID_GUARD.set(None)
            record = None
            deferred = False
            try:
                record = await self.drawing(did)
                if record.get("teach_id"):
                    PAID_GUARD.set(lambda: self.active_teach(record["teach_id"]))
                if record.get("reported"):
                    record["fp_status"] = "none"
                else:
                    answers = await self.fingerprint(
                        await self.work.image(await self.strokes(record)), record
                    )
                    vector = np.array(
                        [
                            probability(answers, q["id"])
                            for q in self.data.questions["fingerprint"]["questions"]
                        ]
                    )
                    record["fp"] = base64.b64encode(
                        np.rint(vector * 255).astype(np.uint8).tobytes()
                    ).decode()
                    record["fp_status"] = "ready"
                    if (
                        record.get("eligible", True)
                        and not record.get("reported")
                        and did not in self.reported
                    ):
                        self.index.add(record)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                transient = (
                    isinstance(exc, (Busy, OSError))
                    or (
                        isinstance(exc, APIError)
                        and exc.body["error"] in ("resting", "jev_unavailable", "jev_error")
                    )
                    or getattr(exc, "code", None) in (404, 408, 429, 500, 502, 503, 504)
                )
                if transient:
                    record = record or {"id": did, "fp_status": "pending"}
                    record["fp_status"] = "pending"
                    record["fp_attempts"] = record.get("fp_attempts", 0) + 1
                    delay = min(60, 2 ** min(record["fp_attempts"] - 1, 6))
                    delay *= random.uniform(1, 1.2)
                    record["fp_retry_at"] = time.time() + delay
                    self.retry_fingerprint(did, delay)
                    deferred = True
                    self.stats["fingerprints_deferred"] += 1
                else:
                    if record is not None:
                        record["fp_status"] = "failed"
                    self.errors["fingerprint"] += 1
                    log.warning("fingerprint_failed type=%s", type(exc).__name__)
            finally:
                self.fp_active.discard(did)
                if not deferred:
                    self.fingerprint_networks.pop(did, None)
                    self.queued_ids.discard(did)
                if record is not None and "ts" in record:
                    if did in self.reported:
                        record.update(reported=True, eligible=False)
                    self.persistence.add("drawings", record)
                PAID_GUARD.reset(guard)
                NETWORK.reset(context)
                if not deferred:
                    self.queue.task_done()

    async def fingerprint(self, png, record=None):
        answers = {}
        for body in fingerprint_bodies(self.data, png):
            receipts = []
            context = METERED.set(receipts)
            try:
                result = await self.call(body)
                answers.update(result.answers)
            finally:
                METERED.reset(context)
                cost = sum(cost for _, cost in receipts)
                self.stats["fingerprint_calls"] += len(receipts)
                self.stats["fingerprint_tokens"] += sum(tokens for tokens, _ in receipts)
                self.stats["fingerprint_cost_usd"] += cost
                if record is not None:
                    record["fingerprint_cost_usd"] = record.get("fingerprint_cost_usd", 0) + cost
                    self.persistence.add("drawings", record)
        return answers

    async def drawing(self, did):
        record = self.drawings.get(did)
        if record is None and did in self.seed_positions:
            record = self.data.seeds[self.seed_positions[did]]
            record.pop("strokes")
            record["seed_index"] = self.seed_positions[did]
        if record is None:
            record = await asyncio.to_thread(self.persistence.read_drawing, did)
        if record is None:
            raise APIError(404, "drawing_not_found")
        if did in self.reported:
            record["reported"] = True
        return record

    async def strokes(self, record):
        blob = self.stroke_cache.get(record["id"])
        if blob is None:
            if "seed_index" in record:
                blob = pack(self.data.seeds[record["seed_index"]]["strokes"], downsample=False)
            else:
                blob = await asyncio.to_thread(
                    self.persistence.store.read_bytes, record["stroke_ref"]
                )
            self.stroke_cache.put(record["id"], blob)
        return unpack(blob)

    async def twin(self, did):
        record = await self.drawing(did)
        cost = {"cost_usd": record.get("fingerprint_cost_usd", 0)}
        if record.get("reported"):
            return {"status": "none", **cost}
        status = record.get("fp_status", "ready" if record.get("fp") else "failed")
        if status != "ready":
            return {"status": status, **cost}
        twin = self.index.search(record)
        if twin:
            selected = self.index.records[self.index.positions[twin["drawing_id"]]]
            twin["strokes"] = await self.strokes(selected)
            if twin["drawing_id"] in self.reported or record["id"] in self.reported:
                twin = None
        return {"status": "ready", "twin": twin, **cost} if twin else {"status": "none", **cost}

    async def report(self, request):
        await self.drawing(request.drawing_id)
        await self.hide_drawing(request.drawing_id, client_id=str(request.client_id))
        return {"ok": True}

    async def hide_drawing(self, did, client_id=None):
        try:
            record = await self.drawing(did)
        except APIError as exc:
            if exc.status == 404:
                return False
            raise
        if record.get("reported"):
            return False
        self.reported.add(did)
        record["reported"], record["eligible"] = True, False
        self.index.report(did)
        self.persistence.add(
            "reports",
            {
                "drawing_id": did,
                **({"client_id": client_id} if client_id else {"source": "admin"}),
                "ts": datetime.now(UTC).isoformat(),
            },
        )
        self.stats["reports"] += 1
        if record.get("source") != "quickdraw":
            self.persistence.add("drawings", record)
        return True

    def active_teach(self, tid):
        record = self.teach.get(tid)
        if record is None or record.get("hidden") or record.get("reported"):
            raise APIError(404, "teach_not_found", "That taught word was not found")
        return record

    async def hide(
        self,
        drawing_ids,
        teach_ids=(),
        share_ids=(),
        challenge_ids=(),
        names=(),
        board_players=(),
    ):
        changed = 0
        for did in set(drawing_ids):
            changed += await self.hide_drawing(did)
        for tid in set(teach_ids):
            record = self.teach.get(tid)
            if record is not None and not record.get("hidden"):
                record["hidden"] = True
                self.persistence.add("teach", record)
                changed += 1
        for sid in set(share_ids):
            changed += await self.sharing.hide(sid)
        for cid in set(challenge_ids):
            changed += self.competition.hide_challenge(cid)
        for name in set(names):
            changed += self.competition.hide_name(name)
        for player in set(board_players):
            changed += self.competition.take_off_boards(player)
        return {"changed": changed}

    async def name_problem(self, name, skip=()):
        """Why other people should not see this name: "naughty", "contact", "unsure", or None.

        The fixed list is free and goes first. Jev then reads what it let through.
        """
        if reason := self.data.blocked_names.stops(name):
            return reason
        questions = [q for q in self.data.questions["name_check"] if q["id"] not in skip]
        result = await self.call(
            {
                "model": MODEL,
                "state": {"name": name, "read_as": plain(name)},
                "questions": {f"name_{q['id']}": noul(q["text"]) for q in questions},
            }
        )
        odds = {q["id"]: probability(result.answers, f"name_{q['id']}") for q in questions}
        over = {q["id"]: odds[q["id"]] for q in questions if odds[q["id"]] >= q["threshold"]}
        if not over:
            return None
        if "contact" in over:
            return "contact"
        # Real names get caught too ("Chastity"), so the telling-off is kept for clear cases.
        return "naughty" if max(over.values()) >= 0.8 else "unsure"

    async def create_teach(self, request):
        self.budget.check()

        def reject(reason, message):
            raise APIError(422, "rejected", message, reason=reason)

        if not re.fullmatch(r"[A-Za-z0-9 -]{1,20}", request.name) or not request.name.strip():
            reject("bad_name", "Use 1 to 20 letters, digits, spaces or hyphens.")
        # A bomb, a ghost or a shark is a fine thing to draw, so the "harm" question stays out.
        problem = await self.name_problem(request.name, skip=("harm",))
        if problem == "naughty":
            reject("naughty", "STOP BEING SO NAUGHTY! Give your doodle a friendlier name.")
        if problem:
            reject("unsure", "Jev isn't sure about that name. Give your doodle another.")
        examples = [[s.model_dump() for s in example] for example in request.examples]
        for strokes in examples:
            if sum(len(s["x"]) for s in strokes) < 2:
                reject("blank", "Draw your new thing three times first.")
            result = await self.call(
                await self.moderation_body(strokes, self.data.decks["everyday"], "everyday")
            )
            written, _, flags = self.moderation(result.answers)
            if flags:
                reject("naughty", "STOP BEING SO NAUGHTY! Your doodle needs a time-out.")
            if written >= self.data.questions["written"]["threshold"]:
                reject("writing", "Nice try! No writing. Draw it.")
        tid = str(uuid.uuid4())
        record = {
            "id": tid,
            "name": request.name,
            "client_id": str(request.client_id),
            "ts": datetime.now(UTC).isoformat(),
            "examples": examples,
        }
        self.teach[tid] = record
        self.persistence.add("teach", record)
        return {"teach_id": tid, "name": request.name}

    def admin_stats(self):
        latencies = self.jev.latencies
        groups = Counter(
            "test"
            if r.get("test")
            else "pool"
            if r.get("eligible", True) and not r.get("reported")
            else "own_twin_only"
            for r in self.drawings.values()
            if r.get("source") != "quickdraw"
        )
        return {
            **self.competition.stats(),
            "shares": self.sharing.stats(),
            "spend_today_usd": self.budget.spend[self.budget.day],
            "day": self.budget.day,
            "spend_by_day": dict(self.budget.spend),
            "budget_state": self.budget.state,
            "looks": self.stats["looks"],
            "games": self.stats["games"],
            "rounds_by_outcome": dict(self.outcomes),
            "drawings_stored": sum(r.get("source") != "quickdraw" for r in self.drawings.values()),
            "drawings_by_pool": {k: groups[k] for k in ("pool", "own_twin_only", "test")},
            "flags_by_category": dict(self.flags),
            "reports": self.stats["reports"],
            "twin_pool_size": len(self.index),
            "active_games": len(self.admission.active),
            "waiting_clients": len(self.admission.waiting),
            "fingerprint_queue": self.queue.qsize() + len(self.fp_retries),
            "fingerprints_deferred": self.stats["fingerprints_deferred"],
            "storage_pending": len(self.persistence.store.pending),
            "storage_retries": self.persistence.store.retries,
            "fingerprint_calls": self.stats["fingerprint_calls"],
            "fingerprint_tokens": self.stats["fingerprint_tokens"],
            "fingerprint_cost_usd": self.stats["fingerprint_cost_usd"],
            "jev_latency_ms": {
                f"p{p}": float(np.percentile(latencies, p)) if latencies else 0
                for p in (50, 90, 99)
            },
            "error_counts": dict(self.errors + Counter(self.jev.errors)),
            "counter_scope": "Looks, games, outcomes, flags and latency are since this process started; retained storage counts and spend reload on start.",
        }
