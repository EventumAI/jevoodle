import copy
import json
import uuid

import pytest
from conftest import FakeJev, end, game, look, strokes

from jevoodle.config import ROOT
from jevoodle.core import ReportLimiter
from jevoodle.data import Data
from jevoodle.jev import look_body
from jevoodle.moderation import SafetyState, inspect
from jevoodle.render import render
from jevoodle.service import Service


def flag(category="sexual", label="rude body parts", p=0.9):
    return {"signal": category, "category": category, "label": label, "p": p}


@pytest.mark.parametrize("required", [2, 3])
def test_same_signal_consecutive_judgments(required):
    state = SafetyState()
    assert not state.observe([flag()], required)["flag"]
    assert state.seen
    assert not state.observe([flag("hate")], required)["flag"]
    assert not state.observe([], required)["flag"]
    assert state.streaks == {} and state.seen
    for i in range(required):
        result = state.observe([flag(), flag(label="rude gestures")], required)
        assert result["flag"] == (i == required - 1)
        assert state.streaks["sexual"] == i + 1


def test_all_simultaneously_flagged_signals_keep_their_streaks():
    state = SafetyState()
    state.observe([flag(p=0.99), flag("hate", p=0.7)], 2)
    result = state.observe([flag("hate", p=0.8)], 2)
    assert result["flag"] and result["category"] == "hate"


@pytest.mark.parametrize("required", [2, 3])
async def test_accusation_only_after_persistence_and_not_http_retry(env, required):
    c, s = env
    s.data.questions["accusation"]["during_looks"] = required
    g = await game(c)
    s.jev.choice = next(
        w["id"] for w in g["deck"] if w["id"] != s.games[g["game_id"]].targets[0]["id"]
    )
    s.jev.values["rude"] = 0.99
    first = (await c.post("/v1/look", json=look(g))).json()
    assert not first["naughty"]["flag"] and not first["round"]["voided"]
    assert first["game"]["naughty_rounds"] == 0
    retry = (await c.post("/v1/look", json=look(g))).json()
    assert retry["round"]["looks"] == 1 and not retry["naughty"]["flag"]
    for seq in range(2, required + 1):
        result = (await c.post("/v1/look", json=look(g, seq=seq))).json()
        assert result["naughty"]["flag"] == (seq == required)
        assert result["tokens"] == 0
    assert result["round"]["voided"] and result["game"]["naughty_rounds"] == 1
    assert len(s.jev.calls) == 1
    again = (await c.post("/v1/look", json=look(g, seq=required + 1))).json()
    assert again["game"]["naughty_rounds"] == 1


async def test_one_flag_disqualifies_even_if_later_won(env):
    c, s = env
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    s.jev.values["rude"] = 0.99
    first = (await c.post("/v1/look", json=look(g))).json()
    assert not first["naughty"]["flag"]
    s.jev.values["rude"] = 0.02
    second = (await c.post("/v1/look", json=look(g, offset=1))).json()
    assert second["won"] and not second["naughty"]["flag"]
    result = (await c.post("/v1/round/end", json=end(g, drawing=strokes(1), outcome="won"))).json()
    assert result["stored"] and not result["pool"] and result["pool_reason"] == "safety"
    await s.queue.join()
    assert (await s.twin(result["drawing_id"]))["status"] == "ready"
    assert s.stats["fingerprint_calls"] == 1
    assert s.games[g["game_id"]].naughty == 0


@pytest.mark.parametrize("outcome", ["timeout", "skipped"])
async def test_unwon_round_is_moderated_but_never_enters_pool(env, outcome):
    c, s = env
    g = await game(c)
    result = (await c.post("/v1/round/end", json=end(g, outcome=outcome))).json()
    assert result["pool_reason"] == "not_won" and result["stored"] and not result["pool"]
    await s.queue.join()
    assert len(s.jev.calls) == 2 and s.queue.empty()


async def test_only_won_clean_unreported_players_survive_restart(env):
    c, s = env
    g = await game(c)
    s.jev.choice = s.games[g["game_id"]].targets[0]["id"]
    await c.post("/v1/look", json=look(g))
    assert (await c.post("/v1/look", json=look(g, seq=2))).json()["won"]
    ended = (await c.post("/v1/round/end", json=end(g, outcome="won"))).json()
    assert ended["stored"]
    await s.queue.join()
    current = s.drawings[ended["drawing_id"]]
    assert current["safety_seen"] is False
    for variant, fields in [
        ("timeout", {"outcome": "timeout"}),
        ("flagged", {"safety_seen": True}),
        ("writing", {"written_p": 1}),
        ("reported", {"reported": True}),
    ]:
        record = {**copy.deepcopy(current), **fields, "id": variant}
        s.persistence.add("drawings", record)
    old = {**copy.deepcopy(current), "id": "old-without-history"}
    del old["safety_seen"]
    s.persistence.add("drawings", old)
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        assert len(restarted.index) == 2231
        assert all(
            not restarted.drawings[k]["eligible"]
            for k in ["timeout", "flagged", "writing", "reported", "old-without-history"]
        )
        assert (
            len([r for r in restarted.drawings.values() if r.get("source") == "quickdraw"]) == 2230
        )
    finally:
        await restarted.close()


def test_report_limit_is_a_rolling_hour_and_ip_specific():
    now = [0.0]
    rate = ReportLimiter(clock=lambda: now[0])
    for i in range(10):
        now[0] = i * 100
        assert rate.allow("192.0.2.1")
    now[0] = 3599
    assert not rate.allow("192.0.2.1")
    assert rate.allow("192.0.2.2")
    now[0] = 3600
    assert rate.allow("192.0.2.1")
    assert not rate.allow("192.0.2.1")
    assert all(isinstance(key, bytes) for key in rate.requests)


def test_exact_merged_question_payload():
    data = Data()
    body = look_body(data, render([]), data.decks["everyday"], "everyday")
    assert list(body["questions"]) == ["what", "rude", "written"]
    assert body["questions"]["what"]["instructions"] == data.questions["choice_instruction"]
    assert body["questions"]["what"]["criteria"] == {
        **{w["label"]: None for w in data.decks["everyday"]},
        **{q["option"]: {"description": q["description"]} for q in data.decoys},
    }


async def test_real_decoys_hidden_and_all_word_probabilities_renormalized(env):
    c, s = env
    g = await game(c)
    target = s.games[g["game_id"]].targets[0]["id"]
    raw = {w["id"]: 0.002 for w in g["deck"]}
    raw[target] = 0.1
    raw.update({d["id"]: 0.01 for d in s.data.decoys})
    raw["decoy-bottom"] = 0.6
    s.jev.probabilities = raw
    s.jev.choice = "decoy-bottom"
    result = (await c.post("/v1/look", json=look(g))).json()
    assert not result["naughty"]["flag"]
    assert result["words"]["choice"] == target
    total = sum(raw[w["id"]] for w in g["deck"])
    assert result["words"]["target"]["p"] == pytest.approx(0.1 / total)
    assert result["words"]["confidence"] == pytest.approx((50 * 0.1 / total - 1) / 49)
    for decoy in s.data.decoys:
        assert decoy["id"] not in json.dumps(result)
        assert decoy["option"] not in json.dumps(result)
        assert decoy["description"] not in json.dumps(result)
    answers = {
        "what": {
            "choice": "a bare bottom",
            "confidence": 0.8,
            "probabilities": {s.jev.aliases.get(k, k): p for k, p in raw.items()},
        }
    }
    assert sum(
        s.bar(answers, g["deck"], word["id"])["target"]["p"] for word in g["deck"]
    ) == pytest.approx(1)
    assert s.games[g["game_id"]].rounds[0].safety_state.seen


async def test_report_eleventh_request_does_not_hide_drawing(env):
    c, s = env
    now = [0.0]
    s.report_rate.clock = lambda: now[0]
    for i, seed in enumerate(s.data.seeds[:11]):
        now[0] = i * 200
        result = await c.post(
            "/v1/report",
            headers={"X-Forwarded-For": "limited"},
            json={"drawing_id": seed["id"], "client_id": str(uuid.uuid4())},
        )
        assert result.status_code == (200 if i < 10 else 429)
    assert not s.drawings[s.data.seeds[10]["id"]]["reported"]


