from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import case, delete, select
from sqlalchemy.orm import Session

from app.ai.chat_service import (
    apply_plan_to_params,
    build_plan_json_schema,
    build_plan_messages,
    build_reply_messages,
    compute_diff,
    deterministic_reply_fallback,
    neutral_params,
    preset_to_params,
    remix_plan_to_params,
)
from app.ai.ollama_provider import OllamaProvider
from app.ai.recipe_ops import Op, Plan, apply_ops
from app.ai.starters import generate_starters
from app.audio.render import ENGINE_VERSION
from app.core.config import Settings, get_settings
from app.db.models import ChatMessage, ChatThread, Preset, RecipeVersion, Track
from app.db.session import SessionLocal, get_db
from app.schemas.remix import RemixPlan
from app.services.gpu_lease import acquire_chat_llm_lease, is_gpu_busy

logger = logging.getLogger("wavecraft.api.chat")

router = APIRouter(tags=["chat"])


class TurnRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    client_msg_id: str = Field(min_length=1, max_length=128)
    expected_version_id: UUID | None = None
    message: str | None = None
    starter_id: str | None = None


class RevertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    version_id: UUID


class SaveVersionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    params: dict[str, float | str]
    parent_version_id: UUID | None = None


def _sse_event(event: str, data: Any) -> str:
    return f"event: {event}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"


def _serialize_version(v: RecipeVersion | None) -> dict[str, Any] | None:
    if v is None:
        return None
    return {
        "id": str(v.id),
        "thread_id": str(v.thread_id),
        "parent_id": str(v.parent_id) if v.parent_id else None,
        "source": v.source,
        "preset_id": v.preset_id,
        "params": v.params,
        "ops": v.ops,
        "engine_version": v.engine_version,
        "created_at": v.created_at.isoformat(),
    }


def _serialize_message(
    m: ChatMessage,
    versions_by_id: dict[UUID, RecipeVersion] | None = None,
) -> dict[str, Any]:
    recipe_ver = (
        versions_by_id.get(m.recipe_version_id)
        if versions_by_id and m.role == "assistant" and m.recipe_version_id
        else None
    )
    return {
        "id": str(m.id),
        "thread_id": str(m.thread_id),
        "role": m.role,
        "content": m.content,
        "recipe_version_id": str(m.recipe_version_id) if m.recipe_version_id else None,
        "recipe": _serialize_version(recipe_ver),
        "client_msg_id": m.client_msg_id,
        "status": m.status,
        "created_at": m.created_at.isoformat(),
    }


def _get_or_create_thread(db: Session, track_id: UUID) -> ChatThread:
    thread = db.scalar(select(ChatThread).where(ChatThread.track_id == track_id))
    if thread is None:
        thread = ChatThread(track_id=track_id)
        db.add(thread)
        db.commit()
        db.refresh(thread)
    return thread


@router.get("/api/tracks/{track_id}/thread")
def get_track_thread(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

    thread = _get_or_create_thread(db, track_id)
    messages = list(
        db.scalars(
            select(ChatMessage)
            .where(ChatMessage.thread_id == thread.id)
            .order_by(
                ChatMessage.created_at.asc(),
                case((ChatMessage.role == "user", 0), else_=1),
                ChatMessage.id.asc(),
            )
        ).all()
    )
    versions = list(
        db.scalars(select(RecipeVersion).where(RecipeVersion.thread_id == thread.id)).all()
    )
    versions_by_id = {v.id: v for v in versions}
    active_version = (
        versions_by_id.get(thread.active_version_id)
        if thread.active_version_id is not None
        else None
    )
    return {
        "id": str(thread.id),
        "track_id": str(thread.track_id),
        "active_version_id": str(thread.active_version_id) if thread.active_version_id else None,
        "active_version": _serialize_version(active_version),
        "versions": {str(vid): _serialize_version(v) for vid, v in versions_by_id.items()},
        "messages": [_serialize_message(m, versions_by_id) for m in messages],
    }


@router.get("/api/tracks/{track_id}/starters")
def get_track_starters(
    track_id: UUID,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    track = db.get(Track, track_id)
    if track is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")
    return {"track_id": str(track.id), "starters": generate_starters(track.song_dna)}


@router.post("/api/chat/threads/{thread_id}/turns")
async def post_chat_turn(
    thread_id: UUID,
    payload: TurnRequest,
    settings: Annotated[Settings, Depends(get_settings)],
) -> StreamingResponse:
    if not payload.message and not payload.starter_id:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Either 'message' or 'starter_id' is required",
        )

    with SessionLocal() as db:
        thread = db.get(ChatThread, thread_id)
        if thread is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thread not found")

        track = db.get(Track, thread.track_id)
        if track is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Track not found")

        existing_user_msg = db.scalar(
            select(ChatMessage).where(ChatMessage.client_msg_id == payload.client_msg_id)
        )
        if existing_user_msg is not None:
            replay_ver = (
                db.get(RecipeVersion, existing_user_msg.recipe_version_id)
                if existing_user_msg.recipe_version_id
                else None
            )
            assistant_reply_msg = db.scalar(
                select(ChatMessage).where(
                    ChatMessage.thread_id == thread.id,
                    ChatMessage.role == "assistant",
                    ChatMessage.recipe_version_id == existing_user_msg.recipe_version_id,
                )
            )
            replay_reply = assistant_reply_msg.content if assistant_reply_msg else ""

            async def replay_stream() -> AsyncIterator[str]:
                if replay_ver is not None:
                    yield _sse_event("recipe", _serialize_version(replay_ver))
                    yield _sse_event("diff", replay_ver.ops)
                if replay_reply:
                    yield _sse_event("token", {"text": replay_reply})
                yield _sse_event(
                    "done",
                    {
                        "replayed": True,
                        "version_id": str(replay_ver.id) if replay_ver else None,
                    },
                )

            return StreamingResponse(
                replay_stream(),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
            )

        if payload.expected_version_id != thread.active_version_id:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail={
                    "code": "version_conflict",
                    "expected_version_id": (
                        str(payload.expected_version_id) if payload.expected_version_id else None
                    ),
                    "active_version_id": (
                        str(thread.active_version_id) if thread.active_version_id else None
                    ),
                },
            )

        active_version = (
            db.get(RecipeVersion, thread.active_version_id)
            if thread.active_version_id is not None
            else None
        )
        active_params = (
            dict(active_version.params) if active_version is not None else neutral_params()
        )
        presets = list(db.scalars(select(Preset).where(Preset.is_system.is_(True))).all())
        presets_by_id = {str(p.id): p for p in presets}
        recent_msgs = list(
            db.scalars(
                select(ChatMessage)
                .where(ChatMessage.thread_id == thread.id)
                .order_by(ChatMessage.created_at.desc())
                .limit(6)
            ).all()
        )
        recent_exchanges = [
            {"role": m.role, "text": m.content} for m in reversed(recent_msgs)
        ]
        song_dna = dict(track.song_dna or {})

    async def event_stream() -> AsyncIterator[str]:
        provider = OllamaProvider(settings)
        try:
            user_text = (payload.message or "").strip()
            new_params: dict[str, float]
            diff: list[dict[str, Any]]
            resolved_preset_id: str | None = None
            intent_name = "tweak"
            preset_name: str | None = None
            source_name = "ai"

            if payload.starter_id:
                starters = generate_starters(song_dna)
                starter = next((s for s in starters if s["id"] == payload.starter_id), None)
                if starter is None:
                    yield _sse_event("error", {"detail": "Unknown starter_id"})
                    yield _sse_event("done", {"ok": False})
                    return

                user_text = user_text or starter["title"]
                preset = presets_by_id.get(starter["preset_id"])
                base = (
                    preset_to_params(preset, song_dna)
                    if preset is not None
                    else neutral_params()
                )
                ops = [Op.model_validate(o) for o in starter.get("ops", [])]
                new_params, _ = apply_ops(base, ops)
                diff = compute_diff(active_params, new_params)
                resolved_preset_id = starter["preset_id"]
                preset_name = preset.name if preset is not None else starter["title"]
                intent_name = "new_vibe"
                source_name = "starter"
            else:
                async with acquire_chat_llm_lease(settings) as lease_acquired:
                    if not lease_acquired:
                        busy_msg = (
                            "GPU busy with background audio task — please retry in a moment."
                        )
                        yield _sse_event("status", {"stage": "gpu_busy", "detail": busy_msg})
                        yield _sse_event(
                            "error",
                            {"code": "gpu_busy", "detail": busy_msg, "retryable": True},
                        )
                        yield _sse_event("done", {"ok": False, "retryable": True})
                        return
                    yield _sse_event("status", {"stage": "loading_model"})

                    yield _sse_event("status", {"stage": "planning"})
                    candidate_ids = [str(p.id) for p in presets]
                    schema = build_plan_json_schema(candidate_ids)
                    plan_msgs = build_plan_messages(
                        user_message=user_text,
                        presets=presets,
                        active_params=active_params,
                        song_dna=song_dna,
                        recent_exchanges=recent_exchanges,
                    )
                    raw_plan = await provider.plan(plan_msgs, schema)
                    plan = Plan.model_validate(raw_plan)
                    intent_name = plan.intent

                    if plan.intent == "undo":
                        with SessionLocal() as udb:
                            cur_ver = (
                                udb.get(RecipeVersion, thread.active_version_id)
                                if thread.active_version_id
                                else None
                            )
                            parent_ver = (
                                udb.get(RecipeVersion, cur_ver.parent_id)
                                if cur_ver and cur_ver.parent_id
                                else None
                            )
                            new_params = (
                                dict(parent_ver.params)
                                if parent_ver is not None
                                else neutral_params()
                            )
                            resolved_preset_id = parent_ver.preset_id if parent_ver else None
                        diff = compute_diff(active_params, new_params)
                    else:
                        new_params, diff, resolved_preset_id, _ = apply_plan_to_params(
                            plan=plan,
                            user_message=user_text,
                            active_params=active_params,
                            presets_by_id=presets_by_id,
                            song_dna=song_dna,
                        )
                        if resolved_preset_id and resolved_preset_id in presets_by_id:
                            preset_name = presets_by_id[resolved_preset_id].name

            # Persist recipe version + chat messages BEFORE streaming reply
            with SessionLocal() as pdb:
                db_thread = pdb.get(ChatThread, thread_id)
                if db_thread is None:
                    yield _sse_event("error", {"detail": "Thread disappeared"})
                    yield _sse_event("done", {"ok": False})
                    return

                new_ver = RecipeVersion(
                    thread_id=db_thread.id,
                    parent_id=db_thread.active_version_id,
                    source=source_name,
                    preset_id=resolved_preset_id,
                    params=new_params,
                    ops=diff,
                    engine_version=ENGINE_VERSION,
                )
                pdb.add(new_ver)
                pdb.flush()

                now = datetime.now(UTC)
                user_msg = ChatMessage(
                    thread_id=db_thread.id,
                    role="user",
                    content=user_text,
                    recipe_version_id=new_ver.id,
                    client_msg_id=payload.client_msg_id,
                    status="complete",
                    created_at=now,
                )
                assistant_msg = ChatMessage(
                    thread_id=db_thread.id,
                    role="assistant",
                    content="",
                    recipe_version_id=new_ver.id,
                    client_msg_id=None,
                    status="streaming",
                    created_at=now + timedelta(microseconds=1),
                )
                pdb.add(user_msg)
                pdb.add(assistant_msg)
                db_thread.active_version_id = new_ver.id
                pdb.commit()
                pdb.refresh(new_ver)
                serialized_ver = _serialize_version(new_ver)
                new_ver_id = new_ver.id
                assistant_msg_id = assistant_msg.id

            yield _sse_event("recipe", serialized_ver)
            yield _sse_event("diff", diff)
            yield _sse_event("status", {"stage": "replying"})

            reply_chunks: list[str] = []
            try:
                reply_msgs = build_reply_messages(user_text, diff, intent_name, preset_name)
                async with acquire_chat_llm_lease(settings):
                    async for tok in provider.stream_reply(reply_msgs):
                        reply_chunks.append(tok)
                        yield _sse_event("token", {"text": tok})
            except Exception as exc:
                logger.warning("Reply stream failed, using deterministic fallback: %s", exc)

            final_reply = "".join(reply_chunks).strip()
            if not final_reply:
                final_reply = deterministic_reply_fallback(diff, intent_name, preset_name)
                yield _sse_event("token", {"text": final_reply})

            with SessionLocal() as fdb:
                amsg = fdb.get(ChatMessage, assistant_msg_id)
                if amsg is not None:
                    amsg.content = final_reply
                    amsg.status = "complete"
                fdb.commit()

            yield _sse_event("done", {"ok": True, "version_id": str(new_ver_id)})
        except Exception as exc:
            logger.exception("Chat turn failed on thread %s", thread_id)
            yield _sse_event("error", {"detail": str(exc)})
            yield _sse_event("done", {"ok": False})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@router.post("/api/chat/threads/{thread_id}/revert")
def revert_chat_thread(
    thread_id: UUID,
    payload: RevertRequest,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    thread = db.get(ChatThread, thread_id)
    if thread is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thread not found")

    version = db.get(RecipeVersion, payload.version_id)
    if version is None or version.thread_id != thread.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Version not found")

    thread.active_version_id = version.id
    db.commit()
    db.refresh(version)
    return {
        "thread_id": str(thread.id),
        "active_version_id": str(version.id),
        "active_version": _serialize_version(version),
    }


@router.post("/api/chat/threads/{thread_id}/versions", status_code=status.HTTP_201_CREATED)
def create_manual_version(
    thread_id: UUID,
    payload: SaveVersionRequest,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    thread = db.get(ChatThread, thread_id)
    if thread is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thread not found")

    prev_ver = (
        db.get(RecipeVersion, thread.active_version_id)
        if thread.active_version_id is not None
        else None
    )
    old_params = dict(prev_ver.params) if prev_ver is not None else neutral_params()
    diff = compute_diff(old_params, payload.params)

    new_ver = RecipeVersion(
        thread_id=thread.id,
        parent_id=payload.parent_version_id or thread.active_version_id,
        source="manual",
        preset_id=None,
        params=payload.params,
        ops=diff,
        engine_version=ENGINE_VERSION,
    )
    db.add(new_ver)
    db.flush()
    thread.active_version_id = new_ver.id
    db.commit()
    db.refresh(new_ver)
    return _serialize_version(new_ver) or {}


_MAX_IMPORT_RECIPE_BYTES = 64 * 1024

_REMIX_PLAN_KEYS = {
    "stems",
    "time_pitch",
    "reverb",
    "tone_lofi",
    "spatial_8d",
    "delay",
    "chorus",
    "filter_sweep",
    "sidechain",
    "section_aware",
    "ambience",
    "target_lufs",
}


def _clamp_num(
    val: Any,
    lo: float,
    hi: float,
    field_name: str,
    warnings: list[str],
) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if num != num:  # NaN
        return None
    clamped = min(hi, max(lo, num))
    if clamped != num:
        warnings.append(f"Clamped {field_name} from {num:g} to {clamped:g}")
    return clamped


def _sanitize_block(
    raw: Any,
    bounds: dict[str, tuple[float, float]],
    allowed_other: set[str],
    prefix: str,
    warnings: list[str],
) -> dict[str, Any]:
    if not isinstance(raw, dict):
        return {}
    out: dict[str, Any] = {}
    for k, v in raw.items():
        if k in bounds:
            clamped = _clamp_num(v, bounds[k][0], bounds[k][1], f"{prefix}.{k}", warnings)
            if clamped is not None:
                out[k] = clamped
        elif k in allowed_other:
            out[k] = v
    return out


def _sanitize_recipe_plan(raw_plan: dict[str, Any]) -> tuple[RemixPlan, list[str]]:
    warnings: list[str] = []
    cleaned: dict[str, Any] = {}

    if "stems" in raw_plan:
        cleaned["stems"] = _sanitize_block(
            raw_plan["stems"],
            {
                "vocals": (0.0, 1.5),
                "drums": (0.0, 1.5),
                "bass": (0.0, 1.5),
                "other": (0.0, 1.5),
            },
            set(),
            "stems",
            warnings,
        )

    if isinstance(raw_plan.get("time_pitch"), dict):
        tp_raw = raw_plan["time_pitch"]
        mode = tp_raw.get("mode") if tp_raw.get("mode") in {"varispeed", "stretch"} else "varispeed"
        tp_bounds = {"tempo_ratio": (0.65, 1.35)}
        if mode == "stretch":
            tp_bounds["pitch_semitones"] = (-6.0, 6.0)
        tp = _sanitize_block(tp_raw, tp_bounds, set(), "time_pitch", warnings)
        tp["mode"] = mode
        cleaned["time_pitch"] = tp

    if "reverb" in raw_plan:
        rev = _sanitize_block(
            raw_plan["reverb"],
            {
                "room_size": (0.0, 1.0),
                "damping": (0.0, 1.0),
                "wet_level": (0.0, 1.0),
                "highpass_hz": (20.0, 2000.0),
                "lowpass_hz": (1000.0, 20000.0),
                "pre_delay_ms": (0.0, 80.0),
            },
            {"enabled", "profile"},
            "reverb",
            warnings,
        )
        if "profile" in rev and rev["profile"] not in {
            "none",
            "headphone_light",
            "room",
            "hall",
            "cathedral",
        }:
            rev.pop("profile")
        cleaned["reverb"] = rev

    if "tone_lofi" in raw_plan:
        tone = _sanitize_block(
            raw_plan["tone_lofi"],
            {
                "lowpass_hz": (400.0, 20000.0),
                "highpass_hz": (20.0, 1000.0),
                "bass_boost_db": (-12.0, 12.0),
                "bitcrush_bits": (4.0, 24.0),
                "drive_db": (0.0, 18.0),
                "mid_bump_db": (0.0, 8.0),
            },
            set(),
            "tone_lofi",
            warnings,
        )
        hp = tone.get("highpass_hz")
        lp = tone.get("lowpass_hz")
        if hp is not None and lp is not None and hp >= lp:
            tone["highpass_hz"] = max(20.0, lp - 100.0)
        cleaned["tone_lofi"] = tone

    if "spatial_8d" in raw_plan:
        sp = _sanitize_block(
            raw_plan["spatial_8d"],
            {
                "pan_rate_hz": (0.03, 0.5),
                "pan_depth": (0.0, 1.0),
                "stereo_width": (0.0, 2.0),
                "mono_below_hz": (0.0, 250.0),
                "pan_bars": (1.0, 16.0),
            },
            {"enabled", "mode"},
            "spatial_8d",
            warnings,
        )
        if "mode" in sp and sp["mode"] not in {"off", "stereo_wide", "4d", "8d"}:
            sp.pop("mode")
        if "pan_bars" in sp:
            sp["pan_bars"] = int(round(sp["pan_bars"]))
        cleaned["spatial_8d"] = sp

    if "delay" in raw_plan:
        dl = _sanitize_block(
            raw_plan["delay"],
            {
                "delay_ms": (40.0, 1200.0),
                "feedback": (0.0, 0.85),
                "mix": (0.0, 0.7),
                "highpass_hz": (80.0, 1500.0),
                "lowpass_hz": (1500.0, 14000.0),
            },
            {"enabled", "sync_to_bpm", "note_division"},
            "delay",
            warnings,
        )
        valid_divisions = {"1/4", "1/8", "dotted_1/8", "1/16"}
        if "note_division" in dl and dl["note_division"] not in valid_divisions:
            dl.pop("note_division")
        cleaned["delay"] = dl

    if "chorus" in raw_plan:
        cleaned["chorus"] = _sanitize_block(
            raw_plan["chorus"],
            {
                "rate_hz": (0.1, 3.0),
                "depth": (0.0, 1.0),
                "mix": (0.0, 0.7),
            },
            {"enabled"},
            "chorus",
            warnings,
        )

    if "filter_sweep" in raw_plan:
        cleaned["filter_sweep"] = _sanitize_block(
            raw_plan["filter_sweep"],
            {
                "intro_sec": (0.0, 15.0),
                "outro_sec": (0.0, 15.0),
                "start_hz": (250.0, 1200.0),
            },
            {"enabled"},
            "filter_sweep",
            warnings,
        )

    if "sidechain" in raw_plan:
        cleaned["sidechain"] = _sanitize_block(
            raw_plan["sidechain"],
            {
                "depth": (0.0, 0.85),
                "attack_ms": (5.0, 80.0),
            },
            {"enabled"},
            "sidechain",
            warnings,
        )

    if "section_aware" in raw_plan:
        cleaned["section_aware"] = _sanitize_block(
            raw_plan["section_aware"],
            {
                "chorus_reverb_boost": (0.0, 0.25),
                "chorus_width_boost": (0.0, 0.5),
                "verse_reverb_scale": (0.3, 1.0),
            },
            {"enabled"},
            "section_aware",
            warnings,
        )

    if isinstance(raw_plan.get("ambience"), list):
        amb_out: list[dict[str, Any]] = []
        for entry in raw_plan["ambience"][:4]:
            san = _sanitize_block(
                entry,
                {"level_db": (-40.0, -6.0)},
                {"name"},
                "ambience",
                warnings,
            )
            if isinstance(san.get("name"), str) and san["name"]:
                amb_out.append(san)
        cleaned["ambience"] = amb_out

    if "target_lufs" in raw_plan:
        tl = _clamp_num(raw_plan["target_lufs"], -24.0, -8.0, "target_lufs", warnings)
        if tl is not None:
            cleaned["target_lufs"] = tl

    plan = RemixPlan.model_validate(cleaned)
    return plan, warnings


@router.post("/api/chat/threads/{thread_id}/import-recipe")
async def import_recipe_to_thread(
    thread_id: UUID,
    request: Request,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    thread = db.get(ChatThread, thread_id)
    if thread is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thread not found")

    content_type = (request.headers.get("content-type") or "").lower()
    if "multipart/form-data" in content_type:
        form = await request.form()
        upload = form.get("file")
        if upload is None or not hasattr(upload, "read"):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail="Missing 'file' upload in multipart request",
            )
        raw_bytes = await upload.read(_MAX_IMPORT_RECIPE_BYTES + 1)
    else:
        raw_bytes = await request.body()

    if len(raw_bytes) > _MAX_IMPORT_RECIPE_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_CONTENT_TOO_LARGE,
            detail="Recipe JSON exceeds 64 KB limit",
        )
    if not raw_bytes.strip():
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Empty recipe JSON payload",
        )

    try:
        parsed = json.loads(raw_bytes.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Malformed JSON: {exc}",
        ) from exc

    if not isinstance(parsed, dict):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="Recipe JSON must be an object",
        )

    recipe_name = parsed.get("name") if isinstance(parsed.get("name"), str) else None
    raw_plan = parsed["plan"] if isinstance(parsed.get("plan"), dict) else parsed

    if not any(k in _REMIX_PLAN_KEYS for k in raw_plan):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail="JSON does not contain valid WaveCraft recipe fields",
        )

    try:
        plan, warnings = _sanitize_recipe_plan(raw_plan)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=f"Invalid recipe parameters: {exc}",
        ) from exc

    new_params = remix_plan_to_params(plan)
    prev_ver = (
        db.get(RecipeVersion, thread.active_version_id)
        if thread.active_version_id is not None
        else None
    )
    old_params = dict(prev_ver.params) if prev_ver is not None else neutral_params()
    diff = compute_diff(old_params, new_params)

    new_ver = RecipeVersion(
        thread_id=thread.id,
        parent_id=thread.active_version_id,
        source="import",
        preset_id=None,
        params=new_params,
        ops=diff,
        engine_version=ENGINE_VERSION,
    )
    db.add(new_ver)
    db.flush()

    label = recipe_name.strip() if recipe_name and recipe_name.strip() else "Imported recipe"
    summary = (
        f"Loaded {label} into the studio. Click Preview 30s or tell me what to tweak."
    )
    msg = ChatMessage(
        thread_id=thread.id,
        role="assistant",
        content=summary,
        recipe_version_id=new_ver.id,
        status="complete",
        created_at=datetime.now(UTC),
    )
    db.add(msg)
    thread.active_version_id = new_ver.id
    db.commit()
    db.refresh(new_ver)
    db.refresh(msg)

    return {
        "thread_id": str(thread.id),
        "active_version_id": str(new_ver.id),
        "version": _serialize_version(new_ver),
        "message": _serialize_message(msg, {new_ver.id: new_ver}),
        "summary": summary,
        "warnings": warnings,
    }


@router.delete("/api/chat/threads/{thread_id}")
def clear_chat_thread(
    thread_id: UUID,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, Any]:
    thread = db.get(ChatThread, thread_id)
    if thread is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Thread not found")

    thread.active_version_id = None
    db.flush()
    db.execute(delete(ChatMessage).where(ChatMessage.thread_id == thread.id))
    db.execute(delete(RecipeVersion).where(RecipeVersion.thread_id == thread.id))
    db.commit()
    return {"cleared": True, "thread_id": str(thread.id)}


@router.get("/api/llm/health")
async def get_llm_health(
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    provider = OllamaProvider(settings)
    info = await provider.health()
    return {
        "provider": settings.llm_provider,
        "reachable": info["reachable"],
        "model_loaded": info["model_loaded"],
        "gpu_busy": is_gpu_busy(settings.redis_url),
    }


@router.post("/api/llm/warm")
async def warm_llm(
    settings: Annotated[Settings, Depends(get_settings)],
) -> dict[str, Any]:
    if is_gpu_busy(settings.redis_url):
        return {"warmed": False, "gpu_busy": True}
    provider = OllamaProvider(settings)
    async with acquire_chat_llm_lease(settings) as acquired:
        if not acquired:
            return {"warmed": False, "gpu_busy": True}
        ok = await provider.warm()
    return {"warmed": ok, "gpu_busy": False}
