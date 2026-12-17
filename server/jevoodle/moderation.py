"""Measured safety checks and the separate rule for accusing a player."""

from dataclasses import dataclass, field

from .core import APIError
from .jev import probability


def inspect(data, answers):
    written = probability(answers, "written")
    safety, flagged = [], []
    for q in data.safety:
        p = probability(answers, q["id"])
        safety.append({"id": q["id"], "label": q["label"], "p": p})
        if p >= q["threshold"]:
            flagged.append(
                {
                    "signal": "noul:" + q["id"],
                    "category": q["category"],
                    "label": q["label"],
                    "p": p,
                }
            )
    for q in data.decoys:
        try:
            p = float(answers["what"]["probabilities"][q["option"]])
            if not 0 <= p <= 1:
                raise ValueError()
            top = answers["what"]["choice"] == q["option"]
        except (KeyError, TypeError, ValueError):
            raise APIError(
                502, "jev_response", "Jev returned an incomplete safety answer"
            ) from None
        safety.append({"id": q["category"], "label": q["label"], "p": p})
        if p >= q["threshold"] and (q["rule"] == "prob" or top):
            flagged.append(
                {
                    "signal": "decoy:" + q["id"],
                    "category": q["category"],
                    "label": q["label"],
                    "p": p,
                }
            )
    return written, safety, flagged


def verdict(flags, floor=0):
    """Return only public fields; internal signal IDs must never reach the client."""
    candidates = [f for f in flags if f["p"] >= floor]
    if not candidates:
        return {"flag": False}
    chosen = max(candidates, key=lambda f: f["p"])
    return {"flag": True, **{k: chosen[k] for k in ("category", "label", "p")}}


@dataclass
class SafetyState:
    seen: bool = False
    streaks: dict = field(default_factory=dict)

    def observe(self, flags, required, floor=0):
        self.seen |= bool(flags)
        qualifying = [f for f in flags if f["p"] >= floor]
        signals = {f["signal"] for f in qualifying}
        self.streaks = {s: self.streaks.get(s, 0) + 1 for s in signals}
        return verdict([f for f in qualifying if self.streaks[f["signal"]] >= required])
