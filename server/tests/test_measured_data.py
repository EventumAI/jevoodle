import base64
import hashlib
import importlib.util
import io
import json
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image

from jevoodle.config import ROOT
from jevoodle.data import Data
from jevoodle.jev import fingerprint_bodies, look_body
from jevoodle.render import render
from jevoodle.twins import TwinIndex




def test_real_data_and_all_example_references():
    data = Data()
    assert {k: len(v) for k, v in data.decks.items()} == {"everyday": 50, "tricky": 50}
    assert Counter(r["deck"] for r in data.seeds) == {"everyday": 1493, "tricky": 737}
    assert len(data.questions["fingerprint"]["questions"]) == 500
    assert data.questions["fingerprint"]["similarity"] == "cosine-zscore"
    assert data.icl["format"] == "single"
    assert len(data.examples) == 100
    for deck, words in data.decks.items():
        body = look_body(data, render([]), words, deck, icl=True)
        assert len(body["assets"]) == 51
        for word in words:
            blobs = data.examples[deck, word["id"]]
            assert len(blobs) == 1
            assert Image.open(io.BytesIO(blobs[0])).size == (280, 280)
            ref = body["questions"]["what"]["criteria"][word["label"]]["examples"][0]
            assert base64.b64decode(body["assets"][ref]["data_base64"]) == blobs[0]
    index = TwinIndex(data.questions["fingerprint"])
    for seed in data.seeds:
        assert index.vector(seed) is not None
        index.add(seed)
    assert len(index) == 2230




def test_fingerprint_request_parts_preserve_order():
    data = Data()
    data.questions["fingerprint"]["request_parts"] = 3
    bodies = fingerprint_bodies(data, render([]))
    assert [len(b["questions"]) for b in bodies] == [167, 167, 166]
    assert [q for b in bodies for q in b["questions"]] == [
        q["id"] for q in data.questions["fingerprint"]["questions"]
    ]
    assert all(len(b["assets"]) == 1 for b in bodies)


