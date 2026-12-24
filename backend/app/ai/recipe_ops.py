from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict

from app.schemas.remix import REVERB_PROFILE_DEFAULTS


@dataclass(frozen=True)
class ParamSpec:
    lo: float
    hi: float
    neutral: float
    steps: tuple[float, float, float]  # (slight, medium, strong)


@dataclass(frozen=True)
class ModeSpec:
    allowed: tuple[str, ...]
    neutral: str


PARAMS: dict[str, ParamSpec] = {
    "tempo_ratio": ParamSpec(lo=0.65, hi=1.35, neutral=1.0, steps=(0.04, 0.08, 0.14)),
    "pitch_semitones": ParamSpec(lo=-6.0, hi=6.0, neutral=0.0, steps=(0.5, 1.5, 3.0)),
    "reverb_wet": ParamSpec(lo=0.0, hi=1.0, neutral=0.0, steps=(0.06, 0.12, 0.22)),
    "reverb_room_size": ParamSpec(lo=0.0, hi=1.0, neutral=0.35, steps=(0.10, 0.20, 0.35)),
    "reverb_damping": ParamSpec(lo=0.0, hi=1.0, neutral=0.50, steps=(0.10, 0.20, 0.30)),
    "reverb_highpass_hz": ParamSpec(lo=20.0, hi=2000.0, neutral=250.0, steps=(40.0, 90.0, 180.0)),
    "reverb_lowpass_hz": ParamSpec(
        lo=1000.0, hi=20000.0, neutral=9000.0, steps=(800.0, 1800.0, 3200.0)
    ),
    "reverb_pre_delay_ms": ParamSpec(lo=0.0, hi=80.0, neutral=20.0, steps=(5.0, 12.0, 22.0)),
    "bass_boost_db": ParamSpec(lo=-12.0, hi=12.0, neutral=0.0, steps=(1.5, 3.0, 5.0)),
    "lowpass_hz": ParamSpec(lo=400.0, hi=20000.0, neutral=20000.0, steps=(1200.0, 3000.0, 6000.0)),
    "highpass_hz": ParamSpec(lo=20.0, hi=1000.0, neutral=20.0, steps=(40.0, 100.0, 200.0)),
    "drive_db": ParamSpec(lo=0.0, hi=18.0, neutral=0.0, steps=(1.5, 3.5, 6.0)),
    "mid_bump_db": ParamSpec(lo=0.0, hi=8.0, neutral=0.0, steps=(1.0, 2.0, 3.5)),
    "bitcrush_bits": ParamSpec(lo=4.0, hi=24.0, neutral=24.0, steps=(4.0, 8.0, 12.0)),
    "stereo_width": ParamSpec(lo=0.0, hi=1.6, neutral=1.0, steps=(0.12, 0.25, 0.40)),
    "mono_below_hz": ParamSpec(lo=0.0, hi=250.0, neutral=0.0, steps=(40.0, 80.0, 120.0)),
    "spatial_bars": ParamSpec(lo=0.5, hi=16.0, neutral=4.0, steps=(1.0, 2.0, 4.0)),
    "spatial_depth": ParamSpec(lo=0.0, hi=1.0, neutral=0.75, steps=(0.15, 0.25, 0.40)),
    "delay_mix": ParamSpec(lo=0.0, hi=0.55, neutral=0.0, steps=(0.06, 0.12, 0.22)),
    "delay_feedback": ParamSpec(lo=0.0, hi=0.65, neutral=0.25, steps=(0.08, 0.15, 0.25)),
    "delay_ms": ParamSpec(lo=50.0, hi=1200.0, neutral=375.0, steps=(50.0, 125.0, 250.0)),
    "delay_highpass_hz": ParamSpec(lo=80.0, hi=1000.0, neutral=250.0, steps=(60.0, 140.0, 260.0)),
    "delay_lowpass_hz": ParamSpec(
        lo=1500.0, hi=12000.0, neutral=4500.0, steps=(800.0, 1800.0, 3200.0)
    ),
    "chorus_mix": ParamSpec(lo=0.0, hi=0.65, neutral=0.0, steps=(0.08, 0.16, 0.28)),
    "chorus_rate_hz": ParamSpec(lo=0.1, hi=5.0, neutral=0.6, steps=(0.3, 0.7, 1.4)),
    "chorus_depth": ParamSpec(lo=0.0, hi=1.0, neutral=0.25, steps=(0.15, 0.25, 0.40)),
    "filter_sweep_intro_sec": ParamSpec(lo=0.0, hi=15.0, neutral=0.0, steps=(3.0, 6.0, 10.0)),
    "filter_sweep_outro_sec": ParamSpec(lo=0.0, hi=15.0, neutral=0.0, steps=(3.0, 6.0, 10.0)),
    "filter_sweep_start_hz": ParamSpec(
        lo=250.0, hi=1200.0, neutral=420.0, steps=(80.0, 180.0, 320.0)
    ),
    "sidechain_depth": ParamSpec(lo=0.0, hi=0.65, neutral=0.0, steps=(0.08, 0.16, 0.28)),
    "sidechain_attack_ms": ParamSpec(lo=5.0, hi=100.0, neutral=25.0, steps=(10.0, 20.0, 35.0)),
    "ambience_db": ParamSpec(lo=-48.0, hi=0.0, neutral=-18.0, steps=(4.0, 8.0, 12.0)),
    "target_lufs": ParamSpec(lo=-30.0, hi=-6.0, neutral=-14.0, steps=(1.5, 3.0, 5.0)),
    "vocals_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
    "drums_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
    "bass_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
    "other_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
}

MODES: dict[str, ModeSpec] = {
    "spatial_mode": ModeSpec(
        allowed=("off", "stereo_wide", "4d", "8d"),
        neutral="off",
    ),
    "time_mode": ModeSpec(
        allowed=("varispeed", "stretch"),
        neutral="varispeed",
    ),
    "reverb_profile": ModeSpec(
        allowed=("none", "headphone_light", "room", "hall", "cathedral"),
        neutral="none",
    ),
    "ambience_name": ModeSpec(
        allowed=("none", "light_rain", "vinyl_crackle", "cafe_hum", "night_ambience"),
        neutral="none",
    ),
    "section_aware": ModeSpec(
        allowed=("off", "on"),
        neutral="off",
    ),
    "filter_sweep": ModeSpec(
        allowed=("off", "on"),
        neutral="off",
    ),
}

_MODE_ALIASES: dict[str, dict[str, str]] = {
    "spatial_mode": {"wide": "stereo_wide"},
    "time_mode": {"pitch_locked": "stretch", "locked": "stretch"},
    "section_aware": {"true": "on", "false": "off"},
    "filter_sweep": {"true": "on", "false": "off"},
}

OpTarget = Literal[
    "tempo_ratio",
    "pitch_semitones",
    "reverb_wet",
    "reverb_room_size",
    "reverb_damping",
    "reverb_highpass_hz",
    "reverb_lowpass_hz",
    "reverb_pre_delay_ms",
    "bass_boost_db",
    "lowpass_hz",
    "highpass_hz",
    "drive_db",
    "mid_bump_db",
    "bitcrush_bits",
    "stereo_width",
    "mono_below_hz",
    "spatial_bars",
    "spatial_depth",
    "delay_mix",
    "delay_feedback",
    "delay_ms",
    "delay_highpass_hz",
    "delay_lowpass_hz",
    "chorus_mix",
    "chorus_rate_hz",
    "chorus_depth",
    "filter_sweep_intro_sec",
    "filter_sweep_outro_sec",
    "filter_sweep_start_hz",
    "sidechain_depth",
    "sidechain_attack_ms",
    "ambience_db",
    "target_lufs",
    "vocals_gain",
    "drums_gain",
    "bass_gain",
    "other_gain",
    "echo",
]

ModeTarget = Literal[
    "spatial_mode",
    "time_mode",
    "reverb_profile",
    "ambience_name",
    "section_aware",
    "filter_sweep",
]

STEP_INDEX: dict[str, int] = {"slight": 0, "medium": 1, "strong": 2}
_NUMBER_RE = re.compile(r"-?\d+(?:\.\d+)?")


def has_number(text: str) -> bool:
    """Return True if text contains a numeric literal."""
    return bool(_NUMBER_RE.search(text))


class Op(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target: OpTarget
    action: Literal["increase", "decrease", "remove", "set"]
    amount: Literal["slight", "medium", "strong"] = "medium"
    value: float | None = None


class ModeOp(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target: ModeTarget
    value: str


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    intent: Literal["new_vibe", "tweak", "undo", "reset", "unclear"]
    preset_id: str | None = None
    ops: list[Op] = []
    modes: list[ModeOp] = []


def resolve(op: Op, params: dict[str, float | str]) -> str:
    """Resolve friendly target aliases like 'echo' against the active recipe params."""
    if op.target != "echo":
        return op.target

    if op.action == "set":
        return "delay_mix"
    if float(params.get("delay_mix", 0.0)) > 0.0:
        return "delay_mix"
    if float(params.get("reverb_wet", 0.0)) > 0.0:
        return "reverb_wet"
    return "delay_mix"


def apply_ops(
    params: dict[str, float | str],
    ops: list[Op],
) -> tuple[dict[str, float | str], list[dict[str, Any]]]:
    """Apply deterministic numeric Ops to params, returning (new_params, diff_list)."""
    new_params: dict[str, float | str] = {
        k: (v if isinstance(v, str) else float(v)) for k, v in params.items()
    }
    diff_list: list[dict[str, Any]] = []

    for op in ops:
        target = resolve(op, new_params)
        spec = PARAMS[target]
        old_val = round(float(new_params.get(target, spec.neutral)), 3)

        if op.action == "increase":
            raw_val = old_val + spec.steps[STEP_INDEX[op.amount]]
        elif op.action == "decrease":
            raw_val = old_val - spec.steps[STEP_INDEX[op.amount]]
        elif op.action == "remove":
            raw_val = spec.neutral
        elif op.action == "set":
            if op.value is None:
                continue
            raw_val = float(op.value)
        else:
            continue

        clamped = round(min(spec.hi, max(spec.lo, raw_val)), 3)
        if clamped != old_val:
            new_params[target] = clamped
            diff_list.append(
                {
                    "target": target,
                    "action": op.action,
                    "from": old_val,
                    "to": clamped,
                }
            )

    return new_params, diff_list


def apply_mode_ops(
    params: dict[str, float | str],
    modes: list[ModeOp],
) -> tuple[dict[str, float | str], list[dict[str, Any]]]:
    """Apply categorical/boolean ModeOps cleanly, returning (new_params, diff_list)."""
    new_params: dict[str, float | str] = dict(params)
    diff_list: list[dict[str, Any]] = []

    for mop in modes:
        spec = MODES[mop.target]
        raw = mop.value.strip().lower()
        normalized = _MODE_ALIASES.get(mop.target, {}).get(raw, raw)
        if normalized not in spec.allowed:
            continue

        old_val = str(new_params.get(mop.target, spec.neutral))
        if normalized != old_val:
            new_params[mop.target] = normalized
            diff_list.append(
                {
                    "target": mop.target,
                    "action": "set",
                    "from": old_val,
                    "to": normalized,
                }
            )

        # Keep coupled numeric params consistent when a mode is toggled
        if mop.target == "reverb_profile":
            if normalized == "none":
                new_params["reverb_wet"] = 0.0
            else:
                defaults = REVERB_PROFILE_DEFAULTS[normalized]
                if float(new_params.get("reverb_wet", 0.0)) <= 0.0:
                    new_params["reverb_wet"] = float(defaults["wet_level"])
                new_params["reverb_room_size"] = float(defaults["room_size"])
                new_params["reverb_damping"] = float(defaults["damping"])
                new_params["reverb_highpass_hz"] = float(defaults["highpass_hz"])
                new_params["reverb_lowpass_hz"] = float(defaults["lowpass_hz"])
                new_params["reverb_pre_delay_ms"] = float(defaults["pre_delay_ms"])
        elif mop.target == "filter_sweep":
            if normalized == "on":
                if (
                    float(new_params.get("filter_sweep_intro_sec", 0.0)) <= 0.0
                    and float(new_params.get("filter_sweep_outro_sec", 0.0)) <= 0.0
                ):
                    new_params["filter_sweep_intro_sec"] = 6.0
            else:
                new_params["filter_sweep_intro_sec"] = 0.0
                new_params["filter_sweep_outro_sec"] = 0.0

    return new_params, diff_list
