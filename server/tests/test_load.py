import asyncio
import time
import uuid

import numpy as np
from conftest import look


async def test_200_concurrent_looks(env):
    client, service = env
    service.jev.delay = 0.01
    games = []
    for i in range(200):
        result = await client.post(
            "/v1/game",
            headers={"X-Forwarded-For": f"192.0.2.{i + 1}"},
            json={
                "mode": "classic",
                "reveal": "round",
                "deck": "everyday",
                "icl": False,
                "client_id": str(uuid.uuid4()),
            },
        )
        assert result.status_code == 200
        g = result.json()
        started = await client.post(
            "/v1/round/start",
            headers={"X-Forwarded-For": f"192.0.2.{i + 1}"},
            json={"game_token": g["game_token"], "round": 0},
        )
        assert started.status_code == 200
        games.append(g)

    async def request(i, game):
        start = time.perf_counter()
        result = await client.post(
            "/v1/look", headers={"X-Forwarded-For": f"192.0.2.{i + 1}"}, json=look(game)
        )
        elapsed = (time.perf_counter() - start) * 1000
        assert result.status_code == 200
        return elapsed - result.json()["ms_jev"]

    overhead = await asyncio.gather(*(request(i, g) for i, g in enumerate(games)))
    print(
        f"200 concurrent ASGI looks, overhead excluding awaited fake Jev: p50={np.percentile(overhead, 50):.3f} ms p99={np.percentile(overhead, 99):.3f} ms"
    )
    assert len(service.jev.calls) == 200
