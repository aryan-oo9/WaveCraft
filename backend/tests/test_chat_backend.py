from __future__ import annotations

import json
import uuid
from collections.abc import AsyncIterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.ai.ollama_provider import ThinkFilter, _JsonReplyExtractor
from app.ai.starters import generate_starters
from app.db.models import Track
from app.db.session import SessionLocal
from app.main import app
from app.services import gpu_lease


def _parse_sse(raw: str) -> list[tuple[str, dict | list]]:
    events: list[tuple[str, dict | list]] = []
    for block in raw.strip().split("\n\n"):
        if not block.strip():
            continue
        ev_name = ""
        data_line = ""
        for line in block.splitlines():
            if line.startswith("event:"):
                ev_name = line[len("event:") :].strip()
            elif line.startswith("data:"):
                data_line = line[len("data:") :].strip()
        if ev_name and data_line:
            events.append((ev_name, json.loads(data_line)))
    return events


def test_think_filter_handles_split_chunks_and_flush() -> None:
    tf = ThinkFilter()
    chunks = [
        "Hello ",
        "<thi",
        "nk>secret reasoning ",
        "more thoughts</th",
        "ink>world",
        "<think>unclosed",
    ]
    collected = [tf.feed(c) for c in chunks]
    collected.append(tf.flush())
    assert "".join(collected) == "Hello world"

    tf2 = ThinkFilter()
    out2 = tf2.feed("Clean <ti") + tf2.feed("tle>ok") + tf2.flush()
    assert out2 == "Clean <title>ok"

    # </think> without prior <think> discards everything prior in buffer
    tf3 = ThinkFilter()
    out3 = tf3.feed("internal reasoning</think>Final reply!") + tf3.flush()
    assert out3 == "Final reply!"

    # Incremental JSON reply extractor
    ext = _JsonReplyExtractor()
    parts = [ext.feed('{\n  "reply": "Warm '), ext.feed('reverb\\nready!"\n}')]
    assert "".join(parts) == "Warm reverb\nready!"


def test_starters_dna_based_ranking() -> None:
    upbeat_vocal_bright = generate_starters(
        {
            "bpm": 128.0,
            "onset_strength": 0.6,
            "vocal_ratio": 0.55,
            "bass_energy_ratio": 0.40,
            "spectral_centroid_hz": 2800.0,
        }
    )
    ids = [c["id"] for c in upbeat_vocal_bright]
    assert len(ids) == 4
    assert ids[0] == "starter_slowed_reverb"
    assert "starter_soft_dreamy_vocals" in ids
    assert "starter_warm_bass_lift" in ids
    assert "starter_lofi_dark_tone" in ids

    empty_dna = generate_starters(None)
    assert len(empty_dna) == 4


@pytest.mark.anyio
async def test_gpu_lease_acquire_release_and_fail_open(monkeypatch: pytest.MonkeyPatch) -> None:
    store: dict[str, str] = {}

    class FakeSyncRedis:
        def set(self, key: str, val: str, nx: bool = False, ex: int | None = None) -> bool:
            if nx and key in store:
                return False
            store[key] = val
            return True

        def exists(self, key: str) -> int:
            return 1 if key in store else 0

        def eval(self, _script: str, _numkeys: int, key: str, owner: str) -> int:
            if store.get(key) == owner:
                del store[key]
                return 1
            return 0

        def close(self) -> None:
            pass

    class FakeAsyncRedis:
        async def set(self, key: str, val: str, nx: bool = False, ex: int | None = None) -> bool:
            if nx and key in store:
                return False
            store[key] = val
            return True

        async def eval(self, _script: str, _numkeys: int, key: str, owner: str) -> int:
            if store.get(key) == owner:
                del store[key]
                return 1
            return 0

        async def aclose(self) -> None:
            pass

    monkeypatch.setattr(gpu_lease.redis.Redis, "from_url", lambda *a, **kw: FakeSyncRedis())
    monkeypatch.setattr(gpu_lease.aioredis, "from_url", lambda *a, **kw: FakeAsyncRedis())

    assert gpu_lease.acquire_lease_sync("redis://unused", "owner-a", ttl_sec=60) is True
    assert gpu_lease.is_gpu_busy("redis://unused") is True
    assert gpu_lease.acquire_lease_sync("redis://unused", "owner-b", ttl_sec=60) is False

    async with gpu_lease.acquire_chat_llm_lease() as chat_ok:
        assert chat_ok is False

    gpu_lease.release_lease_sync("redis://unused", "owner-a")
    assert gpu_lease.is_gpu_busy("redis://unused") is False

    async with gpu_lease.acquire_chat_llm_lease() as chat_ok2:
        assert chat_ok2 is True
        assert gpu_lease.is_gpu_busy("redis://unused") is True
    assert gpu_lease.is_gpu_busy("redis://unused") is False

    def boom(*_args, **_kwargs):
        raise ConnectionError("redis down")

    monkeypatch.setattr(gpu_lease.aioredis, "from_url", boom)
    async with gpu_lease.acquire_chat_llm_lease() as fail_open_ok:
        assert fail_open_ok is True


def test_chat_turns_sse_idempotency_and_conflict(
    monkeypatch: pytest.MonkeyPatch,
    tmp_path: Path,
) -> None:
    from app.api import chat as chat_api

    plan_calls = 0

    class MockOllamaProvider:
        def __init__(self, _settings=None) -> None:
            pass

        async def plan(self, _messages, _schema) -> dict:
            nonlocal plan_calls
            plan_calls += 1
            return {
                "intent": "tweak",
                "preset_id": None,
                "ops": [
                    {
                        "target": "bass_boost_db",
                        "action": "increase",
                        "amount": "slight",
                        "value": None,
                    }
                ],
            }

        async def stream_reply(self, _messages) -> AsyncIterator[str]:
            yield "Thoda bass "
            yield "badha diya."

        async def health(self) -> dict:
            return {"provider": "ollama", "reachable": True, "model_loaded": True}

        async def warm(self) -> bool:
            return True

    monkeypatch.setattr(chat_api, "OllamaProvider", MockOllamaProvider)

    track_id = uuid.uuid4()
    with SessionLocal() as db:
        track = Track(
            id=track_id,
            title="Chat Test Track",
            file_key=f"tracks/{track_id}.wav",
            file_size_bytes=1024,
            content_hash=uuid.uuid4().hex + uuid.uuid4().hex,
            sample_rate=44100,
            channels=2,
            status="ready",
            song_dna={"bpm": 124.0, "bass_energy_ratio": 0.45},
        )
        db.add(track)
        db.commit()

    client = TestClient(app)
    try:
        thread_resp = client.get(f"/api/tracks/{track_id}/thread")
        assert thread_resp.status_code == 200
        thread_id = thread_resp.json()["id"]

        # 1. Starter click skips Ollama plan()
        r_starter = client.post(
            f"/api/chat/threads/{thread_id}/turns",
            json={
                "client_msg_id": "msg-starter-1",
                "expected_version_id": None,
                "starter_id": "starter_slowed_reverb",
            },
        )
        assert r_starter.status_code == 200
        assert r_starter.headers.get("cache-control") == "no-cache"
        assert plan_calls == 0
        starter_events = _parse_sse(r_starter.text)
        ev_names = [name for name, _ in starter_events]
        assert "recipe" in ev_names
        assert "diff" in ev_names
        assert "token" in ev_names
        assert ev_names[-1] == "done"
        v1_id = dict(starter_events)["recipe"]["id"]

        # 2. Stale expected_version_id returns 409 version_conflict
        r_conflict = client.post(
            f"/api/chat/threads/{thread_id}/turns",
            json={
                "client_msg_id": "msg-conflict-1",
                "expected_version_id": None,
                "message": "bass badhao",
            },
        )
        assert r_conflict.status_code == 409
        assert r_conflict.json()["error"]["detail"]["code"] == "version_conflict"

        # 3. Valid LLM turn emits status -> recipe -> diff -> token... -> done
        r_turn = client.post(
            f"/api/chat/threads/{thread_id}/turns",
            json={
                "client_msg_id": "msg-turn-1",
                "expected_version_id": v1_id,
                "message": "thoda bass badha",
            },
        )
        assert r_turn.status_code == 200
        assert plan_calls == 1
        turn_events = _parse_sse(r_turn.text)
        turn_names = [name for name, _ in turn_events]
        assert turn_names[0] == "status"
        assert "recipe" in turn_names
        assert "diff" in turn_names
        assert "token" in turn_names
        assert turn_names[-1] == "done"
        assert turn_names.index("recipe") < turn_names.index("diff") < turn_names.index("token")

        # 4. Idempotent replay on same client_msg_id does not re-call Ollama
        r_replay = client.post(
            f"/api/chat/threads/{thread_id}/turns",
            json={
                "client_msg_id": "msg-turn-1",
                "expected_version_id": v1_id,
                "message": "thoda bass badha",
            },
        )
        assert r_replay.status_code == 200
        assert plan_calls == 1
        replay_events = _parse_sse(r_replay.text)
        assert replay_events[-1][0] == "done"
        assert replay_events[-1][1]["replayed"] is True

        # 5. Reload thread: EVERY assistant message has its recipe & user precedes assistant
        r_reload = client.get(f"/api/tracks/{track_id}/thread")
        assert r_reload.status_code == 200
        msgs = r_reload.json()["messages"]
        assert [m["role"] for m in msgs] == ["user", "assistant", "user", "assistant"]
        assert msgs[1]["recipe"] is not None
        assert msgs[3]["recipe"] is not None
        assert msgs[1]["recipe"]["id"] != msgs[3]["recipe"]["id"]
        assert msgs[3]["recipe"]["ops"]

        # 6. Health endpoint
        r_health = client.get("/api/llm/health")
        assert r_health.status_code == 200
        assert r_health.json()["reachable"] is True
    finally:
        client.delete(f"/api/tracks/{track_id}")
