import hmac
import logging
import re
from contextlib import asynccontextmanager
from uuid import UUID

from fastapi import Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response, StreamingResponse
from pydantic import ValidationError
from starlette.exceptions import HTTPException

from .config import Config, setup_logging
from .core import NETWORK, APIError, Busy, network_hash
from .models import (
    BeatAnswer,
    BeatBuzz,
    BeatClient,
    BeatRequest,
    ChallengeRequest,
    EndRequest,
    GameRequest,
    HideRequest,
    LookRequest,
    NameRequest,
    ReportRequest,
    ShareEvent,
    ShareRequest,
    StartRequest,
    TeachRequest,
)
from .service import Service


def client_ip(scope):
    headers = dict(scope["headers"])
    forwarded = headers.get(b"x-forwarded-for", b"").decode("latin-1").split(",")[-1].strip()
    return forwarded or (scope.get("client") or ("unknown",))[0]


class LimitsMiddleware:
    def __init__(self, app, service):
        self.app, self.service = app, service

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        ip = client_ip(scope)
        if self.service.config.loadtest:
            ip = (
                dict(scope["headers"])
                .get(b"x-jevoodle-loadtest-address", ip.encode())
                .decode("ascii")
            )
        network = network_hash(ip)
        if scope["path"].startswith("/v1/") and not self.service.rate.allow_key(
            bytes.fromhex(network)
        ):
            self.service.errors["rate_limited"] += 1
            response = JSONResponse(
                {"error": "rate_limited", "message": "Please slow down a little."}, status_code=429
            )
            return await response(scope, receive, send)
        if (
            (
                scope["path"].rstrip("/") == "/v1/report"
                or re.fullmatch(r"/v1/(?:share|challenge|player)/[^/]+/report/?", scope["path"])
                or re.fullmatch(r"/v1/leaderboard/daily/entry/[^/]+/report/?", scope["path"])
            )
            and scope["method"] == "POST"
            and not self.service.report_rate.allow(ip)
        ):
            self.service.errors["report_rate_limited"] += 1
            response = JSONResponse(
                {"error": "report_rate_limited", "message": "At most 10 reports per hour."},
                status_code=429,
            )
            return await response(scope, receive, send)
        chunks, size = [], 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            chunk = message.get("body", b"")
            size += len(chunk)
            if size > 256 * 1024:
                self.service.errors["body_too_large"] += 1
                response = JSONResponse(
                    {"error": "body_too_large", "message": "Request exceeds 256 KB."},
                    status_code=413,
                )
                return await response(scope, receive, send)
            chunks.append(chunk)
            if not message.get("more_body", False):
                break
        consumed = False

        async def replay():
            nonlocal consumed
            if not consumed:
                consumed = True
                return {"type": "http.request", "body": b"".join(chunks), "more_body": False}
            return await receive()

        context = NETWORK.set(network)
        try:
            # Busy game polls need all normal limits, schema and budget checks, but
            # no routing/dependency work, game preparation or storage access.
            if (
                scope["path"] == "/v1/game"
                and scope["method"] == "POST"
                and self.service.admission.limit > 0
                and (
                    self.service.admission.waiting
                    or len(self.service.admission.active) >= self.service.admission.limit
                )
            ):
                content_type = dict(scope["headers"]).get(b"content-type", b"application/json")
                media_type = content_type.split(b";", 1)[0].strip().lower()
                if media_type == b"application/json" or (
                    media_type.startswith(b"application/") and media_type.endswith(b"+json")
                ):
                    try:
                        body = GameRequest.model_validate_json(b"".join(chunks))
                    except ValidationError:
                        pass  # Keep the normal sanitized validation response.
                    else:
                        try:
                            waiting = self.service.waiting_game(body)
                        except APIError as exc:
                            self.service.errors[exc.body["error"]] += 1
                            return await JSONResponse(exc.body, status_code=exc.status)(
                                scope, replay, send
                            )
                        if waiting:
                            return await JSONResponse(waiting)(scope, replay, send)
            await self.app(scope, replay, send)
        except Exception as exc:
            self.service.errors["internal_error"] += 1
            logging.getLogger(__name__).error("request_failed type=%s", type(exc).__name__)
            response = JSONResponse(
                {
                    "error": "internal_error",
                    "message": "The server could not complete this request.",
                },
                status_code=500,
            )
            await response(scope, replay, send)
        finally:
            NETWORK.reset(context)


def create_app(config=None, *, service=None):
    config = config or Config.from_env()
    setup_logging(config.log_level)
    service = service or Service(config)

    @asynccontextmanager
    async def lifespan(app):
        await service.start()
        try:
            yield
        finally:
            await service.close()

    app = FastAPI(title="Jevoodle API", version="1", lifespan=lifespan)
    app.state.service = service
    app.add_middleware(LimitsMiddleware, service=service)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(config.cors_origins),
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )

    @app.exception_handler(APIError)
    async def api_error(request, exc):
        service.errors[exc.body["error"]] += 1
        headers = (
            {"Cache-Control": "public, max-age=60"}
            if request.method == "GET" and exc.body["error"] == "share_not_found"
            else None
        )
        return JSONResponse(exc.body, status_code=exc.status, headers=headers)

    @app.exception_handler(Busy)
    async def busy(request, exc):
        return JSONResponse({"busy": True, "next_look_ms": 1000})

    @app.exception_handler(RequestValidationError)
    async def validation_error(request, exc):
        service.errors["invalid_request"] += 1
        # Pydantic's default response echoes input values, including strokes and tokens.
        return JSONResponse(
            {"error": "invalid_request", "message": "Request fields or strokes are invalid."},
            status_code=422,
        )

    @app.exception_handler(HTTPException)
    async def http_error(request, exc):
        service.errors[f"http_{exc.status_code}"] += 1
        return JSONResponse(
            {
                "error": "not_found" if exc.status_code == 404 else "http_error",
                "message": str(exc.detail),
            },
            status_code=exc.status_code,
        )

    @app.get("/health")
    @app.get("/healthz")
    async def health():
        return {"ok": True}

    @app.get("/v1/status")
    async def status():
        return service.status()

    @app.post("/v1/beat")
    async def beat_create(body: BeatRequest):
        return service.beat.create(body)

    @app.post("/v1/beat/{game_id}/round/{i}/start")
    async def beat_start(game_id: str, i: int, body: BeatClient):
        return service.beat.start(game_id, i, body.client_id)

    @app.get("/v1/beat/{game_id}/round/{i}/looks")
    async def beat_looks(
        game_id: str,
        i: int,
        client_id: UUID,
        since: float = Query(default=-1, ge=-1, allow_inf_nan=False),
    ):
        events = service.beat.looks(game_id, i, client_id, since)
        return StreamingResponse(
            events,
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    @app.post("/v1/beat/{game_id}/round/{i}/buzz")
    async def beat_buzz(game_id: str, i: int, body: BeatBuzz):
        return service.beat.buzz(game_id, i, body)

    @app.post("/v1/beat/{game_id}/round/{i}/answer")
    async def beat_answer(game_id: str, i: int, body: BeatAnswer):
        return service.beat.answer(game_id, i, body)

    @app.get("/v1/beat/{game_id}")
    async def beat_get(game_id: str, client_id: UUID):
        return service.beat.get(game_id, client_id)

    @app.get("/v1/leaderboard/beat/daily")
    async def beat_daily(day: str | None = None, client_id: UUID | None = None):
        return service.beat.board(client_id, daily=True, day=day)

    @app.get("/v1/leaderboard/beat/alltime")
    async def beat_alltime(client_id: UUID | None = None):
        return service.beat.board(client_id)

    @app.post("/v1/game")
    async def game(body: GameRequest):
        return JSONResponse(await service.create_game(body))

    @app.post("/v1/round/start")
    async def start_round(body: StartRequest):
        return service.start_round(body)

    @app.get("/v1/daily")
    async def daily(client_id: UUID):
        return service.competition.daily(client_id)

    @app.get("/v1/leaderboard/daily")
    async def daily_board(day: str | None = None, client_id: UUID | None = None):
        return service.competition.daily_board(client_id, day)

    @app.get("/v1/leaderboard/alltime")
    async def alltime_board(client_id: UUID | None = None):
        return service.competition.alltime(client_id)

    @app.get("/v1/leaderboard/daily/entry/{entry_id}")
    async def daily_entry(entry_id: str, client_id: UUID):
        return service.competition.entry(entry_id, client_id)

    @app.post("/v1/leaderboard/daily/entry/{entry_id}/report")
    async def report_entry(entry_id: str):
        return service.competition.report_entry(entry_id)

    @app.get("/v1/player")
    async def player(client_id: UUID):
        return service.competition.profile(client_id)

    @app.post("/v1/player/name")
    async def player_name(body: NameRequest):
        return await service.competition.set_name(body.client_id, body.name)

    @app.post("/v1/player/{player_hash}/report")
    async def report_name(player_hash: str):
        if player_hash not in service.competition.rows["players"]:
            raise APIError(404, "player_not_found")
        service.competition.hide_name(player_hash)
        return {"ok": True}

    @app.post("/v1/challenge")
    async def challenge_create(body: ChallengeRequest):
        return service.competition.create_challenge(body.client_id, body.game_id)

    @app.get("/v1/challenges")
    async def challenges_sent(client_id: UUID):
        return service.competition.sent_challenges(client_id)

    @app.get("/v1/challenge/{challenge_id}")
    async def challenge_get(challenge_id: str, client_id: UUID | None = None):
        return service.competition.challenge(challenge_id, client_id)

    @app.post("/v1/challenge/{challenge_id}/report")
    async def challenge_report(challenge_id: str):
        if challenge_id not in service.competition.rows["challenges"]:
            raise APIError(404, "challenge_not_found")
        service.competition.hide_challenge(challenge_id)
        return {"ok": True}

    @app.post("/v1/look")
    async def look(body: LookRequest):
        return JSONResponse(await service.look(body))

    @app.post("/v1/round/end")
    async def end(body: EndRequest):
        return JSONResponse(await service.end(body))

    @app.get("/v1/twin/{drawing_id}")
    async def twin(drawing_id: str):
        return JSONResponse(await service.twin(drawing_id))

    @app.post("/v1/report")
    async def report(body: ReportRequest):
        return await service.report(body)

    @app.post("/v1/teach")
    async def teach(body: TeachRequest):
        return await service.create_teach(body)

    @app.get("/v1/teach/{teach_id}")
    async def get_teach(teach_id: str):
        record = service.active_teach(teach_id)
        return {"name": record["name"], "examples": record["examples"]}

    @app.post("/v1/share")
    async def create_share(body: ShareRequest):
        return await service.sharing.create(body)

    @app.get("/v1/share/{share_id}")
    async def get_share(share_id: str):
        return JSONResponse(
            await service.sharing.get(share_id), headers={"Cache-Control": "public, max-age=60"}
        )

    @app.post("/v1/share/{share_id}/event", status_code=204)
    async def share_event(share_id: str, request: Request):
        # sendBeacon may send a JSON string as text/plain.
        try:
            body = ShareEvent.model_validate_json(await request.body())
        except ValidationError:
            raise APIError(422, "invalid_request", "Request fields are invalid.") from None
        await service.sharing.event(share_id, body.event)
        return Response(status_code=204)

    @app.post("/v1/share/{share_id}/report")
    async def report_share(share_id: str):
        return await service.sharing.report(share_id)

    async def require_admin(request: Request):
        expected = "Bearer " + config.admin_token
        if not config.admin_token or not hmac.compare_digest(
            request.headers.get("authorization", "").encode(), expected.encode()
        ):
            raise APIError(401, "unauthorized")

    @app.get("/v1/admin/stats", dependencies=[Depends(require_admin)])
    async def stats():
        return service.admin_stats()

    @app.post("/v1/admin/hide", dependencies=[Depends(require_admin)])
    async def hide(body: HideRequest):
        return await service.hide(
            body.drawing_ids,
            body.teach_ids,
            body.share_ids,
            body.challenge_ids,
            body.names,
            body.board_players,
        )

    return app
