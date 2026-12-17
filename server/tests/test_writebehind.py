import json
import uuid

import pytest
from conftest import FakeJev, end, game
from test_sharing import saved, share

from jevoodle.config import Config
from jevoodle.service import Service
from jevoodle.storage import LocalStore
from jevoodle.writebehind import WriteBehindStore


class RecordingStore(LocalStore):
    def __init__(self, root, now):
        super().__init__(root)
        self.now, self.calls, self.fail = now, [], False

    def write(self, key, value):
        self.calls.append((key, self.now[0], value))
        if self.fail:
            raise OSError("simulated object-store failure")
        super().write(key, value)

    def write_bytes(self, key, value):
        self.calls.append((key, self.now[0], value))
        if self.fail:
            raise OSError("simulated object-store failure")
        super().write_bytes(key, value)


async def test_all_object_names_coalesce_and_spend_has_five_second_spacing(tmp_path):
    now = [100.0]
    raw = RecordingStore(tmp_path, now)
    store = WriteBehindStore(raw, clock=lambda: now[0])
    keys = [
        f"{prefix}/object.json"
        for prefix in (
            "drawing-meta",
            "share-games",
            "shares",
            "share-hides",
            "share-counts",
            "competition",
            "teach",
            "reports",
            "drawings",
            "spend",
        )
    ]
    for key in keys:
        store.write(key, "first")
    store.write_bytes("strokes/one.bin", b"first")
    await store.pump()
    await store.pump()
    for i in range(500):
        for key in keys:
            store.write(key, str(i))
        store.write_bytes("strokes/one.bin", str(i).encode())
    now[0] += 0.99
    await store.pump()
    assert len(raw.calls) == 11
    now[0] += 0.01
    await store.pump()
    await store.pump()
    assert raw.read("drawing-meta/object.json") == "499"
    assert raw.read("spend/object.json") == "first"
    now[0] += 4
    await store.pump()
    assert raw.read("spend/object.json") == "499"
    for key in keys + ["strokes/one.bin"]:
        times = [t for k, t, _ in raw.calls if k == key]
        assert len(times) == 2
        assert times[1] - times[0] >= (5 if key.startswith("spend/") else 1)
    store.write("spend/object.json", "shutdown")
    await store.pump(shutdown=True)
    assert raw.read("spend/object.json") == "shutdown"


@pytest.mark.parametrize("code", [429, 503])
async def test_failed_write_retries_latest_revision_and_survives_process_restart(tmp_path, code):
    now = [100.0]
    raw = RecordingStore(tmp_path, now)
    original = raw.write

    class TemporaryError(Exception):
        status_code = code

    def fail(*args):
        raise TemporaryError()

    raw.write = fail
    store = WriteBehindStore(raw, clock=lambda: now[0])
    store.write("drawing-meta/a.json", '{"fp_status":"pending","v":1}')
    await store.pump()
    assert store.retries == 1
    due = store.pending["drawing-meta/a.json"]["retry_at"]
    assert due >= 101
    store.write("drawing-meta/a.json", '{"fp_status":"pending","v":2}')
    restarted = WriteBehindStore(raw, clock=lambda: now[0])
    assert json.loads(restarted.read("drawing-meta/a.json"))["v"] == 2
    raw.write = original
    await restarted.pump()
    assert not raw.calls
    now[0] = due + 1
    await restarted.pump()
    assert not restarted.pending
    assert json.loads(raw.read("drawing-meta/a.json"))["v"] == 2


async def test_gcs_write_failure_cannot_fail_end_share_or_hide(env):
    client, service = env
    raw = service.persistence.store.backend
    write, write_bytes = raw.write, raw.write_bytes

    def fail(*args):
        raise OSError("simulated GCS 503")

    raw.write = raw.write_bytes = fail
    try:
        owner = str(uuid.uuid4())
        g = await game(client, client_id=owner, test=True)
        response = await client.post("/v1/round/end", json=end(g))
        assert response.status_code == 200 and response.json()["stored"]
        sid = await share(client, owner, drawing_id=response.json()["drawing_id"])
        assert (await client.get(f"/v1/share/{sid}")).status_code == 200
        assert (await client.post(f"/v1/share/{sid}/report")).status_code == 200
        assert (await client.get(f"/v1/share/{sid}")).status_code == 404
        assert service.persistence.store.pending
    finally:
        raw.write, raw.write_bytes = write, write_bytes


async def test_self_contained_share_can_reload_before_source_objects_arrive(env, tmp_path):
    client, service = env
    owner, _, did = await saved(client, service)
    sid = await share(client, owner, drawing_id=did)
    row = service.persistence.store.read(f"shares/{sid}.json")
    isolated = LocalStore(tmp_path / "isolated")
    isolated.write(f"shares/{sid}.json", row)
    restored = Service(
        Config(daily_seed="offline", store="local:" + str(isolated.root)), jev_factory=FakeJev
    )
    await restored.start()
    try:
        public = await restored.sharing.get(sid)
        assert public["strokes"]
        assert "source_records" not in public and "client_id" not in public
        restored.reported.add(did)
        with pytest.raises(Exception) as error:
            await restored.sharing.get(sid)
        assert error.value.status == 404
    finally:
        await restored.close()


async def test_provider_busy_keeps_fingerprint_pending_and_retries(env):
    import asyncio

    from jevoodle.core import Busy

    client, service = env
    original = service.fingerprint
    entered = asyncio.Event()
    allow = False

    async def deferred(*args):
        entered.set()
        if not allow:
            raise Busy()
        return await original(*args)

    service.fingerprint = deferred
    g = await game(client, test=True)
    did = (await client.post('/v1/round/end', json=end(g))).json()['drawing_id']
    await entered.wait()
    await asyncio.sleep(.01)
    assert (await client.get('/v1/twin/' + did)).json()['status'] == 'pending'
    assert service.drawings[did]['fp_status'] == 'pending'
    assert service.persistence.store.pending
    allow = True
    await asyncio.wait_for(service.queue.join(), 4)
    assert service.drawings[did]['fp_status'] == 'ready'


async def test_no_remote_write_failure_can_abort_shutdown(env):
    _, s = env
    raw = s.persistence.store.backend
    original = raw.write

    def fail(*args):
        raise OSError('simulated 503')

    raw.write = fail
    s.persistence.store.write('spend/today.json', '{"cost_usd":1}')
    try:
        await s.close()
        assert s.persistence.store.pending
    finally:
        raw.write = original


async def test_metadata_waits_for_strokes_when_blob_upload_fails(tmp_path):
    now = [100.]
    raw = RecordingStore(tmp_path, now)
    store = WriteBehindStore(raw, clock=lambda: now[0])
    store.write_bytes('strokes/shape.bin', b'shape')
    store.write('drawing-meta/d.json', json.dumps({'stroke_ref': 'strokes/shape.bin'}))
    raw.fail = True
    await store.pump()
    assert [key for key, _, _ in raw.calls] == ['strokes/shape.bin']
    raw.fail = False
    now[0] = 110
    await store.pump()
    await store.pump()
    assert [key for key, _, _ in raw.calls] == [
        'strokes/shape.bin', 'strokes/shape.bin', 'drawing-meta/d.json'
    ]
