import json
import logging
from pathlib import Path

from .config import ROOT
from .names import Blocklist

log = logging.getLogger(__name__)


class SeedRows:
    """Seekable JSONL rows without retaining decoded coordinates."""

    def __init__(self, path):
        self.path, self.offsets = path, []
        with path.open("rb") as stream:
            while True:
                offset = stream.tell()
                line = stream.readline()
                if not line:
                    break
                if line.strip():
                    self.offsets.append(offset)

    def __len__(self):
        return len(self.offsets)

    def __getitem__(self, index):
        if isinstance(index, slice):
            return [self[i] for i in range(*index.indices(len(self)))]
        with self.path.open("rb") as stream:
            stream.seek(self.offsets[index])
            return json.loads(stream.readline())

    def __iter__(self):
        with self.path.open() as stream:
            for line in stream:
                if line.strip():
                    yield json.loads(line)


class Data:
    @property
    def safety(self):
        return [q for q in self.questions["safety"] if q.get("enabled", True)]

    @property
    def decoys(self):
        return self.questions.get("decoys", [])

    @property
    def accusation(self):
        return self.questions.get(
            "accusation", {"during_floor": 0.8, "during_looks": 2, "final_floor": 0.7}
        )

    def __init__(self, root=None):
        self.root = Path(root or ROOT / "data")
        self.decks = self.read("decks.json")
        self.questions = self.read("questions.json")
        rule = self.accusation
        if (
            not isinstance(rule, dict)
            or not all(
                isinstance(rule.get(k), (int, float))
                and not isinstance(rule[k], bool)
                and 0 <= rule[k] <= 1
                for k in ("during_floor", "final_floor")
            )
            or type(rule.get("during_looks")) is not int
            or rule["during_looks"] < 1
        ):
            raise ValueError("Invalid accusation configuration")
        self.blocked_names = Blocklist(self.read("blocked_names.json"))
        self.icl = self.read("icl.json")
        if self.icl["format"] not in ("single", "tiled2x2", "two"):
            raise ValueError("Unsupported example format")
        ids = {w["id"] for words in self.decks.values() for w in words}
        for decoy in self.decoys:
            if (
                decoy["id"] in ids
                or decoy["rule"] not in ("prob", "top")
                or not 0 <= decoy["threshold"] <= 1
            ):
                raise ValueError("Invalid decoy configuration")
            ids.add(decoy["id"])
        self.examples = {}
        for deck, words in self.decks.items():
            for word in words:
                # Optional explicit paths allow tiled or multi-image experiments.
                paths = self.icl.get("examples", {}).get(deck, {}).get(word["id"])
                if paths is None:
                    paths = [f"examples/{deck}/{word['id']}.png"]
                if isinstance(paths, str):
                    paths = [paths]
                blobs = []
                for name in paths:
                    path = self.path(name, required=False)
                    if path:
                        blobs.append(path.read_bytes())
                self.examples[(deck, word["id"])] = blobs
        self.seeds = SeedRows(self.path("seeds.jsonl"))

    def path(self, name, required=True):
        for folder in (self.root, self.root / "placeholder"):
            path = (folder / name).resolve()
            if not path.is_relative_to(folder.resolve()):
                raise ValueError("Data paths must stay within their data directory")
            if path.is_file():
                log.info("data_loaded %s", path.relative_to(self.root))
                return path
        if required:
            raise FileNotFoundError(name)
        log.warning("example_unavailable %s", name)
        return None

    def read(self, name):
        return json.loads(self.path(name).read_text())
