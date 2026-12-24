from __future__ import annotations

import copy
import json
import math
from typing import Any

from app.ai.recipe_ops import PARAMS, Op, Plan, apply_ops, has_number
from app.audio.adaptive import resolve_remix_plan
from app.db.models import Preset
from app.schemas.intent import Intent
from app.schemas.remix import RemixPlan

PARAM_NAMES_STR = ", ".join(PARAMS.keys()) + ", echo"

_FRIENDLY_LABELS: dict[str, str] = {
    "tempo_ratio": "tempo",
    "pitch_semitones": "pitch",
    "reverb_wet": "reverb",
    "reverb_room_size": "room size",
    "reverb_damping": "reverb damping",
    "reverb_highpass_hz": "reverb low-cut",
    "reverb_lowpass_hz": "reverb high-cut",
    "reverb_pre_delay_ms": "reverb pre-delay",
    "bass_boost_db": "bass",
    "lowpass_hz": "brightness",
    "highpass_hz": "low-cut",
    "drive_db": "warmth drive",
    "mid_bump_db": "mid presence",
    "stereo_width": "stereo width",
    "mono_below_hz": "mono sub-bass",
    "delay_mix": "echo/delay",
    "delay_feedback": "delay feedback",
    "delay_ms": "delay time",
    "chorus_mix": "chorus",
    "sidechain_depth": "sidechain pump",
    "vocals_gain": "vocals",
    "drums_gain": "drums",
    "bass_gain": "bass stem",
    "other_gain": "instruments",
}


def neutral_params() -> dict[str, float]:
    return {name: float(spec.neutral) for name, spec in PARAMS.items()}


def remix_plan_to_params(plan: RemixPlan) -> dict[str, float]:
    """Flatten a RemixPlan into the 24-key conversational recipe dictionary."""
    room, damping, wet, r_hp, r_lp, pre_delay = plan.reverb.resolve_params()
    pitch_semi = 0.0
    if plan.time_pitch.mode == "stretch" and plan.time_pitch.pitch_semitones is not None:
        pitch_semi = float(plan.time_pitch.pitch_semitones)

    return {
        "tempo_ratio": float(plan.time_pitch.tempo_ratio),
        "pitch_semitones": pitch_semi,
        "reverb_wet": float(wet) if plan.reverb.enabled else 0.0,
        "reverb_room_size": float(room),
        "reverb_damping": float(damping),
        "reverb_highpass_hz": float(r_hp),
        "reverb_lowpass_hz": float(r_lp),
        "reverb_pre_delay_ms": float(pre_delay),
        "bass_boost_db": float(plan.tone_lofi.bass_boost_db),
        "lowpass_hz": (
            float(plan.tone_lofi.lowpass_hz)
            if plan.tone_lofi.lowpass_hz is not None
            else PARAMS["lowpass_hz"].neutral
        ),
        "highpass_hz": (
            float(plan.tone_lofi.highpass_hz)
            if plan.tone_lofi.highpass_hz is not None
            else PARAMS["highpass_hz"].neutral
        ),
        "drive_db": float(plan.tone_lofi.drive_db),
        "mid_bump_db": float(plan.tone_lofi.mid_bump_db),
        "stereo_width": float(plan.stereo.width),
        "mono_below_hz": float(plan.stereo.mono_below_hz),
        "delay_mix": float(plan.delay.mix) if plan.delay.enabled else 0.0,
        "delay_feedback": float(plan.delay.feedback),
        "delay_ms": float(plan.delay.delay_ms),
        "chorus_mix": float(plan.modulation.mix) if plan.modulation.enabled else 0.0,
        "sidechain_depth": float(plan.sidechain_pump.depth) if plan.sidechain_pump.enabled else 0.0,
        "vocals_gain": float(plan.stems.vocals),
        "drums_gain": float(plan.stems.drums),
        "bass_gain": float(plan.stems.bass),
        "other_gain": float(plan.stems.other),
    }


def preset_to_params(preset: Preset, song_dna: dict[str, Any] | None) -> dict[str, float]:
    """Resolve a Preset into a 24-key parameter dictionary adapted to song_dna."""
    if preset.intent:
        intent = Intent.model_validate(preset.intent)
        plan, _ = resolve_remix_plan(intent, song_dna)
        return remix_plan_to_params(plan)
    if preset.remix_plan:
        plan = RemixPlan.model_validate(preset.remix_plan)
        return remix_plan_to_params(plan)
    return neutral_params()


def compute_diff(
    old_params: dict[str, float],
    new_params: dict[str, float],
) -> list[dict[str, Any]]:
    diff: list[dict[str, Any]] = []
    for key in PARAMS:
        before = float(old_params.get(key, PARAMS[key].neutral))
        after = float(new_params.get(key, PARAMS[key].neutral))
        if not math.isclose(before, after, abs_tol=1e-6):
            diff.append(
                {
                    "param": key,
                    "before": round(before, 4),
                    "after": round(after, 4),
                    "delta": round(after - before, 4),
                }
            )
    return diff


def build_plan_json_schema(candidate_preset_ids: list[str]) -> dict[str, Any]:
    """Build Plan JSON schema with preset_id enum dynamically narrowed."""
    schema = copy.deepcopy(Plan.model_json_schema())
    props = schema.get("properties", {})
    if candidate_preset_ids:
        props["preset_id"] = {
            "anyOf": [
                {"type": "string", "enum": candidate_preset_ids},
                {"type": "null"},
            ]
        }
    else:
        props["preset_id"] = {"type": "null"}
    return schema


def compact_song_dna(song_dna: dict[str, Any] | None) -> dict[str, Any]:
    if not song_dna:
        return {}
    keys = (
        "bpm",
        "key",
        "bass_energy_ratio",
        "spectral_centroid_hz",
        "vocal_ratio",
        "onset_strength",
    )
    out: dict[str, Any] = {}
    for k in keys:
        if k in song_dna and song_dna[k] is not None:
            out[k] = song_dna[k]
    return out


def non_neutral_params(params: dict[str, float]) -> dict[str, float]:
    return {
        k: round(float(v), 4)
        for k, v in params.items()
        if k in PARAMS and not math.isclose(float(v), PARAMS[k].neutral, abs_tol=1e-6)
    }


def build_plan_messages(
    user_message: str,
    presets: list[Preset],
    active_params: dict[str, float],
    song_dna: dict[str, Any] | None,
    recent_exchanges: list[dict[str, str]],
) -> list[dict[str, str]]:
    preset_lines = "\n".join(f"- {p.id}: {p.name}" for p in presets)
    slowed_id = next((str(p.id) for p in presets if "slowed" in p.name.lower()), "null")

    system_prompt = (
        "You are WaveCraft's audio remix planner. "
        "Output ONLY valid JSON matching the Plan schema.\n"
        f"Valid op targets: {PARAM_NAMES_STR}.\n"
        "Hinglish glossary: awaz/vocal=vocals_gain, badha/zyada=increase, kam kar/ghata=decrease, "
        "hata do/band=remove, thoda=slight, bahut=strong, echo=echo.\n"
        "Rules:\n"
        "- Use intent='new_vibe' when picking a preset or starting a new vibe.\n"
        "- Use intent='tweak' when adjusting the active mix (preset_id=null).\n"
        "- Use intent='undo' to revert to the previous version, intent='reset' to clear all FX.\n"
        "- Only use action='set' with a numeric value if the user gave a number.\n"
        f"Presets:\n{preset_lines}\n"
        "Examples:\n"
        f'User: "slowed reverb banao" -> '
        f'{{"intent":"new_vibe","preset_id":"{slowed_id}","ops":[]}}\n'
        'User: "thoda aur bass badha aur echo kam kar" -> '
        '{"intent":"tweak","preset_id":null,"ops":['
        '{"target":"bass_boost_db","action":"increase","amount":"slight","value":null},'
        '{"target":"echo","action":"decrease","amount":"slight","value":null}]}\n'
        'User: "awaz hata do" -> '
        '{"intent":"tweak","preset_id":null,"ops":['
        '{"target":"vocals_gain","action":"remove","amount":"medium","value":null}]}\n'
        'User: "wapas pehle jaisa" -> {"intent":"undo","preset_id":null,"ops":[]}\n'
        'User: "reset sab" -> {"intent":"reset","preset_id":null,"ops":[]}'
    )

    context_blob = json.dumps(
        {
            "song_dna": compact_song_dna(song_dna),
            "active_non_neutral": non_neutral_params(active_params),
        },
        ensure_ascii=False,
    )

    messages: list[dict[str, str]] = [
        {"role": "system", "content": system_prompt},
        {"role": "system", "content": f"Context: {context_blob}"},
    ]
    for ex in recent_exchanges[-6:]:
        messages.append({"role": ex["role"], "content": ex["text"]})
    messages.append({"role": "user", "content": user_message})
    return messages


def filter_plan_ops(plan: Plan, user_message: str) -> list[Op]:
    """Only honor action='set' when the user message contains an explicit number."""
    allow_set = has_number(user_message)
    filtered: list[Op] = []
    for op in plan.ops:
        if op.action == "set" and not allow_set:
            continue
        filtered.append(op)
    return filtered


def apply_plan_to_params(
    plan: Plan,
    user_message: str,
    active_params: dict[str, float],
    presets_by_id: dict[str, Preset],
    song_dna: dict[str, Any] | None,
) -> tuple[dict[str, float], list[dict[str, Any]], str | None, str]:
    """Resolve Plan into (new_params, diff, resolved_preset_id, summary)."""
    ops = filter_plan_ops(plan, user_message)

    if plan.intent == "reset":
        target_params = neutral_params()
        diff = compute_diff(active_params, target_params)
        return target_params, diff, None, "Reset mix to neutral"

    if plan.intent == "unclear":
        return dict(active_params), [], None, "No changes applied"

    if plan.intent == "new_vibe":
        preset = presets_by_id.get(plan.preset_id or "")
        base = preset_to_params(preset, song_dna) if preset is not None else neutral_params()
        final_params, _ = apply_ops(base, ops)
        diff = compute_diff(active_params, final_params)
        summary = f"Applied {preset.name}" if preset is not None else "Applied new vibe"
        return final_params, diff, str(preset.id) if preset is not None else None, summary

    # Default: tweak
    final_params, diff = apply_ops(active_params, ops)
    summary = "Tweaked mix" if diff else "No parameter changes"
    return final_params, diff, None, summary


def _summarize_changes(
    diff: list[dict[str, Any]],
    intent_name: str,
    preset_name: str | None,
) -> str:
    if intent_name == "reset":
        return "reset mix to neutral"
    if intent_name == "undo":
        return "reverted to previous mix"
    if intent_name == "unclear":
        return "no changes yet"
    parts: list[str] = []
    if preset_name:
        parts.append(f"applied {preset_name}")
    for item in diff[:4]:
        param = str(item.get("param", ""))
        delta = float(item.get("delta", 0.0))
        label = _FRIENDLY_LABELS.get(param, param.replace("_", " "))
        action = "boosted" if delta > 0 else "lowered"
        if param == "lowpass_hz":
            action = "opened" if delta > 0 else "warmed"
        parts.append(f"{action} {label}")
    return ", ".join(parts) if parts else "kept current settings"


def build_reply_messages(
    user_message: str,
    diff: list[dict[str, Any]],
    intent_name: str,
    preset_name: str | None = None,
) -> list[dict[str, str]]:
    system_prompt = (
        "/no_think\n"
        "Reply directly to the listener in 1-2 short, warm sentences (max 35 words). "
        "Mirror their language (Hinglish in Latin script if they used Hinglish). "
        "Never explain your reasoning, never list steps, no raw numbers.\n"
        "Examples:\n"
        'Listener: "slowed reverb banao" | Changes applied: applied Slowed + Reverb -> '
        '{"reply": "Slowed the tempo and wrapped your track in warm, dreamy reverb."}\n'
        'Listener: "thoda aur bass badha" | Changes applied: boosted bass -> '
        '{"reply": "Thoda aur deep bass badha diya hai, sun ke dekho!"}'
    )
    changes = _summarize_changes(diff, intent_name, preset_name)
    user_prompt = f"/no_think\nListener: {user_message}\nChanges applied: {changes}"
    return [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_prompt},
    ]


def deterministic_reply_fallback(
    diff: list[dict[str, Any]],
    intent_name: str,
    preset_name: str | None = None,
) -> str:
    if intent_name == "reset":
        return "Mix has been reset back to clean neutral settings."
    if intent_name == "undo":
        return "Reverted to your previous mix version."
    if intent_name == "unclear":
        return "Could you tell me which sound or vibe you'd like to adjust?"
    if preset_name and not diff:
        return f"Loaded {preset_name} for your track."
    if not diff:
        return "Kept your current mix settings as they are."

    parts: list[str] = []
    for item in diff[:4]:
        param = str(item.get("param", ""))
        delta = float(item.get("delta", 0.0))
        label = _FRIENDLY_LABELS.get(param, param.replace("_", " "))
        direction = "boosted" if delta > 0 else "lowered"
        if param == "lowpass_hz":
            direction = "opened up" if delta > 0 else "warmed/darkened"
        parts.append(f"{direction} {label}")

    joined = ", ".join(parts)
    if preset_name:
        return f"Applied {preset_name} and {joined}."
    return f"Updated your mix: {joined}."
