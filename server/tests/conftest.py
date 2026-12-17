import asyncio
import time
import uuid

import httpx
import pytest

from jevoodle.app import create_app
from jevoodle.config import Config
from jevoodle.data import Data
from jevoodle.jev import Result
from jevoodle.service import Service

WIRE_KEYS = {w["id"]: w["label"] for words in Data().decks.values() for w in words}
WIRE_KEYS.update({q["id"]: q["option"] for q in Data().decoys})


class FakeJev:
    def __init__(self, config, budget):
        self.budget = budget
        self.calls = []
        self.latencies = []
        self.errors = {}
        self.choice = None
        self.example_choice = None
        self.values = {}
        self.probabilities = None
        self.aliases = dict(WIRE_KEYS)
        self.delay = 0
        self.entered = asyncio.Event()
        self.gate = None

    async def call(self, body, *, icl=False):
        self.budget.check(icl)
        self.calls.append(body)
        start = time.perf_counter()
        self.entered.set()
        if self.gate:
            await self.gate.wait()
        if self.delay:
            await asyncio.sleep(self.delay)
        answers = {}
        for key, q in body["questions"].items():
            if q["type"] == "noul":
                answers[key] = {"type": "noul", "noul": self.values.get(key, 0.02)}
            else:
                ids = list(q["criteria"])
                selected = (self.example_choice if icl else self.choice) or ids[0]
                selected = self.aliases.get(selected, selected)
                answers[key] = {
                    "type": "choice",
                    "choice": selected,
                    "confidence": 0.9,
                    "probabilities": (
                        {self.aliases.get(k, k): p for k, p in self.probabilities.items()}
                        if self.probabilities
                        else None
                    )
                    or {i: 0.9 if i == selected else 0.1 / (len(ids) - 1) for i in ids},
                }
        ms = (time.perf_counter() - start) * 1000
        self.latencies.append(ms)
        return Result(answers, 1000, self.budget.meter(1000), ms)

    async def close(self):
        pass


@pytest.fixture
async def env(tmp_path):
    config = Config(
        daily_seed="offline-daily-seed",
        token_secret="test-secret",
        admin_token="test-admin",
        store="local:" + str(tmp_path),
        log_level="WARNING",
    )
    service = Service(config, jev_factory=FakeJev)
    app = create_app(config, service=service)
    async with app.router.lifespan_context(app):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            yield client, service


async def game(client, **kwargs):
    response = await client.post(
        "/v1/game",
        json={
            "mode": "classic",
            "reveal": "round",
            "deck": "everyday",
            "icl": False,
            "client_id": str(uuid.uuid4()),
            **kwargs,
        },
    )
    assert response.status_code == 200, response.text
    result = response.json()
    started = await client.post(
        "/v1/round/start", json={"game_token": result["game_token"], "round": 0}
    )
    assert started.status_code == 200, started.text
    return result


def strokes(offset=0, count=8):
    return [
        {
            "x": [float(i * 80 + offset) for i in range(count)],
            "y": [float((i % 3) * 200) for i in range(count)],
            "t": [i * 20 for i in range(count)],
        }
    ]


def look(g, *, index=0, offset=0, seq=None, icl=False, drawing=None):
    return {
        "game_token": g["game_token"],
        "round": index,
        "strokes": drawing if drawing is not None else strokes(offset),
        "icl": icl,
        "seq": offset + 1 if seq is None else seq,
    }


def end(g, *, index=0, drawing=None, outcome="timeout"):
    return {
        "game_token": g["game_token"],
        "round": index,
        "strokes": drawing if drawing is not None else strokes(),
        "outcome": outcome,
        "elapsed_ms": 20000,
    }


@pytest.fixture(autouse=True)
def offline_daily_seed(monkeypatch):
    monkeypatch.setenv("DAILY_SEED", "offline-daily-seed")
    monkeypatch.setenv("CPU_WORKERS", "-1")
    monkeypatch.setenv("MAX_ACTIVE_GAMES", "0")


async def start(c, g, index=0):
    response = await c.post("/v1/round/start", json={"game_token": g["game_token"], "round": index})
    assert response.status_code == 200, response.text
    return response.json()
