"""Made-up names, and the filter for names people type. Bad words here are mild on purpose."""

import hashlib
import unicodedata
import uuid

import pytest
from test_competition import fast, uid

from jevoodle.competition import player_key
from jevoodle.core import APIError
from jevoodle.data import Data
from jevoodle.names import NAMES, cute_name, plain

BLOCKED = Data().blocked_names


def test_everyone_gets_a_lasting_friendly_name():
    assert len(NAMES) == len(set(NAMES)) > 20000 and max(map(len, NAMES)) <= 20
    assert not any(BLOCKED.stops(n) for n in NAMES)
    keys = [hashlib.sha256(str(i).encode()).hexdigest() for i in range(2000)]
    assert [cute_name(k) for k in keys] == [cute_name(k) for k in keys]
    assert len({cute_name(k) for k in keys}) > 1800


@pytest.mark.parametrize(
    "name",
    """bastard Bastards b4st4rd b.a.s.t.a.r.d b-a-s-t-a-r-d bastaaaard BastardKing xXbastardXx bastard69
    bаstard ｂａｓｔａｒｄ Bástárd bollocks totalbollocksman""".split()
    + ["b a s t a r d", "Mr Bastard", "Mike Hunt", "Ben Dover", "ben_dover", "Hugh Janus"],
)
def test_fixed_list_sees_through_disguises(name):
    assert BLOCKED.stops(name) == "naughty"


@pytest.mark.parametrize(
    "name",
    """Scunthorpe Dickens Hancock Cockburn Bonner Milford MilfordLee Penni Pollack Cassandra Essex Sussex Assassin
    Anna Zoë O'Neil 李明 Мария Nguyễn Aaliyah Aaron Jeff Emma007 Player1 Shirley Titus Fuchs Assata Grassley""".split()
    + [
        "Mike Hunter",
        "Ben Doe",
        "Kitty Cat",
        "Poop Master",
        "Zombie Hunter",
        "Wobbly Otter",
        "Night Owl",
    ],
)
def test_fixed_list_lets_real_names_through(name):
    assert BLOCKED.stops(name) is None


@pytest.mark.parametrize(
    "name", ["jevoodle.com", "www.best", "t.me", "Call 555 010 9999", "07700900123"]
)
def test_fixed_list_stops_links_and_phone_numbers(name):
    assert BLOCKED.stops(name) == "contact"


def test_plain_reads_a_name_like_a_person():
    assert plain("xXSh4d0w.W0lfXx") == "shadow wolf"
    assert plain("R.a.i.n 2026") == "rain 2026"
    assert plain("DragonSlayer42") == "dragon slayer 42"


async def typed(c, player, name):
    r = await c.post("/v1/player/name", json={"client_id": player, "name": name})
    return r.status_code, r.json().get("reason"), r.json().get("message")


async def test_listed_word_never_reaches_jev(env):
    c, s = fast(env)
    assert (await typed(c, uid(), "b4st4rd"))[1] == "naughty"
    assert (await typed(c, uid(), "jevoodle.com"))[1:] == (
        "contact",
        "No links, phone numbers or adverts, please.",
    )
    assert not s.jev.calls


@pytest.mark.parametrize(
    "question,odds,reason",
    [
        ("rude", 0.95, "naughty"),
        ("hate", 0.62, "unsure"),  # A real name that only looks bad gets a polite no.
        ("harm", 0.59, None),
        ("moderator", 0.45, "unsure"),
        ("moderator", 0.35, None),
        ("contact", 0.9, "contact"),
    ],
)
async def test_jev_judges_the_rest(env, question, odds, reason):
    c, s = fast(env)
    player = uid()
    s.jev.values[f"name_{question}"] = odds
    status, got, _ = await typed(c, player, "Z0ë")
    assert (status, got) == ((422, reason) if reason else (200, None))
    assert s.jev.calls[-1]["state"] == {
        "name": unicodedata.normalize("NFC", "Z0ë"),
        "read_as": "zoe",
    }
    profile = s.competition.profile(player)
    assert profile["named"] is (reason is None)
    assert profile["name"] == ("Z0ë" if reason is None else cute_name(player_key(player)))


async def test_nothing_is_saved_when_jev_cannot_answer(env):
    c, s = fast(env)
    player = uid()

    async def down(*args, **kwargs):
        raise APIError(503, "jev_unavailable")

    s.jev.call = down
    assert (await typed(c, player, "Maya"))[0] == 503
    assert not s.competition.profile(player)["named"]


async def test_a_reported_name_does_not_come_back(env):
    c, s = fast(env)
    player = uid()
    assert (await typed(c, player, "Some Name"))[0] == 200
    assert (await c.post(f"/v1/player/{player_key(player)}/report")).status_code == 200
    assert s.competition.profile(player)["name"] == cute_name(player_key(player))
    for again in ("Some Name", "s0me-name", "S.o.m.e Name"):
        assert (await typed(c, player, again))[1:] == (
            "unsure",
            "That name was reported. Try another.",
        )
    assert (await typed(c, player, "Another Name"))[0] == 200
    assert s.competition.profile(player) | {"streak": 0} == {
        "name": "Another Name",
        "named": True,
        "streak": 0,
        "days": 0,
        "best": 0,
    }
    assert uuid.UUID(player)
