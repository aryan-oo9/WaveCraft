from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict


@dataclass(frozen=True)
class ParamSpec:
    lo: float
    hi: float
    neutral: float
    steps: tuple[float, float, float]  # (slight, medium, strong)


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
    "stereo_width": ParamSpec(lo=0.0, hi=1.6, neutral=1.0, steps=(0.12, 0.25, 0.40)),
    "mono_below_hz": ParamSpec(lo=0.0, hi=250.0, neutral=0.0, steps=(40.0, 80.0, 120.0)),
    "delay_mix": ParamSpec(lo=0.0, hi=0.55, neutral=0.0, steps=(0.06, 0.12, 0.22)),
    "delay_feedback": ParamSpec(lo=0.0, hi=0.65, neutral=0.25, steps=(0.08, 0.15, 0.25)),
    "delay_ms": ParamSpec(lo=50.0, hi=1200.0, neutral=375.0, steps=(50.0, 125.0, 250.0)),
    "chorus_mix": ParamSpec(lo=0.0, hi=0.65, neutral=0.0, steps=(0.08, 0.16, 0.28)),
    "sidechain_depth": ParamSpec(lo=0.0, hi=0.65, neutral=0.0, steps=(0.08, 0.16, 0.28)),
    "vocals_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
    "drums_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
    "bass_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
    "other_gain": ParamSpec(lo=0.0, hi=1.5, neutral=1.0, steps=(0.10, 0.20, 0.35)),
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
    "stereo_width",
    "mono_below_hz",
    "delay_mix",
    "delay_feedback",
    "delay_ms",
    "chorus_mix",
    "sidechain_depth",
    "vocals_gain",
    "drums_gain",
    "bass_gain",
    "other_gain",
    "echo",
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


class Plan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    intent: Literal["new_vibe", "tweak", "undo", "reset", "unclear"]
    preset_id: str | None = None
    ops: list[Op] = []


def resolve(op: Op, params: dict[str, float]) -> str:
    """Resolve friendly target aliases like 'echo' against the active recipe params."""
    if op.target != "echo":
        return op.target

    if op.action == "set":
        return "delay_mix"
    if params.get("delay_mix", 0.0) > 0.0:
        return "delay_mix"
    if params.get("reverb_wet", 0.0) > 0.0:
        return "reverb_wet"
    return "delay_mix"


def apply_ops(
    params: dict[str, float],
    ops: list[Op],
) -> tuple[dict[str, float], list[dict[str, Any]]]:
    """Apply deterministic Ops to params, returning (new_params, diff_list)."""
    new_params = {k: float(v) for k, v in params.items()}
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
