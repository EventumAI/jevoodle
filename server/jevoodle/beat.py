"""Server-clock Beat Jev games. Mutations are atomic on the single service event loop."""

import asyncio
import copy
import json
import math
import random
import secrets
from bisect import bisect_left
from collections import defaultdict
from datetime import datetime

from .competition import CHICAGO, Board, player_key
from .core import APIError

BEAT_ROUNDS = 6
BEAT_LOOK_LEAD_MS = 200
BEAT_BUZZ_GRACE_MS = 750
BEAT_ANSWER_MS = 5000
BEAT_REPLAY_GRACE_MS = 4000
BEAT_IDLE_SECONDS = 30 * 60
BEAT_MAX_UNFINISHED_GAMES = 5000
BEAT_SWEEP_SECONDS = 60
BEAT_STREAM_POLL_SECONDS = 0.05


def wrong_picks(row):
    """Rounds where the player tapped "I know it!" and then missed: a wrong word,
    or no word within the answer time. Never tapping is not a wrong pick."""
    return sum(
        1
        for r in row["rounds"]
        if r.get("buzzed") is not None and r.get("result") and not r["result"]["correct"]
    )


def beat_score(row):
    """Sketches where the player beat Jev, minus wrong picks (current scoring rule)."""
    return row["beats"] - wrong_picks(row)


def beat_key(row):
    """Smaller is better. This is the only definition of Beat score ordering."""
    return (-beat_score(row), -row["margin_ms"])


class Beat:
    def __init__(self, service):
        self.s = service
        self.c = service.competition
        self.pool = {s["id"]: s for s in service.data.read("beat.json")}
        self.words = defaultdict(list)
        for sketch in self.pool.values():
            self.words[sketch["word_id"]].append(sketch["id"])
        self.today, self.ever = {}, Board()
        self.active = {}
        self.created = {False: 0, True: 0}
        self.last_sweep = None
        self.random = random.SystemRandom()
        self.sleep = asyncio.sleep

    @property
    def rows(self):
        return self.c.rows["beat"]

    def now(self):
        # Live round clocks use server time; only finished games are persisted.
        return self.s.budget.clock()

    def sweep(self, now):
        if self.last_sweep is not None and now - self.last_sweep < BEAT_SWEEP_SECONDS:
            return
        self.last_sweep = now
        expired = [
            gid for gid, row in self.active.items() if now - row["touched"] >= BEAT_IDLE_SECONDS
        ]
        for gid in expired:
            del self.active[gid]

    def create(self, request):
        now = self.now()
        self.sweep(now)
        if len(self.active) >= BEAT_MAX_UNFINISHED_GAMES:
            raise APIError(503, "busy", "Beat Jev is busy right now. Please try again shortly.")
        selected = self.random.sample(list(self.words), BEAT_ROUNDS)
        row = {
            "id": secrets.token_urlsafe(18),
            "player": player_key(request.client_id),
            "test": request.test,
            "started": now,
            "touched": now,
            "finished": None,
            "transform": {
                "scale": self.random.uniform(0.9, 1.1),
                "x": self.random.uniform(-20, 20),
                "y": self.random.uniform(-20, 20),
            },
            "rounds": [
                {
                    "sketch_id": self.random.choice(self.words[word]),
                    "started": None,
                    "buzzed": None,
                    "player_ms": None,
                    "result": None,
                }
                for word in selected
            ],
        }
        self.active[row["id"]] = row
        self.created[request.test] += 1
        return {"game_id": row["id"], "rounds": BEAT_ROUNDS}

    def owned(self, gid, client, *, touch=True):
        row = self.active.get(gid) or self.rows.get(gid)
        if row is None:
            raise APIError(404, "game_not_found")
        if row["player"] != player_key(client):
            raise APIError(403, "not_owner")
        if row["finished"] is None and self.now() - row["touched"] >= BEAT_IDLE_SECONDS:
            del self.active[gid]
            raise APIError(410, "game_expired")
        if touch:
            self.touch(row)
        return row

    def round(self, gid, index, client):
        row = self.owned(gid, client, touch=False)
        if not 0 <= index < BEAT_ROUNDS:
            raise APIError(422, "invalid_round")
        if index and row["rounds"][index - 1]["result"] is None:
            raise APIError(409, "round_out_of_order")
        rnd = row["rounds"][index]
        return row, rnd, self.pool[rnd["sketch_id"]]

    def touch(self, row):
        if row["finished"] is None:
            row["touched"] = self.now()

    def start(self, gid, index, client):
        row, rnd, sketch = self.round(gid, index, client)
        if rnd["started"] is not None:
            raise APIError(409, "round_already_started")
        transform = row["transform"]
        strokes = []
        for stroke in sketch["strokes"]:
            changed = {"x": [], "y": [], "t": list(stroke["t"])}
            for x, y in zip(stroke["x"], stroke["y"]):
                angle = self.random.uniform(0, math.tau)
                radius = 1.5 * math.sqrt(self.random.random())
                changed["x"].append(
                    round(x * transform["scale"] + transform["x"] + radius * math.cos(angle), 1)
                )
                changed["y"].append(
                    round(y * transform["scale"] + transform["y"] + radius * math.sin(angle), 1)
                )
            strokes.append(changed)
        options = copy.deepcopy(sketch["options"])
        self.random.shuffle(options)
        response = {"strokes": strokes, "options": options, "duration_ms": sketch["duration_ms"]}
        rnd["started"] = self.now()
        self.touch(row)
        return response

    @staticmethod
    def require_started(rnd):
        if rnd["started"] is None:
            raise APIError(409, "round_not_started")

    def elapsed(self, rnd):
        return max(0, (self.now() - rnd["started"]) * 1000)

    def buzz(self, gid, index, request):
        row, rnd, sketch = self.round(gid, index, request.client_id)
        self.require_started(rnd)
        if rnd["result"] is not None:
            raise APIError(409, "round_answered")
        if rnd["buzzed"] is not None:
            raise APIError(409, "already_buzzed")
        now = self.now()
        elapsed = max(0, (now - rnd["started"]) * 1000)
        if elapsed >= sketch["duration_ms"] + BEAT_REPLAY_GRACE_MS:
            raise APIError(409, "round_closed")
        rnd["buzzed"] = now
        rnd["player_ms"] = max(0, elapsed - BEAT_BUZZ_GRACE_MS, min(request.shown_ms, elapsed))
        self.touch(row)
        return {"player_ms": rnd["player_ms"]}

    def answer(self, gid, index, request):
        row, rnd, sketch = self.round(gid, index, request.client_id)
        self.require_started(rnd)
        if rnd["result"] is None:
            timely = (
                rnd["buzzed"] is not None and (self.now() - rnd["buzzed"]) * 1000 <= BEAT_ANSWER_MS
            )
            correct = timely and request.option_id == sketch["word_id"]
            player_ms = rnd["player_ms"] if correct else None
            beat = correct and player_ms < sketch["jev_ms"]
            # Kept so a later ranking rule can tell a wrong pick from no pick.
            rnd["option_id"] = request.option_id
            rnd["result"] = {
                "word_id": sketch["word_id"],
                "label": sketch["label"],
                "correct": correct,
                "player_ms": player_ms,
                "jev_ms": sketch["jev_ms"],
                "beat": beat,
                "margin_ms": sketch["jev_ms"] - player_ms if beat else 0,
            }
            self.touch(row)
            if all(r["result"] is not None for r in row["rounds"]):
                row["finished"] = self.now()
                for field in ("beats", "correct", "margin_ms"):
                    key = "beat" if field == "beats" else field
                    row[field] = sum(r["result"][key] for r in row["rounds"])
                row["wrong"] = wrong_picks(row)
                self.c.put("beat", row["id"], row)
                del self.active[row["id"]]
                self.place(row)
        elif row["finished"] is None:
            self.touch(row)
        result = self.result(rnd)
        if index == BEAT_ROUNDS - 1:
            result["summary"] = self.summary(row)
        return result

    def looks(self, gid, index, client, since):
        row, rnd, sketch = self.round(gid, index, client)
        self.require_started(rnd)
        self.touch(row)

        async def events():
            for look in sketch["timeline"]:
                if look["t"] <= since:
                    continue
                while True:
                    elapsed = self.elapsed(rnd)
                    if (
                        rnd["buzzed"] is not None
                        or rnd["result"] is not None
                        or elapsed >= sketch["duration_ms"] + BEAT_REPLAY_GRACE_MS
                    ):
                        return
                    delay = (look["t"] - BEAT_LOOK_LEAD_MS - elapsed) / 1000
                    if delay <= 0:
                        break
                    await self.sleep(min(delay, BEAT_STREAM_POLL_SECONDS))
                top3 = [{k: guess[k] for k in ("id", "label", "p")} for guess in look["top3"]]
                public = {
                    "t": look["t"],
                    "top3": top3,
                    "confidence": look["confidence"],
                    "choice": top3[0]["id"] if top3 else "",
                }
                yield f"event: look\ndata: {json.dumps(public, separators=(',', ':'))}\n\n"
            # Keep the connection until the same stop conditions as a stream with pending looks.
            while (
                rnd["buzzed"] is None
                and rnd["result"] is None
                and self.elapsed(rnd) < sketch["duration_ms"] + BEAT_REPLAY_GRACE_MS
            ):
                await self.sleep(BEAT_STREAM_POLL_SECONDS)

        return events()

    def place(self, row):
        if (
            row["finished"] is None
            or row["test"]
            or self.c.rows["players"].get(row["player"], {}).get("off_boards")
        ):
            return
        day = datetime.fromtimestamp(row["finished"], CHICAGO).date().isoformat()
        key = (*beat_key(row), row["finished"], row["started"], row["id"])
        self.today.setdefault(day, Board()).offer(row["player"], key)
        self.ever.offer(row["player"], key)

    @staticmethod
    def rank(board, player):
        key = board.best.get(player)
        return bisect_left(board.order, key) + 1 if key is not None else None

    def summary(self, row):
        day = datetime.fromtimestamp(row["finished"], CHICAGO).date().isoformat()
        eligible = not row["test"] and not self.c.rows["players"].get(row["player"], {}).get(
            "off_boards"
        )
        return {
            **{k: row[k] for k in ("beats", "correct", "margin_ms")},
            "wrong": wrong_picks(row),
            "score": beat_score(row),
            "daily_rank": self.rank(self.today.get(day, Board()), row["player"])
            if eligible
            else None,
            "alltime_rank": self.rank(self.ever, row["player"]) if eligible else None,
        }

    def result(self, rnd):
        if rnd["result"] is None:
            return None
        return {
            **rnd["result"],
            "timeline": copy.deepcopy(self.pool[rnd["sketch_id"]]["timeline"]),
        }

    def get(self, gid, client):
        row = self.owned(gid, client)
        return {
            "game_id": gid,
            "rounds": [self.result(r) for r in row["rounds"]],
            "finished": row["finished"] is not None,
            **({"summary": self.summary(row)} if row["finished"] is not None else {}),
        }

    def board(self, client=None, *, daily=False, day=None):
        day = self.c.day(day).isoformat() if daily else None
        board = self.today.get(day, Board()) if daily else self.ever
        player = player_key(client) if client is not None else None

        def entry(rank, key):
            row = self.rows[key[-1]]
            return {
                "rank": rank,
                "player_hash": row["player"],
                "name": self.c.name(row["player"]),
                "named": self.c.chosen(row["player"]) is not None,
                **{k: row[k] for k in ("beats", "correct", "margin_ms")},
                "wrong": wrong_picks(row),
                "score": beat_score(row),
                "rounds": BEAT_ROUNDS,
            }

        rank = self.rank(board, player)
        return {
            **(
                {"day": day, "number": self.c.number(day)}
                if daily
                else {"since": self.c.start.isoformat()}
            ),
            "players": len(board.order),
            "entries": [entry(i, key) for i, key in enumerate(board.order[:100], 1)],
            "you": entry(rank, board.best[player]) if rank is not None else None,
        }

    def stats(self):
        return {
            name: {
                "created": self.created[test],
                "finished": sum(
                    r["test"] == test and r["finished"] is not None for r in self.rows.values()
                ),
            }
            for name, test in (("games", False), ("test_games", True))
        }

    def share(self, gid, client):
        row = self.active.get(gid) or self.rows.get(gid)
        if row is None:
            raise APIError(422, "not_shareable", reason="not_found")
        if row["player"] != player_key(client):
            raise APIError(422, "not_shareable", reason="not_owner")
        if row["finished"] is None:
            raise APIError(422, "not_shareable", reason="not_finished")
        best = max(row["rounds"], key=lambda r: r["result"]["margin_ms"])
        return {
            "kind": "beat",
            "verified": True,
            "beats": row["beats"],
            "wrong": wrong_picks(row),
            "score": beat_score(row),
            "rounds": BEAT_ROUNDS,
            "margin_ms": row["margin_ms"],
            "results": [
                {k: r["result"][k] for k in ("word_id", "label", "correct", "player_ms", "jev_ms")}
                for r in row["rounds"]
            ],
            "strokes": copy.deepcopy(self.pool[best["sketch_id"]]["strokes"]),
        }, row["test"]
