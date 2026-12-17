import json
import logging
import math
import os
import sys
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MODEL = "jev-1.14.0"
PRICE = 0.042 / 1_000_000




@dataclass
class Config:
    max_active_games: int = field(default_factory=lambda: int(os.getenv("MAX_ACTIVE_GAMES", "50")))
    cpu_workers: int = field(default_factory=lambda: int(os.getenv("CPU_WORKERS", "0")))
    loadtest: bool = False
    legacy_clients: bool = True
    daily_seed: str = ""
    daily_start: str | None = None
    typesafe_base_url: str = "https://api.typesafe.ai"
    api_key: str = ""
    token_secret: str = ""
    admin_token: str = ""
    store: str = "local:./.data"
    cors_origins: tuple = (
        "https://www.eventum.ai",
        "https://eventum.ai",
        "http://localhost:3000",
        "http://localhost:3100",
    )
    daily_cap: float = 10
    ip_daily_cap: float = 1
    rate_per_second: float = 24
    rate_burst: int = 48
    stroke_cache_mb: float = 256
    share_safety_max: float = 0.5
    max_inflight: int = 48
    look_interval: int = 250
    icl_interval: int = 500
    log_level: str = "INFO"

    @classmethod
    def from_env(cls):
        cfg = cls(
            loadtest=False,
            legacy_clients=os.getenv("LEGACY_CLIENTS", "1") != "0",
            daily_seed=os.getenv("DAILY_SEED", ""),
            daily_start=os.getenv("DAILY_START") or None,
            typesafe_base_url=os.getenv("TYPESAFE_BASE_URL", "https://api.typesafe.ai").rstrip("/"),
            api_key=os.getenv("TYPESAFE_API_KEY", ""),
            token_secret=os.getenv("JEVOODLE_TOKEN_SECRET", ""),
            admin_token=os.getenv("ADMIN_TOKEN", ""),
            store=os.getenv("JEVOODLE_STORE", "local:./.data"),
            daily_cap=float(os.getenv("DAILY_CAP_USD", "10")),
            ip_daily_cap=float(os.getenv("IP_DAILY_CAP_USD", "1")),
            rate_per_second=float(os.getenv("RATE_PER_SECOND", "24")),
            rate_burst=int(os.getenv("RATE_BURST", "48")),
            stroke_cache_mb=float(os.getenv("STROKE_CACHE_MB", "256")),
            share_safety_max=float(os.getenv("SHARE_SAFETY_MAX", "0.5")),
            max_inflight=int(os.getenv("MAX_INFLIGHT_JEV", "48")),
            look_interval=int(os.getenv("LOOK_INTERVAL_MS", "250")),
            icl_interval=int(os.getenv("ICL_LOOK_INTERVAL_MS", "500")),
            log_level=os.getenv("LOG_LEVEL", "INFO"),
        )
        if "CORS_ORIGINS" in os.environ:
            cfg.cors_origins = tuple(
                x.strip() for x in os.environ["CORS_ORIGINS"].split(",") if x.strip()
            )
        if not cfg.daily_seed:
            raise RuntimeError("DAILY_SEED must be set")
        if cfg.daily_start:
            date.fromisoformat(cfg.daily_start)
        if not cfg.token_secret or not cfg.admin_token:
            raise RuntimeError("JEVOODLE_TOKEN_SECRET and ADMIN_TOKEN must be set")
        if (
            not math.isfinite(cfg.daily_cap)
            or cfg.daily_cap <= 0
            or not math.isfinite(cfg.ip_daily_cap)
            or cfg.ip_daily_cap <= 0
            or not math.isfinite(cfg.rate_per_second)
            or cfg.rate_per_second <= 0
            or cfg.rate_burst < 1
            or not math.isfinite(cfg.stroke_cache_mb)
            or cfg.stroke_cache_mb < 0
            or cfg.max_inflight < 1
            or min(cfg.look_interval, cfg.icl_interval) < 1
        ):
            raise RuntimeError("Budget, concurrency and intervals must be positive")
        if not math.isfinite(cfg.share_safety_max) or not 0 <= cfg.share_safety_max <= 1:
            raise RuntimeError("SHARE_SAFETY_MAX must be between zero and one")
        return cfg


class JsonFormatter(logging.Formatter):
    def format(self, record):
        return json.dumps(
            {"severity": record.levelname, "logger": record.name, "message": record.getMessage()}
        )


def setup_logging(level):
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    logging.basicConfig(level=level, handlers=[handler], force=True)
    # HTTP access logs include IPs. HTTP client logs are unnecessary here.
    for name in ("uvicorn.access", "httpx", "httpcore"):
        logging.getLogger(name).disabled = True
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers = [handler]
        logging.getLogger(name).propagate = False
