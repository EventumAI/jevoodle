import asyncio
import json
import random
import uuid
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import pytest
from conftest import FakeJev, end, look, strokes

from jevoodle.competition import Board, player_key
from jevoodle.config import Config
from jevoodle.core import APIError
from jevoodle.models import GameRequest
from jevoodle.names import cute_name
from jevoodle.service import Service


def uid():
    return str(uuid.uuid4())


async def create(c, mode="daily", client=None, **kw):
    response = await c.post(
        "/v1/game",
        json={
            "mode": mode,
            "reveal": "round",
            "deck": "everyday",
            "icl": False,
            "client_id": client or uid(),
            **kw,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()


async def start(c, g, i=0):
    r = await c.post("/v1/round/start", json={"game_token": g["game_token"], "round": i})
    assert r.status_code == 200, r.text
    return r.json()


def fast(env):
    c, s = env
    s.rate.rate = s.rate.burst = 100000
    s.budget.cap = s.budget.ip_cap = 100
    return c, s


async def finish(c, s, g, *, win=True):
    for i in range(g["rounds"]):
        revealed = await start(c, g, i)
        s.jev.choice = next(
            w["id"] for w in revealed["labels"] if w["id"] != revealed["word"]["id"]
        )
        await c.post("/v1/look", json=look(g, index=i, seq=1, drawing=strokes(count=2)))
        s.jev.choice = revealed["word"]["id"] if win else s.jev.choice
        await c.post("/v1/look", json=look(g, index=i, seq=2, drawing=strokes(count=4)))
        await c.post("/v1/look", json=look(g, index=i, seq=3))
        r = await c.post("/v1/round/end", json=end(g, index=i, outcome="won" if win else "timeout"))
        assert r.status_code == 200, r.text
    return r.json()


def raise_score(s, g, points):
    """Add points to a finished game and rank it again, so tests never depend on real timing."""
    row = s.competition.rows["games"][g["game_id"]]
    row["rounds"][0]["score"] += points
    s.competition.put("games", row["id"], row)
    s.competition.place(row)


async def test_every_game_counts_and_only_the_best_one(env):
    c, s = fast(env)
    owner, friend = uid(), uid()

    async def boards(client):
        out = []
        for kind in ("daily", "alltime"):
            r = await c.get(f"/v1/leaderboard/{kind}", params={"client_id": client})
            assert r.status_code == 200
            out.append(r.json())
        return out

    assert all(b["players"] == 0 and b["you"] is None for b in await boards(owner))
    g = await create(c, "classic", owner)
    assert all(b["you"] is None for b in await boards(owner))
    # One solved word is enough: an unfinished regular game is already on both boards.
    revealed = await start(c, g)
    s.jev.choice = revealed["word"]["id"]
    for seq in (1, 2):
        await c.post("/v1/look", json=look(g, seq=seq))
    ended = (await c.post("/v1/round/end", json=end(g, outcome="won"))).json()
    for b in await boards(owner):
        assert b["players"] == 1 and b["you"] == b["entries"][0]
        assert b["you"]["score"] == ended["score"] > 0
        assert (b["you"]["solved"], b["you"]["words"], b["you"]["mode"]) == (1, 6, "classic")
        assert b["you"]["name"] == cute_name(player_key(owner)) and not b["you"]["named"]
        assert b["you"]["entry_id"] is None
    # A better game replaces it, a worse one does not, and the player keeps one row.
    best = await create(c, "classic", owner)
    total = (await finish(c, s, best))["game"]["score"]
    worse = await create(c, "classic", owner)
    await finish(c, s, worse, win=False)
    for b in await boards(owner):
        assert b["players"] == 1 and b["you"]["score"] == total and b["you"]["solved"] == 6
    # A first try at a friend's challenge counts; a replay of the same words does not.
    cid = s.competition.create_challenge(owner, best["game_id"])["challenge_id"]
    duel = await create(c, "duel", friend, challenge_id=cid)
    await finish(c, s, duel)
    first = (await boards(friend))[0]["you"]
    assert first["mode"] == "duel" and first["words"] == 6
    replay = await create(c, "duel", friend, challenge_id=cid)
    await finish(c, s, replay)
    raise_score(s, replay, 5000)
    assert (await boards(friend))[0]["you"] == first
    # Test games never count. The Daily does, in the same row.
    tester = uid()
    await finish(c, s, await create(c, "classic", tester, test=True))
    assert all(b["you"] is None and b["players"] == 2 for b in await boards(tester))
    daily = await create(c, client=friend)
    await finish(c, s, daily)
    raise_score(s, daily, 9000)
    for b in await boards(friend):
        assert b["players"] == 2 and b["you"]["mode"] == "daily" and b["you"]["rank"] == 1
        assert b["you"]["words"] == 5 and b["you"]["entry_id"]
    assert s.competition.stats()["boards"] == {"today": 2, "alltime": 2}
    assert s.competition.stats()["daily"]["players"] == 1
    # The boards survive a restart exactly.
    before = await boards(owner), await boards(friend)
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        for client, (today, ever) in zip((owner, friend), before):
            assert restored.competition.daily_board(client) == today
            assert restored.competition.alltime(client) == ever
    finally:
        await restored.close()


async def test_taught_words_never_reach_the_boards(env):
    _, s = fast(env)
    row = {
        "id": "g",
        "player": "p",
        "test": False,
        "legacy": False,
        "ranked": False,
        "day": s.budget.day,
        "started": s.budget.clock(),
        "finished": None,
        "rounds": [{"outcome": "won", "score": 1900}],
    }
    for mode in ("teach", "challenge"):
        s.competition.place({**row, "mode": mode})
    s.competition.place({**row, "mode": "classic", "legacy": True})
    assert s.competition.stats()["boards"] == {"today": 0, "alltime": 0}


async def test_game_past_midnight_counts_for_the_day_it_ended(env):
    c, s = fast(env)
    owner = uid()
    late = datetime(2027, 1, 5, 23, 59, 30, tzinfo=ZoneInfo("America/Chicago")).timestamp()
    s.budget.clock = lambda: late
    g = await create(c, "classic", owner)
    s.budget.clock = lambda: late + 60
    await finish(c, s, g)
    assert s.budget.day == "2027-01-06"
    assert s.competition.daily_board(owner)["you"]["solved"] == 6
    s.budget.clock = lambda: late + 86400 + 60
    assert s.budget.day == "2027-01-07"
    assert s.competition.daily_board(owner)["you"] is None
    assert s.competition.alltime(owner)["you"]["solved"] == 6


def test_board_order_matches_a_full_sort():
    rng = random.Random(13)
    board, games = Board(), {}
    for i in range(4000):
        player = f"p{rng.randrange(300)}"
        if rng.random() < 0.02:
            board.remove(player)
            games.pop(player, None)
            continue
        finished = rng.choice([float("inf"), rng.randrange(50)])
        key = (-rng.randrange(1, 40), finished, rng.randrange(50), f"g{i}")
        games.setdefault(player, []).append(key)
        board.offer(player, key)
    best = {player: min(keys) for player, keys in games.items()}
    assert board.best == best and board.order == sorted(best.values())


async def test_admin_takes_a_cheated_score_off_the_boards(env):
    c, s = fast(env)
    cheat, honest = uid(), uid()
    g = await create(c, "classic", cheat)
    await finish(c, s, g)
    raise_score(s, g, 9000)
    await finish(c, s, await create(c, "classic", honest))
    row = s.competition.daily_board()["entries"][0]
    assert row["player_hash"] == player_key(cheat) and not row["named"]
    body = {"board_players": [row["player_hash"]]}
    assert (await c.post("/v1/admin/hide", json=body)).status_code == 401
    auth = {"Authorization": f"Bearer {s.config.admin_token}"}
    for changed in (1, 0):
        r = await c.post("/v1/admin/hide", json=body, headers=auth)
        assert r.status_code == 200 and r.json() == {"changed": changed}
    # Choosing a name or playing again does not bring the player back, nor does a restart.
    await c.post("/v1/player/name", json={"client_id": cheat, "name": "Zed"})
    await finish(c, s, await create(c, "classic", cheat))
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        for comp in (s.competition, restored.competition):
            for board in (comp.daily_board(cheat), comp.alltime(cheat)):
                assert board["players"] == 1 and board["you"] is None
                assert board["entries"][0]["player_hash"] == player_key(honest)
    finally:
        await restored.close()


async def test_reveal_clock_and_no_target_in_token(env):
    c, s = fast(env)
    clock = [100.0]
    s.clock = lambda: clock[0]
    g = await create(c, "classic")
    assert g["rounds"] == 6
    assert "targets" not in s.tokens.verify(g["game_token"])
    assert (await c.post("/v1/look", json=look(g))).status_code == 409
    assert (await c.post("/v1/round/end", json=end(g))).status_code == 409
    assert not s.jev.calls
    a = await start(c, g)
    clock[0] += 2
    assert await start(c, g) == a
    s.jev.choice = a["word"]["id"]
    await c.post("/v1/look", json=look(g))
    clock[0] = 103.2
    s.jev.delay = 0.02
    await c.post("/v1/look", json=look(g, seq=2))
    clock[0] = 109
    r = (await c.post("/v1/round/end", json={**end(g, outcome="won"), "elapsed_ms": 1})).json()
    assert (r["server_ms"], r["score"], r["game"]["score"]) == (3200, 1680, 1680)
    assert (await c.post("/v1/round/end", json=end(g))).json() == r
    stored = s.drawings[r["drawing_id"]]
    assert stored["point_counts"] == [8, 8] and stored["server_ms"] == 3200


@pytest.mark.parametrize("mode", ["daily", "duel"])
async def test_paste_check_and_fixed_examples(env, mode):
    c, s = fast(env)
    kw = {}
    if mode == "duel":
        owner = uid()
        original = await create(c, "classic", owner)
        await finish(c, s, original)
        kw = (
            await c.post("/v1/challenge", json={"client_id": owner, "game_id": original["game_id"]})
        ).json()
    g = await create(c, mode, **kw)
    r = await start(c, g)
    s.jev.choice = r["word"]["id"]
    assert (await c.post("/v1/look", json=look(g, icl=True))).status_code == 409
    await c.post("/v1/look", json=look(g))
    await c.post("/v1/look", json=look(g, seq=2))
    result = (await c.post("/v1/round/end", json=end(g, outcome="won"))).json()
    assert result["score"] == 0 and result["score_reason"] == "too fast to be drawn"
    assert s.games[g["game_id"]].rounds[0].won
    r = await start(c, g, 1)
    s.jev.choice = next(w["id"] for w in g["deck"] if w["id"] != r["word"]["id"])
    await c.post("/v1/look", json=look(g, index=1, drawing=strokes(count=2), seq=1))
    s.jev.choice = r["word"]["id"]
    await c.post("/v1/look", json=look(g, index=1, drawing=strokes(count=4), seq=2))
    await c.post("/v1/look", json=look(g, index=1, seq=3))
    result = (await c.post("/v1/round/end", json=end(g, index=1, outcome="won"))).json()
    assert result["score"] > 0 and "score_reason" not in result


async def test_final_accusation_removes_score_and_late_win_zero(env):
    c, s = fast(env)
    g = await create(c, "classic")
    r = await start(c, g)
    s.jev.choice = r["word"]["id"]
    await c.post("/v1/look", json=look(g))
    await c.post("/v1/look", json=look(g, seq=2))
    assert s.games[g["game_id"]].rounds[0].score > 0
    s.jev.values = {"rude": 0.99}
    # Use the actual enabled noul identifier.
    s.jev.values = {q["id"]: 0.99 for q in s.data.safety}
    result = (await c.post("/v1/round/end", json=end(g, drawing=strokes(1), outcome="won"))).json()
    assert result["naughty"]["flag"] and result["score"] == result["game"]["score"] == 0
    s.jev.values = {}
    s.clock = lambda: 100
    r = await start(c, g, 1)
    s.jev.choice = r["word"]["id"]
    await c.post("/v1/look", json=look(g, index=1))
    s.clock = lambda: 121
    await c.post("/v1/look", json=look(g, index=1, seq=2))
    result = (await c.post("/v1/round/end", json=end(g, index=1, outcome="won"))).json()
    assert result["score"] == 0 and result["server_ms"] == 21000


async def test_schedule_windows_determinism_and_boundary(env):
    c, s = fast(env)
    comp = s.competition
    beginning = comp.start
    schedule = []
    for i in range(100):
        day = beginning + timedelta(days=i)
        s.budget.clock = lambda d=day: datetime.combine(
            d, datetime.min.time(), ZoneInfo("America/Chicago")
        ).timestamp()
        words = comp.words()
        assert len(words) == 5 and len({w["id"] for w in words}) == 5
        assert words == comp.words()
        schedule.append(words)
        for window, slot in ((12, slice(0, 4)), (21, slice(4, 5))):
            recent = [w["id"] for row in schedule[-window:] for w in row[slot]]
            assert len(recent) == len(set(recent))
    comp.schedule.clear()
    assert comp.words() == schedule[-1]
    future = (day + timedelta(days=1)).isoformat()
    assert (await c.get("/v1/leaderboard/daily", params={"day": future})).status_code == 404
    with pytest.raises(APIError):
        comp.words(future)
    s.budget.clock = lambda: datetime(
        2027, 3, 14, 23, 59, 59, tzinfo=ZoneInfo("America/Chicago")
    ).timestamp()
    if comp.start <= datetime(2027, 3, 14).date():
        first = comp.daily(uid())
        assert first["day"] == "2027-03-14" and first["resets_at"] == "2027-03-15T00:00:00-05:00"
        s.budget.clock = lambda: datetime(
            2027, 3, 15, tzinfo=ZoneInfo("America/Chicago")
        ).timestamp()
        assert comp.daily(uid())["number"] == first["number"] + 1
    assert first["words"] == 5


async def test_daily_attempt_streak_boards_drawings_reports_and_test_exclusion(env):
    c, s = fast(env)
    owner, other, tester = uid(), uid(), uid()
    a = await create(c, client=owner)
    assert (
        await c.post(
            "/v1/game",
            json={
                "mode": "daily",
                "reveal": "round",
                "deck": "everyday",
                "icl": False,
                "client_id": owner,
            },
        )
    ).status_code == 409
    started = (await c.get("/v1/daily", params={"client_id": owner})).json()
    assert started["played"] and started["result"]["score"] == 0
    await finish(c, s, a)
    await c.post("/v1/player/name", json={"client_id": owner, "name": "Maya"})
    raise_score(s, a, 500)
    b = await create(c, client=other)
    await finish(c, s, b)
    t = await create(c, client=tester, test=True)
    await finish(c, s, t)
    daily = (await c.get("/v1/leaderboard/daily", params={"client_id": other})).json()
    assert daily["players"] == 2
    made_up = cute_name(player_key(other))
    assert [(e["name"], e["named"]) for e in daily["entries"]] == [("Maya", True), (made_up, False)]
    assert daily["you"] == daily["entries"][1] and daily["you"]["rank"] == 2
    assert (await c.get("/v1/daily", params={"client_id": other})).json()["result"]["rank"] == 2
    eid = daily["entries"][0]["entry_id"]
    # A player who never chose a name keeps their Daily drawings to themselves.
    assert eid and daily["you"]["entry_id"]
    assert s.competition.daily_board(owner)["entries"][1]["entry_id"] is None
    assert (
        await c.get(f"/v1/leaderboard/daily/entry/{eid}", params={"client_id": tester})
    ).status_code == 403
    shown = (await c.get(f"/v1/leaderboard/daily/entry/{eid}", params={"client_id": other})).json()
    assert len(shown["rounds"]) == 5 and all("strokes" in r for r in shown["rounds"])
    row = s.competition.rows["games"][a["game_id"]]["rounds"][0]
    row["final_safety_max"] = 0.5
    assert "strokes" not in s.competition.entry(eid, owner)["rounds"][0]
    row["final_safety_max"] = 0.02
    s.reported.add(row["drawing_id"])
    assert "strokes" not in s.competition.entry(eid, owner)["rounds"][0]
    alltime = (await c.get("/v1/leaderboard/alltime", params={"client_id": tester})).json()
    assert alltime["players"] == 2 and alltime["you"] is None
    assert s.competition.profile(tester) == {
        "name": cute_name(player_key(tester)),
        "named": False,
        "streak": 0,
        "days": 0,
        "best": 0,
    }
    assert s.competition.profile(owner)["streak"] == 1
    assert (await c.post(f"/v1/leaderboard/daily/entry/{eid}/report")).status_code == 200
    first = s.competition.daily_board()["entries"][0]
    assert first["name"] == cute_name(player_key(owner)) and first["entry_id"] is None
    day = s.budget.clock()
    s.budget.clock = lambda: day + 86400
    second = await create(c, client=owner)
    await finish(c, s, second, win=False)
    assert s.competition.profile(owner)["streak"] == 2
    s.budget.clock = lambda: day + 86400 * 3
    assert s.competition.profile(owner)["streak"] == 0
    stats = s.competition.stats()
    assert stats["names"]["set"] == 1
    assert s.competition.alltime()["players"] == 2


async def test_ties_top100_and_thousand_reads_no_io(env, monkeypatch):
    c, s = fast(env)
    for i in range(105):
        g = await create(c, client=uid())
        row = s.competition.rows["games"][g["game_id"]]
        row["finished"] = s.budget.clock() + 1 + i / 1000
        row["rounds"][0] = {"outcome": "won", "score": 1000, "server_ms": 10000}
        s.competition.place(row)
        s.competition.put("players", row["player"], {"name": f"Player {i}"})
    assert s.competition.name(s.competition.daily_rows(s.budget.day)[0]["player"]) == "Player 0"
    board = s.competition.daily_board()
    assert [e["name"] for e in board["entries"]] == [f"Player {i}" for i in range(100)]
    assert [e["rank"] for e in board["entries"]] == list(range(1, 101))
    await s.queue.join()

    def fail(*args):
        pytest.fail("Public leaderboard read touched storage")

    monkeypatch.setattr(s.persistence.store, "read", fail)
    monkeypatch.setattr(s.persistence.store, "read_bytes", fail)
    for _ in range(1000):
        response = await c.get("/v1/leaderboard/daily")
        assert response.status_code == 200 and response.json()["players"] == 105
    assert (await c.get("/v1/leaderboard/alltime")).json()["players"] == 105


async def test_names_validation_limit_moderation_and_concurrency(env):
    c, s = fast(env)
    player = uid()
    for name in ("a", "a@b", "\nMaya", "x" * 21):
        r = await c.post("/v1/player/name", json={"client_id": player, "name": name})
        assert r.status_code == 422 and r.json()["reason"] == "bad_name"
    assert not s.jev.calls
    s.jev.values["name_rude"] = 1
    r = await c.post("/v1/player/name", json={"client_id": player, "name": "bad"})
    assert r.status_code == 422 and r.json()["message"] == "STOP BEING SO NAUGHTY!"
    assert s.competition.profile(player)["name"] == cute_name(player_key(player))
    s.jev.values["name_rude"] = 0
    results = await asyncio.gather(
        *(
            c.post("/v1/player/name", json={"client_id": player, "name": n})
            for n in ("李明", "O'Neil_2", "Maya.", "Fourth")
        )
    )
    assert [r.status_code for r in results] == [200, 200, 200, 422]
    assert results[-1].json()["reason"] == "limit"
    assert s.competition.stats()["names"]["rejected"] == 6


async def test_challenge_ownership_practice_compare_hides_and_no_storage_reads(env, monkeypatch):
    c, s = fast(env)
    owner, friend = uid(), uid()
    g = await create(c, "classic", owner)
    body = {"client_id": owner, "game_id": g["game_id"]}
    assert (await c.post("/v1/challenge", json=body)).status_code == 409
    await finish(c, s, g)
    assert (await c.post("/v1/challenge", json={**body, "client_id": friend})).status_code == 403
    response = await c.post("/v1/challenge", json=body)
    assert response.status_code == 200
    cid = response.json()["challenge_id"]
    assert (await c.post("/v1/challenge", json=body)).json() == response.json()
    landing = (await c.get(f"/v1/challenge/{cid}", params={"client_id": friend})).json()
    made_up = cute_name(player_key(owner))
    assert landing["players"] == 1 and landing["creator"] == made_up and "compare" not in landing
    assert landing["entries"][0]["name"] == made_up and not landing["entries"][0]["named"]
    assert all(w["label"] not in json.dumps(landing) for w in s.games[g["game_id"]].targets)
    duel = await create(c, "duel", friend, challenge_id=cid)
    assert duel["ranked"]
    practice = await create(c, "duel", friend, challenge_id=cid)
    assert not practice["ranked"]
    assert "compare" not in s.competition.challenge(cid, friend)
    await finish(c, s, duel)
    await s.queue.join()

    def fail(*args):
        pytest.fail("Challenge read touched storage")

    monkeypatch.setattr(s.persistence.store, "read", fail)
    shown = (await c.get(f"/v1/challenge/{cid}", params={"client_id": friend})).json()
    assert shown["played"] and shown["players"] == 2 and len(shown["compare"]) == 6
    assert all("strokes" in r["creator"] and "strokes" in r["you"] for r in shown["compare"])
    assert s.competition.stats()["challenges"] == {"created": 1, "played": 1}
    assert (await c.post(f"/v1/challenge/{cid}/report")).status_code == 200
    assert (await c.get(f"/v1/challenge/{cid}")).status_code == 404
    assert (
        await c.post("/v1/round/start", json={"game_token": practice["game_token"], "round": 0})
    ).status_code == 404


async def test_the_creator_hears_how_friends_did(env):
    c, s = fast(env)
    owner, ann, bob = uid(), uid(), uid()

    async def sent(client=owner, service=None):
        if service:
            return service.competition.sent_challenges(client)["challenges"]
        r = await c.get("/v1/challenges", params={"client_id": client})
        assert r.status_code == 200, r.text
        return r.json()["challenges"]

    async def challenge(**kw):
        g = await create(c, "classic", owner, **kw)
        await finish(c, s, g)
        return g, s.competition.create_challenge(owner, g["game_id"])["challenge_id"]

    assert await sent() == [] and (await c.get("/v1/challenges")).status_code == 422
    game, cid = await challenge()
    # Nobody has finished yet: own practice and a game still being played do not count.
    await finish(c, s, await create(c, "duel", owner, challenge_id=cid))
    playing = await create(c, "duel", ann, challenge_id=cid)
    assert await sent() == []
    await finish(c, s, playing)
    raise_score(s, playing, 600)
    total = s.competition.score(s.competition.rows["games"][game["game_id"]])
    best = s.competition.score(s.competition.rows["games"][playing["game_id"]])
    [row] = await sent()
    assert (row["challenge_id"], row["score"], row["friends"]) == (cid, total, 1)
    assert row["best"] == {"name": cute_name(player_key(ann)), "score": best}
    # A replay never counts again, and a weaker second friend does not become the best one.
    replay = await create(c, "duel", ann, challenge_id=cid)
    await finish(c, s, replay)
    raise_score(s, replay, 9000)
    await finish(c, s, await create(c, "duel", bob, challenge_id=cid), win=False)
    [row] = await sent()
    assert row["friends"] == 2 and row["best"]["score"] == best
    # The challenge played most recently comes first. Friends see nothing of it.
    _, later = await challenge()
    await finish(c, s, await create(c, "duel", bob, challenge_id=later))
    assert [r["challenge_id"] for r in await sent()] == [later, cid]
    assert await sent(ann) == await sent(bob) == []
    # Test challenges stay out, a restart keeps the list, and a reported challenge leaves it.
    _, test = await challenge(test=True)
    await finish(c, s, await create(c, "duel", ann, challenge_id=test))
    before = await sent()
    assert len(before) == 2
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        assert await sent(service=restored) == before
    finally:
        await restored.close()
    assert (await c.post(f"/v1/challenge/{later}/report")).status_code == 200
    assert [r["challenge_id"] for r in await sent()] == [cid]


async def test_test_challenges_and_shares_restart_buffered(env, monkeypatch):
    c, s = fast(env)
    owner, friend = uid(), uid()
    g = await create(c, "classic", owner, test=True)
    await finish(c, s, g)
    cid = (
        await c.post("/v1/challenge", json={"client_id": owner, "game_id": g["game_id"]})
    ).json()["challenge_id"]
    duel = await create(c, "duel", friend, challenge_id=cid)
    assert s.games[duel["game_id"]].test and not duel["ranked"]
    await finish(c, s, duel)
    assert s.competition.challenge(cid, friend)["players"] == 0
    assert s.competition.stats()["challenges"] == {"created": 0, "played": 0}
    share = (
        await c.post(
            "/v1/share", json={"kind": "duel", "client_id": friend, "game_id": duel["game_id"]}
        )
    ).json()
    assert (await c.get("/v1/share/" + share["share_id"])).json()["kind"] == "duel"
    assert s.sharing.stats()["total"]["created"]["duel"] == 0
    assert len(s.persistence.store.list("competition/games")) == 2
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        assert restored.competition.challenge(cid, friend)["players"] == 0
        assert restored.competition.stats()["challenges"] == {"created": 0, "played": 0}
        assert (await restored.sharing.get(share["share_id"]))["kind"] == "duel"
        assert restored.competition.create_challenge(owner, g["game_id"])["challenge_id"] == cid
        restored.competition.hide_challenge(cid)
        restored.competition.put("players", player_key(owner), {"name": "Maya"})
        restored.competition.hide_name(player_key(owner))
        await restored.competition.flush()
    finally:
        await restored.close()
    again = Service(s.config, jev_factory=FakeJev)
    await again.start()
    try:
        with pytest.raises(APIError):
            again.competition.challenge(cid)
        assert again.competition.profile(owner)["name"] == cute_name(player_key(owner))
    finally:
        await again.close()


async def test_daily_shares_no_spoilers_until_tomorrow_and_admin_hide(env):
    c, s = fast(env)
    owner = uid()
    g = await create(c, client=owner)
    await finish(c, s, g)
    body = {"kind": "daily", "client_id": owner, "game_id": g["game_id"]}
    response = await c.post("/v1/share", json=body)
    assert response.status_code == 200, response.text
    sid = response.json()["share_id"]
    assert (await c.post("/v1/share", json=body)).json() == response.json()
    payload = (await c.get(f"/v1/share/{sid}")).json()
    assert payload["kind"] == "daily" and "rounds" not in payload
    assert len(payload["grid"]) == 5 and len(payload["text"].splitlines()) == 3
    assert all(w["label"] not in json.dumps(payload) for w in s.games[g["game_id"]].targets)
    today = s.budget.clock()
    s.budget.clock = lambda: today + 86400
    payload = (await c.get(f"/v1/share/{sid}")).json()
    assert len(payload["rounds"]) == 5 and all("strokes" in r for r in payload["rounds"])
    await c.post("/v1/player/name", json={"client_id": owner, "name": "Maya"})
    hidden = await c.post(
        "/v1/admin/hide",
        headers={"Authorization": "Bearer test-admin"},
        json={"names": [player_key(owner)], "share_ids": [sid]},
    )
    assert hidden.json()["changed"] == 2
    assert (await c.get(f"/v1/share/{sid}")).status_code == 404
    assert s.competition.profile(owner)["name"] == cute_name(player_key(owner))


def test_required_seed_and_start(monkeypatch):
    monkeypatch.delenv("DAILY_SEED", raising=False)
    monkeypatch.setenv("TYPESAFE_API_KEY", "fake")
    with pytest.raises(RuntimeError, match="DAILY_SEED"):
        Config.from_env()


async def test_test_daily_does_not_consume_real_attempt_and_stats(env):
    c, s = fast(env)
    owner = uid()
    test = await create(c, client=owner, test=True)
    await finish(c, s, test)
    assert s.competition.daily(owner)["played"] is False
    assert s.competition.daily_board(owner)["players"] == 0
    assert s.competition.stats()["daily"] == {"players": 0, "finishes": 0, "average_score": 0}
    real = await create(c, client=owner)
    await finish(c, s, real, win=False)
    assert s.competition.stats()["daily"] == {"players": 1, "finishes": 1, "average_score": 0}
    assert s.competition.profile(owner)["streak"] == s.competition.profile(owner)["days"] == 1
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        assert restored.competition.daily(owner)["played"]
        assert restored.competition.profile(owner)["days"] == 1
        with pytest.raises(APIError) as error:
            await restored.create_game(
                GameRequest(
                    reveal="round", mode="daily", deck="everyday", icl=False, client_id=owner
                )
            )
        assert error.value.body["error"] == "already_played"
    finally:
        await restored.close()


async def test_daily_old_share_paths_cannot_spoil_and_expiry(env):
    c, s = fast(env)
    owner = uid()
    g = await create(c, client=owner)
    await start(c, g)
    ended = (await c.post("/v1/round/end", json=end(g))).json()
    for kind in ("doodle", "game"):
        response = await c.post(
            "/v1/share",
            json={
                "kind": kind,
                "client_id": owner,
                "drawing_id": ended["drawing_id"],
                "game_id": g["game_id"],
            },
        )
        assert response.status_code == 422
    now = s.budget.clock()
    s.budget.clock = lambda: now + 86400
    assert (
        await c.post("/v1/round/start", json={"game_token": g["game_token"], "round": 1})
    ).status_code == 409
    first_day = s.competition.start.isoformat()
    assert len(s.competition.daily_rows(first_day)) == 1
    assert s.competition.daily_board(day=first_day)["players"] == 0


async def test_competition_mutations_journaled_and_failed_upload_retains_latest(env, monkeypatch):
    _, s = fast(env)
    comp = s.competition
    raw = comp.store.backend
    original = raw.write
    player = uid()
    key = player_key(player)
    path = f"competition/players/{key}.json"

    def failed(*args):
        raise OSError("injected")

    monkeypatch.setattr(raw, "write", failed)
    comp.put("players", key, {"name": "First"})
    await comp.store.pump()
    comp.hide_name(key)
    await comp.flush(wait=False)
    assert json.loads(comp.store.read(path))["hidden"]
    assert path in comp.store.pending
    monkeypatch.setattr(raw, "write", original)
    await comp.flush()
    assert json.loads(raw.read(path))["hidden"]
    assert not comp.dirty


async def test_all_new_public_reads_use_memory_and_reports_share_allowance(env, monkeypatch):
    c, s = fast(env)
    owner = uid()
    g = await create(c, client=owner)
    await finish(c, s, g)
    await c.post("/v1/player/name", json={"client_id": owner, "name": "Maya"})
    eid = s.competition.daily_board(owner)["you"]["entry_id"]
    sid = (
        await c.post(
            "/v1/share", json={"kind": "daily", "client_id": owner, "game_id": g["game_id"]}
        )
    ).json()["share_id"]
    classic = await create(c, "classic", owner)
    await finish(c, s, classic)
    cid = s.competition.create_challenge(owner, classic["game_id"])["challenge_id"]
    await s.queue.join()
    reads = []
    original = s.persistence.store.read
    monkeypatch.setattr(
        s.persistence.store, "read", lambda path: (reads.append(path), original(path))[1]
    )
    for path in (
        "/v1/daily",
        "/v1/player",
        "/v1/leaderboard/daily",
        "/v1/leaderboard/alltime",
        f"/v1/leaderboard/daily/entry/{eid}",
        f"/v1/challenge/{cid}",
        f"/v1/share/{sid}",
    ):
        r = await c.get(path, params={"client_id": owner})
        assert r.status_code == 200, r.text
    assert reads == []
    for _ in range(10):
        assert (await c.post(f"/v1/player/{player_key(owner)}/report")).status_code == 200
    assert (await c.post(f"/v1/challenge/{cid}/report")).status_code == 429
    assert s.competition.challenge(cid)["creator"] == cute_name(player_key(owner))


async def test_admin_challenge_hide_and_daily_share_hide_survive_restart(env):
    c, s = fast(env)
    owner = uid()
    classic = await create(c, "classic", owner)
    await finish(c, s, classic)
    cid = s.competition.create_challenge(owner, classic["game_id"])["challenge_id"]
    daily = await create(c, client=owner)
    await finish(c, s, daily)
    sid = (
        await c.post(
            "/v1/share", json={"kind": "daily", "client_id": owner, "game_id": daily["game_id"]}
        )
    ).json()["share_id"]
    body = {"challenge_ids": [cid, cid], "share_ids": [sid]}
    assert (await c.post("/v1/admin/hide", json=body)).status_code == 401
    response = await c.post(
        "/v1/admin/hide", headers={"Authorization": "Bearer test-admin"}, json=body
    )
    assert response.json() == {"changed": 2}
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        with pytest.raises(APIError):
            restored.competition.challenge(cid)
        with pytest.raises(APIError):
            await restored.sharing.get(sid)
        assert restored.sharing.stats()["total"]["created"]["daily"] == 1
    finally:
        await restored.close()
