import asyncio
import json
import uuid

import pytest
from conftest import FakeJev, end, game, strokes

from jevoodle.config import PRICE, Config
from jevoodle.core import APIError, Budget, network_hash
from jevoodle.service import Service
from jevoodle.storage import LocalStore, Persistence


async def test_persisted_record_audit_and_same_process_fingerprint_charge(env):
    c, s = env
    ip = "203.0.113.77"
    key = network_hash(ip)
    c.headers["X-Forwarded-For"] = "client-prefix, " + ip
    reached, release = asyncio.Event(), asyncio.Event()
    original = s.jev.call

    async def pause_fingerprint(body, **kwargs):
        if len(body["questions"]) == 500:
            reached.set()
            await release.wait()
        return await original(body, **kwargs)

    s.jev.call = pause_fingerprint
    g = await game(c)
    ended = (await c.post("/v1/round/end", json=end(g))).json()
    did = ended["drawing_id"]
    await reached.wait()
    try:
        assert s.fingerprint_networks == {did: key}
        assert "network_hash" not in s.drawings[did]
        await s.persistence.flush()
        for path in s.persistence.store.list("drawing-meta"):
            text = s.persistence.store.read(path)
            assert "network_hash" not in text and ip not in text and key not in text
    finally:
        release.set()
    await s.queue.join()
    assert not s.fingerprint_networks
    assert s.budget.network_spend[s.budget.day][key] == 2000 * PRICE
    assert (await s.twin(did))["cost_usd"] == 1000 * PRICE
    teach = await c.post(
        "/v1/teach",
        json={"client_id": str(uuid.uuid4()), "name": "blip", "examples": [strokes()] * 3},
    )
    assert teach.status_code == 200
    assert (
        await c.post(
            "/v1/report", json={"drawing_id": s.data.seeds[0]["id"], "client_id": str(uuid.uuid4())}
        )
    ).status_code == 200
    assert (
        await c.post(
            "/v1/admin/hide",
            headers={"Authorization": "Bearer test-admin"},
            json={"drawing_ids": [s.data.seeds[1]["id"]]},
        )
    ).status_code == 200
    await s.persistence.flush()
    expected = {
        "drawing-meta": set(
            "id ts game_id client_id deck word mode legacy icl outcome elapsed_ms server_ms score point_counts started_at won_at looks round_index trail look_cost_usd final_safety_max stroke_ref teach_id fp fp_version written_p safety_max safety_seen reported source eligible pool_reason test fingerprint_cost_usd fp_status _revision_ns".split()
        ),
        "reports": {"drawing_id", "client_id", "source", "ts", "_revision_ns"},
        "teach": {"id", "name", "client_id", "ts", "examples", "_revision_ns"},
        "spend": {"day", "cost_usd"},
    }
    audit = {}
    for kind, fields in expected.items():
        rows = []
        for path in s.persistence.store.list(kind):
            text = s.persistence.store.read(path)
            assert "network_hash" not in text and ip not in text and key not in text
            rows.extend(json.loads(line) for line in text.splitlines() if line)
        assert rows, f"Audit source {kind} must be populated"
        actual = {field for row in rows for field in row}
        assert actual == fields
        audit[kind] = sorted(actual)
    assert s.budget.network_spend[s.budget.day][key] == pytest.approx(6000 * PRICE)
    print("Persisted field audit: " + json.dumps(audit, sort_keys=True))


@pytest.mark.parametrize("kind", ["drawings", "reports", "teach"])
async def test_legacy_network_hash_dropped_on_load_and_never_written_back(tmp_path, kind):
    store = LocalStore(tmp_path)
    old_path = kind + "/legacy.jsonl"
    store.write(
        old_path, json.dumps({"id": "legacy", "network_hash": "retired-derived-value"}) + "\n"
    )
    persistence = Persistence(store, Budget(10))
    loaded = persistence.load()[kind]
    assert loaded == [{"id": "legacy"}]
    persistence.add(kind, loaded[0])
    # Also defend the write boundary if a caller passes the former field directly.
    persistence.add(kind, {"id": "direct", "network_hash": "retired-derived-value"})
    assert all(
        "network_hash" not in row
        for row in (
            persistence.buffers[kind].values() if kind == "drawings" else persistence.buffers[kind]
        )
    )
    await persistence.flush()
    new_paths = [
        path
        for path in store.list("drawing-meta" if kind == "drawings" else kind)
        if path != old_path
    ]
    assert new_paths
    assert all("network_hash" not in store.read(path) for path in new_paths)
    assert all("network_hash" not in row for row in persistence.load()[kind])


@pytest.mark.parametrize("cancel", [False, True])
async def test_fingerprint_network_key_removed_on_failure_or_cancel(env, cancel):
    c, s = env
    c.headers["X-Forwarded-For"] = "origin"
    entered, release = asyncio.Event(), asyncio.Event()
    original = s.jev.call

    async def fail_fingerprint(body, **kwargs):
        if len(body["questions"]) == 500:
            entered.set()
            await release.wait()
            raise APIError(502, "jev_response")
        return await original(body, **kwargs)

    s.jev.call = fail_fingerprint
    g = await game(c)
    ended = (await c.post("/v1/round/end", json=end(g))).json()
    did = ended["drawing_id"]
    await entered.wait()
    assert s.fingerprint_networks[did] == network_hash("origin")
    if cancel:
        s.tasks[0].cancel()
        await asyncio.gather(s.tasks[0], return_exceptions=True)
    else:
        release.set()
    await s.queue.join()
    assert not s.fingerprint_networks
    assert s.drawings[did]["fp_status"] == ("pending" if cancel else "failed")


async def test_evicted_and_shutdown_jobs_release_network_keys(tmp_path):
    s = Service(
        Config(daily_seed="offline-daily-seed", store="local:" + str(tmp_path)), jev_factory=FakeJev
    )
    s.queue = asyncio.Queue()
    s.drawings = {did: {"id": did, "fp_status": "pending"} for did in ("one", "two")}
    s.enqueue("one", "network-one")
    s.enqueue("two", "network-two")
    assert s.fingerprint_networks == {"one": "network-one", "two": "network-two"}
    assert s.drawings["one"]["fp_status"] == "pending"
    await s.close()
    assert not s.fingerprint_networks
