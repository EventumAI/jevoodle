# Jevoodle server

Python 3.12, FastAPI and uv. Follow the root README to set your key, daily seed and signing/admin secrets, then run:

```sh
uv sync
uv run uvicorn jevoodle.app:create_app --factory --host 127.0.0.1 --port 8080
uv run pytest -q
```

Use one server worker: active games and admission state live in memory. The default store is local disk. The optional object-storage adapter needs the operator's own infrastructure and credentials.

Configuration comes from environment variables in `jevoodle/config.py`. Empty defaults below mean an unset value; the required seed and secrets are checked at startup. No key files are loaded.

| Variable | Default | Purpose |
| --- | --- | --- |
| `ADMIN_TOKEN` | `(empty)` | Required token for the admin statistics endpoint. |
| `CORS_ORIGINS` | `https://www.eventum.ai, https://eventum.ai, http://localhost:3000, http://localhost:3100` | Comma-separated allowed browser origins. |
| `CPU_WORKERS` | `0` | Rendering worker count; zero selects automatically. |
| `DAILY_CAP_USD` | `10` | Global daily model spending budget, in US dollars. |
| `DAILY_SEED` | `(empty)` | Required seed for selecting daily words. |
| `DAILY_START` | `(empty)` | Optional first Daily date in ISO format. |
| `ICL_LOOK_INTERVAL_MS` | `500` | Look interval with example drawings, in milliseconds. |
| `IP_DAILY_CAP_USD` | `1` | Per-network daily model spending budget, in US dollars. |
| `JEVOODLE_STORE` | `local:./.data` | Local directory or a storage URI. |
| `JEVOODLE_TOKEN_SECRET` | `(empty)` | Required game-token signing secret. |
| `LEGACY_CLIENTS` | `1` | Set to zero to require the current round-reveal client. |
| `LOG_LEVEL` | `INFO` | Server logging level. |
| `LOOK_INTERVAL_MS` | `250` | Minimum interval between looks, in milliseconds. |
| `MAX_ACTIVE_GAMES` | `50` | Concurrent game admission limit; zero removes the limit. |
| `MAX_INFLIGHT_JEV` | `48` | Maximum concurrent model calls. |
| `RATE_BURST` | `48` | Request burst allowance per network. |
| `RATE_PER_SECOND` | `24` | Request rate allowance per network. |
| `SHARE_SAFETY_MAX` | `0.5` | Maximum safety probability accepted for sharing. |
| `STROKE_CACHE_MB` | `256` | Stroke cache size limit in megabytes. |
| `TYPESAFE_API_KEY` | `(empty)` | Your TypeSafe key; needed for real model requests. |
| `TYPESAFE_BASE_URL` | `https://api.typesafe.ai` | Model API base URL. |

`LOOK_INTERVAL_MS` and `ICL_LOOK_INTERVAL_MS` set look intervals without and with examples. `DAILY_CAP_USD` and `IP_DAILY_CAP_USD` set the global and per-network daily spending budgets. `RATE_PER_SECOND` and `RATE_BURST` control request admission. `MAX_INFLIGHT_JEV` limits concurrent model calls. `STROKE_CACHE_MB` limits the stroke cache. `SHARE_SAFETY_MAX` controls which drawings can be shared. `LEGACY_CLIENTS=0` requires the current round-reveal client. `LOG_LEVEL` controls logging.

The container reads the same variables:

```sh
docker build -t jevoodle-api .
docker run --rm -p 8080:8080 -e TYPESAFE_API_KEY -e DAILY_SEED -e JEVOODLE_TOKEN_SECRET -e ADMIN_TOKEN jevoodle-api
```

To rebuild the recorded Beat Jev pool from the included public inputs:

```sh
uv run python scripts/build_beat_pool.py
```

Cloud load-test mode is disabled in this public copy. No live-service tests or model measurement jobs are included.
