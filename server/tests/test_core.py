import base64
import hashlib
import io
import json
import time
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
import pytest
from PIL import Image

from jevoodle.core import APIError, Budget, RateLimiter, Tokens
from jevoodle.data import Data
from jevoodle.render import render
from jevoodle.storage import LocalStore, Persistence
from jevoodle.twins import TwinIndex


@pytest.mark.parametrize(
    "case",
    json.loads((Path(__file__).parent / "render_golden.json").read_text())
    if (Path(__file__).parent / "render_golden.json").exists()
    else [],
)
def test_render_golden(case):
    png = render(case["strokes"])
    assert hashlib.sha256(png).hexdigest() == case["png_sha256"]
    image = Image.open(io.BytesIO(png))
    assert image.size == (280, 280)
    assert hashlib.sha256(image.tobytes()).hexdigest() == case["pixels_sha256"]


def test_render_scaling_and_speed():
    data = Data()
    sketches = [r["strokes"] for r in data.seeds]
    start = time.perf_counter()
    cpu_start = time.process_time()
    for s in sketches:
        render(s)
    ms = (time.perf_counter() - start) * 1000 / len(sketches)
    cpu_ms = (time.process_time() - cpu_start) * 1000 / len(sketches)
    print(f"Render mean: {ms:.3f} ms wall / {cpu_ms:.3f} ms CPU ({len(sketches)} real drawings)")
    # Retain the compute budget, allowing 4x wall time for shared CI scheduling noise.
    assert cpu_ms < 5
    assert ms < 20
    image = Image.open(io.BytesIO(render([{"x": [0, 1000], "y": [0, 0], "t": [0, 1]}])))
    black = np.where(np.array(image)[:, :, 0] == 0)
    assert black[1].min() == 20 and black[1].max() == 259
    image = Image.open(io.BytesIO(render([{"x": [0, 1], "y": [0, 0], "t": [0, 1]}])))
    black = np.where(np.array(image)[:, :, 0] == 0)
    assert black[1].max() - black[1].min() <= 6


def test_tokens_tamper_expiry():
    now = [1000]
    t = Tokens("secret", clock=lambda: now[0])
    token = t.sign({"game_id": "abc"})
    assert t.verify(token)["game_id"] == "abc"
    for invalid in (token + "x", "x" + token[1:], "garbage", "", "☃"):
        with pytest.raises(APIError):
            t.verify(invalid)
    now[0] += 2700
    with pytest.raises(APIError):
        t.verify(token)


def test_budget_day_rollover_and_boundaries():
    now = [datetime(2026, 12, 10, 5, 59, tzinfo=timezone.utc).timestamp()]
    budget = Budget(10, clock=lambda: now[0])
    assert budget.day == "2026-12-09"
    budget.spend[budget.day] = 7.999
    assert budget.state == "ok"
    budget.spend[budget.day] = 8
    assert budget.state == "low"
    budget.spend[budget.day] = 10
    assert budget.state == "resting"
    now[0] += 60
    assert budget.day == "2026-12-10" and budget.state == "ok"
    assert budget.spend["2026-12-09"] == 10
    budget.meter(1_000_000)
    assert budget.spend[budget.day] == 0.042


def test_rate_refill():
    now = [0.0]
    rate = RateLimiter(clock=lambda: now[0])
    assert all(rate.allow("192.0.2.1") for _ in range(48))
    assert not rate.allow("192.0.2.1")
    now[0] += 1 / 24
    assert rate.allow("192.0.2.1") and not rate.allow("192.0.2.1")
    assert rate.allow("192.0.2.2")


async def test_storage_roundtrip_and_spend(tmp_path):
    store = LocalStore(tmp_path)
    budget = Budget(10)
    p = Persistence(store, budget)
    for kind in ("drawings", "teach", "reports"):
        p.add(kind, {"id": kind})
    budget.meter(1000)
    await p.flush()
    new_budget = Budget(10)
    loaded = Persistence(store, new_budget).load()
    assert {k: [{"id": r["id"]} for r in rows] for k, rows in loaded.items()} == {
        k: [{"id": k}] for k in ("drawings", "teach", "reports")
    }
    assert new_budget.spend == budget.spend
    assert all(not v for v in p.buffers.values())


def record(id, vector, **extra):
    return {
        "id": str(id),
        "fp": base64.b64encode(bytes(vector)).decode(),
        "fp_version": "v1",
        "game_id": "game" + str(id),
        "client_id": "client" + str(id),
        "word": "cat",
        "strokes": [],
        "source": "player",
        **extra,
    }


@pytest.mark.parametrize("method", ["cosine", "cosine-centered", "euclidean"])
def test_twins_correct_exclusions(method):
    index = TwinIndex(
        {"version": "v1", "questions": [{"id": "a"}, {"id": "b"}], "similarity": method}
    )
    query = record("q", [240, 20])
    rows = [
        record(1, [240, 20], client_id=query["client_id"]),
        record(2, [240, 20], game_id=query["game_id"]),
        record(3, [240, 20], reported=True),
        record(4, [240, 20], eligible=False),
        record(5, [230, 30]),
        record(6, [20, 240]),
    ]
    for r in rows:
        index.add(r)
    assert index.search(query)["drawing_id"] == "5"
    index.report("5")
    assert index.search(query)["drawing_id"] == "6"
    index.report("6")
    assert index.search(query) is None


def test_twins_100k_500_dimensions():
    dim = 500
    index = TwinIndex(
        {
            "version": "v1",
            "questions": [{"id": str(i)} for i in range(dim)],
            "similarity": "cosine-zscore",
            "std": np.linspace(0.01, 0.4, dim).tolist(),
        }
    )
    rng = np.random.default_rng(42)
    for i, vector in enumerate(rng.integers(0, 256, size=(100_000, dim), dtype=np.uint8)):
        index.add(record(i, vector))
    query = record("q", index.vectors[45678])
    times, cpu_times = [], []
    for _ in range(5):
        start = time.perf_counter()
        cpu_start = time.process_time()
        result = index.search(query)
        cpu_times.append((time.process_time() - cpu_start) * 1000)
        times.append((time.perf_counter() - start) * 1000)
        assert result["drawing_id"] == "45678"
    print(
        f"Twin search 100,000 x 500: wall median {np.median(times):.2f} ms, "
        f"max {max(times):.2f} ms; CPU median {np.median(cpu_times):.2f} ms"
    )
    assert np.median(cpu_times) < 150
    assert np.median(times) < 600


async def test_storage_order_across_boot_ids(tmp_path):
    budget = Budget(10)
    store = LocalStore(tmp_path)
    first = Persistence(store, budget)
    first.boot = "zzz"
    first.add("drawings", {"id": "same", "fp_status": "pending"})
    await first.flush()
    second = Persistence(store, budget)
    second.boot = "aaa"
    second.add("drawings", {"id": "same", "fp_status": "ready"})
    await second.flush()
    loaded = second.load()["drawings"]
    assert loaded[-1]["fp_status"] == "ready"


async def test_flush_failure_retains_buffer(tmp_path):
    store = LocalStore(tmp_path)
    p = Persistence(store, Budget(10))
    p.add("teach", {"id": "keep"})
    original = store.write

    def fail(*args):
        raise OSError("test failure")

    store.write = fail
    await p.flush(wait=False)
    await p.store.pump()
    assert p.store.pending
    assert json.loads(p.store.read(p.store.list("teach")[0]))["id"] == "keep"
    store.write = original
    await p.flush()
    assert not p.buffers["teach"]


def test_prefer_delivered_data_and_version_exclusion(tmp_path):
    import shutil

    from jevoodle.config import ROOT

    shutil.copytree(ROOT / "data/placeholder", tmp_path / "placeholder")
    questions = json.loads((tmp_path / "placeholder/questions.json").read_text())
    questions["choice_instruction"] = "delivered instruction"
    (tmp_path / "questions.json").write_text(json.dumps(questions))
    data = Data(tmp_path)
    assert data.questions["choice_instruction"] == "delivered instruction"
    index = TwinIndex({"version": "next", "questions": [{"id": "a"}, {"id": "b"}]})
    index.add(record(1, [100, 200]))
    assert len(index) == 0


def test_gcs_backend_interface(monkeypatch):
    from types import SimpleNamespace
    from unittest.mock import MagicMock

    from google.cloud import storage

    from jevoodle.storage import make_store

    client = MagicMock()
    bucket = client.bucket.return_value
    client.list_blobs.return_value = [
        SimpleNamespace(name="drawings/b.jsonl"),
        SimpleNamespace(name="drawings/a.jsonl"),
    ]
    bucket.blob.return_value.download_as_text.return_value = '{"id":"test"}\n'
    monkeypatch.setattr(storage, "Client", lambda: client)
    store = make_store("gcs://test-bucket")
    assert store.list("drawings") == ["drawings/a.jsonl", "drawings/b.jsonl"]
    assert store.read("drawings/a.jsonl") == '{"id":"test"}\n'
    store.write("spend/day.json", '{"cost_usd":0}')
    client.bucket.assert_called_once_with("test-bucket")
    client.list_blobs.assert_called_once_with(bucket, prefix="drawings/")
    bucket.blob.return_value.upload_from_string.assert_called_once_with(
        '{"cost_usd":0}', content_type="application/json", retry=None, timeout=5
    )


async def test_spend_only_rewrites_changed_days(tmp_path):
    store = LocalStore(tmp_path)
    budget = Budget(10)
    persistence = Persistence(store, budget)
    budget.meter(100)
    await persistence.flush()
    calls = []
    original = store.write

    def tracked(key, text):
        calls.append(key)
        original(key, text)

    store.write = tracked
    await persistence.flush()
    assert calls == []
    budget.meter(100)
    await persistence.flush()
    assert len(calls) == 1
