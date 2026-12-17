import asyncio
import json
import sys
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

import httpx
import pytest
from conftest import FakeJev, end, game, look, strokes

from jevoodle.config import PRICE, Config
from jevoodle.core import (
    NETWORK,
    APIError,
    Budget,
    RateLimiter,
    ReportLimiter,
    network_hash,
    normalize_address,
)
from jevoodle.jev import Jev
from jevoodle.service import DrawingRecords, Service
from jevoodle.storage import LocalStore, Persistence
from jevoodle.strokes import StrokeCache, pack, unpack
from jevoodle.twins import TwinIndex


@pytest.mark.parametrize(
    "first,same,other",
    [
        ("2001:db8:abcd:1::1", "2001:0db8:abcd:0001:ffff::2", "2001:db8:abcd:2::1"),
        ("192.0.2.1", "::ffff:192.0.2.1", "192.0.2.2"),
    ],
)
def test_all_three_limiters_share_normalization(first, same, other):
    assert normalize_address(first) == normalize_address(same)
    assert network_hash(first) != network_hash(other)
    rate, reports, budget = RateLimiter(clock=lambda: 0), ReportLimiter(), Budget(10)
    assert all(rate.allow(first) for _ in range(48))
    assert not rate.allow(same) and rate.allow(other)
    assert all(reports.allow(first) for _ in range(10))
    assert not reports.allow(same) and reports.allow(other)
    token = NETWORK.set(network_hash(first))
    try:
        budget.meter(1 / PRICE)
        NETWORK.set(network_hash(same))
        assert budget.network_resting
        NETWORK.set(network_hash(other))
        assert not budget.network_resting
    finally:
        NETWORK.reset(token)


@pytest.mark.parametrize("day,offset", [("2026-03-08", "-05:00"), ("2026-11-01", "-06:00")])
def test_effective_reset_handles_chicago_dst(day, offset):
    now = datetime.fromisoformat(day + "T00:30:00").replace(tzinfo=ZoneInfo("America/Chicago"))
    b = Budget(1, clock=lambda: now.timestamp())
    b.meter(1 / PRICE)
    assert b.public()["budget_scope"] == "global"
    assert b.public()["resets_at"].endswith("T00:00:00" + offset)
    b.stopped = True
    assert b.public()["budget_scope"] == "provider"
    assert "resets_at" not in b.public()


async def test_effective_state_last_admitted_look_status_game_and_provider(env):
    c, s = env
    c.headers["X-Forwarded-For"] = "2001:db8:1::1"
    s.budget.ip_cap = 1000 * PRICE
    g = await game(c)
    last = (await c.post("/v1/look", json=look(g))).json()
    status = (await c.get("/v1/status")).json()
    blocked = await c.post(
        "/v1/game",
        json={"client_id": str(uuid.uuid4()), "mode": "classic", "deck": "everyday", "icl": False},
    )
    assert blocked.status_code == 429
    for r in (last, status, blocked.json()):
        assert r["budget_state"] == "resting" and r["budget_scope"] == "network"
        assert r["message"] == status["message"] and r["resets_at"] == status["resets_at"]
    c.headers["X-Forwarded-For"] = "2001:db8:2::1"
    assert (await c.get("/v1/status")).json()["budget_state"] == "ok"
    s.budget.spend[s.budget.day] = s.budget.cap
    assert (await c.get("/v1/status")).json()["budget_scope"] == "global"
    s.budget.stopped = True
    provider = (await c.post("/v1/look", json=look(g, seq=2))).json()
    assert provider["budget_scope"] == "provider" and "resets_at" not in provider


@pytest.mark.parametrize("parallel", [False, True])
async def test_game_receipts_include_parse_failure_and_parallel_sibling(env, parallel):
    c, s = env

    async def handle(request):
        body = json.loads(request.content)
        # Words has moderation questions; examples only has the Choice.
        valid = len(body["questions"]) == 1
        return httpx.Response(
            200, json={"usage": {"input_tokens": 1000}, "answers": {} if valid else []}
        )

    s.jev = Jev(s.config, s.budget, httpx.MockTransport(handle))
    g = await game(c)
    response = await c.post("/v1/look", json=look(g, icl=parallel))
    assert response.status_code == 502
    expected = 1000 * PRICE * (2 if parallel else 1)
    assert s.games[g["game_id"]].cost == pytest.approx(expected)
    assert s.budget.spend[s.budget.day] == pytest.approx(expected)
    assert sum(s.budget.network_spend[s.budget.day].values()) == pytest.approx(expected)


async def test_hide_teach_blocks_existing_games_and_survives_restart(env):
    c, s = env
    tid = (
        await c.post(
            "/v1/teach",
            json={"name": "blip", "client_id": str(uuid.uuid4()), "examples": [strokes()] * 3},
        )
    ).json()["teach_id"]
    games = [await game(c, mode=mode, teach_id=tid) for mode in ("teach", "challenge")]
    calls = len(s.jev.calls)
    payload = {"teach_ids": [tid, tid, "missing"]}
    assert (await c.post("/v1/admin/hide", json=payload)).status_code == 401
    auth = {"Authorization": "Bearer test-admin"}
    assert (
        await c.post("/v1/admin/hide", json={"teach_ids": [tid] * 501}, headers=auth)
    ).status_code == 422
    assert (await c.post("/v1/admin/hide", json=payload, headers=auth)).json() == {"changed": 1}
    assert (await c.post("/v1/admin/hide", json=payload, headers=auth)).json() == {"changed": 0}
    assert (await c.get("/v1/teach/" + tid)).status_code == 404
    for g in games:
        for path, body in [("look", look(g)), ("round/end", end(g))]:
            assert (await c.post("/v1/" + path, json=body)).status_code == 404
        assert (
            await c.post(
                "/v1/game",
                json={
                    "mode": s.games[g["game_id"]].mode,
                    "deck": "everyday",
                    "icl": False,
                    "teach_id": tid,
                    "client_id": str(uuid.uuid4()),
                },
            )
        ).status_code == 404
    assert len(s.jev.calls) == calls
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        with pytest.raises(APIError) as exc:
            restarted.active_teach(tid)
        assert exc.value.status == 404 and restarted.teach[tid]["hidden"]
    finally:
        await restarted.close()


async def test_withdrawal_rechecked_after_jev_slot_wait(env):
    c, s = env
    tid = "taught"
    s.teach[tid] = {"id": tid, "name": "blip", "examples": [strokes()] * 3}
    g = await game(c, mode="challenge", teach_id=tid)
    calls = []

    async def handle(request):
        calls.append(True)
        return httpx.Response(200, json={"answers": {}, "usage": {"input_tokens": 1000}})

    s.jev = Jev(
        Config(daily_seed="offline-daily-seed", max_inflight=1),
        s.budget,
        httpx.MockTransport(handle),
    )
    await s.jev.limit.acquire()
    task = asyncio.create_task(s.call({"questions": {}}, s.games[g["game_id"]]))
    await asyncio.sleep(0.01)
    await s.hide([], [tid])
    s.jev.limit.release()
    with pytest.raises(APIError) as exc:
        await task
    assert exc.value.status == 404 and not calls


@pytest.mark.parametrize("size", [8, 1000, 1001, 4000])
def test_packing_preserves_normal_drawings_and_uniformly_samples_large_ones(size):
    original = [
        {
            "x": [i / 4 for i in range(size)],
            "y": [i % 1000 for i in range(size)],
            "t": list(range(size)),
        }
    ]
    result = unpack(pack(original))
    if size <= 1000:
        assert result == original
    else:
        assert result[0]["t"] == [i * (size - 1) // 999 for i in range(1000)]
    assert sum(len(s["x"]) for s in result) == min(size, 1000)
    assert unpack(pack(strokes() * 3)) == strokes() * 3
    with_empty = strokes() + [{"x": [], "y": [], "t": []}]
    assert unpack(pack(with_empty)) == with_empty
    assert unpack(pack(original, downsample=False)) == original


def test_cache_is_bounded_and_index_evicts_at_runtime():
    cache = StrokeCache(1000)
    blob = pack(strokes())
    for i in range(100):
        cache.put(str(i), blob)
        assert cache.bytes <= 1000
        actual = (
            sum(sys.getsizeof(k) + sys.getsizeof(v) for k, v in cache.items.items())
            + sys.getsizeof(cache.items)
            - sys.getsizeof(type(cache.items)())
        )
        assert actual == cache.bytes
    assert len(cache.items) < 100 and cache.get("99") == blob and cache.get("0") is None
    cache.put("large", b"x" * 1001)
    assert cache.get("large") is None
    records = DrawingRecords(limit=2)
    for i in range(3):
        records[str(i)] = {"id": str(i)}
    assert list(records) == ["1", "2"]
    from test_core import record

    index = TwinIndex({"version": "v1", "questions": [1, 2]}, max_candidates=2)
    for i in range(5):
        index.add(record(i, [200, 20]))
    assert len(index) == len(index.records) == len(index.vectors) == 2
    assert set(index.positions) == {"3", "4"}
    assert all("strokes" not in row for row in index.records)


async def test_saved_maximum_drawing_cache_miss_and_metadata_only_updates(env):
    c, s = env
    raw = [
        {
            "x": [i % 1000 for i in range(4000)],
            "y": [i % 900 for i in range(4000)],
            "t": list(range(4000)),
        }
    ]
    writes = []
    original = s.persistence.store.write_bytes

    def track(key, blob):
        writes.append(key)
        original(key, blob)

    s.persistence.store.write_bytes = track
    g = await game(c)
    result = (await c.post("/v1/round/end", json=end(g, drawing=raw))).json()
    did = result["drawing_id"]
    await s.queue.join()
    await s.persistence.flush()
    assert len(writes) == 1
    record = s.drawings[did]
    assert "strokes" not in record and record["fp_status"] == "ready"
    persisted = json.loads(s.persistence.store.read(s.persistence.drawing_key(did)))
    assert "strokes" not in persisted and "network_hash" not in persisted
    s.stroke_cache.clear()
    assert sum(len(stroke["x"]) for stroke in await s.strokes(record)) == 1000
    # Force a real stored player candidate and metadata eviction of the query.
    candidate = {
        **record,
        "id": "candidate",
        "client_id": "other",
        "game_id": "other",
        "eligible": True,
    }
    s.persistence.add("drawings", candidate)
    await s.persistence.flush()
    s.index = TwinIndex(s.data.questions["fingerprint"])
    s.index.add(candidate)
    s.drawings.pop(did)
    s.stroke_cache.clear()
    reads = []
    original_read = s.persistence.store.read_bytes

    def read(key):
        reads.append(key)
        return original_read(key)

    s.persistence.store.read_bytes = read
    twin = await s.twin(did)
    assert twin["status"] == "ready" and twin["twin"]["drawing_id"] == "candidate"
    assert len(reads) == 1 and len(twin["twin"]["strokes"][0]["x"]) == 1000
    assert await s.hide_drawing(did)
    await s.persistence.flush()
    assert (await s.twin(did))["status"] == "none"


async def test_stream_legacy_revisions_and_hidden_records(tmp_path):
    store = LocalStore(tmp_path)
    base = {"id": "legacy", "strokes": strokes(), "network_hash": "retired", "reported": False}
    store.write(
        "drawings/old.jsonl",
        "".join(
            json.dumps({**base, "_revision_ns": n, "reported": n == 3}) + "\n" for n in (1, 3, 2)
        ),
    )
    original_read = store.read

    def read(key):
        assert key != "drawings/old.jsonl", "Legacy rows must be streamed"
        return original_read(key)

    store.read = read
    p = Persistence(store, Budget(10))
    rows = p.load()["drawings"]
    assert len(rows) == 1 and rows[0]["reported"] and rows[0]["_revision_ns"] == 3
    assert "network_hash" not in rows[0] and "strokes" not in rows[0]
    assert unpack(p.store.read_bytes(rows[0]["stroke_ref"])) == strokes()
    await p.store.drain()
    assert unpack(store.read_bytes(rows[0]["stroke_ref"])) == strokes()
    assert p.load()["drawings"] == rows


async def test_seed_lookup_after_metadata_eviction(env):
    _, s = env
    did = s.data.seeds[0]["id"]
    s.drawings.pop(did)
    s.stroke_cache.clear()
    assert (await s.twin(did))["status"] == "ready"
    assert await s.hide_drawing(did)
    assert (await s.twin(did))["status"] == "none"


def test_cache_and_rate_configuration(monkeypatch):
    monkeypatch.setenv("TYPESAFE_API_KEY", "fake")
    monkeypatch.setenv("JEVOODLE_TOKEN_SECRET", "fake")
    monkeypatch.setenv("ADMIN_TOKEN", "fake")
    monkeypatch.setenv("RATE_PER_SECOND", "30")
    monkeypatch.setenv("RATE_BURST", "60")
    monkeypatch.setenv("STROKE_CACHE_MB", "0")
    config = Config.from_env()
    assert (config.rate_per_second, config.rate_burst, config.stroke_cache_mb) == (30, 60, 0)
    for name in ("RATE_PER_SECOND", "STROKE_CACHE_MB"):
        monkeypatch.setenv(name, "nan")
        with pytest.raises(RuntimeError):
            Config.from_env()
        monkeypatch.setenv(name, "24")


def test_gcs_binary_and_streaming_interface(monkeypatch):
    from unittest.mock import MagicMock

    from google.cloud import storage

    from jevoodle.storage import GCSStore

    client = MagicMock()
    monkeypatch.setattr(storage, "Client", lambda: client)
    store = GCSStore("test-only")
    blob = client.bucket.return_value.blob.return_value
    blob.download_as_bytes.return_value = b"packed"
    assert store.read_bytes("strokes/object.bin") == b"packed"
    store.write_bytes("strokes/object.bin", b"packed")
    blob.upload_from_string.assert_called_once_with(
        b"packed", content_type="application/octet-stream", retry=None, timeout=5
    )
    blob.open.return_value.__enter__.return_value = iter(["first\n", "second\n"])
    assert list(store.iter_lines("drawings/old.jsonl")) == ["first\n", "second\n"]
    blob.open.assert_called_once_with("rt")


async def test_restart_keeps_pool_metadata_when_owner_metadata_is_evicted(tmp_path):
    from jevoodle.data import Data

    data = Data()
    seed = data.seeds[0]
    data.seeds = []
    service = Service(
        Config(daily_seed="offline-daily-seed", store="local:" + str(tmp_path)),
        data=data,
        jev_factory=FakeJev,
    )
    for i in range(4):
        row = {
            **seed,
            "id": str(i),
            "ts": str(i),
            "client_id": str(i),
            "game_id": str(i),
            "source": "player",
            "eligible": i < 2,
            "outcome": "won" if i < 2 else "timeout",
            "safety_seen": False,
            "written_p": 0,
            "fp_status": "ready",
        }
        await service.save_drawing(row, row.pop("strokes"))
    await service.persistence.flush()
    restarted = Service(service.config, data=data, jev_factory=FakeJev)
    restarted.drawings = DrawingRecords(limit=2)
    restarted.index = TwinIndex(data.questions["fingerprint"], max_candidates=2)
    await restarted.start()
    try:
        assert set(restarted.drawings) == {"2", "3"}
        assert set(restarted.index.positions) == {"0", "1"}
        assert (await restarted.twin("3"))["status"] == "ready"
        assert (await restarted.twin("0"))["status"] == "ready"
    finally:
        await restarted.close()
        await service.close()
