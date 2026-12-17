import json
import statistics
import time
import uuid
from collections import OrderedDict

import pytest
from conftest import game

from jevoodle.admission import Admission
from jevoodle.core import network_hash


def full_line(size, now):
    gate = Admission(1, clock=lambda: now[0])
    assert gate.enter('playing') is None
    for i in range(size):
        assert gate.enter(str(i))['position'] == i+1
    return gate


@pytest.mark.parametrize('position,retry', [(1,1000), (5,1000), (6,3000), (20,3000),
                                           (21,5000), (50,5000), (51,10000), (100,10000),
                                           (101,15000), (200,15000), (201,30000), (10000,30000)])
def test_poll_schedule(position, retry):
    assert Admission.busy(position) == {'busy': True, 'retry_ms': retry, 'position': position}


def test_only_first_five_can_take_free_slot_and_positions_never_rise():
    now = [0.]
    gate = full_line(100, now)
    seen = {str(i): gate.enter(str(i))['position'] for i in range(100)}
    for chosen in ['4', '2', '0', '6', '1', '3', '5']:
        gate.release('playing')
        assert gate.enter('99')['busy']
        assert gate.enter(chosen) is None
        gate.admitted(chosen, 'playing')
        for client in list(gate.waiting):
            position = gate.enter(client)['position']
            assert position <= seen[client]
            seen[client] = position
    assert gate.enter('99')['position'] < 100


def test_expiry_honors_last_advertised_delay_and_only_prunes_front():
    now = [0.]
    gate = full_line(300, now)
    assert gate.waiting['299'].expires >= 90
    now[0] = 2.9
    gate.prune()
    assert '0' in gate.waiting
    now[0] = 3.9
    gate.prune()
    assert '0' not in gate.waiting
    assert '5' in gate.waiting
    # Keep the original ticket while following each newly advertised interval.
    ticket = gate.waiting['299'].ticket
    last = 300
    now[0] = 30
    for _ in range(12):
        gate.touch('playing')
        reply = gate.enter('299')
        assert gate.waiting['299'].ticket == ticket
        assert reply['position'] <= last
        last = reply['position']
        assert gate.waiting['299'].expires >= now[0] + 3*reply['retry_ms']/1000
        now[0] += reply['retry_ms']/1000
    # No full-tail expiry scan behind a live head.
    now[0] = 0
    gate = full_line(3, now)
    gate.waiting['0'].expires = 1000
    gate.waiting['2'].expires = 0
    now[0] = 200
    gate.prune()
    assert '2' in gate.waiting



def test_pruning_runs_at_most_once_per_second_and_active_touches_are_ordered():
    now = [0.]
    gate = Admission(2, clock=lambda: now[0])
    gate.enter('a')
    gate.enter('b')
    now[0] = 20
    gate.touch('a')
    now[0] = 31
    gate.prune()
    assert list(gate.active) == ['a']
    gate.enter('c')
    gate.active['a'] = 0
    now[0] = 31.5
    gate.prune()
    assert 'a' in gate.active
    now[0] = 32
    gate.prune()
    assert 'a' not in gate.active


def test_probe_does_not_reserve_and_game_cap_stays_configurable():
    gate = Admission(1)
    assert gate.enter('one', reserve=False) is None
    assert not gate.active
    assert gate.enter('one') is None
    assert gate.enter('two')['busy']
    gate.limit = 2
    assert gate.enter('two') is None
    gate.limit = 0
    assert gate.enter('three') is None


class CountedQueue(OrderedDict):
    visits = 0

    def __iter__(self):
        for key in super().__iter__():
            self.visits += 1
            yield key

    def values(self):
        for value in super().values():
            self.visits += 1
            yield value

    def items(self):
        raise AssertionError('Polling must not copy/scan the whole queue')


def test_10000_waiting_clients_have_flat_per_poll_work_and_cpu():
    measurements = {}
    for size in (50, 10000):
        now = [0.]
        gate = full_line(size, now)
        gate.waiting = CountedQueue(gate.waiting)
        batches = []
        for _ in range(5):
            start = time.process_time_ns()
            for _ in range(1000):
                now[0] += .0001
                assert gate.enter(str(size-1))['busy']
            batches.append((time.process_time_ns()-start)/1000)
        # One head read per poll, plus at most one head read per prune second.
        assert gate.waiting.visits <= 5010
        measurements[size] = statistics.median(batches)
    print('queue CPU ns/poll:', measurements)
    # Deterministic operation bound is primary; tolerate CPU frequency/CI noise.
    assert measurements[10000] <= max(measurements[50]*4, 5000)


async def test_busy_fast_path_keeps_validation_budget_legacy_and_cors(env, monkeypatch):
    c, s = env
    s.admission.limit = 1
    await game(c)
    body = {'mode': 'classic', 'deck': 'everyday', 'icl': False,
            'reveal': 'round', 'client_id': str(uuid.uuid4())}

    async def unexpected(*args):
        raise AssertionError('Busy poll reached the game creation route')

    monkeypatch.setattr(s, 'create_game', unexpected)
    r = await c.post('/v1/game', json=body, headers={'Origin': 'http://localhost:3000'})
    assert r.json() == {'busy': True, 'retry_ms': 1000, 'position': 1}
    assert r.headers['access-control-allow-origin'] == 'http://localhost:3000'
    for changed in ({'client_id': 'bad'}, {'mode': 'bad'}, {'icl': []}):
        assert (await c.post('/v1/game', json={**body, **changed})).status_code == 422
    assert (await c.post('/v1/game', content=b'{', headers={'Content-Type':'application/json'})).status_code == 422
    assert (await c.post('/v1/game', content=json.dumps(body), headers={'Content-Type':'text/plain'})).status_code == 422
    assert (await c.post('/v1/game', content=b'x'*(256*1024+1))).status_code == 413
    s.config.legacy_clients = False
    assert (await c.post('/v1/game', json={**body, 'reveal': None})).status_code == 409
    for scope in ('network', 'global', 'provider'):
        s.budget.network_spend[s.budget.day][network_hash('127.0.0.1')] = 1 if scope == 'network' else 0
        s.budget.spend[s.budget.day] = s.budget.cap if scope == 'global' else 0
        s.budget.stopped = scope == 'provider'
        r = await c.post('/v1/game', json=body)
        assert r.status_code == 429 and r.json()['budget_scope'] == scope
    s.budget.stopped = False
    s.budget.spend[s.budget.day] = .9*s.budget.cap
    assert (await c.post('/v1/game', json={**body, 'icl':True})).json()['error'] == 'icl_unavailable'


def test_free_slot_poll_checks_only_five_entries_even_with_10000_waiters():
    now = [0.]
    gate = full_line(10000, now)
    gate.waiting = CountedQueue(gate.waiting)
    gate.release('playing')
    for _ in range(1000):
        assert gate.enter('9999')['busy']
    assert gate.waiting.visits <= 6001
    assert gate.enter('4') is None
    assert gate.enter('9999')['busy']
