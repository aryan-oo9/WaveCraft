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

    # 2. Spatial mode / 8D
    spatial_mode = None
    if _has_any(text, ("4d", "gentle sway", "calm sway", "subtle surround")):
        spatial_mode = "4d"
        spatial_8d = False
    elif _has_any(
        text,
        ("8d", "3d", "surround", "ghoomta", "headphone pan", "circling", "orbit"),
    ):
        spatial_mode = "8d"
        spatial_8d = True
    elif _has_any(
        text,
        ("stereo wide", "wide stereo", "wide headphone", "wide stage", "stereo_wide"),
    ):
        spatial_mode = "stereo_wide"
        spatial_8d = False
    else:
        spatial_8d = False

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

    has_another_room = _has_any(
        text,
        (
            "another room",
            "next door",
            "other room",
            "party next door",
            "doosre kamre",
            "dusre kamre",
            "muffled room",
        ),
    )
    has_underwater = _has_any(
        text,
        ("underwater", "submerged", "paani ke andar", "pani ke andar", "deep water"),
    )
    has_old_radio = _has_any(
        text,
        ("old radio", "vintage radio", "am radio", "telephone", "phone speaker", "purana radio"),
    )
    has_late_night_drive = _has_any(
        text,
        (
            "late night drive",
            "night drive",
            "car drive",
            "midnight drive",
            "raat ko car",
            "long drive",
        ),
    )
    has_sad_heartbreak = _has_any(
        text,
        ("heartbreak", "breakup", "dil toot", "daycore", "broken heart"),
    )
    has_gym_bass = _has_any(
        text,
        ("gym bass", "gym workout", "car speakers", "subwoofer", "car bass", "workout bass"),
    ) and not _has_any(text, ("speed up", "sped up", "speedup"))
    has_vocal_focus = _has_any(
        text,
        ("vocal focus", "focus on vocals", "acoustic vocal", "awaz clear rakho", "sirf awaz clear"),
    )
    has_phonk_drift = _has_any(
        text,
        ("phonk", "drift", "aggressive dark", "cowbell bass"),
    )
    has_club_dj = _has_any(
        text,
        ("club dj", "dj edit", "intro sweep", "sidechain", "beat pump", "party dj"),
    )

    if has_another_room:
        style = "another_room"
    elif has_underwater:
        style = "underwater"
    elif has_old_radio:
        style = "old_radio"
    elif has_late_night_drive:
        style = "late_night_drive"
    elif has_sad_heartbreak:
        style = "sad_heartbreak"
    elif has_phonk_drift:
        style = "phonk_drift"
    elif has_club_dj:
        style = "club_dj"
    elif has_gym_bass:
        style = "gym_bass"
    elif has_vocal_focus:
        style = "vocal_focus"
    elif has_nightcore_cue or (explicit_tempo_ratio is not None and explicit_tempo_ratio >= 1.20):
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

    # 9. Composable custom dials (only set when explicitly requested)
    muffle: str | None = None
    if _has_any(text, ("radio", "telephone", "phone speaker", "am radio")):
        muffle = "radio"
    elif _has_any(text, ("deep muffle", "underwater muffle")):
        muffle = "deep"
    elif _has_any(text, ("muffled", "muffle")):
        muffle = "medium"

    delay_feel: str | None = None
    if _has_any(text, ("slapback", "slap back")):
        delay_feel = "slapback"
    elif _has_any(text, ("dotted 1/8", "dotted eighth", "dot 1/8")):
        delay_feel = "dotted_eighth"
    elif _has_any(text, ("1/8 echo", "1/8 delay", "eighth echo", "eighth delay")):
        delay_feel = "eighth"
    elif _has_any(text, ("1/4 echo", "1/4 delay", "quarter echo", "quarter delay")):
        delay_feel = "quarter"

    wobble: str | None = None
    if _has_any(text, ("heavy wobble", "heavy chorus")):
        wobble = "heavy"
    elif _has_any(text, ("dreamy chorus", "chorus shimmer", "chorus wobble", "chorus")):
        wobble = "dreamy"
    elif _has_any(text, ("tape wobble", "subtle wobble", "wobble")):
        wobble = "subtle"

    warmth_drive: str | None = None
    if _has_any(text, ("gritty", "crunchy drive", "heavy drive")):
        warmth_drive = "gritty"
    elif _has_any(text, ("warm drive", "tape saturation", "analog drive", "warm saturation")):
        warmth_drive = "warm"

    stereo_feel: str | None = None
    if _has_any(text, ("pure mono", "mono tone", "in mono")):
        stereo_feel = "mono"
    elif _has_any(text, ("narrow stereo", "narrow room")):
        stereo_feel = "narrow"
    elif _has_any(text, ("wide stereo", "wide stage", "wide headphone")):
        stereo_feel = "wide"

    return Intent(
        style=style,
        intensity=intensity,
        vocals=vocals,
        bass=bass,
        reverb_feel=reverb_feel,
        ambience=ambience_items,
        spatial_8d=spatial_8d,
        spatial_mode=spatial_mode,
        explicit_tempo_ratio=explicit_tempo_ratio,
        muffle=muffle,
        delay_feel=delay_feel,
        wobble=wobble,
        warmth_drive=warmth_drive,
        stereo_feel=stereo_feel,
    )
