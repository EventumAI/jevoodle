"""One coalescing, journaled writer for every object-store write path."""

import asyncio
import base64
import hashlib
import json
import logging
import random
import threading
import time
import uuid
from pathlib import Path

log = logging.getLogger(__name__)


class WriteBehindStore:
    def __init__(self, backend, journal=None, clock=time.time):
        self.backend, self.clock = backend, clock
        root = getattr(backend, "root", None)
        identity = getattr(getattr(backend, "bucket", None), "name", "objects")
        identity += "/" + getattr(backend, "prefix", "").strip("/")
        self.journal = Path(
            journal or (root / ".outbox" if root else Path(".data/outbox") / identity)
        )
        self.journal.mkdir(parents=True, exist_ok=True)
        self.pending, self.receipts = {}, {}
        self.lock = threading.RLock()
        self.pump_lock = asyncio.Lock()
        self.task = None
        self.retries = 0
        for path in self.journal.glob("*.receipt"):
            row = json.loads(path.read_text())
            self.receipts[row["key"]] = row
        for path in self.journal.glob("*.json"):
            row = json.loads(path.read_text())
            row["data"] = base64.b64decode(row["data"])
            row["journaled"] = True
            if self.receipts.get(row["key"], {}).get("digest") != row["digest"]:
                self.pending[row["key"]] = row
            else:
                path.unlink(missing_ok=True)

    def path(self, key, suffix=".json"):
        return self.journal / (hashlib.sha256(key.encode()).hexdigest() + suffix)

    @staticmethod
    def atomic(path, text):
        temp = path.with_suffix(path.suffix + ".tmp")
        temp.write_text(text)
        temp.replace(path)

    def journal_row(self, row):
        try:
            value = {k: v for k, v in row.items() if k != "journaled"}
            value["data"] = base64.b64encode(row["data"]).decode()
            self.atomic(self.path(row["key"]), json.dumps(value, separators=(",", ":")))
            row["journaled"] = True
        except OSError as exc:
            # A simultaneous local-disk failure retains the in-memory copy.
            row["journaled"] = False
            log.error("outbox_journal_retry type=%s", type(exc).__name__)

    def submit(self, key, data, binary):
        digest = hashlib.sha256(data).hexdigest()
        with self.lock:
            old = self.pending.get(key)
            receipt = self.receipts.get(key, {})
            if (old and old["digest"] == digest) or (not old and receipt.get("digest") == digest):
                return
            row = {
                "key": key,
                "data": data,
                "binary": binary,
                "digest": digest,
                "revision": uuid.uuid4().hex,
                "attempts": 0,
                "retry_at": old.get("retry_at", 0) if old else receipt.get("retry_at", 0),
            }
            self.pending[key] = row
            self.journal_row(row)

    def write(self, key, text):
        self.submit(key, text.encode(), False)

    def write_bytes(self, key, data):
        self.submit(key, bytes(data), True)

    def read_bytes(self, key):
        with self.lock:
            row = self.pending.get(key)
            if row:
                return row["data"]
        return self.backend.read_bytes(key)

    def read(self, key):
        with self.lock:
            row = self.pending.get(key)
            if row:
                return row["data"].decode()
        return self.backend.read(key)

    def iter_lines(self, key):
        with self.lock:
            row = self.pending.get(key)
            text = row["data"].decode() if row else None
        if text is not None:
            yield from text.splitlines()
        else:
            yield from self.backend.iter_lines(key)

    def list(self, prefix):
        paths = set(self.backend.list(prefix))
        with self.lock:
            paths.update(k for k in self.pending if k.startswith(prefix.rstrip("/") + "/"))
        return sorted(paths)

    async def deliver(self, row):
        key = row["key"]
        error = None
        try:
            function = self.backend.write_bytes if row["binary"] else self.backend.write
            value = row["data"] if row["binary"] else row["data"].decode()
            await asyncio.to_thread(function, key, value)
        except Exception as exc:
            error = exc
            self.retries += 1
            log.warning("object_write_retry type=%s", type(exc).__name__)
        with self.lock:
            current = self.pending.get(key)
            prior = self.receipts.get(key, {})
            receipt = {"key": key, "finished_at": self.clock(), "digest": prior.get("digest")}
            if error is None:
                receipt["digest"] = row["digest"]
                if current and current["revision"] == row["revision"]:
                    del self.pending[key]
                    try:
                        self.path(key).unlink(missing_ok=True)
                    except OSError:
                        log.error("outbox_cleanup_retry")
            elif current:
                current["attempts"] = row["attempts"] + 1
                delay = min(60, 2 ** min(current["attempts"] - 1, 6))
                current["retry_at"] = self.clock() + delay * random.uniform(1, 1.2)
                receipt["retry_at"] = current["retry_at"]
                self.journal_row(current)
            self.receipts[key] = receipt
            try:
                self.atomic(self.path(key, ".receipt"), json.dumps(receipt))
            except OSError as exc:
                log.error("outbox_receipt_retry type=%s", type(exc).__name__)

    async def pump(self, *, shutdown=False):
        async with self.pump_lock:
            with self.lock:
                now = self.clock()
                # Only short-lived delivery receipts are needed for restart cooldowns.
                for key, receipt in list(self.receipts.items()):
                    if key not in self.pending and now - receipt["finished_at"] > 10:
                        try:
                            self.path(key, ".receipt").unlink(missing_ok=True)
                            del self.receipts[key]
                        except OSError:
                            pass
                ready = []
                for key, row in self.pending.items():
                    if not row.get("journaled"):
                        self.journal_row(row)
                    # Never publish metadata before its immutable stroke object.
                    # Shares carry their own public strokes and need no such barrier.
                    if key.startswith("drawing-meta/"):
                        try:
                            dependency = json.loads(row["data"]).get("stroke_ref")
                        except (ValueError, AttributeError):
                            dependency = None
                        if dependency in self.pending:
                            continue
                    spacing = (
                        0
                        if shutdown and key.startswith("spend/")
                        else 5
                        if key.startswith("spend/")
                        else 1
                    )
                    last = self.receipts.get(key, {}).get("finished_at", -float("inf"))
                    if now >= max(last + spacing, row["retry_at"]):
                        ready.append(dict(row))
            # Bounded I/O concurrency; only one attempt for a given name is in flight.
            ready.sort(key=lambda row: not row["key"].startswith("spend/"))
            await asyncio.gather(*(self.deliver(row) for row in ready[:8]))

    async def run(self):
        while True:
            await self.pump()
            await asyncio.sleep(0.1)

    def start(self):
        if self.task is None:
            self.task = asyncio.create_task(self.run())

    async def drain(self, timeout=8, *, shutdown=False):
        deadline = time.monotonic() + timeout
        while self.pending:
            await self.pump(shutdown=shutdown)
            if not self.pending or time.monotonic() >= deadline:
                break
            await asyncio.sleep(0.05)
        return not self.pending

    async def close(self):
        if self.task:
            # Do not cancel an in-flight to_thread upload and race a shutdown write.
            async with self.pump_lock:
                self.task.cancel()
            await asyncio.gather(self.task, return_exceptions=True)
            self.task = None
        return await self.drain(shutdown=True)
