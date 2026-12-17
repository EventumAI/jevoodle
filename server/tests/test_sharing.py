import asyncio
import json
import re
import uuid

import pytest
from conftest import FakeJev, end, game, look, start, strokes

from jevoodle.core import APIError
from jevoodle.service import Service


async def saved(
    c, s, *, mode="classic", teach_id=None, won=False, test=False, client_id=None, index=0
):
    client_id = client_id or str(uuid.uuid4())
    g = await game(c, mode=mode, teach_id=teach_id, client_id=client_id, test=test)
    s.jev.choice = (
        s.games[g["game_id"]].targets[index]["id"]
        if won
        else next(
            w["id"] for w in g["deck"] if w["id"] != s.games[g["game_id"]].targets[index]["id"]
        )
    )
    assert (await c.post("/v1/look", json=look(g, index=index))).status_code == 200
    if won:
        assert (await c.post("/v1/look", json=look(g, index=index, seq=2))).json()["won"]
    response = await c.post(
        "/v1/round/end", json=end(g, index=index, outcome="won" if won else "timeout")
    )
    assert response.status_code == 200, response.text
    did = response.json()["drawing_id"]
    assert did
    await s.queue.join()
    return client_id, g, did


async def share(c, owner, kind="doodle", **kwargs):
    response = await c.post("/v1/share", json={"client_id": owner, "kind": kind, **kwargs})
    assert response.status_code == 200, response.text
    assert set(response.json()) == {"kind", "share_id"}
    assert re.fullmatch(r"[A-Za-z0-9_-]{10}", response.json()["share_id"])
    return response.json()["share_id"]


async def teach(c, owner):
    response = await c.post(
        "/v1/teach", json={"client_id": owner, "name": "blip", "examples": [strokes()] * 3}
    )
    assert response.status_code == 200
    return response.json()["teach_id"]


def no_private_fields(value):
    if isinstance(value, dict):
        assert (
            not {
                "client_id",
                "drawing_id",
                "game_id",
                "network_hash",
                "fp",
                "stroke_ref",
                "test_game",
            }
            & value.keys()
        )
        for child in value.values():
            no_private_fields(child)
    elif isinstance(value, list):
        for child in value:
            no_private_fields(child)


async def test_doodle_uses_server_fields_and_idempotency_survives_restart(env):
    c, s = env
    owner, g, did = await saved(c, s, won=True)
    body = {
        "client_id": owner,
        "kind": "doodle",
        "drawing_id": did,
        "strokes": [],
        "outcome": "timeout",
        "elapsed_ms": 999,
        "trail": ["untrusted"],
    }
    responses = await asyncio.gather(*(c.post("/v1/share", json=body) for _ in range(5)))
    assert all(r.status_code == 200 for r in responses)
    assert len({r.json()["share_id"] for r in responses}) == 1
    sid = responses[0].json()["share_id"]
    response = await c.get("/v1/share/" + sid)
    assert response.headers["cache-control"] == "public, max-age=60"
    value = response.json()
    assert value["word"] == s.games[g["game_id"]].targets[0]["label"]
    assert (
        value["outcome"] == "won"
        and value["elapsed_ms"] == s.games[g["game_id"]].rounds[0].server_ms
    )
    assert value["trail"] == [value["word"]] and value["strokes"] == strokes()
    assert value["cost_usd"] == pytest.approx(
        s.games[g["game_id"]].cost + s.drawings[did]["fingerprint_cost_usd"]
    )
    no_private_fields(value)
    assert s.admin_stats()["shares"]["total"]["created"]["doodle"] == 1
    assert len(s.persistence.store.list("shares")) == 1
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        from jevoodle.models import ShareRequest

        assert (await restarted.sharing.create(ShareRequest(**body)))["share_id"] == sid
        assert await restarted.sharing.get(sid) == value
        assert restarted.admin_stats()["shares"]["total"]["created"]["doodle"] == 1
    finally:
        await restarted.close()


@pytest.mark.parametrize("reason", ["not_found", "not_owner", "hidden", "accused", "safety"])
async def test_all_share_refusal_reasons(env, reason):
    c, s = env
    owner, _, did = await saved(c, s)
    record = s.drawings[did]
    body = {"client_id": owner, "kind": "doodle", "drawing_id": did}
    if reason == "not_found":
        body["drawing_id"] = "missing"
    elif reason == "not_owner":
        body["client_id"] = str(uuid.uuid4())
    elif reason == "hidden":
        await s.hide_drawing(did)
    elif reason == "accused":
        record["voided"] = True
    else:
        record["final_safety_max"] = 0.5
    calls = len(s.jev.calls)
    result = await c.post("/v1/share", json=body)
    assert result.status_code == 422
    assert result.json()["error"] == "not_shareable" and result.json()["reason"] == reason
    assert len(s.jev.calls) == calls and not s.sharing.index
    if reason == "safety":
        assert result.json()["message"] == "Jev would rather keep this one between us."


@pytest.mark.parametrize("score,allowed", [(0.499999, True), (0.5, False)])
@pytest.mark.parametrize("fresh", [False, True])
async def test_share_safety_uses_final_check_or_one_fresh_metered_check(env, score, allowed, fresh):
    c, s = env
    owner, _, did = await saved(c, s)
    record = s.drawings[did]
    # A previous cautious look must not replace the final drawing's check.
    record["safety_max"] = 0.9
    if fresh:
        record.pop("final_safety_max")
        s.jev.values["rude"] = score
    else:
        record["final_safety_max"] = score
    calls, spend = len(s.jev.calls), s.budget.spend[s.budget.day]
    request = {"kind": "doodle", "client_id": owner, "drawing_id": did}
    response = await c.post("/v1/share", json=request)
    assert response.status_code == (200 if allowed else 422)
    assert len(s.jev.calls) == calls + int(fresh)
    assert (s.budget.spend[s.budget.day] > spend) == fresh
    assert record["final_safety_max"] == score
    # Retrying either success or refusal reuses the check.
    await c.post("/v1/share", json=request)
    assert len(s.jev.calls) == calls + int(fresh)


async def test_raw_decoy_probability_above_share_bar_below_accusation_is_refused(env):
    c, s = env
    owner = str(uuid.uuid4())
    g = await game(c, client_id=owner)
    decoy = next(q for q in s.data.decoys if q["threshold"] > 0.8)
    s.jev.probabilities = {w["id"]: 0.49 / len(g["deck"]) for w in g["deck"]}
    s.jev.probabilities.update({q["id"]: 0.51 if q == decoy else 0 for q in s.data.decoys})
    result = (await c.post("/v1/round/end", json=end(g))).json()
    assert result["stored"] and not result["naughty"]["flag"]
    await s.queue.join()
    response = await c.post(
        "/v1/share", json={"client_id": owner, "kind": "doodle", "drawing_id": result["drawing_id"]}
    )
    assert response.status_code == 422 and response.json()["reason"] == "safety"


async def test_trail_is_consecutive_distinct_last_eight_and_ends_at_target(env):
    c, s = env
    g = await game(c)
    options = [w for w in g["deck"] if w["id"] != s.games[g["game_id"]].targets[0]["id"]][:9]
    for seq, word in enumerate(options + options[-1:] + [s.games[g["game_id"]].targets[0]], 1):
        s.jev.choice = word["id"]
        assert (await c.post("/v1/look", json=look(g, offset=seq))).status_code == 200
    result = await c.post("/v1/look", json=look(g, offset=11, seq=100))
    assert result.json()["won"]
    ended = (await c.post("/v1/round/end", json=end(g, drawing=strokes(11), outcome="won"))).json()
    record = s.drawings[ended["drawing_id"]]
    assert record["trail"] == [w["label"] for w in options[-7:]] + [
        s.games[g["game_id"]].targets[0]["label"]
    ]
    await s.persistence.flush()
    assert (
        json.loads(s.persistence.store.read(s.persistence.drawing_key(record["id"])))["trail"]
        == record["trail"]
    )


async def test_old_drawing_accepts_only_trail_labels_in_its_game(env):
    c, s = env
    owner, g, did = await saved(c, s)
    s.drawings[did].pop("trail")
    good = [g["deck"][0]["label"], g["deck"][1]["label"]]
    sid = await share(c, owner, drawing_id=did, trail=good)
    assert (await c.get("/v1/share/" + sid)).json()["trail"] == good
    response = await c.post(
        "/v1/share",
        json={"kind": "doodle", "client_id": owner, "drawing_id": did, "trail": ["made-up label"]},
    )
    assert response.status_code == 422 and response.json()["error"] == "not_shareable"


@pytest.mark.parametrize("kind", ["teach", "challenge"])
async def test_teach_and_challenge_payloads_ownership_and_withdrawal(env, kind):
    c, s = env
    teacher = str(uuid.uuid4())
    tid = await teach(c, teacher)
    owner, _, did = await saved(
        c, s, mode=kind, teach_id=tid, won=True, client_id=teacher if kind == "teach" else None
    )
    sid = await share(c, owner, kind, drawing_id=did, teach_id=tid)
    value = (await c.get("/v1/share/" + sid)).json()
    assert value["name"] == "blip" and value["teach_id"] == tid
    assert value["examples"] == [strokes()] * 3
    drawing = value["test"] if kind == "teach" else value
    assert drawing["outcome"] == "won" and drawing["strokes"] == strokes()
    assert drawing["trail"][-1] == "blip"
    no_private_fields(value)
    await s.hide([], [tid])
    assert (await c.get("/v1/share/" + sid)).status_code == 404
    assert (
        await c.post(
            "/v1/share", json={"client_id": owner, "kind": kind, "drawing_id": did, "teach_id": tid}
        )
    ).json()["reason"] == "hidden"
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        with pytest.raises(APIError) as error:
            await restarted.sharing.get(sid)
        assert error.value.body["error"] == "share_not_found"
    finally:
        await restarted.close()


async def test_cannot_use_classic_drawing_as_challenge_or_another_teachers_word(env):
    c, s = env
    owner, _, did = await saved(c, s)
    tid = await teach(c, owner)
    r = await c.post(
        "/v1/share",
        json={"client_id": owner, "kind": "challenge", "drawing_id": did, "teach_id": tid},
    )
    assert r.status_code == 422 and r.json()["reason"] == "not_found"
    other = str(uuid.uuid4())
    _, _, test_did = await saved(c, s, mode="teach", teach_id=tid, client_id=other)
    r = await c.post(
        "/v1/share",
        json={"client_id": other, "kind": "teach", "drawing_id": test_did, "teach_id": tid},
    )
    assert r.status_code == 422 and r.json()["reason"] == "not_owner"


async def test_game_includes_stored_rounds_in_order_and_accusations_as_text_only(env):
    c, s = env
    owner = str(uuid.uuid4())
    g = await game(c, client_id=owner)
    ids = []
    for i in range(3):
        await start(c, g, i)
        s.jev.values["rude"] = 0.95 if i == 1 else 0.02
        response = (await c.post("/v1/round/end", json=end(g, index=i))).json()
        if i == 1:
            assert response["reason"] == "naughty"
        else:
            ids.append(response["drawing_id"])
    await s.queue.join()
    sid = await share(c, owner, "game", game_id=g["game_id"])
    value = (await c.get("/v1/share/" + sid)).json()
    assert [r["word"] for r in value["rounds"]] == [
        w["label"] for w in s.games[g["game_id"]].targets[:3]
    ]
    assert value["rounds"][1] == {
        "word": s.games[g["game_id"]].targets[1]["label"],
        "outcome": "voided",
        "cost_usd": s.games[g["game_id"]].rounds[1].cost,
        "elapsed_ms": s.games[g["game_id"]].rounds[1].server_ms,
        "trail": [],
    }
    assert all("cost_usd" in value["rounds"][i] for i in (0, 2))
    no_private_fields(value)
    assert (
        await c.post(
            "/v1/share",
            json={"client_id": str(uuid.uuid4()), "kind": "game", "game_id": g["game_id"]},
        )
    ).json()["reason"] == "not_owner"
    await s.persistence.flush()
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        assert (await restarted.sharing.game(g["game_id"]))["client_id"] == owner
        assert await restarted.sharing.get(sid) == value
        await restarted.hide_drawing(ids[0])
        with pytest.raises(APIError) as error:
            await restarted.sharing.get(sid)
        assert error.value.status == 404
    finally:
        await restarted.close()


async def test_share_hide_report_unknown_and_restart(env):
    c, s = env
    owner, _, did = await saved(c, s)
    sid = await share(c, owner, drawing_id=did)
    auth = {"Authorization": "Bearer test-admin"}
    assert (await c.post("/v1/admin/hide", json={"share_ids": [sid]})).status_code == 401
    assert (await c.post("/v1/admin/hide", json={"share_ids": [sid]}, headers=auth)).json() == {
        "changed": 1
    }
    assert (await c.post("/v1/admin/hide", json={"share_ids": [sid]}, headers=auth)).json() == {
        "changed": 0
    }
    assert (await c.get("/v1/share/" + sid)).json()["error"] == "share_not_found"
    other = await share(c, owner, drawing_id=did, trail=[])
    assert (await c.post("/v1/share/" + other + "/report")).json() == {"ok": True}
    assert (await c.get("/v1/share/" + other)).status_code == 404
    unknown = await c.get("/v1/share/zzzzzzzzzz")
    assert unknown.json()["error"] == "share_not_found"
    assert unknown.headers["cache-control"] == "public, max-age=60"
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        assert restarted.sharing.hidden == {sid, other}
    finally:
        await restarted.close()


async def test_share_report_and_drawing_report_share_the_network_allowance(env):
    c, s = env
    owner, _, did = await saved(c, s)
    sid = await share(c, owner, drawing_id=did)
    c.headers["X-Forwarded-For"] = "2001:db8:4::1"
    for _ in range(10):
        assert (await c.post("/v1/share/" + sid + "/report")).status_code == 200
    c.headers["X-Forwarded-For"] = "forged, 2001:db8:4::2"
    r = await c.post("/v1/report", json={"client_id": owner, "drawing_id": did})
    assert r.status_code == 429 and r.json()["error"] == "report_rate_limited"
    assert not s.drawings[did]["reported"]


BEAT = {
    "sketch_id": "qd-5870855059931136",
    "word": "bicycle",
    "player_ms": None,
    "jev_ms": 11250,
    "player_correct": False,
}


async def test_beat_counts_events_day_rollover_and_anonymous_persistence(env):
    c, s = env
    s.budget.clock = lambda: 1796968800  # Fixed day; no dependence on real midnight.
    owner = str(uuid.uuid4())
    sid = await share(c, owner, "beat", beat=BEAT)
    assert (await c.get("/v1/share/" + sid)).json() == {"kind": "beat", "beat": BEAT}
    for event in (
        "x",
        "facebook",
        "whatsapp",
        "linkedin",
        "copy_link",
        "copy_text",
        "download",
        "native",
        "view",
        "play",
    ):
        response = await c.post(
            "/v1/share/" + sid + "/event",
            content=json.dumps({"event": event}),
            headers={"content-type": "text/plain"},
        )
        assert response.status_code == 204 and response.content == b""
    first = s.sharing.stats()
    assert first["today"]["created"]["beat"] == 1
    assert all(n == 1 for n in first["total"]["events"]["beat"].values())
    s.budget.clock = lambda: 1797055200
    assert (await c.post("/v1/share/" + sid + "/event", json={"event": "view"})).status_code == 204
    stats = s.sharing.stats()
    assert stats["today"]["created"]["beat"] == 0 and stats["today"]["events"]["beat"]["view"] == 1
    assert stats["total"]["events"]["beat"]["view"] == 2
    await s.sharing.flush()
    assert len(s.persistence.store.list("share-counts")) == 2
    for path in s.persistence.store.list("share-counts"):
        text = s.persistence.store.read(path)
        row = json.loads(text)
        assert set(row) == {"day", "created", "events"}
        assert owner not in text and sid not in text
        assert not any(
            key in text for key in ("client_id", "network", "drawing_id", "game_id", "address")
        )
    restarted = Service(s.config, jev_factory=FakeJev)
    restarted.budget.clock = s.budget.clock
    await restarted.start()
    try:
        assert restarted.sharing.stats() == stats
    finally:
        await restarted.close()


async def test_test_game_shares_and_events_are_excluded_from_counts(env):
    c, s = env
    owner, g, did = await saved(c, s, test=True)
    for kind, ref in [("doodle", {"drawing_id": did}), ("game", {"game_id": g["game_id"]})]:
        sid = await share(c, owner, kind, **ref)
        assert (
            await c.post("/v1/share/" + sid + "/event", json={"event": "view"})
        ).status_code == 204
        assert s.sharing.index[sid][1]
    assert sum(s.sharing.stats()["total"]["created"].values()) == 0
    assert sum(sum(v.values()) for v in s.sharing.stats()["total"]["events"].values()) == 0
    assert not s.persistence.store.list("share-counts")


async def test_cost_omitted_until_fully_known_and_share_file_is_written_once(env):
    c, s = env
    owner, _, did = await saved(c, s)
    record = s.drawings[did]
    record["fp_status"] = "pending"
    sid = await share(c, owner, drawing_id=did)
    original = s.persistence.store.read(f"shares/{sid}.json")
    assert "cost_usd" not in (await c.get("/v1/share/" + sid)).json()
    record["fp_status"] = "ready"
    assert "cost_usd" in (await c.get("/v1/share/" + sid)).json()
    record.pop("look_cost_usd")
    assert "cost_usd" not in (await c.get("/v1/share/" + sid)).json()
    assert s.persistence.store.read(f"shares/{sid}.json") == original


@pytest.mark.parametrize(
    "patch",
    [
        {"sketch_id": "../bad"},
        {"word": ""},
        {"word": "x" * 81},
        {"player_ms": -1},
        {"jev_ms": 1.2},
        {"player_correct": "true"},
    ],
)
async def test_beat_shape_validation(env, patch):
    c, _ = env
    response = await c.post(
        "/v1/share",
        json={"client_id": str(uuid.uuid4()), "kind": "beat", "beat": {**BEAT, **patch}},
    )
    assert response.status_code == 422


async def test_hide_write_failure_is_retryable_and_durable(env):
    c, s = env
    owner, _, did = await saved(c, s)
    sid = await share(c, owner, drawing_id=did)
    raw = s.persistence.store.backend
    original = raw.write

    def fail(key, value):
        if key.startswith("share-hides/"):
            raise OSError("simulated storage failure")
        original(key, value)

    raw.write = fail
    try:
        assert (await c.post("/v1/share/" + sid + "/report")).status_code == 200
        await s.persistence.store.pump()
        assert sid in s.sharing.hidden
        assert (await c.get("/v1/share/" + sid)).status_code == 404
        assert f"share-hides/{sid}.json" in s.persistence.store.pending
    finally:
        raw.write = original
    await s.persistence.store.drain()
    assert json.loads(raw.read("share-hides/" + sid + ".json")) == {"share_id": sid}


async def test_invalid_events_and_missing_kind_references(env):
    c, _ = env
    for kind in ("doodle", "game", "teach", "challenge", "beat"):
        r = await c.post("/v1/share", json={"client_id": str(uuid.uuid4()), "kind": kind})
        assert r.status_code == 422 and r.json()["reason"] == "not_found"
    for body in ("{}", '{"event":"nope"}', "not json"):
        r = await c.post("/v1/share/zzzzzzzzzz/event", content=body)
        assert r.status_code == 422 and r.json()["error"] == "invalid_request"
    r = await c.post("/v1/share/zzzzzzzzzz/event", json={"event": "view"})
    assert r.status_code == 404 and r.json()["error"] == "share_not_found"


async def test_legacy_share_check_honors_resting_and_provider_stop(env):
    c, s = env
    owner, _, did = await saved(c, s)
    s.drawings[did].pop("final_safety_max")
    s.budget.stopped = True
    calls = len(s.jev.calls)
    response = await c.post(
        "/v1/share", json={"client_id": owner, "kind": "doodle", "drawing_id": did}
    )
    assert response.status_code == 429 and response.json()["budget_scope"] == "provider"
    assert len(s.jev.calls) == calls and not s.sharing.index


async def test_test_share_exclusion_and_reported_teacher_after_restart(env):
    c, s = env
    owner = str(uuid.uuid4())
    tid = await teach(c, owner)
    _, _, did = await saved(c, s, mode="teach", teach_id=tid, client_id=owner, test=True)
    sid = await share(c, owner, "teach", drawing_id=did, teach_id=tid)
    restarted = Service(s.config, jev_factory=FakeJev)
    await restarted.start()
    try:
        await restarted.sharing.event(sid, "view")
        assert restarted.sharing.stats()["total"]["created"]["teach"] == 0
        assert restarted.sharing.stats()["total"]["events"]["teach"]["view"] == 0
        restarted.teach[tid]["reported"] = True
        with pytest.raises(APIError) as error:
            await restarted.sharing.get(sid)
        assert error.value.status == 404
    finally:
        await restarted.close()


def test_share_safety_environment(monkeypatch):
    from jevoodle.config import Config

    monkeypatch.setenv("TYPESAFE_API_KEY", "fake")
    monkeypatch.setenv("JEVOODLE_TOKEN_SECRET", "fake")
    monkeypatch.setenv("ADMIN_TOKEN", "fake")
    monkeypatch.setenv("SHARE_SAFETY_MAX", "0.4")
    assert Config.from_env().share_safety_max == 0.4
    for value in ("nan", "-0.1", "1.1"):
        monkeypatch.setenv("SHARE_SAFETY_MAX", value)
        with pytest.raises(RuntimeError, match="SHARE_SAFETY_MAX"):
            Config.from_env()


async def test_complete_share_cost_includes_parallel_looks_final_and_fingerprint(env):
    from jevoodle.config import PRICE

    c, s = env
    owner = str(uuid.uuid4())
    g = await game(c, client_id=owner)
    assert (await c.post("/v1/look", json=look(g, icl=True))).status_code == 200
    ended = (await c.post("/v1/round/end", json=end(g, drawing=strokes(1)))).json()
    await s.queue.join()
    record = s.drawings[ended["drawing_id"]]
    assert record["look_cost_usd"] == pytest.approx(3000 * PRICE)
    sid = await share(c, owner, drawing_id=record["id"])
    assert (await c.get("/v1/share/" + sid)).json()["cost_usd"] == pytest.approx(4000 * PRICE)
    record.pop("final_safety_max")
    fresh = await share(c, owner, drawing_id=record["id"], trail=[])
    assert (await c.get("/v1/share/" + fresh)).json()["cost_usd"] == pytest.approx(5000 * PRICE)


async def test_round_end_retries_failed_game_summary_without_rejudging(env):
    c, s = env
    owner = str(uuid.uuid4())
    g = await game(c, client_id=owner)
    original = s.sharing.save_game

    async def fail(_):
        raise OSError("simulated summary failure")

    s.sharing.save_game = fail
    assert (await c.post("/v1/round/end", json=end(g))).status_code == 500
    await s.queue.join()
    calls = len(s.jev.calls)
    s.sharing.save_game = original
    response = await c.post("/v1/round/end", json=end(g))
    assert response.status_code == 200 and len(s.jev.calls) == calls
    assert (
        s.sharing.read(s.sharing.game_key(g["game_id"]))["rounds"][0]["drawing_id"]
        == response.json()["drawing_id"]
    )


async def test_text_only_taught_game_share_is_revoked_with_the_taught_word(env):
    c, s = env
    owner = str(uuid.uuid4())
    tid = await teach(c, owner)
    g = await game(c, client_id=owner, mode="challenge", teach_id=tid)
    s.jev.values["rude"] = 0.95
    result = (await c.post("/v1/round/end", json=end(g))).json()
    assert result["reason"] == "naughty"
    sid = await share(c, owner, "game", game_id=g["game_id"])
    value = (await c.get("/v1/share/" + sid)).json()
    assert len(value["rounds"]) == 1 and "strokes" not in value["rounds"][0]
    await s.hide([], [tid])
    assert (await c.get("/v1/share/" + sid)).status_code == 404
