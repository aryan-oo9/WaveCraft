from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.remix import ReverbProfile, SpatialMode

IntentStyle = Literal[
    "slowed_reverb",
    "lofi",
    "instrumental",
    "speed_up",
    "nightcore",
    "spatial_8d",
    "ambient_chill",
    "custom",
    "another_room",
    "underwater",
    "old_radio",
    "late_night_drive",
    "sad_heartbreak",
    "gym_bass",
    "vocal_focus",
    "phonk_drift",
    "club_dj",
]
VocalPreference = Literal["keep", "softer", "clearer", "remove"]
BassPreference = Literal["keep", "more", "less"]
AmbienceLevel = Literal["subtle", "medium", "present"]
MuffleLevel = Literal["none", "light", "medium", "deep", "radio"]
DelayFeel = Literal["none", "slapback", "eighth", "dotted_eighth", "quarter"]
WobbleLevel = Literal["none", "subtle", "dreamy", "heavy"]
WarmthDriveLevel = Literal["none", "warm", "gritty"]
StereoFeel = Literal["mono", "narrow", "normal", "wide"]


class IntentAmbienceItem(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=64)
    level: AmbienceLevel = "medium"


class Intent(BaseModel):
    model_config = ConfigDict(extra="forbid")

    style: IntentStyle = "slowed_reverb"
    intensity: float = Field(default=0.6, ge=0.0, le=1.0)
    vocals: VocalPreference = "keep"
    bass: BassPreference = "keep"
    reverb_feel: ReverbProfile = "headphone_light"
    ambience: list[IntentAmbienceItem] = Field(default_factory=list, max_length=2)
    spatial_8d: bool = False
    spatial_mode: SpatialMode | None = None
    explicit_tempo_ratio: float | None = Field(default=None, ge=0.75, le=1.35)
    muffle: MuffleLevel | None = None
    delay_feel: DelayFeel | None = None
    wobble: WobbleLevel | None = None
    warmth_drive: WarmthDriveLevel | None = None
    stereo_feel: StereoFeel | None = None
