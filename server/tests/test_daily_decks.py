import uuid

import pytest
from conftest import end, look, strokes
from test_competition import create, fast, finish, start

from jevoodle.jev import look_body
from jevoodle.render import render


async def test_daily_uses_own_fifty_word_deck_for_every_look_and_final_check(env):
    c, s = fast(env)
    g = await create(c)
    assert g["deck"] == s.data.decks["everyday"] and len(g["deck"]) == 50
    for index in range(5):
        deck_id = "everyday" if index < 4 else "tricky"
        expected = s.data.decks[deck_id]
        revealed = await start(c, g, index)
        assert revealed["labels"] == expected and len(revealed["labels"]) == 50
        assert revealed["word"] in expected
        assert await start(c, g, index) == revealed
        ids = {w["id"] for w in expected}
        blank = await c.post("/v1/look", json=look(g, index=index, drawing=[], seq=0))
        assert blank.status_code == 200
        assert all(w["id"] in ids for w in blank.json()["words"]["ranked"])
        before = len(s.jev.calls)
        s.jev.choice = revealed["word"]["id"]
        for seq in (1, 2):
            response = await c.post(
                "/v1/look", json=look(g, index=index, seq=seq, drawing=strokes(seq))
            )
            assert response.status_code == 200
            result = response.json()
            assert all(w["id"] in ids for w in result["words"]["ranked"])
            assert result["words"]["target"]["rank"] == 1
            assert result["words"]["confidence"] == pytest.approx(
                (50 * result["words"]["target"]["p"] - 1) / 49
            )
            assert result["speak"] is None or result["speak"]["label"] == revealed["word"]["label"]
        assert result["won"]
        # A changed final forces a new moderation request using this same deck.
        ended = await c.post(
            "/v1/round/end", json=end(g, index=index, drawing=strokes(3), outcome="won")
        )
        assert ended.status_code == 200 and ended.json()["stored"]
        await s.queue.join()
        calls = [b for b in s.jev.calls[before:] if "what" in b["questions"]]
        assert len(calls) == 3
        classic_questions = look_body(s.data, render(strokes()), expected, deck_id)["questions"]
        for body in calls:
            assert body["questions"] == classic_questions
            criteria = body["questions"]["what"]["criteria"]
            assert set(criteria) == {w["label"] for w in expected} | {
                q["option"] for q in s.data.decoys
            }
        record = s.drawings[ended.json()["drawing_id"]]
        assert record["deck"] == deck_id
        assert s.sharing.labels(record) == [w["label"] for w in expected]
    assert s.games[g["game_id"]].deck == g["deck"] == s.data.decks["everyday"]


@pytest.mark.parametrize(
    "mode,deck",
    [
        ("classic", "everyday"),
        ("classic", "tricky"),
        ("teach", "everyday"),
        ("challenge", "everyday"),
        ("duel", "tricky"),
    ],
)
async def test_non_daily_start_labels_equal_game_deck(env, mode, deck):
    c, s = fast(env)
    owner = str(uuid.uuid4())
    options = {"deck": deck}
    if mode in ("teach", "challenge"):
        response = await c.post(
            "/v1/teach", json={"client_id": owner, "name": "blip", "examples": [strokes()] * 3}
        )
        assert response.status_code == 200
        options["teach_id"] = response.json()["teach_id"]
    if mode == "duel":
        classic = await create(c, "classic", owner, deck=deck)
        await finish(c, s, classic)
        response = await c.post(
            "/v1/challenge", json={"client_id": owner, "game_id": classic["game_id"]}
        )
        assert response.status_code == 200
        options["challenge_id"] = response.json()["challenge_id"]
    g = await create(c, mode, **options)
    revealed = await start(c, g)
    assert revealed["labels"] == g["deck"]
    assert revealed["word"] in revealed["labels"]
    assert len(revealed["labels"]) == (51 if mode in ("teach", "challenge") else 50)
