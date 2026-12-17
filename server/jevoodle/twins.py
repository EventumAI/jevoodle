import base64

import numpy as np


class TwinIndex:
    """Raw vectors are uint8; search converts bounded blocks instead of the full pool."""

    def __init__(self, config, max_candidates=200_000):
        self.config = config
        self.max_candidates = max_candidates
        self.next_slot = 0
        capacity = min(1024, max_candidates)
        self.dim = len(config["questions"])
        self.method = config.get("similarity", "cosine-centered")
        if self.method not in ("cosine-centered", "cosine-zscore", "cosine", "euclidean", "l2"):
            raise ValueError(f"Unsupported fingerprint similarity: {self.method}")
        self.mean = np.asarray(config.get("mean", [0.5] * self.dim), dtype=np.float32)
        if self.mean.shape != (self.dim,):
            raise ValueError("Fingerprint mean must match question count")
        self.std = np.maximum(np.asarray(config.get("std", [1] * self.dim), dtype=np.float32), 0.01)
        if (
            self.std.shape != (self.dim,)
            or not np.isfinite(self.std).all()
            or not np.isfinite(self.mean).all()
        ):
            raise ValueError("Fingerprint statistics must be finite and match question count")
        self.vectors = np.empty((capacity, self.dim), dtype=np.uint8)
        self.records = []
        self.positions = {}
        self.norms = np.empty(capacity, dtype=np.float32)
        self.clients = np.empty(capacity, dtype=object)
        self.games = np.empty(capacity, dtype=object)
        self.enabled = np.zeros(capacity, dtype=bool)

    def __len__(self):
        return int(self.enabled[: len(self.records)].sum())

    def vector(self, record):
        if record.get("fp_version") != self.config["version"] or not record.get("fp"):
            return None
        try:
            vector = np.frombuffer(base64.b64decode(record["fp"], validate=True), dtype=np.uint8)
        except ValueError:
            return None
        return vector if vector.shape == (self.dim,) else None

    def add(self, record):
        vector = self.vector(record)
        if vector is None:
            return
        if record["id"] in self.positions:
            index = self.positions[record["id"]]
        else:
            index = len(self.records)
            if index == self.max_candidates:
                index = self.next_slot
                self.next_slot = (self.next_slot + 1) % self.max_candidates
                del self.positions[self.records[index]["id"]]
            else:
                if index == len(self.vectors):
                    size = min(len(self.vectors) * 2, self.max_candidates)
                    self.vectors = np.resize(self.vectors, (size, self.dim))
                    for attr in ("norms", "clients", "games", "enabled"):
                        setattr(self, attr, np.resize(getattr(self, attr), size))
                self.records.append(None)
            self.positions[record["id"]] = index
        self.records[index] = {
            k: record[k]
            for k in (
                "id",
                "word",
                "source",
                "stroke_ref",
                "seed_index",
                "fp",
                "fp_version",
                "client_id",
                "game_id",
            )
            if k in record
        }
        self.vectors[index] = vector
        self.clients[index] = record.get("client_id", "")
        self.games[index] = record.get("game_id", "")
        self.enabled[index] = not record.get("reported") and record.get("eligible", True)
        v = vector.astype(np.float32) / 255
        if self.method in ("cosine-centered", "cosine-zscore"):
            v -= self.mean
        if self.method == "cosine-zscore":
            v /= self.std
        self.norms[index] = np.linalg.norm(v)

    def report(self, drawing_id):
        if drawing_id in self.positions:
            self.enabled[self.positions[drawing_id]] = False

    def search(self, query):
        raw = self.vector(query)
        if raw is None:
            return None
        q = raw.astype(np.float32) / 255
        if self.method in ("cosine-centered", "cosine-zscore"):
            q -= self.mean
        if self.method == "cosine-zscore":
            q /= self.std
        norm = np.linalg.norm(q)
        # Fold the candidate's z-scoring into the query to keep search on uint8 blocks.
        dot_query = q / self.std if self.method == "cosine-zscore" else q
        count = len(self.records)
        allowed = self.enabled[:count].copy()
        allowed &= self.clients[:count] != query.get("client_id", "")
        allowed &= self.games[:count] != query.get("game_id", "")
        if query["id"] in self.positions:
            allowed[self.positions[query["id"]]] = False
        best, best_score = None, -float("inf")
        for start in range(0, count, 4096):
            stop = min(start + 4096, count)
            mask = allowed[start:stop]
            if not mask.any():
                continue
            if self.method in ("euclidean", "l2"):
                block = self.vectors[start:stop].astype(np.float32) / 255
                scores = 1 - np.sqrt(np.mean((block - q) ** 2, axis=1))
            else:
                dots = np.einsum(
                    "ij,j->i",
                    self.vectors[start:stop],
                    dot_query / 255,
                    dtype=np.float32,
                    optimize=False,
                )
                if self.method in ("cosine-centered", "cosine-zscore"):
                    dots -= np.dot(self.mean, dot_query)
                denom = self.norms[start:stop] * norm
                scores = np.divide(
                    dots, denom, out=np.full(stop - start, -1.0, dtype=np.float32), where=denom > 0
                )
            scores[~mask] = -np.inf
            i = int(scores.argmax())
            if scores[i] > best_score:
                best, best_score = self.records[start + i], float(scores[i])
        if best is None:
            return None
        return {
            "drawing_id": best["id"],
            "word": best["word"],
            "similarity": round(max(0, min(1, best_score)) * 100, 2),
            "source": best.get("source", "player"),
        }
