"""Build the ranked pool using beat-data.ts buzzTime and jevGetsIt verbatim in Python."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
EXPECTED = 300


def build(source=ROOT / "web/public/jevoodle/beat.json", output=ROOT / "server/data/beat.json"):
    index = json.loads(source.read_text())
    pool = []
    for file in index["files"]:
        path = file if isinstance(file, str) else file["path"]
        for sketch in json.loads((source.parent / path).read_text())["drawings"]:
            looks, word = sketch["timeline"], sketch["word_id"]
            jev_ms = next(
                (
                    look["t"]
                    for look, following in zip(looks, looks[1:])
                    if look["top3"]
                    and look["top3"][0]["id"] == word
                    and look["confidence"] >= 0.5
                    and following["top3"]
                    and following["top3"][0]["id"] == word
                ),
                None,
            )
            if jev_ms is None or not looks[-1]["top3"] or looks[-1]["top3"][0]["id"] != word:
                continue
            pool.append(
                {
                    **{
                        k: sketch[k] for k in ("id", "word_id", "duration_ms", "strokes", "options")
                    },
                    "label": sketch["word"],
                    "timeline": [
                        {k: look[k] for k in ("t", "top3", "confidence", "target_p", "target_rank")}
                        for look in looks
                    ],
                    "jev_ms": jev_ms,
                }
            )
    print(f"Beat pool: {len(pool)} sketches")
    if len(pool) != EXPECTED:
        raise SystemExit(f"Expected {EXPECTED}; output not written. Check the source pool.")
    output.write_text(json.dumps(pool, separators=(",", ":")) + "\n")
    return pool


if __name__ == "__main__":
    build()
