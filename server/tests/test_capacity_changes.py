import asyncio
import uuid

from conftest import end, game

from jevoodle.admission import Admission
from jevoodle.render import render
from jevoodle.work import PureWork


async def test_process_render_is_pixel_and_byte_identical():
    work = PureWork(2)
    await work.start()
    try:
        drawings = [[], [{'x': [0., 120., 1000.], 'y': [0., 980., 500.], 't': [0, 1, 2]}]]
        assert await work.images(drawings) == [render(s) for s in drawings]
        assert work.pool is not None
    finally:
        await work.close()


def test_admission_fifo_expiry_and_reservations():
    now = [0.]
    a = Admission(1, clock=lambda: now[0])
    assert a.enter('one') is None
    assert a.enter('two')['position'] == 1
    assert a.enter('three')['position'] == 2
    a.admitted('one', 'game')
    a.release('game')
    assert a.enter('three') is None  # Any of the first five may claim the free slot.
    assert a.enter('two')['position'] == 1
    now[0] = 31
    assert a.enter('four') is None


async def test_busy_game_does_not_consume_attempt_or_slow_existing_game(env):
    c, s = env
    s.admission.limit = 1
    g = await game(c)
    client = str(uuid.uuid4())
    payload = {'mode': 'daily', 'deck': 'everyday', 'icl': False, 'client_id': client, 'reveal': 'round', 'test': True}
    before = len(s.games), len(s.competition.rows['games'])
    for _ in range(3):
        r = await c.post('/v1/game', json=payload)
        assert r.status_code == 200
        assert r.json() == {'busy': True, 'retry_ms': 1000, 'position': 1}
    assert (len(s.games), len(s.competition.rows['games'])) == before
    assert (await c.post('/v1/round/end', json=end(g))).status_code == 200
    s.admission.release(g['game_id'])
    assert 'game_token' in (await c.post('/v1/game', json=payload)).json()
    await asyncio.sleep(0)


async def test_background_fingerprints_use_available_slots(env):
    c, s = env
    # The fixture uses inline rendering; add the second async worker explicitly.
    worker = asyncio.create_task(s.worker())
    s.tasks.append(worker)
    entered = asyncio.Event()
    release = asyncio.Event()
    original = s.fingerprint
    concurrent = 0

    async def pause(*args):
        nonlocal concurrent
        concurrent += 1
        if concurrent == 2:
            entered.set()
        await release.wait()
        return await original(*args)

    s.fingerprint = pause
    ids = []
    for _ in range(2):
        g = await game(c, test=True)
        ids.append((await c.post('/v1/round/end', json=end(g))).json()['drawing_id'])
    try:
        await asyncio.wait_for(entered.wait(), 3)
        assert len(s.fp_active) == 2
        assert all(s.drawings[did]['fp_status'] == 'pending' for did in ids)
    finally:
        release.set()
    await asyncio.wait_for(s.queue.join(), 3)
    assert all(s.drawings[did]['fp_status'] == 'ready' for did in ids)


def test_waiting_poll_backoff_preserves_front_and_position():
    gate = Admission(1)
    assert gate.enter('playing') is None
    for position in range(1, 301):
        reply = gate.enter(str(position))
        assert reply['position'] == position
        assert reply['retry_ms'] == gate.retry_ms(position)
    assert gate.enter('1') == {'busy': True, 'retry_ms': 1000, 'position': 1}
    assert gate.enter('300') == {'busy': True, 'retry_ms': 30000, 'position': 300}
