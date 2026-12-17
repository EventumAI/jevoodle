"""Deterministic rendering contract; see tests/render_golden.json for exact bytes."""

import hashlib
import io
import json
import zlib

from PIL import Image, ImageDraw


def render(strokes: list[dict]) -> bytes:
    image = Image.new("RGB", (280, 280), "white")
    points = [(x, y) for s in strokes for x, y in zip(s["x"], s["y"])]
    if points:
        xmin = min(p[0] for p in points)
        xmax = max(p[0] for p in points)
        ymin = min(p[1] for p in points)
        ymax = max(p[1] for p in points)
        extent = max(xmax - xmin, ymax - ymin)
        scale = min(280 * 0.84 / extent, 6 * 280 / 1000) if extent else 6 * 280 / 1000
        cx, cy = (xmin + xmax) / 2, (ymin + ymax) / 2
        draw = ImageDraw.Draw(image)
        for stroke in strokes:
            pts = [
                (140 + (x - cx) * scale, 140 + (y - cy) * scale)
                for x, y in zip(stroke["x"], stroke["y"])
            ]
            if len(pts) >= 2:
                draw.line(pts, fill="black", width=5, joint="curve")
            for x, y in pts:
                draw.ellipse((x - 2, y - 2, x + 2, y + 2), fill="black")
    out = io.BytesIO()
    # Run-length compression suits black lines on white and preserves every RGB pixel.
    image.save(out, "PNG", optimize=False, compress_level=1, compress_type=zlib.Z_RLE)
    return out.getvalue()


def stroke_hash(strokes):
    # Timing does not change pixels; use normalized float coordinates.
    shape = [{"x": s["x"], "y": s["y"]} for s in strokes]
    return hashlib.sha256(json.dumps(shape, separators=(",", ":")).encode()).hexdigest()
