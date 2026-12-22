from __future__ import annotations

import math
from collections.abc import Iterable
from typing import Any

from app.schemas.intent import Intent, IntentAmbienceItem

VALID_STYLES = {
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
}
VALID_VOCALS = {"keep", "softer", "clearer", "remove"}
VALID_BASS = {"keep", "more", "less"}
VALID_REVERB_FEELS = {"none", "headphone_light", "room", "hall", "cathedral"}
VALID_AMBIENCE_LEVELS = {"subtle", "medium", "present"}
VALID_SPATIAL_MODES = {"off", "stereo_wide", "4d", "8d"}
SILENT_AMBIENCE_PLACEHOLDERS = {"", "none", "null", "off", "no_ambience"}


def validate_and_repair_intent(
    raw_dict: dict[str, Any],
    available_ambience: Iterable[str] = (),
) -> tuple[Intent, list[str]]:
    """Clamp/repair LLM or untrusted JSON into a strictly valid Intent + warning list."""
    warnings: list[str] = []
    allowed_ambience = {a.strip() for a in available_ambience if a.strip()}

    raw_style = str(raw_dict.get("style", "slowed_reverb")).strip().lower()
    if raw_style not in VALID_STYLES:
        warnings.append(f"Unknown style {raw_style!r}; defaulted to 'slowed_reverb'")
        raw_style = "slowed_reverb"

    raw_intensity = raw_dict.get("intensity", 0.6)
    try:
        intensity = float(raw_intensity)
        if not math.isfinite(intensity):
            raise ValueError("non-finite")
        clamped_intensity = max(0.0, min(1.0, intensity))
        if clamped_intensity != intensity:
            warnings.append(f"Clamped intensity {intensity} -> {clamped_intensity}")
    except (TypeError, ValueError):
        warnings.append(f"Invalid intensity {raw_intensity!r}; defaulted to 0.6")
        clamped_intensity = 0.6

    raw_vocals = str(raw_dict.get("vocals", "keep")).strip().lower()
    if raw_vocals not in VALID_VOCALS:
        warnings.append(f"Unknown vocals {raw_vocals!r}; defaulted to 'keep'")
        raw_vocals = "keep"

    raw_bass = str(raw_dict.get("bass", "keep")).strip().lower()
    if raw_bass not in VALID_BASS:
        warnings.append(f"Unknown bass {raw_bass!r}; defaulted to 'keep'")
        raw_bass = "keep"

    raw_reverb = str(raw_dict.get("reverb_feel", "headphone_light")).strip().lower()
    if raw_reverb not in VALID_REVERB_FEELS:
        warnings.append(f"Unknown reverb_feel {raw_reverb!r}; defaulted to 'headphone_light'")
        raw_reverb = "headphone_light"

    raw_spatial = raw_dict.get("spatial_8d", False)
    spatial_8d = (
        raw_spatial if isinstance(raw_spatial, bool) else str(raw_spatial).lower() == "true"
    )

    raw_spatial_mode = raw_dict.get("spatial_mode")
    spatial_mode = None
    if raw_spatial_mode is not None:
        sm = str(raw_spatial_mode).strip().lower()
        if sm in VALID_SPATIAL_MODES:
            spatial_mode = sm
        else:
            warnings.append(f"Unknown spatial_mode {sm!r}; ignored")

    raw_tempo = raw_dict.get("explicit_tempo_ratio")
    explicit_tempo_ratio: float | None = None
    if raw_tempo is not None:
        try:
            tempo_val = float(raw_tempo)
            if not math.isfinite(tempo_val):
                raise ValueError("non-finite")
            explicit_tempo_ratio = round(max(0.75, min(1.35, tempo_val)), 3)
            if explicit_tempo_ratio != tempo_val:
                warnings.append(
                    f"Clamped explicit_tempo_ratio {tempo_val} -> {explicit_tempo_ratio}"
                )
        except (TypeError, ValueError):
            warnings.append(f"Ignored invalid explicit_tempo_ratio {raw_tempo!r}")
            explicit_tempo_ratio = None

    repaired_ambience: list[IntentAmbienceItem] = []
    raw_amb_list = raw_dict.get("ambience")
    if isinstance(raw_amb_list, list):
        for entry in raw_amb_list:
            if not isinstance(entry, dict):
                continue
            name = str(entry.get("name", "")).strip()
            if name.lower() in SILENT_AMBIENCE_PLACEHOLDERS:
                continue
            if name not in allowed_ambience:
                warnings.append(f"Dropped unavailable ambience {name!r}")
                continue
            if any(a.name == name for a in repaired_ambience):
                continue
            level = str(entry.get("level", "medium")).strip().lower()
            if level not in VALID_AMBIENCE_LEVELS:
                warnings.append(f"Invalid ambience level {level!r}; defaulted to 'medium'")
                level = "medium"
            if len(repaired_ambience) >= 2:
                warnings.append("Truncated ambience list to maximum 2 layers")
                break
            repaired_ambience.append(IntentAmbienceItem(name=name, level=level))

    intent = Intent(
        style=raw_style,
        intensity=round(clamped_intensity, 3),
        vocals=raw_vocals,
        bass=raw_bass,
        reverb_feel=raw_reverb,
        ambience=repaired_ambience,
        spatial_8d=spatial_8d,
        spatial_mode=spatial_mode,
        explicit_tempo_ratio=explicit_tempo_ratio,
    )
    return intent, warnings
