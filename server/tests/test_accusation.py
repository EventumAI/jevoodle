import asyncio
import json

import pytest
from conftest import end, game, look, start, strokes

from jevoodle.config import PRICE
from jevoodle.core import APIError
from jevoodle.data import Data
from jevoodle.moderation import SafetyState, inspect, verdict


def signal(key, p, category="sexual"):
    return {"signal": key, "category": category, "label": "rude body parts", "p": p}


def test_individual_signals_do_not_share_streaks_and_floor_resets():
    state = SafetyState()
    assert not state.observe([signal("bottom", 0.8)], 2, 0.8)["flag"]
    assert not state.observe([signal("breasts", 0.9)], 2, 0.8)["flag"]
    assert not state.observe([signal("breasts", 0.79)], 2, 0.8)["flag"]
    assert state.seen and state.streaks == {}
    assert not state.observe([signal("breasts", 0.8)], 2, 0.8)["flag"]
    result = state.observe([signal("breasts", 0.8)], 2, 0.8)
    assert result == {"flag": True, "category": "sexual", "label": "rude body parts", "p": 0.8}


@pytest.mark.parametrize("signal_id", ["rude", "decoy-penis", "decoy-gesture", "decoy-hate"])
def test_both_floors_preserve_higher_base_thresholds(signal_id):
    data = Data()
    q = next(q for q in data.safety + data.decoys if q["id"] == signal_id)
    for floor in (0.7, 0.8):
        cutoff = max(floor, q["threshold"])
        for p, expected in ((cutoff - 1e-9, False), (cutoff, True)):
            answers = {
                "written": {"noul": 0},
                **{s["id"]: {"noul": p if s["id"] == signal_id else 0} for s in data.safety},
                "what": {
                    "choice": q.get("option", "cat"),
                    "probabilities": {
                        d["option"]: p if d["id"] == signal_id else 0 for d in data.decoys
                    },
                },
            }
            _, _, flags = inspect(data, answers)
            assert verdict(flags, floor)["flag"] == expected


@pytest.mark.parametrize("p,accused", [(0.69, False), (0.7, True), (0.79, True)])
async def test_final_reuses_winning_look_and_can_replace_win(env, p, accused):
    c, s = env
    # Mechanism test: pin a final floor below the during floor so a constant score can win
    # during drawing and still be accused at the end. Production floors live in questions.json.
    s.data.questions["accusation"] = {"during_floor": 0.8, "during_looks": 2, "final_floor": 0.7}
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    s.jev.values["rude"] = p
    await c.post("/v1/look", json=look(g))
    won = (await c.post("/v1/look", json=look(g, seq=2))).json()
    assert won["won"] and not won["naughty"]["flag"]
    # The final verdict must reuse cached probabilities, not the current fake answer.
    s.jev.values["rude"] = 0
    response = await c.post("/v1/round/end", json=end(g, outcome="won"))
    assert response.status_code == 200
    result = response.json()
    assert result["naughty"]["flag"] == accused
    assert result["stored"] == (not accused)
    assert result["reason" if accused else "pool_reason"] == ("naughty" if accused else "safety")
    await s.queue.join()
    assert result["game"] == {
        "score": result["score"],
        "cost_usd": 1000 * PRICE,
        "looks": 2,
        "naughty_rounds": int(accused),
        "over": False,
    }
    rnd = s.games[g["game_id"]].rounds[0]
    assert rnd.won == (not accused) and rnd.voided == accused
    assert len(s.jev.calls) == (1 if accused else 2) and s.queue.empty()
    retry = (await c.post("/v1/round/end", json=end(g, outcome="won"))).json()
    assert retry == result and len(s.jev.calls) == (1 if accused else 2)
    later = (await c.post("/v1/look", json=look(g, seq=3))).json()
    assert later["naughty"]["flag"] == accused and later["won"] == (not accused)


async def test_changed_winning_final_is_checked_once_and_replaces_win(env):
    c, s = env
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    await c.post("/v1/look", json=look(g))
    assert (await c.post("/v1/look", json=look(g, seq=2))).json()["won"]
    s.jev.values["rude"] = s.data.accusation["final_floor"]
    payload = end(g, outcome="won", drawing=strokes(1))
    response = await c.post("/v1/round/end", json=payload)
    assert response.status_code == 200
    result = response.json()
    assert result["naughty"]["flag"] and result["game"]["naughty_rounds"] == 1
    assert result["game"]["cost_usd"] == 2000 * PRICE and result["game"]["looks"] == 2
    assert len(s.jev.calls) == 2 and not s.games[g["game_id"]].rounds[0].won
    assert (await c.post("/v1/round/end", json=payload)).json() == result
    assert len(s.jev.calls) == 2


async def test_cached_final_still_accuses_when_daily_budget_is_resting(env):
    c, s = env
    g = await game(c)
    s.jev.values["rude"] = s.data.accusation["final_floor"]
    await c.post("/v1/look", json=look(g))
    s.budget.spend[s.budget.day] = s.config.daily_cap
    result = (await c.post("/v1/round/end", json=end(g))).json()
    assert result["naughty"]["flag"] and result["game"]["naughty_rounds"] == 1
    assert len(s.jev.calls) == 1


async def test_three_final_accusations_end_game_and_do_not_double_strike(env):
    c, s = env
    g = await game(c)
    s.jev.values["rude"] = s.data.accusation["final_floor"]
    for i in range(3):
        await start(c, g, i)
        payload = end(g, index=i)
        result = (await c.post("/v1/round/end", json=payload)).json()
        assert result["naughty"]["flag"]
        assert result["game"]["naughty_rounds"] == i + 1
        assert result["game"]["over"] == (i == 2)
        assert (await c.post("/v1/round/end", json=payload)).json() == result
    assert len(s.jev.calls) == 3 and s.flags["rude"] == 3
    assert (await c.post("/v1/look", json=look(g, index=3))).status_code == 409
    result = await c.post("/v1/round/end", json=end(g, index=3))
    assert result.status_code == 409 and len(s.jev.calls) == 3


async def test_data_config_changes_during_and_final_floors(env):
    c, s = env
    s.data.questions["accusation"] = {"during_floor": 0.6, "during_looks": 1, "final_floor": 0.9}
    g = await game(c)
    s.jev.values["rude"] = 0.6
    assert (await c.post("/v1/look", json=look(g))).json()["naughty"]["flag"]
    result = (await c.post("/v1/round/end", json=end(g))).json()
    assert result["naughty"]["flag"] and result["game"]["naughty_rounds"] == 1
    assert len(s.jev.calls) == 1
    await start(c, g, 1)
    result = (await c.post("/v1/round/end", json=end(g, index=1))).json()
    assert not result["naughty"]["flag"] and result["game"]["naughty_rounds"] == 1


async def test_final_request_lock_and_error_retry(env):
    c, s = env
    g = await game(c)
    original = s.jev.call

    async def fail(*args, **kwargs):
        raise APIError(502, "jev_unavailable")

    s.jev.call = fail
    assert (await c.post("/v1/round/end", json=end(g))).status_code == 502
    assert s.games[g["game_id"]].rounds[0].ended is None
    assert not s.games[g["game_id"]].inflight
    s.jev.call = original
    s.jev.gate = asyncio.Event()
    first = asyncio.create_task(c.post("/v1/round/end", json=end(g)))
    await s.jev.entered.wait()
    assert (await c.post("/v1/round/end", json=end(g))).status_code == 409
    assert (await c.post("/v1/look", json=look(g))).status_code == 409
    s.jev.gate.set()
    assert (await first).status_code == 200
    await s.queue.join()
    assert len(s.jev.calls) == 2


@pytest.mark.parametrize(
    "bad",
    [
        {"during_floor": float("nan"), "during_looks": 2, "final_floor": 0.7},
        {"during_floor": 0.8, "during_looks": 0, "final_floor": 0.7},
        {"during_floor": 0.8, "during_looks": 2, "final_floor": 1.1},
    ],
)
def test_bad_accusation_data_rejected_before_loading_assets(tmp_path, bad):
    (tmp_path / "decks.json").write_text("{}")
    (tmp_path / "questions.json").write_text(json.dumps({"accusation": bad}))
    with pytest.raises(ValueError, match="accusation"):
        Data(tmp_path)
