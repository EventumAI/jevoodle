import math
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, Field, model_validator


class Stroke(BaseModel):
    x: list[float] = Field(max_length=4000)
    y: list[float] = Field(max_length=4000)
    t: list[float] = Field(max_length=4000)

    @model_validator(mode="after")
    def validate_points(self):
        if not (len(self.x) == len(self.y) == len(self.t)):
            raise ValueError("x, y and t must have equal lengths")
        if any(not math.isfinite(v) for a in (self.x, self.y, self.t) for v in a):
            raise ValueError("Coordinates and times must be finite")
        if any(v < 0 for v in self.t) or any(b < a for a, b in zip(self.t, self.t[1:])):
            raise ValueError("Times must be nonnegative and ordered within a stroke")
        self.x = [min(1000.0, max(0.0, v)) for v in self.x]
        self.y = [min(1000.0, max(0.0, v)) for v in self.y]
        return self


Strokes = Annotated[list[Stroke], Field(max_length=80)]


class GameRequest(BaseModel):
    reveal: Literal["round"] | None = None
    mode: Literal["classic", "teach", "challenge", "daily", "duel"]
    deck: Literal["everyday", "tricky"]
    icl: bool
    client_id: UUID
    teach_id: str | None = None
    challenge_id: str | None = Field(default=None, max_length=128)
    test: bool = False


class BeatClient(BaseModel):
    client_id: UUID


class BeatRequest(BeatClient):
    test: bool = False


class BeatBuzz(BeatClient):
    shown_ms: float = Field(ge=0, allow_inf_nan=False)


class BeatAnswer(BeatClient):
    option_id: str | None = Field(max_length=128)


class StartRequest(BaseModel):
    game_token: str = Field(max_length=16384)
    round: int = Field(ge=0, le=5)


class NameRequest(BaseModel):
    client_id: UUID
    name: str = Field(max_length=256)


class ChallengeRequest(BaseModel):
    client_id: UUID
    game_id: str = Field(min_length=1, max_length=128)


class DrawingRequest(BaseModel):
    game_token: str = Field(max_length=16384)
    round: int = Field(ge=0, le=5)
    strokes: Strokes

    @model_validator(mode="after")
    def total_points(self):
        if sum(len(s.x) for s in self.strokes) > 4000:
            raise ValueError("At most 4000 points")
        return self


class LookRequest(DrawingRequest):
    icl: bool
    seq: int = Field(ge=0)


class EndRequest(DrawingRequest):
    outcome: Literal["won", "timeout", "skipped"]
    elapsed_ms: int = Field(ge=0)


class TeachRequest(BaseModel):
    client_id: UUID
    name: str
    examples: list[Strokes] = Field(min_length=3, max_length=3)

    @model_validator(mode="after")
    def total_points(self):
        if sum(len(s.x) for example in self.examples for s in example) > 4000:
            raise ValueError("At most 4000 points per request")
        return self


class ReportRequest(BaseModel):
    drawing_id: str = Field(min_length=1, max_length=128)
    client_id: UUID


class HideRequest(BaseModel):
    drawing_ids: list[Annotated[str, Field(min_length=1, max_length=128)]] = Field(
        default_factory=list, max_length=500
    )
    teach_ids: list[Annotated[str, Field(min_length=1, max_length=128)]] = Field(
        default_factory=list, max_length=500
    )

    share_ids: list[Annotated[str, Field(min_length=1, max_length=128)]] = Field(
        default_factory=list, max_length=500
    )

    challenge_ids: list[Annotated[str, Field(min_length=1, max_length=128)]] = Field(
        default_factory=list, max_length=500
    )
    names: list[Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]] = Field(
        default_factory=list, max_length=500
    )
    board_players: list[Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]] = Field(
        default_factory=list, max_length=500
    )


class BeatShare(BaseModel):
    sketch_id: str = Field(pattern=r"^qd-[0-9]{1,20}$")
    word: str = Field(min_length=1, max_length=80, pattern=r"^[^\x00-\x1f\x7f]+$")
    player_ms: int | None = Field(ge=0, le=9007199254740991, strict=True)
    jev_ms: int | None = Field(ge=0, le=9007199254740991, strict=True)
    player_correct: bool = Field(strict=True)


class ShareRequest(BaseModel):
    client_id: UUID
    kind: Literal["doodle", "game", "teach", "challenge", "beat", "daily", "duel"]
    game_id: str | None = Field(default=None, min_length=1, max_length=128)
    drawing_id: str | None = Field(default=None, min_length=1, max_length=128)
    teach_id: str | None = Field(default=None, min_length=1, max_length=128)
    trail: list[Annotated[str, Field(min_length=1, max_length=80)]] | None = Field(
        default=None, max_length=8
    )
    beat: BeatShare | None = None
    beat_game_id: str | None = Field(default=None, min_length=1, max_length=128)

    def identity_json(self):
        # Preserve pre-S1 request hashes when the new optional field is absent.
        return self.model_dump_json(exclude={"beat_game_id"} if self.beat_game_id is None else None)


class ShareEvent(BaseModel):
    event: Literal[
        "x",
        "facebook",
        "whatsapp",
        "linkedin",
        "copy_link",
        "copy_text",
        "download",
        "native",
        "view",
        "play",
    ]
