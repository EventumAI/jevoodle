"""Lossless packed coordinates and a byte-bounded least-recently-used cache."""

import struct
import sys
from collections import OrderedDict


def pack(strokes, *, downsample=True):
    count = sum(len(s["x"]) for s in strokes)
    selected = (
        {i * (count - 1) // 999 for i in range(1000)} if downsample and count > 1000 else None
    )
    parts, offset = [], 0
    for stroke in strokes:
        points = [
            (x, y, t)
            for i, (x, y, t) in enumerate(zip(stroke["x"], stroke["y"], stroke["t"]))
            if selected is None or offset + i in selected
        ]
        offset += len(stroke["x"])
        if points or selected is None:
            parts.append(
                struct.pack("<I", len(points)) + b"".join(struct.pack("<ddd", *p) for p in points)
            )
    return struct.pack("<I", len(parts)) + b"".join(parts)


def unpack(blob):
    (count,) = struct.unpack_from("<I", blob)
    offset, strokes = 4, []
    for _ in range(count):
        (size,) = struct.unpack_from("<I", blob, offset)
        offset += 4
        points = list(struct.iter_unpack("<ddd", blob[offset : offset + size * 24]))
        offset += size * 24
        strokes.append(
            dict(zip(("x", "y", "t"), map(list, zip(*points))))
            if points
            else {"x": [], "y": [], "t": []}
        )
    return strokes


class StrokeCache:
    def __init__(self, limit):
        self.limit, self.payload_bytes = int(limit), 0
        self.items = OrderedDict()
        self.empty_size = sys.getsizeof(self.items)

    @property
    def bytes(self):
        return self.payload_bytes + sys.getsizeof(self.items) - self.empty_size

    def get(self, key):
        value = self.items.get(key)
        if value is not None:
            self.items.move_to_end(key)
        return value

    def put(self, key, value):
        old = self.items.pop(key, None)
        if old is not None:
            self.payload_bytes -= sys.getsizeof(key) + sys.getsizeof(old)
        size = sys.getsizeof(key) + sys.getsizeof(value)
        if size <= self.limit:
            self.items[key] = value
            self.payload_bytes += size
        while self.items and self.bytes > self.limit:
            k, v = self.items.popitem(last=False)
            self.payload_bytes -= sys.getsizeof(k) + sys.getsizeof(v)
        if not self.items:
            self.items.clear()

    def clear(self):
        self.items.clear()
        self.payload_bytes = 0
