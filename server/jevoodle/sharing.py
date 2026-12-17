"""Immutable public shares, source revocation, and anonymous daily aggregates."""

import asyncio
import hashlib
import json
import re
import secrets
import sys
from collections import defaultdict

from .core import METERED, PAID_GUARD, APIError
from .strokes import StrokeCache

KINDS = ("doodle", "game", "teach", "challenge", "beat", "daily", "duel")
EVENTS = (
    "x",
    "facebook",
    "whatsapp",
    "linkedin",
    "copy_link",
    "copy_text",
    "download",
    "native",
    "view",
    "play",
)


def refuse(reason):
    messages = {
        "safety": "Jev would rather keep this one between us.",
        "hidden": "This doodle or taught word was taken down.",
        "accused": "This round cannot be shared.",
        "not_found": "That drawing, game or taught word was not found.",
        "not_owner": "You can only share your own drawings and games.",
    }
    raise APIError(422, "not_shareable", messages[reason], reason=reason)


class ShareCache(StrokeCache):
    """Bound immutable JSON bytes by both memory and row count; decode per response."""

    def __init__(self, limit=64 * 1024 * 1024, max_rows=5000):
        super().__init__(limit)
        self.max_rows = max_rows

    def get(self, key):
        blob = super().get(key)
        return json.loads(blob) if blob is not None else None

    def put(self, key, row):
        super().put(key, json.dumps(row, separators=(",", ":")).encode())
        while len(self.items) > self.max_rows:
            self.drop(next(iter(self.items)))

    def drop(self, key):
        blob = self.items.pop(key, None)
        if blob is not None:
            self.payload_bytes -= sys.getsizeof(key) + sys.getsizeof(blob)
        if not self.items:
            self.items.clear()


class Sharing:
    def __init__(self, service):
        self.s = service
        self.store = service.persistence.store
        self.index, self.requests, self.hidden, self.days = {}, {}, set(), {}
        self.legacy_games = defaultdict(list)
        self.creation_lock, self.flush_lock = asyncio.Lock(), asyncio.Lock()
        self.dirty_counts = {}
        self.cache = ShareCache()
        self.hide_lock = asyncio.Lock()

    def read(self, key):
        try:
            return json.loads(self.store.read(key))
        except FileNotFoundError:
            return None
        except Exception as exc:
            if getattr(exc, "code", None) == 404:
                return None
            raise

    def load(self, drawings):
        saved_created = {}
        for row in drawings:
            if row.get("game_id") and "trail" not in row:
                self.legacy_games[row["game_id"]].append(row["id"])
        for path in self.store.list("share-counts"):
            row = self.read(path)
            saved_created[row["day"]] = row["created"]
            row["created"] = {}
            self.days[row["day"]] = row
        for path in self.store.list("share-hides"):
            self.hidden.add(self.read(path)["share_id"])
        for path in self.store.list("shares"):
            row = self.read(path)
            if row.get("source_teach"):
                self.s.teach.setdefault(row["teach_id"], row["source_teach"])
            self.remember(row)
            if not row["test_game"]:
                counts = self.day(row["day"])["created"]
                counts[row["kind"]] = counts.get(row["kind"], 0) + 1

        for day, row in self.days.items():
            if row["created"] != saved_created.get(day, {}):
                self.dirty_counts[day] = 1

    def remember(self, row):
        self.index[row["share_id"]] = (row["kind"], row["test_game"])
        self.requests[row["request_key"]] = row["share_id"]

    def day(self, day):
        return self.days.setdefault(day, {"day": day, "created": {}, "events": {}})

    @staticmethod
    def game_key(gid):
        return "share-games/" + hashlib.sha256(gid.encode()).hexdigest() + ".json"

    @staticmethod
    def game_summary(game):
        return {
            "id": game.id,
            "client_id": game.client_id,
            "test": game.test,
            "legacy": game.legacy,
            "mode": game.mode,
            "teach_id": game.taught["id"] if game.taught else None,
            "labels": [w["label"] for w in game.deck],
            "rounds": [r.share_summary for r in game.rounds if r.share_summary is not None],
        }

    async def save_game(self, game):
        await asyncio.to_thread(
            self.store.write, self.game_key(game.id), json.dumps(self.game_summary(game))
        )

    async def game(self, gid):
        if gid is None:
            refuse("not_found")
        if gid in self.s.games:
            return self.game_summary(self.s.games[gid])
        summary = await asyncio.to_thread(self.read, self.game_key(gid))
        if summary is not None:
            return summary
        ids = self.legacy_games.get(gid, [])
        if not ids:
            refuse("not_found")
        records = [await self.drawing(did) for did in ids]
        records.sort(key=lambda r: (r.get("round_index", 0), r.get("ts", "")))
        first = records[0]
        return {
            "id": gid,
            "client_id": first["client_id"],
            "test": any(r.get("test", False) for r in records),
            "mode": first["mode"],
            "teach_id": first.get("teach_id"),
            "labels": self.labels(first),
            "rounds": [{"drawing_id": r["id"]} for r in records],
        }

    async def drawing(self, did):
        if did is None:
            refuse("not_found")
        try:
            return await self.s.drawing(did)
        except APIError as exc:
            if exc.status == 404:
                refuse("not_found")
            raise

    def taught(self, tid):
        row = self.s.teach.get(tid)
        if row is None:
            refuse("not_found")
        if row.get("hidden") or row.get("reported"):
            refuse("hidden")
        return row

    @staticmethod
    def owner(row, client):
        if row.get("client_id") != str(client):
            refuse("not_owner")

    def labels(self, record):
        game = self.s.games.get(record.get("game_id"))
        if game:
            _, deck = self.s.round_deck(game, record.get("round_index", 0))
            return [w["label"] for w in deck]
        labels = [w["label"] for w in self.s.data.decks.get(record.get("deck"), [])]
        if record.get("teach_id"):
            labels.append(self.taught(record["teach_id"])["name"])
        return labels

    def allowed(self, record, taught_snapshot=None):
        if record.get("mode") == "daily":
            summary = self.s.competition.rows["games"].get(record.get("game_id"))
            if summary is None or summary["day"] >= self.s.budget.day:
                refuse("not_found")
        if record.get("reported") or record.get("hidden") or record["id"] in self.s.reported:
            refuse("hidden")
        if (
            record.get("naughty")
            or record.get("accused")
            or record.get("voided")
            or record.get("outcome") in ("voided", "naughty")
        ):
            refuse("accused")
        if record.get("teach_id"):
            if record["teach_id"] in self.s.teach:
                self.taught(record["teach_id"])
            elif (
                taught_snapshot is None
                or taught_snapshot.get("hidden")
                or taught_snapshot.get("reported")
            ):
                refuse("hidden")
        if record.get("written_p", 0) >= self.s.data.questions["written"]["threshold"]:
            refuse("accused")

    async def safe(self, record):
        self.allowed(record)
        score = record.get("final_safety_max")
        if score is None:
            taught = None
            deck_id = record.get("deck", "everyday")
            deck = list(self.s.data.decks[deck_id])
            if record.get("teach_id"):
                source = self.taught(record["teach_id"])
                taught = {**source, "pngs": await self.s.work.images(source["examples"])}
                deck.append({"id": source["id"], "label": source["name"]})
            receipts = []
            context = METERED.set(receipts)
            guard = PAID_GUARD.set(
                lambda: self.taught(record["teach_id"]) if record.get("teach_id") else None
            )
            try:
                result = await self.s.call(
                    await self.s.moderation_body(
                        await self.s.strokes(record), deck, deck_id, taught
                    )
                )
                written, safety, _ = self.s.moderation(result.answers)
                record["written_p"] = written
                score = record["final_safety_max"] = max((q["p"] for q in safety), default=0)
            finally:
                METERED.reset(context)
                PAID_GUARD.reset(guard)
                record["share_check_cost_usd"] = record.get("share_check_cost_usd", 0) + sum(
                    c for _, c in receipts
                )
                self.s.persistence.add("drawings", record)
        self.allowed(record)
        if score >= self.s.config.share_safety_max:
            refuse("safety")

    async def round_payload(self, record, trail=None):
        await self.safe(record)
        if "trail" in record:
            trail = record["trail"]
        else:
            trail = trail or []
            summary = await asyncio.to_thread(self.read, self.game_key(record["game_id"]))
            labels = summary["labels"] if summary else self.labels(record)
            if any(label not in labels for label in trail):
                refuse("not_found")
        return {
            "word": record["word"],
            "outcome": record["outcome"],
            "elapsed_ms": record["elapsed_ms"],
            "trail": trail,
            "strokes": await self.s.strokes(record),
        }

    async def build(self, request):
        kind = request.kind
        refs, teach_id, test = [], None, False
        payload = {"kind": kind}
        if kind == "beat" and request.beat_game_id is not None:
            payload, test = self.s.beat.share(request.beat_game_id, request.client_id)
        elif kind == "beat":
            if request.beat is None:
                refuse("not_found")
            payload["beat"] = request.beat.model_dump()
        elif kind == "game":
            summary = await self.game(request.game_id)
            self.owner(summary, request.client_id)
            if summary["mode"] == "daily":
                refuse("not_found")
            test = summary["test"]
            teach_id = summary.get("teach_id")
            if teach_id:
                self.taught(teach_id)
            payload["rounds"] = []
            for row in summary["rounds"]:
                if row.get("drawing_id"):
                    record = await self.drawing(row["drawing_id"])
                    self.owner(record, request.client_id)
                    slot = len(payload["rounds"])
                    payload["rounds"].append(await self.round_payload(record, request.trail))
                    refs.append({"id": record["id"], "slot": slot})
                    test |= record.get("test", False)
                    teach_id = record.get("teach_id") or teach_id
                elif row.get("accused") or row.get("voided"):
                    # Never retain coordinates or guess labels for an accused round.
                    text = {
                        "word": row["word"],
                        "outcome": "voided",
                        "elapsed_ms": row["elapsed_ms"],
                        "trail": [],
                    }
                    if "cost_usd" in row:
                        text["cost_usd"] = row["cost_usd"]
                    payload["rounds"].append(text)
            if not payload["rounds"]:
                refuse("not_found")
        else:
            record = await self.drawing(request.drawing_id)
            self.owner(record, request.client_id)
            test = record.get("test", False)
            if kind in ("teach", "challenge"):
                teach_id = record.get("teach_id")
                if (
                    record.get("mode") != kind
                    or not teach_id
                    or (request.teach_id and request.teach_id != teach_id)
                ):
                    refuse("not_found")
                if kind == "teach" and not request.teach_id:
                    refuse("not_found")
                taught = self.taught(teach_id)
                if kind == "teach":
                    self.owner(taught, request.client_id)
                payload.update(name=taught["name"], examples=taught["examples"], teach_id=teach_id)
            else:
                teach_id = record.get("teach_id")
            drawing = await self.round_payload(record, request.trail)
            if kind == "teach":
                drawing.pop("word")
                payload["test"] = drawing
            else:
                payload.update(drawing)
            refs.append({"id": record["id"], "slot": "test" if kind == "teach" else None})
        return payload, refs, teach_id, test

    async def create(self, request):
        if request.kind in ("daily", "duel"):
            return await self.s.competition.create_share(request)
        key = hashlib.sha256(request.identity_json().encode()).hexdigest()
        async with self.creation_lock:
            existing = self.requests.get(key)
            if existing:
                try:
                    await self.get(existing)
                except APIError as exc:
                    if exc.status == 404:
                        refuse("hidden")
                    raise
                return {"share_id": existing, "kind": request.kind}
            payload, refs, tid, test = await self.build(request)
            sid = secrets.token_urlsafe(8)[:10]
            while sid in self.index:
                sid = secrets.token_urlsafe(8)[:10]
            row = {
                "share_id": sid,
                "request_key": key,
                "kind": request.kind,
                "test_game": test,
                "day": self.s.budget.day,
                "payload": payload,
                "drawings": refs,
                "teach_id": tid,
                # The share can stand alone if it reaches storage before its sources.
                # Current reports/hides and current records always override snapshots.
                "source_records": {ref["id"]: dict(await self.drawing(ref["id"])) for ref in refs},
                "source_teach": dict(self.taught(tid)) if tid else None,
            }
            try:
                await self.visible(row)
            except APIError as exc:
                if exc.status == 404:
                    refuse("hidden")
                raise
            await asyncio.to_thread(self.store.write, f"shares/{sid}.json", json.dumps(row))
            self.remember(row)
            self.cache.put(sid, row)
            if not test:
                await self.count(request.kind, created=True, day=row["day"])
            return {"share_id": sid, "kind": request.kind}

    async def visible(self, row):
        if row["share_id"] in self.hidden:
            raise APIError(404, "share_not_found")
        if row.get("teach_id"):
            taught = self.s.teach.get(row["teach_id"]) or row.get("source_teach")
            if taught is None or taught.get("hidden") or taught.get("reported"):
                raise APIError(404, "share_not_found")
        records = []
        for ref in row["drawings"]:
            try:
                try:
                    record = await self.s.drawing(ref["id"])
                except APIError as exc:
                    record = row.get("source_records", {}).get(ref["id"])
                    if exc.status != 404 or record is None:
                        raise
                self.allowed(record, row.get("source_teach"))
            except APIError as exc:
                if exc.status in (404, 422):
                    raise APIError(404, "share_not_found") from None
                raise
            records.append(record)
        if (
            any(ref["id"] in self.s.reported for ref in row["drawings"])
            or row["share_id"] in self.hidden
        ):
            raise APIError(404, "share_not_found")
        if row.get("teach_id"):
            taught = self.s.teach.get(row["teach_id"]) or row.get("source_teach")
            if taught is None or taught.get("hidden") or taught.get("reported"):
                raise APIError(404, "share_not_found")
        return records

    async def get(self, sid):
        if sid in self.s.competition.rows["shares"]:
            return self.s.competition.get_share(sid)
        if (
            not re.fullmatch(r"[A-Za-z0-9_-]{10}", sid)
            or sid not in self.index
            or sid in self.hidden
        ):
            raise APIError(404, "share_not_found")
        row = self.cache.get(sid)
        if row is None:
            row = await asyncio.to_thread(self.read, f"shares/{sid}.json")
            if row is None or sid in self.hidden:
                raise APIError(404, "share_not_found")
            self.cache.put(sid, row)
        try:
            records = await self.visible(row)
        except APIError:
            self.cache.drop(sid)
            raise
        payload = row["payload"]
        for ref, record in zip(row["drawings"], records):
            target = (
                payload["rounds"][ref["slot"]]
                if isinstance(ref["slot"], int)
                else payload["test"]
                if ref["slot"] == "test"
                else payload
            )
            if (
                "look_cost_usd" in record
                and "fingerprint_cost_usd" in record
                and record.get("fp_status") in ("ready", "failed")
            ):
                target["cost_usd"] = (
                    record["look_cost_usd"]
                    + record["fingerprint_cost_usd"]
                    + record.get("share_check_cost_usd", 0)
                )
        return payload

    async def hide(self, sid):
        async with self.hide_lock:
            if sid not in self.index or sid in self.hidden:
                return False
            self.hidden.add(sid)
            self.cache.drop(sid)
            if sid in self.s.competition.rows["shares"]:
                row = self.s.competition.rows["shares"][sid]
                row["hidden"] = True
                self.s.competition.put("shares", sid, row)
            else:
                await asyncio.to_thread(
                    self.store.write, f"share-hides/{sid}.json", json.dumps({"share_id": sid})
                )
            return True

    async def report(self, sid):
        if sid not in self.index:
            raise APIError(404, "share_not_found")
        await self.hide(sid)
        return {"ok": True}

    async def count(self, kind, event=None, created=False, day=None):
        # No awaits: increments stay atomic on the service's single event loop.
        day = day or self.s.budget.day
        row = self.day(day)
        counts = row["created"] if created else row["events"].setdefault(kind, {})
        key = kind if created else event
        counts[key] = counts.get(key, 0) + 1
        self.dirty_counts[day] = self.dirty_counts.get(day, 0) + 1

    async def flush(self, *, wait=True):
        async with self.flush_lock:
            for day, revision in list(self.dirty_counts.items()):
                snapshot = json.dumps(self.days[day])
                await asyncio.to_thread(self.store.write, f"share-counts/{day}.json", snapshot)
                # Events arriving during the write must remain dirty for the next flush.
                if self.dirty_counts.get(day) == revision:
                    del self.dirty_counts[day]
        if wait:
            return await self.store.drain()

    async def event(self, sid, event):
        if sid not in self.index or sid in self.hidden:
            raise APIError(404, "share_not_found")
        kind, test = self.index[sid]
        if not test:
            await self.count(kind, event)

    def stats(self):
        def aggregate(rows):
            result = {
                "created": {k: 0 for k in KINDS},
                "events": {k: {e: 0 for e in EVENTS} for k in KINDS},
            }
            for row in rows:
                for kind, count in row["created"].items():
                    result["created"][kind] += count
                for kind, events in row["events"].items():
                    for event, count in events.items():
                        result["events"][kind][event] += count
            return result

        return {
            "today": aggregate([self.day(self.s.budget.day)]),
            "total": aggregate(self.days.values()),
        }
