"""Daily puzzles, leaderboards and friend challenges. Public reads never access object storage."""

import asyncio
import base64
import copy
import hashlib
import hmac
import json
import math
import random
import secrets
import unicodedata
from bisect import bisect_left, insort
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from .core import APIError
from .names import cute_name, plain
from .strokes import pack, unpack

CHICAGO = ZoneInfo("America/Chicago")
NAME_PROBLEMS = {
    "naughty": "STOP BEING SO NAUGHTY!",
    "contact": "No links, phone numbers or adverts, please.",
    "unsure": "Jev isn't sure about that name. Try another.",
}


def player_key(client):
    return hashlib.sha256(str(client).encode()).hexdigest()


class Board:
    """One row per player, their best game, kept in rank order so public reads never sort."""

    def __init__(self):
        self.order, self.best = [], {}

    def remove(self, player):
        key = self.best.pop(player, None)
        if key is not None:
            del self.order[bisect_left(self.order, key)]

    def offer(self, player, key):
        old = self.best.get(player)
        if old is None or key < old:
            self.remove(player)
            self.best[player] = key
            insort(self.order, key)


class Competition:
    def __init__(self, service):
        self.s = service
        self.store = service.persistence.store
        self.rows = {
            k: {} for k in ("settings", "players", "games", "challenges", "shares", "beat")
        }
        self.dirty = {}
        self.flush_lock = asyncio.Lock()
        self.name_locks = {}
        self.schedule = []
        self.attempts = {}
        self.duels = {}
        self.challengers = {}  # challenge -> ranked first tries by friends
        self.sent = {}  # player -> challenges they made
        self.entries = {}
        self.created = {}
        self.today = {}
        self.ever = Board()

    def put(self, kind, key, row):
        self.rows[kind][key] = row
        identity = (kind, key)
        self.dirty[identity] = self.dirty.get(identity, 0) + 1
        self.store.write(f"competition/{kind}/{key}.json", json.dumps(row, separators=(",", ":")))

    def load(self):
        for path in self.store.list("competition"):
            _, kind, filename = path.split("/")
            if kind in self.rows:
                row = json.loads(self.store.read(path))
                if kind == "beat":
                    # Older S1 stores may contain unfinished games and copied timelines.
                    if row["finished"] is None:
                        continue
                    for rnd in row["rounds"]:
                        rnd["result"].pop("timeline", None)
                self.rows[kind][filename.removesuffix(".json")] = row
        for row in self.rows["shares"].values():
            for kind, values in row.get("source_rows", {}).items():
                for key, value in values.items():
                    self.rows[kind].setdefault(key, value)
        settings = self.rows["settings"].get("daily")
        if settings is None:
            settings = {
                "start": self.s.config.daily_start or self.s.budget.day,
                "names_set": 0,
                "names_rejected": 0,
            }
            self.put("settings", "daily", settings)
        elif self.s.config.daily_start and settings["start"] != self.s.config.daily_start:
            raise RuntimeError("DAILY_START disagrees with the persisted Daily start")
        self.start = date.fromisoformat(settings["start"])
        for row in self.rows["games"].values():
            self.index_game(row)
            self.place(row)
        for row in self.rows["beat"].values():
            self.s.beat.place(row)
        for cid, row in self.rows["challenges"].items():
            self.created[row["game_id"]] = cid
            if game := self.rows["games"].get(row["game_id"]):
                self.sent.setdefault(game["player"], []).append(cid)
        for row in self.rows["shares"].values():
            self.s.sharing.remember(row)
            if row.get("hidden"):
                self.s.sharing.hidden.add(row["share_id"])
            if not row["test_game"]:
                counts = self.s.sharing.day(row["day"])["created"]
                counts[row["kind"]] = counts.get(row["kind"], 0) + 1

    async def flush(self, *, wait=True):
        async with self.flush_lock:
            # put() already journals every revision; do not resubmit unchanged rows.
            self.dirty.clear()
        if wait:
            return await self.store.drain()

    def index_game(self, row):
        if row.get("legacy") or row["test"] or not row["ranked"]:
            return
        if row["mode"] == "daily":
            self.attempts[row["day"], row["player"]] = row["id"]
            self.entries[row["entry_id"]] = row["id"]
        elif row["mode"] == "duel":
            self.duels[row["challenge_id"], row["player"]] = row["id"]
            self.challengers.setdefault(row["challenge_id"], []).append(row["id"])

    def place(self, row):
        """Offer a game to both boards. Each player's best game counts: regular games, the Daily
        and a first try at a friend's challenge, as soon as they have points."""
        player, score = row["player"], self.score(row)
        if (
            not score
            or row.get("legacy")
            or row["test"]
            or not (row["mode"] == "classic" or row["ranked"])
            or self.rows["players"].get(player, {}).get("off_boards")
        ):
            return
        day, finished = row["day"], row["finished"]
        if finished is None:
            finished = math.inf
        else:
            # A game that runs past midnight belongs to the day it ended.
            day = datetime.fromtimestamp(finished, CHICAGO).date().isoformat()
        key = (-score, finished, row["started"], row["id"])
        self.today.setdefault(day, Board()).offer(player, key)
        self.ever.offer(player, key)

    def day(self, value=None):
        try:
            day = date.fromisoformat(value or self.s.budget.day)
        except ValueError:
            raise APIError(422, "invalid_day") from None
        if day < self.start or day > date.fromisoformat(self.s.budget.day):
            raise APIError(404, "daily_not_found")
        return day

    def words(self, value=None):
        day = self.day(value)
        index = (day - self.start).days
        while len(self.schedule) <= index:
            number = len(self.schedule)
            selected = []
            for deck, count, window in (("everyday", 4, 12), ("tricky", 1, 21)):
                recent = self.schedule[max(0, number - window + 1) :]
                used = {w["id"] for row in recent for w in row[deck]}
                pool = [w for w in self.s.data.decks[deck] if w["id"] not in used]
                digest = hmac.digest(
                    self.s.config.daily_seed.encode(),
                    f"{self.start}:{number}:{deck}".encode(),
                    "sha256",
                )
                random.Random(int.from_bytes(digest)).shuffle(pool)
                selected.append((deck, pool[:count]))
            self.schedule.append(dict(selected))
        row = self.schedule[index]
        return copy.deepcopy(row["everyday"] + row["tricky"])

    def reset(self):
        return datetime.combine(
            date.fromisoformat(self.s.budget.day) + timedelta(days=1), datetime.min.time(), CHICAGO
        ).isoformat()

    def prepare(self, request):
        player = player_key(request.client_id)
        if request.mode == "daily":
            if not request.test and (self.s.budget.day, player) in self.attempts:
                raise APIError(
                    409, "already_played", result=self.daily(request.client_id)["result"]
                )
            return self.words(), "everyday", False, not request.test, request.test
        challenge = self.challenge_row(request.challenge_id)
        source = self.rows["games"][challenge["game_id"]]
        test = request.test or source["test"]
        ranked = (
            not test
            and player != source["player"]
            and (request.challenge_id, player) not in self.duels
        )
        return copy.deepcopy(source["targets"]), source["deck"], source["icl"], ranked, test

    def begin(self, game):
        row = {
            "id": game.id,
            "player": player_key(game.client_id),
            "mode": game.mode,
            "deck": game.deck_id,
            "icl": game.icl,
            "targets": game.targets,
            "test": game.test,
            "ranked": game.ranked,
            "legacy": game.legacy,
            "day": self.s.budget.day,
            "challenge_id": game.challenge_id,
            "entry_id": secrets.token_urlsafe(12),
            "rounds": [None for _ in game.targets],
            "finished": None,
            "started": self.s.budget.clock(),
        }
        self.put("games", game.id, row)
        self.index_game(row)

    def finish_round(self, game, index, strokes):
        row = self.rows["games"][game.id]
        rnd = game.rounds[index]
        summary = {
            **rnd.share_summary,
            "server_ms": rnd.server_ms,
            "score": rnd.score,
            "score_reason": rnd.score_reason,
            "point_counts": list(rnd.point_counts),
            "final_safety_max": rnd.final_safety_max,
            "started_at": rnd.started_at,
            "won_at": rnd.won_at,
        }
        if rnd.ended["stored"]:
            summary["packed"] = base64.b64encode(pack(strokes)).decode()
        row["rounds"][index] = summary
        if row["finished"] is None and (
            all(r is not None for r in row["rounds"]) or game.naughty >= 3
        ):
            row["finished"] = self.s.budget.clock()
        self.put("games", game.id, row)
        self.place(row)

    @staticmethod
    def score(row):
        return sum(r["score"] for r in row["rounds"] if r)

    @staticmethod
    def solved(row):
        return sum(r is not None and r["outcome"] == "won" for r in row["rounds"])

    def chosen(self, player):
        """The name this player typed, unless it was reported or hidden."""
        row = self.rows["players"].get(player, {})
        return None if row.get("hidden") else row.get("name")

    def name(self, player):
        return self.chosen(player) or cute_name(player)

    def daily_rows(self, day):
        return sorted(
            (self.rows["games"][gid] for (d, _), gid in self.attempts.items() if d == day),
            key=lambda r: (
                -self.score(r),
                r["finished"] if r["finished"] is not None else float("inf"),
                r["started"],
                r["entry_id"],
            ),
        )

    def number(self, day):
        return (date.fromisoformat(day) - self.start).days + 1

    def board(self, board, client):
        me = player_key(client) if client is not None else None

        def entry(rank, key):
            row = self.rows["games"][key[-1]]
            named = self.chosen(row["player"]) is not None
            # Daily drawings open from a board only for players who chose a public name, or for you.
            drawings = row["mode"] == "daily" and (named or row["player"] == me)
            return {
                "rank": rank,
                "player_hash": row["player"],
                "name": self.name(row["player"]),
                "named": named,
                "score": self.score(row),
                "solved": self.solved(row),
                "words": len(row["rounds"]),
                "mode": row["mode"],
                "entry_id": row["entry_id"] if drawings else None,
            }

        mine = board.best.get(me)
        return {
            "players": len(board.order),
            "entries": [entry(i, key) for i, key in enumerate(board.order[:100], 1)],
            "you": entry(bisect_left(board.order, mine) + 1, mine) if mine else None,
        }

    def daily_board(self, client=None, day=None):
        day = self.day(day).isoformat()
        board = self.board(self.today.get(day, Board()), client)
        return {"day": day, "number": self.number(day), **board}

    def profile(self, client=None, *, player=None):
        player = player or player_key(client)
        rows = [self.rows["games"][gid] for (_, p), gid in self.attempts.items() if p == player]
        finished = {r["day"] for r in rows if r["finished"] is not None}
        day = date.fromisoformat(self.s.budget.day)
        if day.isoformat() not in finished:
            day -= timedelta(days=1)
        streak = 0
        while day.isoformat() in finished:
            streak += 1
            day -= timedelta(days=1)
        return {
            "name": self.name(player),
            "named": self.chosen(player) is not None,
            "streak": streak,
            "days": len(rows),
            "best": max((self.score(r) for r in rows), default=0),
        }

    def alltime(self, client=None):
        board = self.board(self.ever, client)
        for row in (*board["entries"], *filter(None, [board["you"]])):
            row["total"] = row["score"]  # Pages opened before December 13, 2026 read "total".
        return {"since": self.start.isoformat(), **board}

    def result(self, row):
        return {
            "rounds": [
                {
                    "outcome": r["outcome"] if r else "timeout",
                    "server_ms": r["server_ms"] if r else 20000,
                    "score": r["score"] if r else 0,
                    **({"score_reason": r["score_reason"]} if r and r.get("score_reason") else {}),
                }
                for r in row["rounds"]
            ],
            "score": self.score(row),
            "solved": self.solved(row),
            "finished": row["finished"] is not None,
        }

    def daily_rank(self, row):
        """Rank among that day's Daily players only; the boards rank every game."""
        ids = [r["id"] for r in self.daily_rows(row["day"])]
        return ids.index(row["id"]) + 1 if row["id"] in ids else None

    def daily(self, client):
        day = self.day().isoformat()
        gid = self.attempts.get((day, player_key(client)))
        result = None
        if gid:
            row = self.rows["games"][gid]
            result = {**self.result(row), "rank": self.daily_rank(row)}
        return {
            "day": day,
            "number": self.number(day),
            "words": 5,
            "resets_at": self.reset(),
            "played": gid is not None,
            "result": result,
            "streak": self.profile(client)["streak"],
        }

    def public_round(self, row, index, drawings=True):
        saved = row["rounds"][index]
        result = self.result(row)["rounds"][index]
        result["word"] = row["targets"][index]["label"]
        if (
            drawings
            and saved
            and saved.get("packed")
            and saved.get("drawing_id") not in self.s.reported
            and saved.get("final_safety_max") is not None
            and saved["final_safety_max"] < self.s.config.share_safety_max
            and not saved.get("accused")
            and not saved.get("voided")
        ):
            result["strokes"] = unpack(base64.b64decode(saved["packed"]))
        return result

    def entry(self, eid, client):
        gid = self.entries.get(eid)
        if gid is None:
            raise APIError(404, "entry_not_found")
        row = self.rows["games"][gid]
        own = self.attempts.get((row["day"], player_key(client)))
        if row["day"] == self.s.budget.day and (
            not own or self.rows["games"][own]["finished"] is None
        ):
            raise APIError(403, "not_yet")
        return {"rounds": [self.public_round(row, i) for i in range(len(row["rounds"]))]}

    async def set_name(self, client, name):
        player = player_key(client)
        lock = self.name_locks.setdefault(player, asyncio.Lock())
        async with lock:
            settings = self.rows["settings"]["daily"]

            def reject(reason, message):
                settings["names_rejected"] += 1
                self.put("settings", "daily", settings)
                raise APIError(422, "rejected", message, reason=reason)

            name = unicodedata.normalize("NFC", name)
            if (
                not 2 <= len(name) <= 20
                or not name.strip()
                or any(
                    not (
                        unicodedata.category(c).startswith(("L", "M"))
                        or unicodedata.category(c) == "Nd"
                        or c in " -_'."
                    )
                    for c in name
                )
            ):
                reject(
                    "bad_name",
                    "Use 2 to 20 letters, digits, spaces, hyphens, underscores, apostrophes or periods.",
                )
            row = self.rows["players"].get(player, {})
            if self.chosen(player) == name:
                return {"name": name, "named": True}
            changes = row.get("changes", 0) if row.get("day") == self.s.budget.day else 0
            if changes >= 3:
                reject("limit", "You can change your name three times a day.")
            if row.get("hidden") and row.get("name") and plain(row["name"]) == plain(name):
                reject("unsure", "That name was reported. Try another.")
            problem = await self.s.name_problem(name)
            if problem:
                reject(problem, NAME_PROBLEMS[problem])
            self.put(
                "players",
                player,
                {
                    **self.rows["players"].get(player, {}),
                    "name": name,
                    "hidden": False,
                    "day": self.s.budget.day,
                    "changes": changes + 1,
                },
            )
            settings["names_set"] += 1
            self.put("settings", "daily", settings)
            return {"name": name, "named": True}

    def hide_name(self, player):
        row = self.rows["players"].get(player)
        if row is None or row.get("hidden"):
            return False
        row["hidden"] = True
        self.put("players", player, row)
        return True

    def take_off_boards(self, player):
        """Admin only: remove a cheated score. Later games by this player stay off too."""
        row = self.rows["players"].get(player, {})
        if row.get("off_boards"):
            return False
        self.put("players", player, {**row, "off_boards": True})
        for board in (
            *self.today.values(),
            self.ever,
            *self.s.beat.today.values(),
            self.s.beat.ever,
        ):
            board.remove(player)
        return True

    def report_entry(self, eid):
        gid = self.entries.get(eid)
        if gid is None:
            raise APIError(404, "entry_not_found")
        self.hide_name(self.rows["games"][gid]["player"])
        return {"ok": True}

    def create_challenge(self, client, gid):
        row = self.rows["games"].get(gid)
        if row is None:
            raise APIError(404, "game_not_found")
        if row["player"] != player_key(client):
            raise APIError(403, "not_owner")
        if row.get("legacy"):
            raise APIError(
                409,
                "not_ranked_game",
                "Start a new game with the updated page to challenge a friend.",
            )
        if row["mode"] != "classic" or row["finished"] is None:
            raise APIError(409, "not_finished", "Finish a classic game first.")
        if gid in self.created:
            self.challenge_row(self.created[gid])
            return {"challenge_id": self.created[gid]}
        cid = secrets.token_urlsafe(12)
        self.put("challenges", cid, {"game_id": gid, "hidden": False})
        self.created[gid] = cid
        self.sent.setdefault(row["player"], []).append(cid)
        return {"challenge_id": cid}

    def challenge_row(self, cid):
        row = self.rows["challenges"].get(cid)
        if row is None or row["hidden"]:
            raise APIError(404, "challenge_not_found")
        return row

    def hide_challenge(self, cid):
        row = self.rows["challenges"].get(cid)
        if row is None or row["hidden"]:
            return False
        row["hidden"] = True
        self.put("challenges", cid, row)
        return True

    def challenge(self, cid, client=None):
        challenge = self.challenge_row(cid)
        creator = self.rows["games"][challenge["game_id"]]
        rows = ([] if creator["test"] else [creator]) + [
            self.rows["games"][gid] for (c, _), gid in self.duels.items() if c == cid
        ]
        rows.sort(
            key=lambda r: (
                -self.score(r),
                r["finished"] if r["finished"] is not None else float("inf"),
                r["started"],
            )
        )
        entries, you = [], None
        for rank, row in enumerate(rows, 1):
            entry = {
                "rank": rank,
                "player_hash": row["player"],
                "name": self.name(row["player"]),
                "named": self.chosen(row["player"]) is not None,
                "score": self.score(row),
                "solved": self.solved(row),
                "creator": row is creator,
            }
            if rank <= 50:
                entries.append(entry)
            elif row is creator:
                entries[-1] = entry
            if client is not None and row["player"] == player_key(client):
                you = entry
        player = player_key(client) if client is not None else None
        own = self.duels.get((cid, player))
        # Test results are private comparisons only, never board rows or attempts.
        if own is None and player:
            private = [
                r
                for r in self.rows["games"].values()
                if r["mode"] == "duel"
                and r["challenge_id"] == cid
                and r["player"] == player
                and r["finished"] is not None
            ]
            own = max(private, key=lambda r: r["started"])["id"] if private else None
        own_row = self.rows["games"].get(own)
        played = own_row is not None
        result = {
            "creator": self.name(creator["player"]),
            "rounds": len(creator["rounds"]),
            "deck": creator["deck"],
            "icl": creator["icl"],
            "score": self.score(creator),
            "solved": self.solved(creator),
            "players": len(rows),
            "entries": entries,
            "you": you,
            "played": played,
        }
        if player == creator["player"]:
            own_row = creator
        if own_row is not None and own_row["finished"] is not None:
            result["compare"] = [
                {
                    "word": word["label"],
                    "creator": self.public_round(creator, i),
                    "you": self.public_round(own_row, i),
                }
                for i, word in enumerate(creator["targets"])
            ]
        return result

    def sent_challenges(self, client):
        """The caller's challenges that friends have finished, most recent friend play first."""
        found = []
        for cid in self.sent.get(player_key(client), ()):
            challenge = self.rows["challenges"][cid]
            creator = self.rows["games"][challenge["game_id"]]
            played = [
                row
                for gid in self.challengers.get(cid, ())
                if (row := self.rows["games"][gid])["finished"] is not None
            ]
            if challenge["hidden"] or creator["test"] or not played:
                continue
            best = min(played, key=lambda r: (-self.score(r), r["finished"]))
            found.append(
                (
                    max(r["finished"] for r in played),
                    {
                        "challenge_id": cid,
                        "score": self.score(creator),
                        "friends": len(played),
                        "best": {"name": self.name(best["player"]), "score": self.score(best)},
                    },
                )
            )
        found.sort(key=lambda item: item[0], reverse=True)
        return {
            "challenges": [
                {**row, "latest_at": datetime.fromtimestamp(at, CHICAGO).isoformat()}
                for at, row in found
            ]
        }

    def stats(self):
        rows = self.daily_rows(self.s.budget.day)
        settings = self.rows["settings"]["daily"]
        return {
            "daily": {
                "players": len(rows),
                "finishes": sum(r["finished"] is not None for r in rows),
                "average_score": sum(self.score(r) for r in rows) / len(rows) if rows else 0,
            },
            "beat": self.s.beat.stats(),
            "boards": {
                "today": len(self.today.get(self.s.budget.day, Board()).order),
                "alltime": len(self.ever.order),
            },
            "challenges": {
                "created": sum(
                    not self.rows["games"][c["game_id"]]["test"]
                    for c in self.rows["challenges"].values()
                ),
                "played": len(self.duels),
            },
            "names": {
                "set": settings["names_set"],
                "rejected": settings["names_rejected"],
                "players": [{"player_hash": p, "name": self.name(p)} for p in self.rows["players"]],
            },
        }

    def share_payload(self, row):
        game = self.rows["games"][row["game_id"]]
        if row["kind"] == "daily":
            day, number = game["day"], self.number(game["day"])
            result = self.result(game)
            grid = "".join(
                "🟥"
                if r["outcome"] != "won"
                else "🟩"
                if r["server_ms"] < 5000
                else "🟨"
                if r["server_ms"] <= 12000
                else "🟧"
                for r in result["rounds"]
            )
            payload = {
                "kind": "daily",
                "day": day,
                "number": number,
                "grid": grid,
                "score": result["score"],
                "solved": result["solved"],
                "rank": self.daily_rank(game),
                "streak": self.profile(player=game["player"])["streak"],
                "text": f"Jevoodle #{number} · {result['solved']}/5 · {result['score']:,}\n{grid}\njevoodle.com/daily",
            }
            if day < self.s.budget.day:
                payload["rounds"] = [self.public_round(game, i) for i in range(5)]
            return payload
        cid = game["challenge_id"]
        challenge = self.challenge_row(cid)
        creator = self.rows["games"][challenge["game_id"]]
        return {
            "kind": "duel",
            "challenge_id": cid,
            "name": self.name(game["player"]),
            "creator": self.name(creator["player"]),
            "score": self.score(game),
            "creator_score": self.score(creator),
            "compare": [
                {
                    "word": w["label"],
                    "creator": self.public_round(creator, i),
                    "you": self.public_round(game, i),
                }
                for i, w in enumerate(game["targets"])
            ],
        }

    async def create_share(self, request):
        game = self.rows["games"].get(request.game_id)
        if game is None or game["mode"] != request.kind:
            raise APIError(422, "not_shareable", reason="not_found")
        if game["player"] != player_key(request.client_id):
            raise APIError(422, "not_shareable", reason="not_owner")
        if game["finished"] is None:
            raise APIError(422, "not_shareable", reason="not_found")
        digest = hashlib.sha256(request.identity_json().encode()).hexdigest()
        existing = self.s.sharing.requests.get(digest)
        if existing:
            self.get_share(existing)
            return {"share_id": existing, "kind": request.kind}
        sid = secrets.token_urlsafe(8)[:10]
        while sid in self.s.sharing.index:
            sid = secrets.token_urlsafe(8)[:10]
        row = {
            "share_id": sid,
            "request_key": digest,
            "game_id": game["id"],
            "kind": request.kind,
            "test_game": game["test"],
            "day": self.s.budget.day,
        }
        dependencies = {
            "games": {game["id"]: copy.deepcopy(game)},
            "settings": copy.deepcopy(self.rows["settings"]),
        }
        if game.get("challenge_id"):
            cid = game["challenge_id"]
            challenge = self.rows["challenges"][cid]
            dependencies["challenges"] = {cid: copy.deepcopy(challenge)}
            creator = self.rows["games"][challenge["game_id"]]
            dependencies["games"][creator["id"]] = copy.deepcopy(creator)
        dependencies["players"] = {
            g["player"]: copy.deepcopy(self.rows["players"][g["player"]])
            for g in dependencies["games"].values()
            if g["player"] in self.rows["players"]
        }
        row["source_rows"] = dependencies
        self.share_payload(row)
        self.put("shares", sid, row)
        self.s.sharing.remember(row)
        if not game["test"]:
            await self.s.sharing.count(request.kind, created=True)
        return {"share_id": sid, "kind": request.kind}

    def get_share(self, sid):
        row = self.rows["shares"].get(sid)
        if row is None or sid in self.s.sharing.hidden:
            raise APIError(404, "share_not_found")
        try:
            return self.share_payload(row)
        except APIError as exc:
            if exc.status == 404:
                raise APIError(404, "share_not_found") from None
            raise
