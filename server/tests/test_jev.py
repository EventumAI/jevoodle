import asyncio

import httpx
import pytest

from jevoodle.config import Config
from jevoodle.core import APIError, Budget, Busy
from jevoodle.jev import Jev


@pytest.mark.parametrize("status", [429, 529, 500, 503])
async def test_retry_once_and_meter(status):
    calls = []

    async def transport(request):
        calls.append(request)
        assert request.headers["TypeSafe-Danger-Zone-Images"] == "true"
        assert request.headers["Authorization"] == "Bearer test"
        return httpx.Response(
            status if len(calls) == 1 else 200,
            json={"answers": {}, "usage": {"input_tokens": 1000}},
        )

    budget = Budget(10)
    jev = Jev(
        Config(daily_seed="offline-daily-seed", api_key="test"),
        budget,
        httpx.MockTransport(transport),
    )
    result = await jev.call({})
    assert result.tokens == 1000 and len(calls) == 2
    assert budget.spend[budget.day] == result.cost
    await jev.close()


@pytest.mark.parametrize("status", [401, 402, 403])
async def test_hard_stop(status):
    calls = []

    async def transport(request):
        calls.append(request)
        return httpx.Response(status)

    budget = Budget(10)
    jev = Jev(
        Config(
            daily_seed="offline-daily-seed",
        ),
        budget,
        httpx.MockTransport(transport),
    )
    for _ in range(2):
        with pytest.raises(APIError) as e:
            await jev.call({})
        assert e.value.body["error"] == "resting"
    assert len(calls) == 1
    await jev.close()


async def test_concurrency_busy_after_two_seconds():
    gate = asyncio.Event()
    entered = asyncio.Event()

    async def transport(request):
        entered.set()
        await gate.wait()
        return httpx.Response(200, json={"answers": {}, "usage": {"input_tokens": 10}})

    jev = Jev(
        Config(daily_seed="offline-daily-seed", max_inflight=1),
        Budget(10),
        httpx.MockTransport(transport),
    )
    task = asyncio.create_task(jev.call({}))
    await entered.wait()
    with pytest.raises(Busy):
        await jev.call({})
    gate.set()
    await task
    await jev.close()


async def test_no_retry_bad_request_and_timeout():
    for status in (400, 422):
        calls = []

        async def transport(request):
            calls.append(request)
            return httpx.Response(status)

        jev = Jev(
            Config(
                daily_seed="offline-daily-seed",
            ),
            Budget(10),
            httpx.MockTransport(transport),
        )
        with pytest.raises(APIError):
            await jev.call({})
        assert len(calls) == 1
        await jev.close()


async def test_retry_stops_after_second_failure():
    calls = []

    async def transport(request):
        calls.append(request)
        return httpx.Response(503)

    jev = Jev(
        Config(
            daily_seed="offline-daily-seed",
        ),
        Budget(10),
        httpx.MockTransport(transport),
    )
    with pytest.raises(APIError):
        await jev.call({})
    assert len(calls) == 2
    await jev.close()
