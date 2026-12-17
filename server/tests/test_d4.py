import asyncio
import copy
import uuid
from datetime import datetime, timezone

import httpx
import pytest
from conftest import FakeJev, end, game, look, strokes

from jevoodle.app import client_ip
from jevoodle.config import PRICE, Config
from jevoodle.core import NETWORK, NETWORK_RESTING, APIError, Budget, network_hash
from jevoodle.jev import Jev
from jevoodle.service import Service
from tests_support import burst


@pytest.mark.parametrize("value", ["1.25", "0", "nan"])
def test_network_cap_environment(monkeypatch, value):
    monkeypatch.setenv("TYPESAFE_API_KEY", "test-only")
    monkeypatch.setenv("JEVOODLE_TOKEN_SECRET", "test-only")
    monkeypatch.setenv("ADMIN_TOKEN", "test-only")
    monkeypatch.setenv("IP_DAILY_CAP_USD", value)
    if value == "1.25":
        assert Config.from_env().ip_daily_cap == 1.25
    else:
        with pytest.raises(RuntimeError, match="positive"):
            Config.from_env()


async def save(c, s, *, won=False, test=False, flagged=False, changed=False):
    g = await game(c, test=test)
    s.jev.choice = (
        s.games[g["game_id"]].targets[0]["id"]
        if won
        else next(w["id"] for w in g["deck"] if w["id"] != s.games[g["game_id"]].targets[0]["id"])
    )
    s.jev.values["rude"] = 0.3 if flagged else 0.02
    await c.post("/v1/look", json=look(g))
    s.jev.values["rude"] = 0.02
    if won:
        assert (await c.post("/v1/look", json=look(g, offset=1))).json()["won"]
    final = strokes(2 if changed else 1 if won else 0)
    r = await c.post(
        "/v1/round/end", json=end(g, outcome="won" if won else "timeout", drawing=final)
    )
    assert r.status_code == 200
    result = r.json()
    await s.queue.join()
    return result


@pytest.mark.parametrize(
    "kind,reason",
    [
        ("timeout", "not_won"),
        ("flagged", "safety"),
        ("changed", "drawing_changed"),
        ("test", "test"),
    ],
)
async def test_own_twin_for_nonpool_drawing_and_persistent_exclusion(env, kind, reason):
    c, s = env
    result = await save(
        c,
        s,
        won=kind != "timeout",
        flagged=kind == "flagged",
        changed=kind == "changed",
        test=kind == "test",
    )
    assert result["stored"] and not result["pool"] and result["pool_reason"] == reason
    assert "reason" not in result
    did = result["drawing_id"]
    record = s.drawings[did]
    assert not record["eligible"] and did not in s.index.positions
    own = (await c.get("/v1/twin/" + did)).json()
    assert own["status"] == "ready" and own["twin"]["drawing_id"] != did
    assert own["cost_usd"] == pytest.approx(1000 * PRICE)
    assert set(own) == {"status", "twin", "cost_usd"}
    assert set(own["twin"]) == {"drawing_id", "word", "strokes", "similarity", "source"}
    other = {**record, "id": "another", "client_id": "different", "game_id": "different"}
    assert s.index.search(other)["drawing_id"] != did
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        assert did not in restarted.index.positions
        assert not restarted.drawings[did]["eligible"]
        assert (await restarted.twin(did)) == own
        assert restarted.index.search(other)["drawing_id"] != did
        assert restarted.budget.network_spend == {}
    finally:
        await restarted.close()


async def test_pending_ineligible_fingerprint_resumes_with_global_budget_only(env):
    c, s = env
    c.headers["X-Forwarded-For"] = "spoof, origin"
    result = await save(c, s)
    record = copy.deepcopy(s.drawings[result["drawing_id"]])
    record.update(fp="", fp_status="pending")
    s.persistence.add("drawings", record)
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        await restarted.queue.join()
        own = await restarted.twin(record["id"])
        assert own["status"] == "ready" and own["cost_usd"] == pytest.approx(2000 * PRICE)
        assert record["id"] not in restarted.index.positions
        assert restarted.budget.network_spend == {}
        assert restarted.budget.spend[restarted.budget.day] == pytest.approx(
            s.budget.spend[s.budget.day] + 1000 * PRICE
        )
        assert len(restarted.jev.calls) == 1
    finally:
        await restarted.close()


async def test_admin_inventory_counts_are_disjoint(env):
    c, s = env
    for options in ({"won": True}, {}, {"test": True, "won": True}):
        c.headers["X-Forwarded-For"] = str(uuid.uuid4())
        await save(c, s, **options)
    response = await c.get("/v1/admin/stats", headers={"Authorization": "Bearer test-admin"})
    stats = response.json()
    assert stats["drawings_by_pool"] == {"pool": 1, "own_twin_only": 1, "test": 1}
    assert stats["drawings_stored"] == sum(stats["drawings_by_pool"].values()) == 3
    assert stats["twin_pool_size"] == 2231


@pytest.mark.parametrize(
    "forwarded,expected",
    [
        (None, "peer"),
        ("", "peer"),
        ("real", "real"),
        ("spoof, real", "real"),
        ("spoof, second-spoof, real ", "real"),
        ("spoof, ", "peer"),
    ],
)
def test_client_ip_header_shapes(forwarded, expected):
    scope = {
        "headers": [] if forwarded is None else [(b"x-forwarded-for", forwarded.encode())],
        "client": ("peer", 123),
    }
    assert client_ip(scope) == expected


@pytest.mark.parametrize("spoof", [False, True])
async def test_concurrent_spoofed_status_burst_is_limited(env, spoof):
    c, s = env
    s.rate.clock = lambda: 0

    async def one(i):
        return await c.get(
            "/v1/status", headers={"X-Forwarded-For": f"fake-{i}, real" if spoof else "real"}
        )

    responses = await asyncio.gather(*(one(i) for i in range(80)))
    assert sum(r.status_code == 200 for r in responses) == 48
    assert sum(r.status_code == 429 for r in responses) == 32
    assert (await c.get("/v1/status", headers={"X-Forwarded-For": "192.0.2.2"})).status_code == 200


async def test_free_burst_script_and_report_limit_use_appended_address(env):
    c, s = env
    s.rate.clock = lambda: 0

    # Simulate the front end appending its observed address to the client's header.
    async def append_address(request):
        request.headers["X-Forwarded-For"] = request.headers.get("X-Forwarded-For", "") + ", origin"

    c.event_hooks["request"] = [append_address]
    for spoof in (False, True):
        s.rate.buckets.clear()
        assert await burst(c, spoof) == {"requests": 80, "ok": 48, "rate_limited": 32}
    now = [0.0]
    s.rate.clock = lambda: now[0]
    for i, seed in enumerate(s.data.seeds[:11]):
        now[0] += 10
        response = await c.post(
            "/v1/report",
            headers={"X-Forwarded-For": str(uuid.uuid4())},
            json={"drawing_id": seed["id"], "client_id": str(uuid.uuid4())},
        )
        assert response.status_code == (200 if i < 10 else 429)
    assert not s.drawings[s.data.seeds[10]["id"]]["reported"]


async def test_ip_spend_cap_blocks_games_and_looks_not_another_network(env):
    c, s = env
    s.budget.ip_cap = 1000 * PRICE
    c.headers["X-Forwarded-For"] = "fake, 192.0.2.10"
    g = await game(c, test=True)
    assert (await c.post("/v1/look", json=look(g))).status_code == 200
    for endpoint, body in (
        ("look", look(g, offset=1)),
        (
            "game",
            {"mode": "classic", "deck": "everyday", "icl": False, "client_id": str(uuid.uuid4())},
        ),
    ):
        response = await c.post(
            "/v1/" + endpoint, headers={"X-Forwarded-For": "changed-fake, 192.0.2.10"}, json=body
        )
        assert response.status_code == 429
        assert response.json() == {
            "error": "resting",
            "budget_state": "resting",
            "message": NETWORK_RESTING,
            "budget_scope": "network",
            "resets_at": response.json()["resets_at"],
        }
    assert len(s.jev.calls) == 1
    c.headers["X-Forwarded-For"] = "fake, 192.0.2.11"
    other = await game(c)
    assert (await c.post("/v1/look", json=look(other))).status_code == 200
    assert s.budget.network_spend[s.budget.day] == {
        network_hash("192.0.2.10"): 1000 * PRICE,
        network_hash("192.0.2.11"): 1000 * PRICE,
    }


async def test_final_and_fingerprint_meter_to_submitting_network(env):
    c, s = env
    s.budget.ip_cap = 2000 * PRICE
    c.headers["X-Forwarded-For"] = "spoof, 192.0.2.10"
    g = await game(c)
    ended = (await c.post("/v1/round/end", json=end(g))).json()
    assert ended["stored"] and ended["game"]["cost_usd"] == 1000 * PRICE
    await s.queue.join()
    own = await s.twin(ended["drawing_id"])
    assert own["cost_usd"] == 1000 * PRICE
    assert s.budget.network_spend[s.budget.day][network_hash("192.0.2.10")] == 2000 * PRICE
    assert s.budget.spend[s.budget.day] == ended["game"]["cost_usd"] + own["cost_usd"]
    # The worker's context must not leak to a foreground request on another network.
    c.headers["X-Forwarded-For"] = "192.0.2.11"
    assert (await c.get("/v1/status")).json()["budget_state"] == "ok"
    await game(c)


async def test_teach_and_parallel_examples_are_metered_per_ip(env):
    c, s = env
    c.headers["X-Forwarded-For"] = "192.0.2.10"
    g = await game(c)
    assert (await c.post("/v1/look", json=look(g, icl=True))).status_code == 200
    assert s.budget.network_spend[s.budget.day][network_hash("192.0.2.10")] == 2000 * PRICE
    response = await c.post(
        "/v1/teach",
        json={"client_id": str(uuid.uuid4()), "name": "blip", "examples": [strokes()] * 3},
    )
    assert response.status_code == 200
    assert s.budget.network_spend[s.budget.day][network_hash("192.0.2.10")] == pytest.approx(
        6000 * PRICE
    )


def test_network_spend_rolls_over_on_chicago_midnight_and_resets():
    now = [datetime(2026, 12, 11, 5, 59, 59, tzinfo=timezone.utc).timestamp()]
    b = Budget(10, clock=lambda: now[0], ip_cap=1000 * PRICE)
    context = NETWORK.set(network_hash("192.0.2.10"))
    try:
        b.meter(1000)
        assert b.network_resting
        with pytest.raises(APIError):
            b.check_network()
        now[0] += 1
        assert not b.network_resting and b.day == "2026-12-11"
        b.prune_networks()
        assert "2026-12-10" not in b.network_spend
        assert not Budget(10).network_resting
    finally:
        NETWORK.reset(context)


async def test_ip_cap_rechecked_after_waiting_for_jev_slot():
    count = 0

    async def handle(request):
        nonlocal count
        count += 1
        await asyncio.sleep(0.01)
        return httpx.Response(200, json={"usage": {"input_tokens": 1000}, "answers": {}})

    budget = Budget(10, ip_cap=1000 * PRICE)
    jev = Jev(
        Config(daily_seed="offline-daily-seed", max_inflight=1), budget, httpx.MockTransport(handle)
    )
    context = NETWORK.set(network_hash("192.0.2.10"))
    try:
        results = await asyncio.gather(*(jev.call({}) for _ in range(10)), return_exceptions=True)
        assert count == 1
        assert (
            sum(isinstance(r, APIError) and r.body["message"] == NETWORK_RESTING for r in results)
            == 9
        )
    finally:
        NETWORK.reset(context)
        await jev.close()


async def test_fingerprint_keeps_metered_cost_on_bad_response(env):
    c, s = env
    original = s.jev.call

    async def fail_fingerprint(body, **kwargs):
        if len(body["questions"]) == 500:
            s.budget.meter(200)
            raise APIError(502, "jev_response")
        return await original(body, **kwargs)

    s.jev.call = fail_fingerprint
    g = await game(c)
    ended = (await c.post("/v1/round/end", json=end(g))).json()
    await s.queue.join()
    assert await s.twin(ended["drawing_id"]) == {"status": "failed", "cost_usd": 200 * PRICE}
    assert s.stats["fingerprint_cost_usd"] == 200 * PRICE


async def test_admin_hide_auth_limits_idempotence_and_restart(env):
    c, s = env
    result = await save(c, s, won=True)
    did = result["drawing_id"]
    c.headers["X-Forwarded-For"] = "admin-network"
    for _ in range(10):
        assert s.report_rate.allow("admin-network")
    payload = {"drawing_ids": [did, did, "missing", s.data.seeds[0]["id"]]}
    assert (await c.post("/v1/admin/hide", json=payload)).status_code == 401
    assert not s.drawings[did]["reported"]
    auth = {"Authorization": "Bearer test-admin"}
    assert (
        await c.post("/v1/admin/hide", json={"drawing_ids": [did] * 501}, headers=auth)
    ).status_code == 422
    assert (await c.post("/v1/admin/hide", json=payload, headers=auth)).json() == {"changed": 2}
    assert (await c.post("/v1/admin/hide", json=payload, headers=auth)).json() == {"changed": 0}
    assert not s.drawings[did]["eligible"] and s.drawings[did]["reported"]
    assert not s.index.enabled[s.index.positions[did]]
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        assert did not in restarted.index.positions
        assert s.data.seeds[0]["id"] not in restarted.index.positions
        assert (await restarted.twin(did))["status"] == "none"
    finally:
        await restarted.close()
