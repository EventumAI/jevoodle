"""Offline S1 contract checks, including real HTTP streaming through all middleware."""

import asyncio
import copy
import json
import math
import socket
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path

import httpx
import pytest
import uvicorn
from conftest import FakeJev

from jevoodle.app import create_app
from jevoodle.beat import (
    BEAT_BUZZ_GRACE_MS,
    BEAT_IDLE_SECONDS,
    BEAT_MAX_UNFINISHED_GAMES,
    BEAT_SWEEP_SECONDS,
    beat_key,
)
from jevoodle.competition import CHICAGO, player_key
from jevoodle.models import ShareRequest
from jevoodle.service import Service
from scripts.build_beat_pool import build

ROOT = Path(__file__).resolve().parents[2]


class Clock:
    def __init__(self):
        self.value = time.time()

    def __call__(self):
        return self.value

    def advance(self, ms):
        self.value += ms / 1000

    async def sleep(self, seconds):
        self.advance(seconds * 1000 + 0.001)
        await asyncio.sleep(0)


@pytest.fixture
async def beat_env(env):
    c, s = env
    s.rate.rate = s.rate.burst = 100000
    clock = Clock()
    s.budget.clock = clock
    s.beat.sleep = clock.sleep
    return c, s, clock


async def create(c, owner=None, **kw):
    owner = owner or str(uuid.uuid4())
    r = await c.post("/v1/beat", json={"client_id": owner, **kw})
    assert r.status_code == 200, r.text
    assert set(r.json()) == {"game_id", "rounds"}
    assert r.json()["rounds"] == 6
    return r.json()["game_id"], owner


async def post(c, gid, owner, index, action, **kw):
    return await c.post(f"/v1/beat/{gid}/round/{index}/{action}", json={"client_id": owner, **kw})


async def finish(c, s, clock, gid, owner, *, wins=6, elapsed=100, wrong=0):
    """Rounds below `wins` are right picks; the next `wrong` rounds tap and pick a
    wrong word; the rest never tap."""
    for i in range(6):
        assert (await post(c, gid, owner, i, "start")).status_code == 200
        clock.advance(elapsed)
        sketch = s.beat.pool[s.beat.active[gid]["rounds"][i]["sketch_id"]]
        option = None
        if i < wins + wrong:
            assert (await post(c, gid, owner, i, "buzz", shown_ms=elapsed)).status_code == 200
            option = sketch["word_id"] if i < wins else "not-" + sketch["word_id"]
        r = await post(c, gid, owner, i, "answer", option_id=option)
        assert r.status_code == 200, r.text
    return r.json()


def test_pool_matches_page_rule_and_sources(tmp_path):
    index = ROOT / "web/public/jevoodle/beat.json"
    public = ROOT / "web/public/jevoodle"
    files = json.loads(index.read_text())["files"]
    assert len(files) == 50
    source, expected = [], {}
    for file in files:
        path = file["path"]
        source.extend(json.loads((index.parent / path).read_text())["drawings"])
    assert len(source) == 394
    for sketch in source:
        looks = sketch["timeline"]
        choices = [look["top3"][0]["id"] if look["top3"] else "" for look in looks]
        times = [
            look["t"]
            for i, look in enumerate(looks[:-1])
            if choices[i] == sketch["word_id"]
            and look["confidence"] >= 0.5
            and choices[i + 1] == sketch["word_id"]
        ]
        if times and choices[-1] == sketch["word_id"]:
            expected[sketch["id"]] = times[0]
    output = tmp_path / "beat.json"
    build(index, output)
    assert output.read_bytes() == (ROOT / "server/data/beat.json").read_bytes()
    pool = json.loads(output.read_text())
    assert len(pool) == 300
    assert {s["id"]: s["jev_ms"] for s in pool} == expected
    for s in pool:
        assert set(s) == {
            "id",
            "word_id",
            "label",
            "duration_ms",
            "strokes",
            "timeline",
            "options",
            "jev_ms",
        }
        assert len(s["options"]) == 4
        assert len({o["id"] for o in s["options"]}) == 4
        assert s["word_id"] in {o["id"] for o in s["options"]}


def test_builder_refuses_unexpected_count(tmp_path):
    source = tmp_path / "index.json"
    source.write_text('{"files": []}')
    output = tmp_path / "beat.json"
    output.write_text("untouched")
    with pytest.raises(SystemExit, match="Expected 300"):
        build(source, output)
    assert output.read_text() == "untouched"


async def test_new_game_start_and_transform(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    row = s.beat.active[gid]
    sketches = [s.beat.pool[r["sketch_id"]] for r in row["rounds"]]
    assert len({sk["word_id"] for sk in sketches}) == 6
    original = copy.deepcopy(sketches)
    transform = row["transform"]
    assert 0.9 <= transform["scale"] <= 1.1
    assert all(-20 <= transform[axis] <= 20 for axis in ("x", "y"))
    for i, sketch in enumerate(sketches):
        r = await post(c, gid, owner, i, "start")
        assert r.status_code == 200
        body = r.json()
        assert set(body) == {"strokes", "options", "duration_ms"}
        assert all(set(o) == {"id", "label"} for o in body["options"])
        assert sorted(body["options"], key=lambda o: o["id"]) == sorted(
            sketch["options"], key=lambda o: o["id"]
        )
        assert body["strokes"] != sketch["strokes"]
        for changed, raw in zip(body["strokes"], sketch["strokes"]):
            assert changed["t"] == raw["t"]
            assert all(v == round(v, 1) for axis in ("x", "y") for v in changed[axis])
            for axis in ("x", "y"):
                assert all(
                    abs(v - (old * transform["scale"] + transform[axis])) <= 1.55
                    for v, old in zip(changed[axis], raw[axis])
                )
            for j in range(len(raw["t"])):
                dx = changed["x"][j] - (raw["x"][j] * transform["scale"] + transform["x"])
                dy = changed["y"][j] - (raw["y"][j] * transform["scale"] + transform["y"])
                assert math.hypot(dx, dy) <= 1.5 + math.sqrt(2) * 0.05
        assert row["rounds"][i]["started"] == clock()
        assert (await post(c, gid, owner, i, "answer", option_id=None)).status_code == 200
    assert sketches == original
    assert s.jev.calls == []
    assert not s.games and not s.admission.active
    assert sum(s.budget.spend.values()) == 0


async def test_stream_clock_projection_reconnect_and_stop(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    await post(c, gid, owner, 0, "start")
    rnd = s.beat.active[gid]["rounds"][0]
    sketch = s.beat.pool[rnd["sketch_id"]]
    sent = []
    async for event in s.beat.looks(gid, 0, owner, -1):
        assert event.startswith("event: look\ndata: ") and event.endswith("\n\n")
        look = json.loads(event.split("data: ", 1)[1])
        assert set(look) == {"t", "top3", "confidence", "choice"}
        assert all(set(g) == {"id", "label", "p"} for g in look["top3"])
        assert s.beat.elapsed(rnd) >= look["t"] - 200
        sent.append(look)
    assert [r["t"] for r in sent] == [r["t"] for r in sketch["timeline"]]
    assert "target_" not in json.dumps(sent)
    assert sketch["id"] not in json.dumps(sent)
    assert s.beat.elapsed(rnd) >= sketch["duration_ms"] + 4000
    gid, owner = await create(c)
    await post(c, gid, owner, 0, "start")
    stream = s.beat.looks(gid, 0, owner, -1)
    first = json.loads((await anext(stream)).split("data: ", 1)[1])
    await stream.aclose()
    reconnected = s.beat.looks(gid, 0, owner, first["t"])
    second = json.loads((await anext(reconnected)).split("data: ", 1)[1])
    assert second["t"] > first["t"]
    assert s.beat.elapsed(s.beat.active[gid]["rounds"][0]) >= second["t"] - 200
    await post(c, gid, owner, 0, "buzz", shown_ms=0)
    with pytest.raises(StopAsyncIteration):
        await anext(reconnected)
    assert [e async for e in s.beat.looks(gid, 0, owner, -1)] == []


async def test_answer_stops_stream_without_buzz(beat_env):
    c, s, _ = beat_env
    gid, owner = await create(c)
    await post(c, gid, owner, 0, "start")
    stream = s.beat.looks(gid, 0, owner, -1)
    await anext(stream)
    await post(c, gid, owner, 0, "answer", option_id=None)
    with pytest.raises(StopAsyncIteration):
        await anext(stream)


async def test_stream_is_incremental_through_real_http_and_middleware(env):
    c, s = env
    gid, owner = await create(c)
    app = create_app(s.config, service=s)
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen(128)
    sock.setblocking(False)
    port = sock.getsockname()[1]
    server = uvicorn.Server(
        uvicorn.Config(app, lifespan="off", access_log=False, log_level="error")
    )
    task = asyncio.create_task(server.serve(sockets=[sock]))
    try:
        async with asyncio.timeout(5):
            while not server.started:
                await asyncio.sleep(0.01)
        async with httpx.AsyncClient(base_url=f"http://127.0.0.1:{port}", timeout=5) as live:
            assert (await post(live, gid, owner, 0, "start")).status_code == 200
            begin = time.monotonic()
            async with live.stream(
                "GET",
                f"/v1/beat/{gid}/round/0/looks",
                params={"client_id": owner},
                headers={"Origin": "http://localhost:3000"},
            ) as response:
                assert response.status_code == 200
                assert response.headers["content-type"].startswith("text/event-stream")
                assert response.headers["cache-control"] == "no-cache"
                assert response.headers["x-accel-buffering"] == "no"
                assert response.headers["access-control-allow-origin"] == "http://localhost:3000"
                assert "content-length" not in response.headers
                events = []
                async for line in response.aiter_lines():
                    if not line.startswith("data: "):
                        continue
                    events.append((time.monotonic(), json.loads(line[6:])))
                    if len(events) == 2:
                        assert (
                            await post(live, gid, owner, 0, "buzz", shown_ms=0)
                        ).status_code == 200
                assert len(events) == 2
                assert events[1][0] - events[0][0] >= 0.1
                assert events[0][0] - begin < 1
                assert time.monotonic() - begin < 2
    finally:
        server.should_exit = True
        await asyncio.wait_for(task, 5)
        sock.close()


@pytest.mark.parametrize(
    ("elapsed", "shown", "expected"),
    [(2000, 9999, 2000), (2000, 0, 1250), (100, 0, 0), (2000, 1700, 1700)],
)
async def test_buzz_clamp(beat_env, elapsed, shown, expected):
    c, s, clock = beat_env
    gid, owner = await create(c)
    await post(c, gid, owner, 0, "start")
    clock.advance(elapsed)
    r = await post(c, gid, owner, 0, "buzz", shown_ms=shown)
    assert r.status_code == 200
    assert r.json()["player_ms"] == pytest.approx(expected, abs=0.001)
    assert BEAT_BUZZ_GRACE_MS == 750
    assert (await post(c, gid, owner, 0, "buzz", shown_ms=shown)).status_code == 409


@pytest.mark.parametrize("case", ["late", "wrong", "no_tap", "null", "on_deadline", "correct"])
async def test_answer_timing_and_retry(beat_env, case):
    c, s, clock = beat_env
    gid, owner = await create(c)
    await post(c, gid, owner, 0, "start")
    sketch = s.beat.pool[s.beat.active[gid]["rounds"][0]["sketch_id"]]
    if case != "no_tap":
        clock.advance(125)
        await post(c, gid, owner, 0, "buzz", shown_ms=125)
    if case == "late":
        clock.advance(5001)
    elif case == "on_deadline":
        clock.advance(5000)
    option = None if case == "null" else "wrong" if case == "wrong" else sketch["word_id"]
    r = await post(c, gid, owner, 0, "answer", option_id=option)
    assert r.status_code == 200
    result = r.json()
    valid = case in ("correct", "on_deadline")
    assert result["correct"] == valid
    assert result["beat"] == valid
    assert result["player_ms"] == (125 if valid else None)
    assert result["margin_ms"] == (sketch["jev_ms"] - 125 if valid else 0)
    assert result["timeline"] == sketch["timeline"]
    assert (await post(c, gid, owner, 0, "answer", option_id=sketch["word_id"])).json() == result
    assert (await post(c, gid, owner, 0, "buzz", shown_ms=0)).status_code == 409
    reloaded = (await c.get(f"/v1/beat/{gid}", params={"client_id": owner})).json()
    assert reloaded["rounds"] == [result, None, None, None, None, None]
    assert not reloaded["finished"] and "summary" not in reloaded


async def test_order_ownership_expiry_and_errors(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    foreign = str(uuid.uuid4())
    for action, fields in [
        ("start", {}),
        ("buzz", {"shown_ms": 0}),
        ("answer", {"option_id": None}),
    ]:
        r = await post(c, gid, owner, 1, action, **fields)
        assert r.status_code == 409 and r.json()["error"] == "round_out_of_order"
        assert (await post(c, gid, foreign, 0, action, **fields)).status_code == 403
    for tail in ("", "/round/0/looks"):
        assert (
            await c.get(f"/v1/beat/{gid}{tail}", params={"client_id": foreign})
        ).status_code == 403
    assert (await c.get("/v1/beat/missing", params={"client_id": owner})).status_code == 404
    for i in (-1, 6):
        assert (await post(c, gid, owner, i, "start")).status_code == 422
    assert (await post(c, gid, owner, 0, "buzz", shown_ms=0)).status_code == 409
    assert (await post(c, gid, owner, 0, "answer", option_id=None)).status_code == 409
    assert (
        await c.get(f"/v1/beat/{gid}/round/0/looks", params={"client_id": owner})
    ).status_code == 409
    await post(c, gid, owner, 0, "start")
    assert (await post(c, gid, owner, 0, "start")).json()["error"] == "round_already_started"
    for value in (-1, "NaN", "Infinity"):
        assert (await post(c, gid, owner, 0, "buzz", shown_ms=value)).status_code == 422
    assert (
        await c.get(f"/v1/beat/{gid}/round/0/looks", params={"client_id": owner, "since": "NaN"})
    ).status_code == 422
    duration = s.beat.pool[s.beat.active[gid]["rounds"][0]["sketch_id"]]["duration_ms"]
    clock.advance(duration + 4001)
    assert (await post(c, gid, owner, 0, "buzz", shown_ms=0)).json()["error"] == "round_closed"
    clock.advance(BEAT_IDLE_SECONDS * 1000)
    assert (await c.get(f"/v1/beat/{gid}", params={"client_id": owner})).status_code == 410
    assert s.beat.board(owner)["players"] == 0


async def test_successful_activity_renews_idle_deadline(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    for _ in range(2):
        clock.advance((BEAT_IDLE_SECONDS - 1) * 1000)
        assert (await c.get(f"/v1/beat/{gid}", params={"client_id": owner})).status_code == 200
    clock.advance(BEAT_IDLE_SECONDS * 1000)
    assert (await post(c, gid, owner, 0, "start")).status_code == 410


async def test_boards_best_game_ranking_names_test_and_admin_hide(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    assert s.beat.board(owner)["players"] == 0
    result = await finish(c, s, clock, gid, owner, wins=3)
    assert result["summary"]["beats"] == 3
    assert result["summary"]["daily_rank"] == result["summary"]["alltime_rank"] == 1
    first = s.beat.rows[gid]
    assert beat_key(first) == (-3, -first["margin_ms"])
    gid2, _ = await create(c, owner)
    await finish(c, s, clock, gid2, owner, wins=0)
    for kind in ("daily", "alltime"):
        board = (await c.get(f"/v1/leaderboard/beat/{kind}", params={"client_id": owner})).json()
        assert board["players"] == 1 and board["you"] == board["entries"][0]
        assert set(board["you"]) == {
            "rank",
            "player_hash",
            "name",
            "named",
            "beats",
            "correct",
            "wrong",
            "score",
            "rounds",
            "margin_ms",
        }
        assert board["you"]["beats"] == 3 and board["you"]["margin_ms"] == first["margin_ms"]
        assert board["you"]["name"] == s.competition.name(player_key(owner))
    gid3, _ = await create(c, owner)
    await finish(c, s, clock, gid3, owner)
    assert s.beat.board(owner)["you"]["beats"] == 6
    s.competition.put("players", player_key(owner), {"name": "Test Name"})
    assert s.beat.board(owner)["you"]["name"] == "Test Name"
    assert s.beat.board(owner)["you"]["named"]
    s.competition.hide_name(player_key(owner))
    assert not s.beat.board(owner)["you"]["named"]
    testid, _ = await create(c, owner, test=True)
    test = await finish(c, s, clock, testid, owner)
    assert test["summary"]["daily_rank"] is None and test["summary"]["alltime_rank"] is None
    assert s.beat.board(owner)["players"] == 1
    hidden = await c.post(
        "/v1/admin/hide",
        headers={"Authorization": "Bearer test-admin"},
        json={"board_players": [player_key(owner)]},
    )
    assert hidden.status_code == 200
    for daily in (False, True):
        assert s.beat.board(owner, daily=daily)["players"] == 0
    gid4, _ = await create(c, owner)
    result = await finish(c, s, clock, gid4, owner)
    assert result["summary"]["alltime_rank"] is None
    assert s.beat.board(owner)["players"] == 0
    stats = (await c.get("/v1/admin/stats", headers={"Authorization": "Bearer test-admin"})).json()
    assert stats["beat"] == {
        "games": {"created": 4, "finished": 4},
        "test_games": {"created": 1, "finished": 1},
    }
    assert s.jev.calls == []


async def test_board_key_controls_both_boards_and_top100(beat_env, monkeypatch):
    c, s, clock = beat_env
    gid, owner = await create(c)
    await finish(c, s, clock, gid, owner, wins=0)
    source = s.beat.rows[gid]
    for i in range(105):
        row = {
            **source,
            "id": f"row-{i}",
            "player": player_key(f"player-{i}"),
            "beats": i % 7,
            "margin_ms": i,
        }
        s.competition.put("beat", row["id"], row)
        s.beat.place(row)
    for daily in (False, True):
        board = s.beat.board("player-0", daily=daily)
        assert board["players"] == 106 and len(board["entries"]) == 100
        assert board["you"]["rank"] > 100
        scores = [(e["beats"], e["margin_ms"]) for e in board["entries"]]
        assert scores == sorted(scores, reverse=True)
    monkeypatch.setattr("jevoodle.beat.beat_key", lambda row: (-row["margin_ms"],))
    s.beat.today.clear()
    s.beat.ever = type(s.beat.ever)()
    for row in s.beat.rows.values():
        s.beat.place(row)
    for daily in (False, True):
        assert s.beat.board(daily=daily)["entries"][0]["margin_ms"] == 104


async def test_finish_day_reload_and_active_restart(beat_env):
    c, s, clock = beat_env
    tomorrow = datetime.fromtimestamp(clock(), CHICAGO).date() + timedelta(days=1)
    midnight = datetime.combine(tomorrow, datetime.min.time(), CHICAGO).timestamp()
    clock.value = midnight - 1
    gid, owner = await create(c)
    clock.advance(2000)
    await finish(c, s, clock, gid, owner)
    assert s.beat.board(owner, daily=True)["day"] == tomorrow.isoformat()
    assert (
        s.beat.board(owner, daily=True, day=(tomorrow - timedelta(days=1)).isoformat())["players"]
        == 0
    )
    active, _ = await create(c, owner)
    await post(c, active, owner, 0, "start")
    clock.advance(1000)
    await post(c, active, owner, 0, "buzz", shown_ms=1000)
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    restored.budget.clock = clock
    await restored.start()
    try:
        for daily in (False, True):
            assert restored.beat.board(owner, daily=daily) == s.beat.board(owner, daily=daily)
        assert restored.beat.get(gid, owner) == s.beat.get(gid, owner)
        assert restored.beat.active == {}
        app = create_app(restored.config, service=restored)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            missing = await client.get(f"/v1/beat/{active}", params={"client_id": owner})
            assert missing.status_code == 404 and missing.json()["error"] == "game_not_found"
        assert restored.beat.stats() == {
            "games": {"created": 0, "finished": 1},
            "test_games": {"created": 0, "finished": 0},
        }
        clock.advance(BEAT_IDLE_SECONDS * 1000)
        assert restored.beat.get(gid, owner)["finished"]
        restored.competition.take_off_boards(player_key(owner))
        await restored.competition.flush()
    finally:
        await restored.close()
    again = Service(s.config, jev_factory=FakeJev)
    again.budget.clock = clock
    await again.start()
    try:
        assert again.beat.board(owner)["players"] == 0
        assert again.beat.board(owner, daily=True)["players"] == 0
    finally:
        await again.close()


@pytest.mark.parametrize("wins", [0, 6])
async def test_verified_share_record_ownership_legacy_and_reload(beat_env, wins):
    c, s, clock = beat_env
    gid, owner = await create(c, test=True)
    request = {"kind": "beat", "client_id": owner, "beat_game_id": gid}
    r = await c.post("/v1/share", json=request)
    assert r.status_code == 422 and r.json()["reason"] == "not_finished"
    await finish(c, s, clock, gid, owner, wins=wins)
    r = await c.post("/v1/share", json={**request, "client_id": str(uuid.uuid4())})
    assert r.status_code == 422 and r.json()["reason"] == "not_owner"
    legacy = {
        "sketch_id": "qd-123",
        "word": "invented",
        "player_ms": 1,
        "jev_ms": 99999,
        "player_correct": True,
    }
    r = await c.post("/v1/share", json={**request, "beat": legacy})
    assert r.status_code == 200
    sid = r.json()["share_id"]
    assert (await c.post("/v1/share", json={**request, "beat": legacy})).json()["share_id"] == sid
    payload = (await c.get(f"/v1/share/{sid}")).json()
    row = s.beat.rows[gid]
    assert payload["verified"] and payload["beats"] == wins and payload["rounds"] == 6
    assert "beat_game_id" not in payload and "client_id" not in payload
    assert payload["margin_ms"] == row["margin_ms"]
    for expected, result in zip(row["rounds"], payload["results"]):
        assert result == {
            k: expected["result"][k] for k in ("word_id", "label", "correct", "player_ms", "jev_ms")
        }
    best = max(row["rounds"], key=lambda r: r["result"]["margin_ms"])
    assert payload["strokes"] == s.beat.pool[best["sketch_id"]]["strokes"]
    if not wins:
        assert best is row["rounds"][0]
    assert not s.sharing.day(s.budget.day)["created"].get("beat")
    old = await c.post("/v1/share", json={"kind": "beat", "client_id": owner, "beat": legacy})
    assert old.status_code == 200
    old_payload = (await c.get("/v1/share/" + old.json()["share_id"])).json()
    assert old_payload == {"kind": "beat", "beat": legacy}
    await s.competition.flush()
    await s.sharing.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        assert await restored.sharing.get(sid) == payload
        assert await restored.sharing.get(old.json()["share_id"]) == old_payload
    finally:
        await restored.close()
    assert s.jev.calls == []


async def test_free_game_ignores_admission_and_stopped_budget(beat_env):
    c, s, clock = beat_env
    s.budget.stopped = True
    s.admission.limit = 1
    s.admission.active["occupied"] = s.clock()
    before = dict(s.admission.active)
    gid, owner = await create(c)
    await finish(c, s, clock, gid, owner)
    assert s.admission.active == before
    assert sum(s.budget.spend.values()) == 0
    assert s.jev.calls == []


async def test_empty_store_and_bad_board_days(beat_env):
    c, s, _ = beat_env
    assert s.beat.rows == {}
    assert s.beat.stats() == {
        "games": {"created": 0, "finished": 0},
        "test_games": {"created": 0, "finished": 0},
    }
    for route in ("daily", "alltime"):
        r = await c.get(f"/v1/leaderboard/beat/{route}")
        assert r.status_code == 200
        assert r.json()["players"] == 0 and r.json()["entries"] == [] and r.json()["you"] is None
    assert (await c.get("/v1/leaderboard/beat/daily?day=invalid")).status_code == 422
    assert (await c.get("/v1/leaderboard/beat/daily?day=9999-01-01")).status_code == 404
    assert (await c.post("/v1/beat", json={"client_id": "invalid"})).status_code == 422


async def test_tie_is_not_a_beat_and_score_ties_keep_earlier_finish(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    await post(c, gid, owner, 0, "start")
    sketch = s.beat.pool[s.beat.active[gid]["rounds"][0]["sketch_id"]]
    clock.advance(sketch["jev_ms"])
    await post(c, gid, owner, 0, "buzz", shown_ms=sketch["jev_ms"])
    result = (await post(c, gid, owner, 0, "answer", option_id=sketch["word_id"])).json()
    assert result["correct"] and not result["beat"] and result["margin_ms"] == 0
    gid, owner = await create(c)
    await finish(c, s, clock, gid, owner, wins=0)
    later, _ = await create(c, owner)
    clock.advance(1000)
    await finish(c, s, clock, later, owner, wins=0)
    assert s.beat.ever.best[player_key(owner)][-1] == gid


async def test_board_recovers_from_pending_writebehind_journal(beat_env):
    c, s, clock = beat_env
    backend = s.persistence.store.backend
    original = backend.write

    def unavailable(*args):
        raise OSError("offline simulated storage outage")

    backend.write = unavailable
    try:
        gid, owner = await create(c)
        await finish(c, s, clock, gid, owner)
        key = f"competition/beat/{gid}.json"
        assert key in s.persistence.store.pending
        assert s.persistence.store.path(key).is_file()
        restored = Service(s.config, jev_factory=FakeJev)
        restored.budget.clock = clock
        await restored.start()
        try:
            for daily in (False, True):
                assert restored.beat.board(owner, daily=daily) == s.beat.board(owner, daily=daily)
            assert restored.beat.get(gid, owner)["finished"]
        finally:
            await restored.close()
    finally:
        backend.write = original


async def test_simultaneous_starts_and_answers_settle_once(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    starts = await asyncio.gather(*(post(c, gid, owner, 0, "start") for _ in range(2)))
    assert sorted(r.status_code for r in starts) == [200, 409]
    clock.advance(125)
    await post(c, gid, owner, 0, "buzz", shown_ms=125)
    sketch = s.beat.pool[s.beat.active[gid]["rounds"][0]["sketch_id"]]
    answers = await asyncio.gather(
        post(c, gid, owner, 0, "answer", option_id=None),
        post(c, gid, owner, 0, "answer", option_id=sketch["word_id"]),
    )
    assert answers[0].status_code == answers[1].status_code == 200
    assert answers[0].json() == answers[1].json()


@pytest.mark.parametrize("kind", ["beat", "daily", "duel", "game"])
def test_new_share_field_preserves_old_request_identity(kind):
    request = ShareRequest(client_id=uuid.uuid4(), kind=kind)
    # This is the exact serialized field set before S1, including its null defaults.
    old_json = request.model_dump_json(exclude={"beat_game_id"})
    assert request.identity_json() == old_json
    request.beat_game_id = "verified-game"
    assert request.identity_json() != old_json


@pytest.mark.parametrize("test_game", [False, True])
async def test_finish_is_only_write_and_timelines_are_response_only(
    beat_env, monkeypatch, test_game
):
    c, s, clock = beat_env
    writes, puts = [], []
    original_write = s.persistence.store.write
    original_put = s.competition.put

    def write(path, body):
        if path.startswith("competition/beat/"):
            writes.append((path, json.loads(body)))
        original_write(path, body)

    def put(kind, key, row):
        if kind == "beat":
            puts.append(key)
        original_put(kind, key, row)

    monkeypatch.setattr(s.persistence.store, "write", write)
    monkeypatch.setattr(s.competition, "put", put)
    gid, owner = await create(c, test=test_game)
    row = s.beat.active[gid]
    assert gid not in s.competition.rows["beat"]
    for i in range(6):
        assert (await post(c, gid, owner, i, "start")).status_code == 200
        stream = s.beat.looks(gid, i, owner, -1)
        await anext(stream)
        await stream.aclose()
        clock.advance(100)
        assert (await post(c, gid, owner, i, "buzz", shown_ms=100)).status_code == 200
        assert (await c.get(f"/v1/beat/{gid}", params={"client_id": owner})).status_code == 200
        assert puts == writes == []
        sketch = s.beat.pool[row["rounds"][i]["sketch_id"]]
        result = await post(c, gid, owner, i, "answer", option_id=sketch["word_id"])
        assert result.status_code == 200
        assert result.json()["timeline"] == sketch["timeline"]
        assert "timeline" not in row["rounds"][i]["result"]
        assert (await post(c, gid, owner, i, "answer", option_id=None)).json() == result.json()
        response = (await c.get(f"/v1/beat/{gid}", params={"client_id": owner})).json()
        assert response["rounds"][i]["timeline"] == sketch["timeline"]
        # Response construction must not retain timelines or lend the shared pool to callers.
        direct = s.beat.get(gid, owner)
        direct["rounds"][i]["timeline"].clear()
        assert s.beat.get(gid, owner)["rounds"][i]["timeline"] == sketch["timeline"]
        if i < 5:
            assert puts == writes == []
            assert gid not in s.competition.rows["beat"]
    assert puts == [gid]
    assert len(writes) == 1
    assert writes[0][0] == f"competition/beat/{gid}.json"
    assert "timeline" not in json.dumps(writes[0][1])
    assert gid not in s.beat.active
    assert s.competition.rows["beat"][gid] == row
    assert [e async for e in s.beat.looks(gid, 5, owner, -1)] == []
    await post(c, gid, owner, 5, "answer", option_id=None)
    assert len(puts) == len(writes) == 1
    await s.competition.flush()
    stored = json.loads(s.persistence.store.backend.read(writes[0][0]))
    assert "timeline" not in json.dumps(stored)
    assert stored == row


async def test_create_sweeps_idle_games_and_throttles_sweeps(beat_env):
    c, s, clock = beat_env
    finished, owner = await create(c)
    await finish(c, s, clock, finished, owner)
    old, _ = await create(c, owner)
    old_test, _ = await create(c, owner, test=True)
    live, _ = await create(c, owner)
    first = clock()
    clock.value = first + BEAT_IDLE_SECONDS - 1
    assert (await c.get(f"/v1/beat/{live}", params={"client_id": owner})).status_code == 200
    clock.value = first + BEAT_IDLE_SECONDS
    await create(c, owner)
    assert old not in s.beat.active and old_test not in s.beat.active
    assert live in s.beat.active and finished in s.beat.rows
    for gid in (old, old_test):
        response = await c.get(f"/v1/beat/{gid}", params={"client_id": owner})
        assert response.status_code == 404 and response.json()["error"] == "game_not_found"
    assert s.beat.stats() == {
        "games": {"created": 4, "finished": 1},
        "test_games": {"created": 1, "finished": 0},
    }
    # Make another row expire just after this sweep; creation cannot sweep again within a minute.
    s.beat.active[live]["touched"] = clock() - BEAT_IDLE_SECONDS + 1
    clock.advance((BEAT_SWEEP_SECONDS - 1) * 1000)
    await create(c, owner)
    assert live in s.beat.active
    clock.advance(1000)
    await create(c, owner)
    assert live not in s.beat.active
    assert finished in s.beat.rows


async def test_unfinished_cap_includes_tests_and_finishing_frees_space(beat_env):
    from jevoodle.models import BeatRequest

    c, s, clock = beat_env
    owner = str(uuid.uuid4())
    assert BEAT_MAX_UNFINISHED_GAMES == 5000
    for i in range(BEAT_MAX_UNFINISHED_GAMES - 1):
        s.beat.create(BeatRequest(client_id=owner, test=i % 2 == 0))
    gid, _ = await create(c, owner)
    assert len(s.beat.active) == BEAT_MAX_UNFINISHED_GAMES
    assert s.beat.rows == {}
    before = s.beat.stats()
    for test_game in (False, True):
        busy = await c.post("/v1/beat", json={"client_id": owner, "test": test_game})
        assert busy.status_code == 503
        assert busy.json() == {
            "error": "busy",
            "message": "Beat Jev is busy right now. Please try again shortly.",
        }
    assert s.beat.stats() == before
    await finish(c, s, clock, gid, owner)
    assert len(s.beat.active) == BEAT_MAX_UNFINISHED_GAMES - 1
    await create(c, owner)
    assert len(s.beat.active) == BEAT_MAX_UNFINISHED_GAMES
    clock.advance(BEAT_IDLE_SECONDS * 1000)
    await create(c, owner)
    assert len(s.beat.active) == 1
    assert gid in s.beat.rows


async def test_stats_since_start_separate_tests_and_survive_restart(beat_env):
    c, s, clock = beat_env
    normal, owner = await create(c)
    test, _ = await create(c, owner, test=True)
    await finish(c, s, clock, normal, owner)
    await finish(c, s, clock, test, owner)
    await create(c, owner)
    await create(c, owner, test=True)
    assert s.beat.stats() == {
        "games": {"created": 2, "finished": 1},
        "test_games": {"created": 2, "finished": 1},
    }
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        assert restored.beat.stats() == {
            "games": {"created": 0, "finished": 1},
            "test_games": {"created": 0, "finished": 1},
        }
        assert not restored.beat.active
        assert restored.beat.board(owner)["players"] == 1
    finally:
        await restored.close()


async def test_loading_old_rows_drops_unfinished_and_removes_copied_timelines(beat_env):
    c, s, clock = beat_env
    gid, owner = await create(c)
    await finish(c, s, clock, gid, owner)
    old = copy.deepcopy(s.beat.rows[gid])
    for rnd in old["rounds"]:
        rnd["result"]["timeline"] = s.beat.pool[rnd["sketch_id"]]["timeline"]
    s.persistence.store.write(f"competition/beat/{gid}.json", json.dumps(old))
    unfinished, _ = await create(c, owner)
    s.persistence.store.write(
        f"competition/beat/{unfinished}.json", json.dumps(s.beat.active[unfinished])
    )
    await s.competition.flush()
    restored = Service(s.config, jev_factory=FakeJev)
    await restored.start()
    try:
        assert unfinished not in restored.beat.rows and not restored.beat.active
        assert "timeline" not in json.dumps(restored.beat.rows[gid])
        assert restored.beat.get(gid, owner) == s.beat.get(gid, owner)
    finally:
        await restored.close()


async def test_wrong_picks_count_against_the_score(beat_env):
    """score = sketches beaten minus wrong picks. A tap followed
    by a wrong word counts against you; never tapping does not."""
    c, s, clock = beat_env
    players = {}
    for name, wins, wrong in (("guesser", 4, 2), ("careful", 3, 0), ("unlucky", 0, 2)):
        gid, owner = await create(c)
        result = await finish(c, s, clock, gid, owner, wins=wins, wrong=wrong)
        summary = result["summary"]
        assert (summary["beats"], summary["wrong"], summary["score"]) == (wins, wrong, wins - wrong)
        assert beat_key(s.beat.rows[gid])[0] == -(wins - wrong)
        players[name] = owner
    board = s.beat.board(players["careful"])
    assert [e["score"] for e in board["entries"]] == [3, 2, -2]
    assert [e["wrong"] for e in board["entries"]] == [0, 2, 2]
    assert board["you"]["rank"] == 1 and board["you"]["beats"] == 3
    assert s.beat.board(players["guesser"])["you"]["rank"] == 2
    assert s.beat.board(players["unlucky"], daily=True)["you"]["rank"] == 3
