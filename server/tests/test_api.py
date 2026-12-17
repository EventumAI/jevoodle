import asyncio
import uuid

import pytest
from conftest import end, game, look, start, strokes

from jevoodle.config import MODEL
from jevoodle.models import LookRequest


async def test_status_health_game_contract(env):
    client, s = env
    assert (await client.get("/healthz")).json() == {"ok": True}
    status = (await client.get("/v1/status")).json()
    assert status["model"] == MODEL
    assert status["decks"][0]["size"] == 50
    g = await game(client)
    assert g["rounds"] == 6
    assert len({r["id"] for r in s.games[g["game_id"]].targets}) == 6
    assert "targets" not in s.tokens.verify(g["game_token"])
    assert g["question"] == s.data.questions["choice_instruction"]
    payload = s.tokens.verify(g["game_token"])
    assert all(
        k in payload
        for k in (
            "game_id",
            "mode",
            "deck",
            "icl_allowed",
            "teach_id",
            "client_id",
            "iat",
        )
    )


async def test_two_consecutive_and_dedup(env):
    c, s = env
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    a = (await c.post("/v1/look", json=look(g))).json()
    assert not a["won"] and a["round"]["looks"] == 1
    assert set(a) == {
        "seq",
        "words",
        "judged_by",
        "speak",
        "won",
        "written",
        "naughty",
        "safety",
        "ms_jev",
        "tokens",
        "cost_usd",
        "round",
        "game",
        "next_look_ms",
        "budget_state",
    }
    b = (await c.post("/v1/look", json=look(g, seq=2))).json()
    assert b["won"] and len(s.jev.calls) == 1 and b["seq"] == 2
    assert b["tokens"] == b["cost_usd"] == b["ms_jev"] == 0
    assert b["game"]["cost_usd"] == a["game"]["cost_usd"]
    b = (await c.post("/v1/look", json=look(g, seq=3, offset=1))).json()
    assert b["won"] and b["round"]["looks"] == 2
    await c.post("/v1/look", json=look(g, offset=2))
    assert len(s.jev.calls) == 1


async def test_wrong_guess_breaks_consecutive(env):
    c, s = env
    g = await game(c)
    target = s.games[g["game_id"]].targets[0]["id"]
    s.jev.choice = target
    await c.post("/v1/look", json=look(g))
    s.jev.choice = next(w["id"] for w in g["deck"] if w["id"] != target)
    await c.post("/v1/look", json=look(g, offset=1))
    s.jev.choice = target
    result = (await c.post("/v1/look", json=look(g, offset=2))).json()
    assert not result["won"]


async def test_icl_parallel_and_judging(env):
    c, s = env
    g = await game(c)
    s.jev.choice = next(
        w["id"] for w in g["deck"] if w["id"] != s.games[g["game_id"]].targets[0]["id"]
    )
    s.jev.example_choice = s.games[g["game_id"]].targets[0]["id"]
    for offset in (0, 1):
        result = (await c.post("/v1/look", json=look(g, icl=True, offset=offset))).json()
    assert result["won"] and result["judged_by"] == "examples"
    body = s.jev.calls[-1]
    assert len(body["assets"]) == 51
    assert all(len(v["examples"]) == 1 for v in body["questions"]["what"]["criteria"].values())
    assert result["tokens"] == 2000


async def test_writing_breaks_win_and_final_voids(env):
    c, s = env
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    await c.post("/v1/look", json=look(g))
    s.jev.values["written"] = 0.95
    response = (await c.post("/v1/look", json=look(g, offset=1))).json()
    assert response["written"]["flag"] and not response["won"]
    response = (await c.post("/v1/round/end", json=end(g, drawing=strokes(1)))).json()
    assert response == {
        "server_ms": response["server_ms"],
        "score": 0,
        "drawing_id": None,
        "stored": False,
        "reason": "writing",
        "game": {
            "score": 0,
            "cost_usd": pytest.approx(0.000084),
            "looks": 2,
            "naughty_rounds": 0,
            "over": False,
        },
        "naughty": {"flag": False},
    }
    assert len(s.jev.calls) == 2


async def test_three_naughty_rounds_end_game(env):
    c, s = env
    g = await game(c)
    s.jev.values["rude"] = 0.9
    for i in range(3):
        await start(c, g, i)
        s.jev.choice = next(
            w["id"] for w in g["deck"] if w["id"] != s.games[g["game_id"]].targets[i]["id"]
        )
        for seq in range(1, s.data.accusation["during_looks"] + 1):
            response = (await c.post("/v1/look", json=look(g, index=i, seq=seq))).json()
        assert response["round"]["voided"] and response["game"]["naughty_rounds"] == i + 1
        later = (await c.post("/v1/look", json=look(g, index=i, offset=1))).json()
        assert later["round"]["voided"]
        await c.post("/v1/round/end", json=end(g, index=i))
    assert response["game"]["over"] and len(s.jev.calls) == 3
    response = await c.post("/v1/look", json=look(g, index=3))
    assert response.status_code == 409
    assert (await c.post("/v1/round/end", json=end(g))).json()["reason"] == "naughty"
    assert not any(r.get("source") == "player" for r in s.drawings.values())


async def test_final_new_strokes_moderated_and_fake_win_rejected(env):
    c, s = env
    g = await game(c)
    assert (await c.post("/v1/round/end", json=end(g, outcome="won"))).status_code == 409
    s.jev.values["hate"] = 0.99
    result = (await c.post("/v1/round/end", json=end(g))).json()
    assert result["pool_reason"] == "not_won" and result["stored"]
    await s.queue.join()
    again = (await c.post("/v1/round/end", json=end(g))).json()
    assert again == result and len(s.jev.calls) == 2


@pytest.mark.parametrize("drawing", [[], strokes(count=1)])
async def test_empty_no_calls(env, drawing):
    c, s = env
    g = await game(c)
    result = (await c.post("/v1/look", json=look(g, drawing=drawing))).json()
    assert result["tokens"] == 0 and result["round"]["looks"] == 0 and not s.jev.calls
    assert all(w["p"] == 0 for w in result["words"]["ranked"])
    assert (await c.post("/v1/round/end", json=end(g, drawing=drawing))).json()[
        "reason"
    ] == "too_small"


async def test_inflight_conflict(env):
    c, s = env
    g = await game(c)
    s.jev.gate = asyncio.Event()
    first = asyncio.create_task(c.post("/v1/look", json=look(g)))
    await s.jev.entered.wait()
    assert (await c.post("/v1/look", json=look(g, offset=1))).status_code == 409
    assert (await c.post("/v1/round/end", json=end(g))).status_code == 409
    s.jev.gate.set()
    assert (await first).status_code == 200


async def test_look_limit(env):
    c, s = env
    g = await game(c)
    s.games[g["game_id"]].rounds[0].looks = 120
    assert (await c.post("/v1/look", json=look(g))).json()["error"] == "look_limit"
    assert not s.jev.calls


async def test_budget_low_and_resting(env):
    c, s = env
    g = await game(c)
    s.budget.spend[s.budget.day] = 8
    status = (await c.get("/v1/status")).json()
    assert status["budget_state"] == "low" and status["look_interval_ms"] == 500
    assert (await c.post("/v1/look", json=look(g, icl=True))).status_code == 429
    assert (await c.post("/v1/look", json=look(g))).status_code == 200
    s.budget.spend[s.budget.day] = 10
    assert (await c.post("/v1/look", json=look(g))).json()["error"] == "resting"
    assert (await c.post("/v1/round/end", json=end(g))).json()["reason"] == "resting"
    assert (
        await c.post(
            "/v1/teach",
            json={"name": "blip", "client_id": str(uuid.uuid4()), "examples": [strokes()] * 3},
        )
    ).json()["error"] == "resting"


@pytest.mark.parametrize(
    "field,value", [("x", [1]), ("t", [-1] * 8), ("t", list(reversed(range(8))))]
)
async def test_bad_strokes(env, field, value):
    c, _ = env
    g = await game(c)
    drawing = strokes()
    drawing[0][field] = value
    assert (await c.post("/v1/look", json=look(g, drawing=drawing))).status_code == 422


async def test_points_strokes_body_caps_and_clamping(env):
    c, _ = env
    g = await game(c)
    assert (await c.post("/v1/look", json=look(g, drawing=strokes() * 81))).status_code == 422
    assert (
        await c.post("/v1/look", json=look(g, drawing=strokes(count=4000) * 2))
    ).status_code == 422
    response = await c.post("/v1/look", content=b" " * (256 * 1024 + 1))
    assert response.status_code == 413
    drawing = strokes()
    drawing[0]["x"][0] = -12
    drawing[0]["y"][0] = 9999
    req = LookRequest(**look(g, drawing=drawing))
    assert req.strokes[0].x[0] == 0 and req.strokes[0].y[0] == 1000


async def test_cors_admin_and_rate(env):
    c, s = env
    s.rate.clock = lambda: 0
    response = await c.options(
        "/v1/look",
        headers={"Origin": "https://www.eventum.ai", "Access-Control-Request-Method": "POST"},
    )
    assert response.headers["access-control-allow-origin"] == "https://www.eventum.ai"
    response = await c.get("/v1/status", headers={"Origin": "https://evil.invalid"})
    assert "access-control-allow-origin" not in response.headers
    assert (await c.get("/v1/admin/stats")).status_code == 401
    assert (
        await c.get("/v1/admin/stats", headers={"Authorization": "Bearer test-admin"})
    ).status_code == 200
    for _ in range(48):
        assert (
            await c.get("/v1/status", headers={"X-Forwarded-For": "1.2.3.4, 10.0.0.1"})
        ).status_code == 200
    assert (
        await c.get("/v1/status", headers={"X-Forwarded-For": "9.9.9.9, 10.0.0.1"})
    ).status_code == 429
    assert (
        await c.get("/v1/status", headers={"X-Forwarded-For": "1.2.3.4, 10.0.0.2"})
    ).status_code == 200


@pytest.mark.parametrize("name", ["", " ", "a" * 21, "bad!", "cat🐈"])
async def test_teach_bad_name(env, name):
    c, s = env
    result = await c.post(
        "/v1/teach",
        json={"name": name, "client_id": str(uuid.uuid4()), "examples": [strokes()] * 3},
    )
    assert result.status_code == 422 and result.json()["reason"] == "bad_name"
    assert not s.jev.calls


@pytest.mark.parametrize(
    "key,reason",
    [("name_rude", "naughty"), ("name_harm", None), ("rude", "naughty"), ("written", "writing")],
)
async def test_teach_checks(env, key, reason):
    c, s = env
    s.jev.values[key] = 0.99
    result = await c.post(
        "/v1/teach",
        json={"name": "blip", "client_id": str(uuid.uuid4()), "examples": [strokes()] * 3},
    )
    # A bomb or a shark attack is a fine thing to draw, so the harm question is not asked.
    assert (result.status_code, result.json().get("reason")) == (422 if reason else 200, reason)


async def test_teach_blank_and_success_challenge(env):
    c, s = env
    request = {"name": "blip", "client_id": str(uuid.uuid4()), "examples": [[], [], []]}
    assert (await c.post("/v1/teach", json=request)).json()["reason"] == "blank"
    request["examples"] = [strokes()] * 3
    result = (await c.post("/v1/teach", json=request)).json()
    assert (await c.get("/v1/teach/" + result["teach_id"])).json()["name"] == "blip"
    g = await game(c, mode="challenge", teach_id=result["teach_id"])
    assert g["rounds"] == 1 and len(g["deck"]) == 51
    s.jev.choice = "blip"
    await c.post("/v1/look", json=look(g))
    body = s.jev.calls[-1]
    assert len(body["questions"]["what"]["criteria"]["blip"]["examples"]) == 3
    assert len(body["assets"]) == 4


async def test_round_store_fingerprint_and_report(env):
    c, s = env
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    await c.post("/v1/look", json=look(g))
    await c.post("/v1/look", json=look(g, seq=2))
    result = (await c.post("/v1/round/end", json=end(g, outcome="won"))).json()
    assert result["stored"]
    await s.queue.join()
    record = s.drawings[result["drawing_id"]]
    assert record["fp_status"] == "ready" and record["fp"]
    twin = (await c.get("/v1/twin/" + record["id"])).json()
    assert twin["status"] in ("ready", "none")
    await c.post("/v1/report", json={"drawing_id": record["id"], "client_id": str(uuid.uuid4())})
    assert (await c.get("/v1/twin/" + record["id"])).json() == {
        "status": "none",
        "cost_usd": record["fingerprint_cost_usd"],
    }
    assert record["reported"]


async def test_queue_defers_without_dropping(env):
    _, s = env
    for i in range(600):
        s.drawings[str(i)] = {"id": str(i), "fp_status": "pending"}
        s.enqueue(str(i))
    assert s.queue.qsize() == 600
    assert all(s.drawings[str(i)]["fp_status"] == "pending" for i in range(600))
    for i in range(600):
        assert s.queue.get_nowait() == str(i)
        s.queue.task_done()


async def test_unwon_changed_final_is_moderated_and_accused(env):
    c, s = env
    g = await game(c)
    await c.post("/v1/look", json=look(g))
    s.jev.values["rude"] = 0.99
    assert (await c.post("/v1/round/end", json=end(g, drawing=strokes(1)))).json()[
        "reason"
    ] == "naughty"
    later = (await c.post("/v1/look", json=look(g, offset=2))).json()
    assert later["naughty"]["flag"] and later["round"]["voided"]
    assert len(s.jev.calls) == 2


async def test_busy_response_and_lock_release(env):
    from jevoodle.core import Busy

    c, s = env
    g = await game(c)

    async def busy(*args, **kwargs):
        raise Busy()

    s.jev.call = busy
    result = await c.post("/v1/look", json=look(g))
    assert result.json() == {"busy": True, "next_look_ms": 1000}
    assert not s.games[g["game_id"]].inflight


async def test_six_round_game_and_restart(env):
    from conftest import FakeJev

    from jevoodle.models import EndRequest, LookRequest
    from jevoodle.service import Service

    c, s = env
    g = await game(c)
    for i in range(6):
        await start(c, g, i)
        s.jev.choice = s.games[g["game_id"]].targets[i]["id"]
        await s.look(LookRequest(**look(g, index=i)))
        result = await s.look(LookRequest(**look(g, index=i, offset=1)))
        assert result["won"]
        await s.end(EndRequest(**end(g, index=i, outcome="won", drawing=strokes(1))))
    await s.queue.join()
    assert result["game"]["over"]
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        assert sum(r.get("source") == "player" for r in restarted.drawings.values()) == 6
        assert restarted.budget.spend == s.budget.spend
        assert len(restarted.index) == len(s.index)
    finally:
        await restarted.close()


async def test_internal_error_is_json_and_has_cors(env):
    c, s = env

    def fail():
        raise RuntimeError("This diagnostic must not be returned")

    s.status = fail
    result = await c.get("/v1/status", headers={"Origin": "https://www.eventum.ai"})
    assert result.status_code == 500
    assert result.json()["error"] == "internal_error"
    assert "diagnostic" not in result.text
    assert result.headers["access-control-allow-origin"] == "https://www.eventum.ai"
