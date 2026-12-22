from __future__ import annotations

import re
from collections.abc import Iterable

from app.schemas.intent import Intent, IntentAmbienceItem

_SPEED_X_RE = re.compile(r"(\d+(?:\.\d+)?)\s*x\b", re.IGNORECASE)
_PCT_SLOWER_RE = re.compile(r"(\d+(?:\.\d+)?)\s*%\s*(?:slower|slow|down)", re.IGNORECASE)
_PCT_FASTER_RE = re.compile(r"(\d+(?:\.\d+)?)\s*%\s*(?:faster|fast|up)", re.IGNORECASE)


def _has_any(text: str, terms: tuple[str, ...]) -> bool:
    return any(term in text for term in terms)


def _clamp(val: float, low: float, high: float) -> float:
    return max(low, min(high, val))


def parse_prompt_offline(
    prompt: str,
    available_ambience: Iterable[str] = (),
) -> Intent:
    """Deterministic English + Hinglish keyword parser producing a valid Intent."""
    text = " ".join(prompt.lower().strip().split())
    allowed_ambience = list(dict.fromkeys(a.strip() for a in available_ambience if a.strip()))
    allowed_set = set(allowed_ambience)

    # 1. Explicit tempo ratio
    explicit_tempo_ratio: float | None = None
    if m_x := _SPEED_X_RE.search(text):
        explicit_tempo_ratio = round(_clamp(float(m_x.group(1)), 0.75, 1.35), 3)
    elif m_slow := _PCT_SLOWER_RE.search(text):
        pct = float(m_slow.group(1)) / 100.0
        explicit_tempo_ratio = round(_clamp(1.0 - pct, 0.75, 1.35), 3)
    elif m_fast := _PCT_FASTER_RE.search(text):
        pct = float(m_fast.group(1)) / 100.0
        explicit_tempo_ratio = round(_clamp(1.0 + pct, 0.75, 1.35), 3)
    elif _has_any(
        text,
        (
            "original tempo",
            "original speed",
            "same speed",
            "without changing speed",
            "speed wahi",
            "no speed change",
        ),
    ):
        explicit_tempo_ratio = 1.0

    # 2. Spatial 8D
    spatial_8d = _has_any(
        text,
        ("8d", "3d", "surround", "ghoomta", "headphone pan", "circling", "orbit"),
    )

    # 3. Vocals preference
    vocals = "keep"
    if _has_any(
        text,
        (
            "remove vocal",
            "remove all vocal",
            "no vocal",
            "no voice",
            "without vocal",
            "zero vocal",
            "bina vocal",
            "bina awaz",
            "vocals hatao",
            "vocal hata",
            "hata do",
            "mute vocal",
            "awaz mute",
            "sirf music",
            "sirf dhun",
            "karaoke",
            "only instrumental",
            "pure instrumental",
        ),
    ):
        vocals = "remove"
    elif _has_any(
        text,
        (
            "softer vocal",
            "soft vocal",
            "softer voice",
            "soft voice",
            "awaz kam",
            "awaz thodi kam",
            "vocals kam",
            "quiet vocal",
            "halka vocal",
            "buried vocal",
        ),
    ):
        vocals = "softer"
    elif _has_any(
        text,
        (
            "clearer vocal",
            "clear vocal",
            "clear voice",
            "crystal clear",
            "saaf vocal",
            "saaf awaz",
            "boost vocal",
            "loud vocal",
        ),
    ):
        vocals = "clearer"

    # 4. Bass preference
    bass = "keep"
    if _has_any(
        text,
        (
            "less bass",
            "low bass",
            "light bass",
            "bass kam",
            "cut bass",
            "reduce bass",
            "no heavy bass",
            "soft bass",
        ),
    ):
        bass = "less"
    elif _has_any(
        text,
        (
            "more bass",
            "heavy bass",
            "punchy bass",
            "sub bass",
            "extra bass",
            "boost bass",
            "bass boost",
            "bhari bass",
            "zyada bass",
            "bass badha",
            "dhol punch",
        ),
    ):
        bass = "more"

    # 5. Style classification
    has_slow_cue = _has_any(
        text,
        ("slowed", "slow down", "slower", "dheema", "slow", "dhima", "late night", "raat", "sad"),
    )
    has_lofi_cue = _has_any(
        text,
        ("lofi", "lo-fi", "study", "padhai", "tape", "dusty", "vinyl", "purana", "warm"),
    )
    has_speed_cue = _has_any(
        text,
        ("speed up", "sped up", "speedup", "fast", "tez", "gym", "workout", "cardio", "hype"),
    )
    has_nightcore_cue = _has_any(
        text, ("nightcore", "anime", "chipmunk", "super fast", "super tez", "rave")
    )
    has_inst_cue = _has_any(
        text,
        (
            "instrumental",
            "karaoke",
            "bina vocal",
            "bina awaz",
            "no voice",
            "no vocal",
            "sirf music",
            "sirf dhun",
            "backing track",
        ),
    )
    has_ambient_cue = _has_any(
        text,
        ("ambient", "peaceful", "meditation", "shaant", "sukoon", "relax", "calm"),
    )

    if has_nightcore_cue or (explicit_tempo_ratio is not None and explicit_tempo_ratio >= 1.20):
        style = "nightcore"
    elif has_inst_cue and not has_lofi_cue and not has_slow_cue:
        style = "instrumental"
        vocals = "remove"
    elif has_speed_cue and not has_slow_cue:
        style = "speed_up"
    elif has_lofi_cue:
        style = "lofi"
    elif has_ambient_cue and not _has_any(text, ("slowed", "slow down", "dheema", "dhima")):
        style = "ambient_chill"
    elif has_slow_cue:
        style = "slowed_reverb"
    elif spatial_8d:
        style = "spatial_8d"
    elif explicit_tempo_ratio == 1.0 or _has_any(text, ("custom", "just add", "only reverb")):
        style = "custom"
    elif "reverb" in text or "echo" in text:
        style = "slowed_reverb"
    else:
        style = "slowed_reverb"

    if style == "instrumental":
        vocals = "remove"

    # 6. Intensity
    intensity = 0.6
    if _has_any(text, ("deep", "deeply", "heavy", "bohot", "bahut", "full", "extreme", "super")):
        intensity = 0.85
    elif _has_any(text, ("subtle", "gentle", "light", "halka", "halki", "thoda", "mild")):
        intensity = 0.45

    # 7. Reverb feel
    if _has_any(text, ("no reverb", "dry", "bina reverb", "zero reverb", "no echo", "reverb off")):
        reverb_feel = "none"
    elif _has_any(text, ("cathedral", "mandir", "church", "grand", "massive echo")):
        reverb_feel = "cathedral"
    elif _has_any(text, ("hall", "concert", "bada echo", "deep echo")):
        reverb_feel = "hall"
    elif _has_any(text, ("room", "studio")) or style == "lofi":
        reverb_feel = "room"
    elif style in {"speed_up"} and "reverb" not in text:
        reverb_feel = "none"
    elif style == "spatial_8d":
        reverb_feel = "room"
    else:
        reverb_feel = "headphone_light"

    # 8. Ambience matching (filtered strictly against available_ambience)
    ambience_level = "medium"
    if _has_any(text, ("subtle", "distant", "halka", "light", "soft")):
        ambience_level = "subtle"
    elif _has_any(text, ("heavy", "loud", "strong", "tez", "present")):
        ambience_level = "present"

    matched_names: list[str] = []
    if _has_any(text, ("rain", "baarish", "barish", "monsoon", "drizzle")) and _has_any(
        text, ("light rain", "halka baarish", "soft rain", "drizzle", "monsoon")
    ):
        matched_names.append("light_rain")
    if _has_any(text, ("thunder", "garaj", "bijli", "rainstorm", "storm")):
        matched_names.append("rain_thunder")
    if (
        _has_any(text, ("rain", "baarish", "barish", "monsoon"))
        and "light_rain" not in matched_names
        and "rain_thunder" not in matched_names
    ):
        matched_names.append("light_rain")
    if _has_any(text, ("vinyl", "crackle", "tape", "purana", "record")):
        matched_names.append("vinyl_crackle")
    if _has_any(text, ("cricket", "jhingur")):
        matched_names.append("night_crickets")
    if _has_any(text, ("cafe", "coffee", "chai")):
        matched_names.append("cafe_ambience")
    if _has_any(text, ("traffic", "city", "shehar", "street")):
        matched_names.append("city_traffic")

    ambience_items: list[IntentAmbienceItem] = []
    for name in matched_names:
        if name in allowed_set and len(ambience_items) < 2:
            lvl = (
                "subtle"
                if (name == "rain_thunder" and "distant thunder" in text)
                else ambience_level
            )
            ambience_items.append(IntentAmbienceItem(name=name, level=lvl))

    return Intent(
        style=style,
        intensity=intensity,
        vocals=vocals,
        bass=bass,
        reverb_feel=reverb_feel,
        ambience=ambience_items,
        spatial_8d=spatial_8d,
        explicit_tempo_ratio=explicit_tempo_ratio,
    )
