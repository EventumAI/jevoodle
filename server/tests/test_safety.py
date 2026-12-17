import asyncio
import json
import uuid

import pytest
from conftest import end, game, look, strokes

from jevoodle.config import PRICE, Config
from jevoodle.core import APIError, Budget
from jevoodle.jev import Jev


def decoys(s, rule="prob", threshold=0.5):
    s.data.questions["decoys"] = [
        {
            "id": "hidden_test",
            "category": "sexual",
            "label": "rude body parts",
            "option": "a penis",
            "threshold": threshold,
            "rule": rule,
        }
    ]
    s.jev.aliases["hidden_test"] = "a penis"
    for q in s.data.questions["safety"]:
        if q["id"] == "sexual":
            q["enabled"] = False


@pytest.mark.parametrize(
    "rule,top,p,threshold,flag",
    [
        ("prob", False, 0.1, 0.1, True),
        ("prob", False, 0.099, 0.1, False),
        ("top", True, 0.5, 0.5, True),
        ("top", True, 0.49, 0.5, False),
        ("top", False, 0.1, 0.1, False),
    ],
)
async def test_decoy_rules_and_public_probabilities(env, rule, top, p, threshold, flag):
    c, s = env
    decoys(s, rule, threshold)
    s.data.questions["accusation"]["during_floor"] = 0
    g = await game(c)
    target = s.games[g["game_id"]].targets[0]["id"]
    s.jev.choice = "hidden_test" if top else target
    s.jev.probabilities = {
        w["id"]: (1 - p) * (0.9 if w["id"] == target else 0.1 / 49) for w in g["deck"]
    }
    s.jev.probabilities["hidden_test"] = p
    s.jev.values["sexual"] = 1
    result = (await c.post("/v1/look", json=look(g))).json()
    assert not result["naughty"]["flag"]
    assert s.games[g["game_id"]].rounds[0].safety_state.seen == flag
    assert not result["won"]
    assert result["words"]["choice"] == target
    assert result["words"]["target"]["p"] == pytest.approx(0.9)
    assert result["words"]["confidence"] == pytest.approx((50 * 0.9 - 1) / 49)
    assert result["words"]["target"]["rank"] == 1
    assert result["speak"]
    assert {"id": "sexual", "label": "rude body parts", "p": p} in result["safety"]
    assert "hidden_test" not in json.dumps(result)
    assert "a penis" not in json.dumps(result)
    assert "hidden_test" not in json.dumps(g)
    body = s.jev.calls[0]
    assert body["questions"]["what"]["criteria"]["a penis"] is None
    assert "sexual" not in body["questions"]
    confirmed = (await c.post("/v1/look", json=look(g, seq=2))).json()
    assert confirmed["naughty"]["flag"] == flag
    assert confirmed["won"] == (not flag)


async def test_decoys_never_in_examples_or_fingerprints(env):
    c, s = env
    decoys(s)
    g = await game(c, deck="tricky")
    target = s.games[g["game_id"]].targets[0]["id"]
    s.jev.choice = s.jev.example_choice = target
    result = (await c.post("/v1/look", json=look(g, icl=True))).json()
    assert result["judged_by"] == "examples"
    assert "a penis" in s.jev.calls[0]["questions"]["what"]["criteria"]
    assert "a penis" not in s.jev.calls[1]["questions"]["what"]["criteria"]
    result = (await c.post("/v1/look", json=look(g, icl=True, seq=2))).json()
    assert result["won"] and len(s.jev.calls) == 2
    ended = (await c.post("/v1/round/end", json=end(g, outcome="won"))).json()
    await s.queue.join()
    assert len(s.jev.calls) == 3
    assert len(s.jev.calls[-1]["questions"]) == 500
    assert "what" not in s.jev.calls[-1]["questions"]
    assert ended["game"] == {
        "score": ended["score"],
        "cost_usd": 2000 * PRICE,
        "looks": 2,
        "naughty_rounds": 0,
        "over": False,
    }
    assert s.games[g["game_id"]].cost == 2000 * PRICE
    assert s.admin_stats()["fingerprint_cost_usd"] == 1000 * PRICE
    assert s.budget.spend[s.budget.day] == 3000 * PRICE
    assert (await c.post("/v1/round/end", json=end(g, outcome="won"))).json() == ended


@pytest.mark.parametrize("endpoint", ["end", "teach"])
async def test_decoy_moderates_final_and_teach(env, endpoint):
    c, s = env
    decoys(s)
    s.jev.choice = "hidden_test"
    if endpoint == "end":
        g = await game(c)
        result = await c.post("/v1/round/end", json=end(g))
        assert result.json()["reason"] == "naughty" and not result.json()["stored"]
    else:
        result = await c.post(
            "/v1/teach",
            json={"client_id": str(uuid.uuid4()), "name": "blip", "examples": [strokes()] * 3},
        )
        assert result.status_code == 422 and result.json()["reason"] == "naughty"
        assert not s.teach


async def test_replay_round_ownership_and_confirmations(env):
    c, s = env
    g = await game(c)
    other = await game(c)
    assert (await c.post("/v1/look", json=look(g, index=1))).status_code == 409
    assert (await c.post("/v1/round/end", json=end(g, outcome="won"))).status_code == 409
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    first = (await c.post("/v1/look", json=look(g))).json()
    retry = (await c.post("/v1/look", json=look(g))).json()
    assert not retry["won"] and retry["round"]["looks"] == 1
    assert len(s.jev.calls) == 1
    assert (await c.post("/v1/look", json=look(g, offset=1, seq=1))).status_code == 409
    assert (await c.post("/v1/look", json=look(g, seq=0))).status_code == 409
    result = (await c.post("/v1/look", json=look(g, seq=2))).json()
    assert result["won"] and result["game"]["cost_usd"] == first["game"]["cost_usd"]
    assert not s.games[other["game_id"]].rounds[0].won
    changed = await c.post("/v1/round/end", json=end(g, drawing=strokes(1), outcome="won"))
    assert changed.status_code == 200
    assert changed.json()["pool_reason"] == "drawing_changed" and changed.json()["stored"]
    assert not changed.json()["pool"]
    token = g["game_token"]
    g["game_token"] = token[:-1] + ("A" if token[-1] != "A" else "B")
    assert (await c.post("/v1/look", json=look(g))).status_code == 401


@pytest.mark.parametrize("payload", [b"[" * 2000 + b"]" * 2000, b"{", b'{"x":NaN}', b'{"x":1e999}'])
async def test_malformed_nested_json(env, payload):
    c, _ = env
    result = await c.post("/v1/look", content=payload, headers={"Content-Type": "application/json"})
    assert result.status_code in (400, 422)
    assert "game_token" not in result.text


@pytest.mark.parametrize("value", ["NaN", "Infinity", "-Infinity", "1e999", "9" * 1000])
async def test_nonfinite_strokes_rejected(env, value):
    c, s = env
    g = await game(c)
    payload = json.dumps(look(g)).replace("0.0", value, 1)
    result = await c.post("/v1/look", content=payload, headers={"Content-Type": "application/json"})
    assert result.status_code == 422
    assert not s.jev.calls


async def test_health_report_rate_and_public_fields(env):
    c, s = env
    assert (await c.get("/health")).json() == {"ok": True}
    s.rate.clock = lambda: 0
    original = len(s.index)
    for row in s.data.seeds[:10]:
        response = await c.post(
            "/v1/report",
            headers={"X-Forwarded-For": "reporter"},
            json={"drawing_id": row["id"], "client_id": str(uuid.uuid4())},
        )
        assert response.status_code == 200
    row = s.data.seeds[10]
    response = await c.post(
        "/v1/report",
        headers={"X-Forwarded-For": "reporter"},
        json={"drawing_id": row["id"], "client_id": str(uuid.uuid4())},
    )
    assert response.status_code == 429 and len(s.index) == original - 10
    twin = (await c.get("/v1/twin/" + row["id"])).json()["twin"]
    assert set(twin) == {"drawing_id", "word", "strokes", "similarity", "source"}
    s.teach["public"] = {
        "name": "blip",
        "examples": [strokes()] * 3,
        "client_id": "private",
        "ts": "private",
        "pngs": "private",
    }
    assert set((await c.get("/v1/teach/public")).json()) == {"name", "examples"}
    s.config.admin_token = ""
    assert (await c.get("/v1/admin/stats", headers={"Authorization": "Bearer "})).status_code == 401


async def test_budget_concurrency_no_more_than_one_inflight_batch():
    import httpx

    gate = asyncio.Event()
    calls = []

    async def transport(request):
        calls.append(request)
        await gate.wait()
        return httpx.Response(200, json={"answers": {}, "usage": {"input_tokens": 1000}})

    budget = Budget(1000 * PRICE / 2)
    jev = Jev(
        Config(daily_seed="offline-daily-seed", max_inflight=3),
        budget,
        httpx.MockTransport(transport),
    )
    try:
        tasks = [asyncio.create_task(jev.call({})) for _ in range(30)]
        while len(calls) < 3:
            await asyncio.sleep(0.001)
        gate.set()
        results = await asyncio.gather(*tasks, return_exceptions=True)
        assert len(calls) == 3
        assert sum(isinstance(r, APIError) for r in results) == 27
        assert budget.spend[budget.day] == pytest.approx(3000 * PRICE)
    finally:
        await jev.close()


async def test_still_drawing_writing_cannot_win(env):
    c, s = env
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    s.jev.values["written"] = 1
    await c.post("/v1/look", json=look(g))
    result = (await c.post("/v1/look", json=look(g, seq=2))).json()
    assert not result["won"] and result["round"]["looks"] == 2
    assert result["tokens"] == 0 and len(s.jev.calls) == 1


async def test_exact_measured_threshold_and_disabled_safety(env):
    import math

    c, s = env
    threshold = s.data.questions["written"]["threshold"]
    g = await game(c)
    s.jev.values["written"] = math.nextafter(threshold, 0)
    assert not (await c.post("/v1/look", json=look(g))).json()["written"]["flag"]
    s.jev.values["written"] = threshold
    assert (await c.post("/v1/look", json=look(g, offset=1))).json()["written"]["flag"]
    s.data.questions["decoys"] = []
    for q in s.data.questions["safety"]:
        q["enabled"] = False
        s.jev.values[q["id"]] = 1
    result = (await c.post("/v1/look", json=look(g, offset=2))).json()
    assert result["safety"] == [] and not result["naughty"]["flag"]
    assert set(s.jev.calls[-1]["questions"]) == {"what", "written"}


async def test_split_fingerprint_worker_and_teach_example_format(env):
    c, s = env
    s.data.questions["fingerprint"]["request_parts"] = 2
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    await c.post("/v1/look", json=look(g))
    await c.post("/v1/look", json=look(g, seq=2))
    result = (await c.post("/v1/round/end", json=end(g, outcome="won"))).json()
    await s.queue.join()
    assert s.drawings[result["drawing_id"]]["fp_status"] == "ready"
    assert [len(b["questions"]) for b in s.jev.calls[-2:]] == [250, 250]
    assert s.admin_stats()["fingerprint_calls"] == 2
    created = (
        await c.post(
            "/v1/teach",
            json={"client_id": str(uuid.uuid4()), "name": "blip", "examples": [strokes()] * 3},
        )
    ).json()
    taught = await game(c, mode="teach", teach_id=created["teach_id"])
    await c.post("/v1/look", json=look(taught, icl=True))
    for body in s.jev.calls[-2:]:
        criteria = body["questions"]["what"]["criteria"]
        assert len(body["assets"]) == 4
        assert len(criteria["blip"]["examples"]) == 3
        assert all(
            (not value or "examples" not in value)
            for key, value in criteria.items()
            if key != "blip"
        )


async def test_exception_logs_do_not_include_payload_or_secrets(env):
    import io
    import logging

    from jevoodle.config import JsonFormatter

    c, s = env
    output = io.StringIO()
    handler = logging.StreamHandler(output)
    handler.setFormatter(JsonFormatter())
    logger = logging.getLogger("jevoodle.app")
    logger.addHandler(handler)
    try:
        g = await game(c)

        async def fail(request):
            raise RuntimeError("private-key private-ip " + str(request.strokes))

        s.look = fail
        result = await c.post("/v1/look", json=look(g), headers={"X-Forwarded-For": "private-ip"})
        assert result.status_code == 500
        logged = output.getvalue()
        assert "request_failed type=RuntimeError" in logged
        assert all(
            value not in logged for value in ("private-key", "private-ip", g["game_token"], "560.0")
        )
    finally:
        logger.removeHandler(handler)
