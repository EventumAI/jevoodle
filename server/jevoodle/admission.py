"""Constant-time waiting polls, with front-only, amortized expiry cleanup."""

import time
from collections import OrderedDict
from dataclasses import dataclass
from itertools import islice


@dataclass(slots=True)
class Place:
    ticket: int
    expires: float


class Admission:
    def __init__(self, limit, clock=time.monotonic):
        self.limit, self.clock = limit, clock
        self.active = OrderedDict()
        self.waiting = OrderedDict()
        self.ticket = 0
        self.next_prune = -float('inf')

    def prune(self, now=None):
        now = self.clock() if now is None else now
        if now < self.next_prune:
            return
        self.next_prune = now + 1
        # Each removed entry is visited only once. Never rebuild or scan a live tail.
        while self.waiting:
            if next(iter(self.waiting.values())).expires > now:
                break
            self.waiting.popitem(last=False)
        # Active entries are ordered by last touch, independently of waiting tickets.
        while self.active:
            if next(iter(self.active.values())) + 30 > now:
                break
            self.active.popitem(last=False)

    @staticmethod
    def retry_ms(position):
        if position <= 5:
            return 1000
        if position <= 20:
            return 3000
        if position <= 50:
            return 5000
        if position <= 100:
            return 10000
        if position <= 200:
            return 15000
        return 30000

    @classmethod
    def busy(cls, position):
        return {'busy': True, 'retry_ms': cls.retry_ms(position), 'position': position}

    def enter(self, client, *, reserve=True):
        if self.limit <= 0:
            return None
        now = self.clock()
        self.prune(now)
        if client in self.active:
            return self.busy(1)
        place = self.waiting.get(client)
        if place is None:
            self.ticket += 1
            place = Place(self.ticket, now + 3)
            self.waiting[client] = place
        if len(self.active) < self.limit and client in islice(self.waiting, 5):
            if reserve:
                del self.waiting[client]
                # Reserve before awaited preparation; the cheap HTTP probe does not reserve.
                self.active[client] = now
            return None
        # Ticket gaps can overstate the live line, but the head only moves forward.
        # Thus a continuously polling client's advisory position can never increase.
        position = place.ticket - next(iter(self.waiting.values())).ticket + 1
        reply = self.busy(position)
        # Do not shorten a lease when a position advances into a faster polling band.
        place.expires = max(place.expires, now + 3 * reply['retry_ms'] / 1000)
        return reply

    def admitted(self, client, game):
        self.active.pop(client, None)
        self.touch(game)

    def touch(self, game):
        if self.limit > 0:
            self.active[game] = self.clock()
            self.active.move_to_end(game)

    def release(self, key):
        self.active.pop(key, None)
