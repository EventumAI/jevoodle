import asyncio
import hashlib
import json
import logging
import os
import time
import uuid
from pathlib import Path

from .strokes import pack
from .writebehind import WriteBehindStore

log = logging.getLogger(__name__)


class LocalStore:
    def __init__(self, root):
        self.root = Path(root)
        self.root.mkdir(parents=True, exist_ok=True)

    def list(self, prefix):
        return sorted(
            str(p.relative_to(self.root))
            for p in (self.root / prefix).rglob("*")
            if p.is_file() and not p.name.endswith(".tmp")
        )

    def read(self, key):
        return (self.root / key).read_text()

    def iter_lines(self, key):
        with (self.root / key).open() as stream:
            yield from stream

    def read_bytes(self, key):
        return (self.root / key).read_bytes()

    def write_bytes(self, key, data):
        path = self.root / key
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(path.suffix + ".tmp")
        temp.write_bytes(data)
        os.replace(temp, path)

    def write(self, key, text):
        path = self.root / key
        path.parent.mkdir(parents=True, exist_ok=True)
        temp = path.with_suffix(path.suffix + ".tmp")
        temp.write_text(text)
        os.replace(temp, path)


class GCSStore:
    def __init__(self, bucket):
        from google.cloud import storage

        self.client = storage.Client()
        name, _, prefix = bucket.partition("/")
        self.prefix = prefix.strip("/") + "/" if prefix else ""
        self.bucket = self.client.bucket(name)

    def list(self, prefix):
        return sorted(
            blob.name.removeprefix(self.prefix)
            for blob in self.client.list_blobs(self.bucket, prefix=self.prefix + prefix + "/")
        )

    def read(self, key):
        return self.bucket.blob(self.prefix + key).download_as_text()

    def iter_lines(self, key):
        with self.bucket.blob(self.prefix + key).open("rt") as stream:
            yield from stream

    def read_bytes(self, key):
        return self.bucket.blob(self.prefix + key).download_as_bytes()

    def write_bytes(self, key, data):
        self.bucket.blob(self.prefix + key).upload_from_string(
            data, content_type="application/octet-stream", retry=None, timeout=5
        )

    def write(self, key, text):
        self.bucket.blob(self.prefix + key).upload_from_string(
            text, content_type="application/json", retry=None, timeout=5
        )


def make_store(uri):
    if uri.startswith("local:"):
        return LocalStore(uri[6:])
    if uri.startswith("gcs://"):
        return GCSStore(uri[6:])
    raise ValueError("JEVOODLE_STORE must be local:<dir> or gcs://<bucket>")


class Persistence:
    def __init__(self, store, budget):
        self.store = store if isinstance(store, WriteBehindStore) else WriteBehindStore(store)
        self.budget = budget
        self.buffers = {"drawings": {}, "reports": [], "teach": []}
        self.blobs = {}
        self.boot, self.seq = uuid.uuid4().hex, 0
        self.lock = asyncio.Lock()
        self.saved_spend = {}

    @staticmethod
    def drawing_key(did):
        return "drawing-meta/" + hashlib.sha256(did.encode()).hexdigest() + ".json"

    @staticmethod
    def stroke_key(blob):
        return "strokes/" + hashlib.sha256(blob).hexdigest() + ".bin"

    async def save_strokes(self, record, blob):
        record["stroke_ref"] = self.stroke_key(blob)
        await asyncio.to_thread(self.store.write_bytes, record["stroke_ref"], blob)

    def read_drawing(self, did):
        if did in self.buffers["drawings"]:
            return dict(self.buffers["drawings"][did])
        try:
            record = json.loads(self.store.read(self.drawing_key(did)))
        except FileNotFoundError:
            return None
        except Exception as exc:
            if getattr(exc, "code", None) == 404:
                return None
            raise
        record.pop("network_hash", None)
        return record

    def add(self, kind, record):
        record = {k: v for k, v in record.items() if k != "network_hash"}
        if kind == "drawings" and "strokes" in record:
            blob = pack(record.pop("strokes"))
            record["stroke_ref"] = self.stroke_key(blob)
            self.store.write_bytes(record["stroke_ref"], blob)
        snapshot = json.loads(json.dumps({**record, "_revision_ns": time.time_ns()}))
        if kind == "drawings":
            self.buffers[kind][record["id"]] = snapshot
            key = self.drawing_key(record["id"])
        else:
            self.buffers[kind].append(snapshot)
            identity = str(record.get("id") or record.get("drawing_id") or uuid.uuid4())
            key = f"{kind}/" + hashlib.sha256(identity.encode()).hexdigest() + ".jsonl"
        # Journal immediately, including pending fingerprints and revocations.
        self.store.write(key, json.dumps(snapshot, separators=(",", ":")) + "\n")

    def load(self):
        result = {}
        latest = {}
        for path in self.store.list("drawing-meta"):
            record = json.loads(self.store.read(path))
            record.pop("network_hash", None)
            latest[record["id"]] = record
        migrated = set()
        for kind in self.buffers:
            rows = []
            for path in self.store.list(kind):
                lines = (
                    self.store.iter_lines(path)
                    if hasattr(self.store, "iter_lines")
                    else self.store.read(path).splitlines()
                )
                for line in lines:
                    if not line.strip():
                        continue
                    record = json.loads(line)
                    record.pop("network_hash", None)
                    if kind != "drawings":
                        rows.append(record)
                        continue
                    prior = latest.get(record["id"])
                    if prior and prior.get("_revision_ns", 0) >= record.get("_revision_ns", 0):
                        continue
                    if "strokes" in record:
                        blob = pack(record.pop("strokes"))
                        record["stroke_ref"] = self.stroke_key(blob)
                        if not prior or prior.get("stroke_ref") != record["stroke_ref"]:
                            self.store.write_bytes(record["stroke_ref"], blob)
                    latest[record["id"]] = record
                    migrated.add(record["id"])
            result[kind] = sorted(rows, key=lambda r: r.get("_revision_ns", 0))
        for did in migrated:
            self.store.write(self.drawing_key(did), json.dumps(latest[did]))
        result["drawings"] = list(latest.values())
        for path in self.store.list("spend"):
            snapshot = json.loads(self.store.read(path))
            self.budget.spend[snapshot["day"]] = snapshot["cost_usd"]
            self.saved_spend[snapshot["day"]] = snapshot["cost_usd"]
        return result

    async def flush(self, records=True, *, wait=True):
        async with self.lock:
            if records:
                for kind in self.buffers:
                    self.buffers[kind].clear()
            # Write all known days to preserve calls crossing midnight before a flush.
            for day, cost in list(self.budget.spend.items()):
                if self.saved_spend.get(day) == cost:
                    continue
                await asyncio.to_thread(
                    self.store.write,
                    f"spend/{day}.json",
                    json.dumps({"day": day, "cost_usd": cost}),
                )
                self.saved_spend[day] = cost
        if wait:
            return await self.store.drain()
