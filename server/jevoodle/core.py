import base64
import hashlib
import hmac
import ipaddress
import json
import time
from collections import defaultdict, deque
from contextvars import ContextVar
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from .config import PRICE

NETWORK = ContextVar("request_network_hash", default=None)
METERED = ContextVar("call_metering_receipts", default=None)
PAID_GUARD = ContextVar("paid_call_guard", default=None)
NETWORK_RESTING = "Jev has been very busy on your network today. Come back tomorrow."


def normalize_address(value):
    try:
        address = ipaddress.ip_address(value.strip())
    except ValueError:
        return "unknown"
    if isinstance(address, ipaddress.IPv6Address):
        if address.ipv4_mapped:
            return str(address.ipv4_mapped)
        return str(ipaddress.ip_network((address, 64), strict=False))
    return str(address)


def network_hash(ip):
    return hashlib.sha256(normalize_address(ip).encode()).hexdigest()


class APIError(Exception):
    def __init__(self, status, code, message=None, **extra):
        self.status = status
        self.body = {"error": code, "message": message or code.replace("_", " "), **extra}


class Busy(Exception):
    pass


class Tokens:
    def __init__(self, secret, clock=time.time):
        self.secret, self.clock = secret.encode(), clock

    def sign(self, payload):
        payload = {**payload, "iat": self.clock(), "exp": self.clock() + 45 * 60}
        data = base64.urlsafe_b64encode(json.dumps(payload, separators=(",", ":")).encode()).rstrip(
            b"="
        )
        sig = base64.urlsafe_b64encode(hmac.digest(self.secret, data, "sha256")).rstrip(b"=")
        return (data + b"." + sig).decode()

    def verify(self, token):
        try:
            data, sig = token.encode().split(b".")
            expected = base64.urlsafe_b64encode(hmac.digest(self.secret, data, "sha256")).rstrip(
                b"="
            )
            if not hmac.compare_digest(sig, expected):
                raise ValueError()
            payload = json.loads(base64.urlsafe_b64decode(data + b"=" * (-len(data) % 4)))
            if payload["exp"] <= self.clock() or payload["iat"] > self.clock():
                raise ValueError()
            return payload
        except (ValueError, KeyError, TypeError, UnicodeError):
            raise APIError(401, "invalid_token", "Game token is invalid or expired") from None


class Budget:
    def __init__(self, cap, clock=time.time, ip_cap=1.0):
        self.cap, self.clock = cap, clock
        self.spend = defaultdict(float)
        self.stopped = False
        self.ip_cap = ip_cap
        self.network_spend = defaultdict(lambda: defaultdict(float))

    @property
    def network_resting(self):
        key = NETWORK.get()
        return key is not None and self.network_spend[self.day][key] >= self.ip_cap

    def check_network(self):
        if self.network_resting:
            raise APIError(429, "resting", **self.public())

    def public(self):
        scope = (
            "provider"
            if self.stopped
            else "global"
            if self.state == "resting"
            else "network"
            if self.network_resting
            else None
        )
        if scope is None:
            return {"budget_state": self.state}
        result = {
            "budget_state": "resting",
            "budget_scope": scope,
            "message": {
                "provider": "Jev is resting because its provider is unavailable. Please try again later.",
                "global": "Jev has used up today's doodle budget.",
                "network": NETWORK_RESTING,
            }[scope],
        }
        if scope != "provider":
            now = datetime.fromtimestamp(self.clock(), ZoneInfo("America/Chicago"))
            result["resets_at"] = (
                (now + timedelta(days=1))
                .replace(hour=0, minute=0, second=0, microsecond=0)
                .isoformat()
            )
        return result

    @property
    def day(self):
        return datetime.fromtimestamp(self.clock(), ZoneInfo("America/Chicago")).date().isoformat()

    @property
    def state(self):
        value = self.spend[self.day]
        return (
            "resting"
            if self.stopped or value >= self.cap
            else "low"
            if value >= 0.8 * self.cap
            else "ok"
        )

    def check(self, icl=False):
        if (guard := PAID_GUARD.get()) is not None:
            guard()
        # The common allowed path needs one date lookup and no public-response dict.
        day = self.day
        spent = self.spend[day]
        key = NETWORK.get()
        if (self.stopped or spent >= self.cap
                or (key is not None and self.network_spend[day][key] >= self.ip_cap)):
            raise APIError(429, "resting", **self.public())
        if icl and spent >= 0.8 * self.cap:
            raise APIError(
                429, "icl_unavailable", "Examples are resting to save today's doodle budget."
            )

    def meter(self, tokens):
        cost = tokens * PRICE
        self.spend[self.day] += cost
        if (key := NETWORK.get()) is not None:
            self.network_spend[self.day][key] += cost
        if (receipts := METERED.get()) is not None:
            receipts.append((tokens, cost))
        return cost

    def prune_networks(self):
        for day in list(self.network_spend):
            if day != self.day:
                del self.network_spend[day]


class RateLimiter:
    def __init__(self, clock=time.monotonic, rate=24, burst=48):
        self.clock = clock
        self.rate, self.burst = rate, burst
        self.buckets = {}

    def allow(self, ip):
        return self.allow_key(bytes.fromhex(network_hash(ip)))

    def allow_key(self, key):
        now = self.clock()
        tokens, last = self.buckets.get(key, (float(self.burst), now))
        tokens = min(self.burst, tokens + (now - last) * self.rate)
        allowed = tokens >= 1
        self.buckets[key] = (tokens - int(allowed), now)
        return allowed

    def prune(self):
        now = self.clock()
        self.buckets = {k: v for k, v in self.buckets.items() if now - v[1] < 3600}


class ReportLimiter:
    """At most ten report requests per IP in any rolling hour; retain only hashed IPs."""

    def __init__(self, clock=time.monotonic):
        self.clock = clock
        self.requests = {}

    def allow(self, ip):
        now = self.clock()
        key = bytes.fromhex(network_hash(ip))
        times = self.requests.setdefault(key, deque())
        while times and times[0] <= now - 3600:
            times.popleft()
        if len(times) >= 10:
            return False
        times.append(now)
        return True

    def prune(self):
        now = self.clock()
        self.requests = {k: v for k, v in self.requests.items() if v and v[-1] > now - 3600}
