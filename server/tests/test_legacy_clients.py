import json
import uuid

import pytest
from conftest import FakeJev, end, look, strokes

from jevoodle.config import Config
from jevoodle.core import APIError
from jevoodle.service import Service


def no_scores(value):
    if isinstance(value, dict):
        assert not {"score", "score_reason", "server_ms"} & value.keys()
        for child in value.values():
            no_scores(child)
    elif isinstance(value, list):
        for child in value:
            no_scores(child)


@pytest.mark.parametrize("mode", ["classic", "teach", "challenge"])
async def test_complete_h_flow_without_reveal_or_start_and_restart(env, mode):
    c, s = env
    s.rate.burst = s.rate.rate = 10000
    owner = str(uuid.uuid4())
    body = {"mode": mode, "deck": "everyday", "icl": False, "client_id": owner}
    if mode != "classic":
        taught = await c.post(
            "/v1/teach", json={"client_id": owner, "name": "blip", "examples": [strokes()] * 3}
        )
        assert taught.status_code == 200
        body["teach_id"] = taught.json()["teach_id"]
        s.jev.aliases[body["teach_id"]] = "blip"
    response = await c.post("/v1/game", json=body)
    assert response.status_code == 200
    game = response.json()
    assert isinstance(game["rounds"], list)
    assert len(game["rounds"]) == (6 if mode == "classic" else 1)
    assert set(game) == {
        "game_id",
        "game_token",
        "rounds",
        "deck",
        "question",
        "safety_questions",
        "look_interval_ms",
        "icl_look_interval_ms",
        "budget_state",
    }
    assert s.games[game["game_id"]].legacy
    no_scores(game)
    for i, rnd in enumerate(game["rounds"]):
        assert set(rnd) == {"index", "target"}
        s.jev.choice = rnd["target"]["id"]
        assert s.games[game["game_id"]].rounds[i].started is None
        first = await c.post("/v1/look", json=look(game, index=i))
        assert first.status_code == 200
        assert not first.json()["won"]
        began = s.games[game["game_id"]].rounds[i].started
        assert began is not None
        second = await c.post("/v1/look", json=look(game, index=i, seq=2))
        assert second.status_code == 200 and second.json()["won"]
        assert second.json()["tokens"] == 0
        no_scores(first.json())
        no_scores(second.json())
        assert s.games[game["game_id"]].rounds[i].started == began
        ended = await c.post(
            "/v1/round/end", json={**end(game, index=i, outcome="won"), "elapsed_ms": 3200 + i}
        )
        assert ended.status_code == 200
        value = ended.json()
        assert value["stored"]
        no_scores(value)
        retry = await c.post("/v1/round/end", json=end(game, index=i, outcome="won"))
        assert retry.json() == value
        record = s.drawings[value["drawing_id"]]
        assert record["legacy"] and record["score"] == 0 and record["elapsed_ms"] == 3200 + i
    await s.queue.join()
    source = (
        {"client_id": owner, "kind": "game", "game_id": game["game_id"]}
        if mode == "classic"
        else {
            "client_id": owner,
            "kind": mode,
            "drawing_id": value["drawing_id"],
            "teach_id": body["teach_id"],
        }
    )
    shared = await c.post("/v1/share", json=source)
    assert shared.status_code == 200
    sid = shared.json()["share_id"]
    public = await c.get("/v1/share/" + sid)
    assert public.status_code == 200
    no_scores(public.json())
    rows = (
        public.json()["rounds"]
        if mode == "classic"
        else [public.json()["test"] if mode == "teach" else public.json()]
    )
    assert len(rows) == len(game["rounds"]) and all(row["strokes"] for row in rows)
    assert [row["elapsed_ms"] for row in rows] == [3200 + i for i in range(len(rows))]
    refused = await c.post("/v1/challenge", json={"client_id": owner, "game_id": game["game_id"]})
    assert refused.status_code == 409 and refused.json()["error"] == "not_ranked_game"
    assert not s.competition.daily(owner)["played"]
    assert (
        s.competition.daily_board(owner)["players"] == s.competition.alltime(owner)["players"] == 0
    )
    assert s.competition.profile(owner)["streak"] == s.competition.profile(owner)["days"] == 0
    assert s.competition.stats()["challenges"] == {"created": 0, "played": 0}
    await s.competition.flush()
    await s.persistence.flush()
    assert json.loads(s.persistence.store.read(f"competition/games/{game['game_id']}.json"))[
        "legacy"
    ]
    assert s.sharing.read(s.sharing.game_key(game["game_id"]))["legacy"]
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        assert (await restored.sharing.get(sid)) == public.json()
        assert (await restored.drawing(value["drawing_id"]))["legacy"]
        with pytest.raises(APIError) as error:
            restored.competition.create_challenge(owner, game["game_id"])
        assert error.value.status == 409 and error.value.body["error"] == "not_ranked_game"
        assert restored.competition.alltime(owner)["players"] == 0
    finally:
        await restored.close()


@pytest.mark.parametrize("mode", ["daily", "duel"])
async def test_legacy_cannot_start_ranked_modes(env, mode):
    c, s = env
    response = await c.post(
        "/v1/game",
        json={"mode": mode, "client_id": str(uuid.uuid4()), "deck": "everyday", "icl": False},
    )
    assert response.status_code == 409 and response.json()["error"] == "client_update_required"
    assert not s.games and not s.competition.attempts and not s.competition.duels
    assert not s.jev.calls


async def test_legacy_skip_without_look_and_old_round_progression(env):
    c, s = env
    g = (
        await c.post(
            "/v1/game",
            json={
                "mode": "classic",
                "client_id": str(uuid.uuid4()),
                "deck": "everyday",
                "icl": False,
            },
        )
    ).json()
    s.jev.choice = g["rounds"][0]["target"]["id"]
    await c.post("/v1/look", json=look(g))
    await c.post("/v1/look", json=look(g, seq=2))
    # H allowed moving on after a win, before the asynchronous round/end arrived.
    response = await c.post("/v1/look", json=look(g, index=1))
    assert response.status_code == 200
    no_scores(response.json())
    await c.post("/v1/round/end", json=end(g, outcome="won"))
    await c.post("/v1/round/end", json=end(g, index=1))
    skipped = await c.post("/v1/round/end", json=end(g, index=2, outcome="skipped", drawing=[]))
    assert skipped.status_code == 200 and skipped.json()["reason"] == "too_small"
    no_scores(skipped.json())


async def test_switch_disables_legacy_but_explicit_round_flow_stays_required(env):
    c, s = env
    s.config.legacy_clients = False
    body = {"mode": "classic", "client_id": str(uuid.uuid4()), "deck": "everyday", "icl": False}
    rejected = await c.post("/v1/game", json=body)
    assert rejected.status_code == 409 and rejected.json()["error"] == "client_update_required"
    response = await c.post("/v1/game", json={**body, "reveal": "round"})
    assert response.status_code == 200
    game = response.json()
    assert game["rounds"] == 6 and not s.games[game["game_id"]].legacy
    assert "targets" not in s.tokens.verify(game["game_token"])
    assert (await c.post("/v1/look", json=look(game))).status_code == 409
    assert (
        await c.post("/v1/round/start", json={"game_token": game["game_token"], "round": 0})
    ).status_code == 200
    ended = (await c.post("/v1/round/end", json=end(game))).json()
    assert "score" in ended and "score" in ended["game"]


@pytest.mark.parametrize("setting,expected", [(None, True), ("1", True), ("0", False)])
def test_legacy_environment_default_and_disable(monkeypatch, setting, expected):
    monkeypatch.setenv("TYPESAFE_API_KEY", "fake")
    monkeypatch.setenv("JEVOODLE_TOKEN_SECRET", "fake")
    monkeypatch.setenv("ADMIN_TOKEN", "fake")
    if setting is None:
        monkeypatch.delenv("LEGACY_CLIENTS", raising=False)
    else:
        monkeypatch.setenv("LEGACY_CLIENTS", setting)
    assert Config.from_env().legacy_clients is expected
