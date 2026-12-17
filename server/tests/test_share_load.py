import asyncio
import json
import threading
import uuid

import pytest
from test_sharing import BEAT, saved, share, teach

from jevoodle.core import APIError
from jevoodle.sharing import ShareCache


async def test_500_events_do_no_storage_io_or_drawing_lookups_until_flush(env):
    c, s = env
    # Isolate the explicit flush from the background timer and ordinary rate-limit tests.
    s.tasks[1].cancel()
    await asyncio.gather(s.tasks[1], return_exceptions=True)
    owner, _, did = await saved(c, s)
    sid = await share(c, owner, drawing_id=did)
    assert not s.persistence.store.list("share-counts")
    s.rate.buckets.clear()
    s.rate.burst = 1000
    s.rate.clock = lambda: 0
    reads, writes = [], []
    store = s.persistence.store
    original_read, original_write, original_drawing = store.read, store.write, s.drawing

    def read(key):
        reads.append(key)
        return original_read(key)

    def write(key, value):
        writes.append(key)
        return original_write(key, value)

    async def drawing(_):
        pytest.fail("Events must not look up a drawing")

    store.read, store.write, s.drawing = read, write, drawing
    try:
        results = await asyncio.gather(
            *(c.post(f"/v1/share/{sid}/event", json={"event": "view"}) for _ in range(500))
        )
        assert all(r.status_code == 204 and r.content == b"" for r in results)
        assert reads == writes == []
        assert s.sharing.stats()["today"]["created"]["doodle"] == 1
        assert s.sharing.stats()["today"]["events"]["doodle"]["view"] == 500
        await s.sharing.flush()
        assert reads == [] and writes == [f"share-counts/{s.budget.day}.json"]
        row = json.loads(original_read(writes[0]))
        assert row == {
            "day": s.budget.day,
            "created": {"doodle": 1},
            "events": {"doodle": {"view": 500}},
        }
        await s.sharing.flush()
        assert len(writes) == 1
    finally:
        store.read, store.write, s.drawing = original_read, original_write, original_drawing


@pytest.mark.parametrize("hidden_source", ["share", "drawing", "teach"])
async def test_cache_hit_rechecks_visibility_and_drops_hidden_rows(env, hidden_source):
    c, s = env
    owner = str(uuid.uuid4())
    tid = await teach(c, owner) if hidden_source == "teach" else None
    _, _, did = await saved(c, s, client_id=owner, mode="teach" if tid else "classic", teach_id=tid)
    sid = await share(c, owner, "teach" if tid else "doodle", drawing_id=did, teach_id=tid)
    s.sharing.cache.clear()
    reads = []
    original = s.persistence.store.read

    def read(key):
        reads.append(key)
        return original(key)

    s.persistence.store.read = read
    first = await c.get(f"/v1/share/{sid}")
    assert first.status_code == 200
    assert sid in s.sharing.cache.items
    assert (await c.get(f"/v1/share/{sid}")).json() == first.json()
    assert reads == [f"shares/{sid}.json"]
    if hidden_source == "share":
        assert (await c.post(f"/v1/share/{sid}/report")).status_code == 200
        assert sid not in s.sharing.cache.items
        assert (await c.post(f"/v1/share/{sid}/event", json={"event": "view"})).status_code == 404
    elif hidden_source == "drawing":
        await s.hide_drawing(did)
    else:
        await s.hide([], [tid])
    response = await c.get(f"/v1/share/{sid}")
    assert response.status_code == 404 and response.json()["error"] == "share_not_found"
    assert sid not in s.sharing.cache.items
    assert reads == [f"shares/{sid}.json"]


def test_share_cache_limits_bytes_and_rows_and_uses_lru():
    assert ShareCache().max_rows == 5000 and ShareCache().limit == 64 * 1024 * 1024
    cache = ShareCache(limit=2000, max_rows=2)
    for key in ("a", "b"):
        cache.put(key, {"value": key})
    assert cache.get("a") == {"value": "a"}
    cache.put("c", {"value": "c"})
    assert cache.get("b") is None and set(cache.items) == {"a", "c"}
    # Callers cannot mutate the cached immutable row, including adding dynamic costs.
    cache.get("a")["value"] = "changed"
    assert cache.get("a") == {"value": "a"}
    cache = ShareCache(limit=1000, max_rows=5000)
    for i in range(30):
        cache.put(str(i), {"value": "x" * 150})
        assert cache.bytes <= 1000
    assert len(cache.items) < 30 and cache.get("29") is not None
    cache.put("oversized", {"value": "x" * 1000})
    assert cache.get("oversized") is None
    for key in list(cache.items):
        cache.drop(key)
    assert cache.bytes == 0


async def test_events_during_flush_remain_dirty_and_write_failure_retries(env):
    c, s = env
    sid = await share(c, str(uuid.uuid4()), "beat", beat=BEAT)
    await s.sharing.event(sid, "view")
    entered, release = threading.Event(), threading.Event()
    original = s.persistence.store.write

    def blocked_write(key, value):
        entered.set()
        assert release.wait(5)
        original(key, value)

    s.persistence.store.write = blocked_write
    task = asyncio.create_task(s.sharing.flush())
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        # Must finish while the disk write is still blocked.
        await asyncio.wait_for(s.sharing.event(sid, "view"), 1)
        assert s.sharing.stats()["today"]["events"]["beat"]["view"] == 2
    finally:
        release.set()
        await task
        s.persistence.store.write = original
    path = f"share-counts/{s.budget.day}.json"
    assert json.loads(s.persistence.store.read(path))["events"]["beat"]["view"] == 1
    assert s.budget.day in s.sharing.dirty_counts

    def fail(*_):
        raise OSError("simulated count flush failure")

    s.persistence.store.write = fail
    try:
        with pytest.raises(OSError):
            await s.sharing.flush()
        assert s.budget.day in s.sharing.dirty_counts
    finally:
        s.persistence.store.write = original
    await s.sharing.flush()
    assert json.loads(s.persistence.store.read(path))["events"]["beat"]["view"] == 2
    assert not s.sharing.dirty_counts


async def test_shutdown_flushes_counts_and_periodic_flushes_every_30_seconds(env, monkeypatch):
    c, s = env
    s.tasks[1].cancel()
    await asyncio.gather(s.tasks[1], return_exceptions=True)
    sid = await share(c, str(uuid.uuid4()), "beat", beat=BEAT)
    await s.sharing.event(sid, "view")
    assert not s.persistence.store.list("share-counts")
    await s.persistence.store.close()
    tick = 0
    original_flush = s.sharing.flush
    flushed = []

    async def sleep(seconds):
        nonlocal tick
        assert seconds == 1
        tick += 1
        if tick == 31:
            raise asyncio.CancelledError()

    async def flush(**kwargs):
        flushed.append(tick)
        await original_flush(wait=False)

    with monkeypatch.context() as patch:
        patch.setattr(asyncio, "sleep", sleep)
        patch.setattr(s.sharing, "flush", flush)
        with pytest.raises(asyncio.CancelledError):
            await s.periodic()
    assert flushed == [30]
    await s.sharing.event(sid, "view")
    path = f"share-counts/{s.budget.day}.json"
    assert json.loads(s.persistence.store.read(path))["events"]["beat"]["view"] == 1
    await s.close()
    assert json.loads(s.persistence.store.read(path))["events"]["beat"]["view"] == 2


async def test_inflight_cache_miss_cannot_repopulate_hidden_share(env):
    c, s = env
    sid = await share(c, str(uuid.uuid4()), "beat", beat=BEAT)
    s.sharing.cache.clear()
    entered, release = threading.Event(), threading.Event()
    original = s.sharing.read

    def read(key):
        row = original(key)
        entered.set()
        assert release.wait(5)
        return row

    s.sharing.read = read
    task = asyncio.create_task(s.sharing.get(sid))
    try:
        assert await asyncio.to_thread(entered.wait, 5)
        await s.sharing.hide(sid)
    finally:
        release.set()
    with pytest.raises(APIError) as error:
        await task
    assert error.value.status == 404 and sid not in s.sharing.cache.items
