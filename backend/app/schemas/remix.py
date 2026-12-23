from __future__ import annotations

import json
import math
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

ReverbProfile = Literal["none", "headphone_light", "room", "hall", "cathedral"]

REVERB_PROFILE_DEFAULTS: dict[str, dict[str, float]] = {
    "none": {
        "room_size": 0.0,
        "damping": 0.5,
        "wet_level": 0.0,
        "highpass_hz": 250.0,
        "lowpass_hz": 9000.0,
        "pre_delay_ms": 0.0,
    },
    "headphone_light": {
        "room_size": 0.35,
        "damping": 0.55,
        "wet_level": 0.22,
        "highpass_hz": 250.0,
        "lowpass_hz": 9000.0,
        "pre_delay_ms": 20.0,
    },
    "room": {
        "room_size": 0.52,
        "damping": 0.50,
        "wet_level": 0.28,
        "highpass_hz": 250.0,
        "lowpass_hz": 9000.0,
        "pre_delay_ms": 25.0,
    },
    "hall": {
        "room_size": 0.72,
        "damping": 0.42,
        "wet_level": 0.34,
        "highpass_hz": 250.0,
        "lowpass_hz": 8500.0,
        "pre_delay_ms": 30.0,
    },
    "cathedral": {
        "room_size": 0.88,
        "damping": 0.35,
        "wet_level": 0.42,
        "highpass_hz": 250.0,
        "lowpass_hz": 8200.0,
        "pre_delay_ms": 35.0,
    },
}


class StemGainsPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    vocals: float = Field(default=1.0, ge=0.0, le=1.5)
    drums: float = Field(default=1.0, ge=0.0, le=1.5)
    bass: float = Field(default=1.0, ge=0.0, le=1.5)
    other: float = Field(default=1.0, ge=0.0, le=1.5)

    def is_unity(self) -> bool:
        return (
            math.isclose(self.vocals, 1.0, abs_tol=1e-6)
            and math.isclose(self.drums, 1.0, abs_tol=1e-6)
            and math.isclose(self.bass, 1.0, abs_tol=1e-6)
            and math.isclose(self.other, 1.0, abs_tol=1e-6)
        )


class VarispeedTimePitchPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["varispeed"] = "varispeed"
    tempo_ratio: float = Field(default=1.0, ge=0.65, le=1.35)

    @property
    def derived_pitch_semitones(self) -> float:
        return 12.0 * math.log2(self.tempo_ratio)


class StretchTimePitchPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    mode: Literal["stretch"] = "stretch"
    tempo_ratio: float = Field(default=1.0, ge=0.65, le=1.35)
    pitch_semitones: float | None = Field(default=None, ge=-6.0, le=6.0)


TimePitchPlan = Annotated[
    VarispeedTimePitchPlan | StretchTimePitchPlan,
    Field(discriminator="mode"),
]


class ReverbPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    profile: ReverbProfile = "none"
    room_size: float | None = Field(default=None, ge=0.0, le=1.0)
    damping: float | None = Field(default=None, ge=0.0, le=1.0)
    wet_level: float | None = Field(default=None, ge=0.0, le=1.0)
    highpass_hz: float | None = Field(default=None, ge=20.0, le=2000.0)
    lowpass_hz: float | None = Field(default=None, ge=1000.0, le=20000.0)
    pre_delay_ms: float | None = Field(default=None, ge=0.0, le=80.0)

    def resolve_params(self) -> tuple[float, float, float, float, float, float]:
        defaults = REVERB_PROFILE_DEFAULTS[self.profile]
        return (
            self.room_size if self.room_size is not None else defaults["room_size"],
            self.damping if self.damping is not None else defaults["damping"],
            self.wet_level if self.wet_level is not None else defaults["wet_level"],
            self.highpass_hz if self.highpass_hz is not None else defaults["highpass_hz"],
            self.lowpass_hz if self.lowpass_hz is not None else defaults["lowpass_hz"],
            self.pre_delay_ms if self.pre_delay_ms is not None else defaults["pre_delay_ms"],
        )


class ToneLofiPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    lowpass_hz: float | None = Field(default=None, ge=400.0, le=20000.0)
    highpass_hz: float | None = Field(default=None, ge=20.0, le=1000.0)
    bass_boost_db: float = Field(default=0.0, ge=-12.0, le=12.0)
    bitcrush_bits: float | None = Field(default=None, ge=4.0, le=24.0)
    drive_db: float = Field(default=0.0, ge=0.0, le=18.0)
    mid_bump_db: float = Field(default=0.0, ge=0.0, le=8.0)

    @model_validator(mode="after")
    def _validate_crossover(self) -> ToneLofiPlan:
        if (
            self.highpass_hz is not None
            and self.lowpass_hz is not None
            and self.highpass_hz >= self.lowpass_hz
        ):
            raise ValueError("highpass_hz must be strictly less than lowpass_hz")
        return self

    def is_noop(self) -> bool:
        return (
            self.lowpass_hz is None
            and self.highpass_hz is None
            and math.isclose(self.bass_boost_db, 0.0, abs_tol=1e-6)
            and self.bitcrush_bits is None
            and math.isclose(self.drive_db, 0.0, abs_tol=1e-6)
            and math.isclose(self.mid_bump_db, 0.0, abs_tol=1e-6)
        )


SpatialMode = Literal["off", "stereo_wide", "4d", "8d"]


class Spatial8DPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    mode: SpatialMode = "off"
    bars_per_cycle: float = Field(default=4.0, ge=0.5, le=16.0)
    depth: float = Field(default=0.75, ge=0.0, le=1.0)

    @property
    def effective_mode(self) -> SpatialMode:
        if not self.enabled and self.mode == "off":
            return "off"
        if self.enabled and self.mode == "off":
            return "8d"
        return self.mode

    def is_active(self) -> bool:
        return self.effective_mode != "off"


class StereoPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    width: float = Field(default=1.0, ge=0.0, le=1.6)
    mono_below_hz: float = Field(default=0.0, ge=0.0, le=250.0)

    @model_validator(mode="after")
    def _validate_mono_cutoff(self) -> StereoPlan:
        if 0.0 < self.mono_below_hz < 40.0:
            raise ValueError("mono_below_hz must be 0.0 (off) or between 40.0 and 250.0 Hz")
        return self

    def is_noop(self) -> bool:
        return math.isclose(self.width, 1.0, abs_tol=1e-6) and self.mono_below_hz <= 0.0


class DelayPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    delay_ms: float = Field(default=375.0, ge=50.0, le=1200.0)
    feedback: float = Field(default=0.25, ge=0.0, le=0.65)
    mix: float = Field(default=0.18, ge=0.0, le=0.55)
    highpass_hz: float = Field(default=250.0, ge=80.0, le=1000.0)
    lowpass_hz: float = Field(default=4500.0, ge=1500.0, le=12000.0)


class ModulationPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    rate_hz: float = Field(default=0.6, ge=0.1, le=5.0)
    depth: float = Field(default=0.25, ge=0.0, le=1.0)
    mix: float = Field(default=0.22, ge=0.0, le=0.65)


class FilterSweepPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    intro_sec: float = Field(default=6.0, ge=0.0, le=15.0)
    outro_sec: float = Field(default=0.0, ge=0.0, le=15.0)
    start_hz: float = Field(default=420.0, ge=250.0, le=1200.0)


class SidechainPumpPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    depth: float = Field(default=0.28, ge=0.0, le=0.65)
    attack_ms: float = Field(default=25.0, ge=5.0, le=100.0)


class SectionAwarePlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool = False
    chorus_width_boost: float = Field(default=0.20, ge=0.0, le=0.40)
    chorus_reverb_boost: float = Field(default=0.12, ge=0.0, le=0.30)
    verse_trim_db: float = Field(default=-0.5, ge=-2.0, le=0.0)


class AmbienceLayerPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=64)
    relative_db: float = Field(default=-18.0, ge=-48.0, le=0.0)


class MasteringPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    target_lufs: float = Field(default=-14.0, ge=-30.0, le=-6.0)
    true_peak_limit_db: float = Field(default=-1.5, ge=-6.0, le=-0.1)


def _canonicalize_value(val: Any) -> Any:
    if isinstance(val, bool):
        return val
    if isinstance(val, float):
        rounded = round(val, 3)
        return 0.0 if rounded == 0.0 else rounded
    if isinstance(val, dict):
        return {k: _canonicalize_value(val[k]) for k in sorted(val.keys())}
    if isinstance(val, list):
        return [_canonicalize_value(item) for item in val]
    return val


class RemixPlan(BaseModel):
    model_config = ConfigDict(extra="forbid")

    schema_version: Literal[2] = 2
    stems: StemGainsPlan = Field(default_factory=StemGainsPlan)
    time_pitch: TimePitchPlan = Field(default_factory=VarispeedTimePitchPlan)
    reverb: ReverbPlan = Field(default_factory=ReverbPlan)
    tone_lofi: ToneLofiPlan = Field(default_factory=ToneLofiPlan)
    spatial_8d: Spatial8DPlan = Field(default_factory=Spatial8DPlan)
    stereo: StereoPlan = Field(default_factory=StereoPlan)
    delay: DelayPlan = Field(default_factory=DelayPlan)
    modulation: ModulationPlan = Field(default_factory=ModulationPlan)
    filter_sweep: FilterSweepPlan = Field(default_factory=FilterSweepPlan)
    sidechain_pump: SidechainPumpPlan = Field(default_factory=SidechainPumpPlan)
    section_aware: SectionAwarePlan = Field(default_factory=SectionAwarePlan)
    ambience: list[AmbienceLayerPlan] = Field(default_factory=list, max_length=2)
    ambience_seed: int = Field(default=1234, ge=0)
    mastering: MasteringPlan = Field(default_factory=MasteringPlan)

    def canonical_json(self) -> str:
        """Deterministic JSON representation for content-addressable render caching."""
        data = self.model_dump(mode="python")

        if not self.reverb.enabled or self.reverb.profile == "none":
            data.pop("reverb", None)
        else:
            room_size, damping, wet_level, highpass_hz, lowpass_hz, pre_delay_ms = (
                self.reverb.resolve_params()
            )
            data["reverb"] = {
                "enabled": True,
                "profile": self.reverb.profile,
                "room_size": room_size,
                "damping": damping,
                "wet_level": wet_level,
                "highpass_hz": highpass_hz,
                "lowpass_hz": lowpass_hz,
                "pre_delay_ms": pre_delay_ms,
            }

        if self.tone_lofi.is_noop():
            data.pop("tone_lofi", None)

        if not self.spatial_8d.is_active():
            data.pop("spatial_8d", None)

        if self.stereo.is_noop():
            data.pop("stereo", None)

        if not self.delay.enabled:
            data.pop("delay", None)

        if not self.modulation.enabled:
            data.pop("modulation", None)

        if not self.filter_sweep.enabled:
            data.pop("filter_sweep", None)

        if not self.sidechain_pump.enabled:
            data.pop("sidechain_pump", None)

        if not self.section_aware.enabled:
            data.pop("section_aware", None)

        if not self.ambience:
            data.pop("ambience", None)
            data.pop("ambience_seed", None)
        else:
            data["ambience"] = sorted(
                data["ambience"],
                key=lambda item: (item["name"], round(float(item["relative_db"]), 3)),
            )

        canonical = _canonicalize_value(data)
        return json.dumps(canonical, sort_keys=True, separators=(",", ":"))
