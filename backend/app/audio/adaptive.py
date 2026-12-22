from __future__ import annotations

import math
from collections.abc import Iterable
from typing import Any

from app.audio.render import DEFAULT_AMBIENCE_DIR
from app.schemas.intent import Intent
from app.schemas.remix import (
    AmbienceLayerPlan,
    DelayPlan,
    FilterSweepPlan,
    MasteringPlan,
    ModulationPlan,
    RemixPlan,
    ReverbPlan,
    SidechainPumpPlan,
    Spatial8DPlan,
    SpatialMode,
    StemGainsPlan,
    StereoPlan,
    ToneLofiPlan,
    VarispeedTimePitchPlan,
)

AMBIENCE_LEVEL_OFFSET_DB = {
    "subtle": -4.0,
    "medium": 0.0,
    "present": 4.0,
}

VOCAL_GAIN_MAP = {
    "keep": 1.0,
    "softer": 0.80,
    "clearer": 1.15,
    "remove": 0.0,
}

REVERB_STYLE_BASE_WET = {
    "none": 0.0,
    "headphone_light": 0.20,
    "room": 0.25,
    "hall": 0.30,
    "cathedral": 0.36,
}

REVERB_PRE_DELAY_MS = {
    "none": 0.0,
    "headphone_light": 20.0,
    "room": 25.0,
    "hall": 30.0,
    "cathedral": 35.0,
}


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def bpm_to_delay_ms(bpm: float, division: str) -> float:
    """Convert musical BPM + note division to delay time in milliseconds (50..1200 ms)."""
    if division == "slapback":
        return 95.0
    safe_bpm = max(40.0, min(240.0, float(bpm or 120.0)))
    quarter_ms = 60000.0 / safe_bpm
    if division == "1/4":
        ms = quarter_ms
    elif division == "1/8":
        ms = quarter_ms * 0.5
    elif division == "dotted_1/8":
        ms = quarter_ms * 0.75
    else:
        ms = quarter_ms
    return round(_clamp(ms, 50.0, 1200.0), 1)


def _discover_available_ambience() -> set[str]:
    if not DEFAULT_AMBIENCE_DIR.exists():
        return set()
    return {
        p.stem
        for p in DEFAULT_AMBIENCE_DIR.iterdir()
        if p.is_file() and p.suffix.lower() in {".flac", ".wav"}
    }


def _normalize_dna(song_dna: dict[str, Any] | None) -> dict[str, float]:
    dna = song_dna or {}
    bpm = float(dna.get("bpm") or 120.0)
    bass_energy_ratio = float(dna.get("bass_energy_ratio") or 0.45)
    onset_density = float(dna.get("onset_density") or 1.5)
    spectral_centroid_hz = float(dna.get("spectral_centroid_hz") or 2000.0)
    raw_vocal = dna.get("vocal_ratio")

    b = _clamp((bass_energy_ratio - 0.45) / 0.40, 0.0, 1.0)
    d = _clamp((onset_density - 1.5) / 4.0, 0.0, 1.0)
    br = _clamp((spectral_centroid_hz - 1500.0) / 2000.0, 0.0, 1.0)
    v = 0.5 if raw_vocal is None else _clamp((float(raw_vocal) - 0.30) / 0.25, 0.0, 1.0)

    return {
        "bpm": bpm,
        "bass_energy_ratio": bass_energy_ratio,
        "onset_density": onset_density,
        "spectral_centroid_hz": spectral_centroid_hz,
        "vocal_ratio": float(raw_vocal) if raw_vocal is not None else -1.0,
        "b": b,
        "d": d,
        "br": br,
        "v": v,
    }


def resolve_remix_plan(
    intent: Intent,
    song_dna: dict[str, Any] | None,
    available_ambience: Iterable[str] | None = None,
) -> tuple[RemixPlan, list[str]]:
    """Deterministically resolve Intent + SongDNA into a validated RemixPlan and rule traces."""
    norm = _normalize_dna(song_dna)
    bpm = norm["bpm"]
    b = norm["b"]
    d = norm["d"]
    br = norm["br"]
    v = norm["v"]
    intensity = intent.intensity
    style = intent.style

    amb_available = (
        set(available_ambience)
        if available_ambience is not None
        else _discover_available_ambience()
    )
    traces: list[str] = []

    # 1. Stems (vocals & bass preferences; vocal_focus sets custom stem balance)
    if style == "vocal_focus":
        stems = StemGainsPlan(vocals=1.18, drums=0.72, bass=0.85, other=1.0)
        traces.append("vocal focus: vocals +18%, drums -28%, bass -15%")
    else:
        vocals_pref = "remove" if style == "instrumental" else intent.vocals
        vocals_gain = VOCAL_GAIN_MAP[vocals_pref]
        if vocals_pref != "keep":
            traces.append(f"vocals {vocals_pref}: gain={vocals_gain:.2f}")

        bass_gain = 1.0
        if intent.bass == "more":
            bass_gain = round(1.15 - 0.10 * b, 3)
            traces.append(f"bass stem +{round((bass_gain - 1.0) * 100)}%: bass boost requested")
        elif intent.bass == "less":
            bass_gain = round(0.80 - 0.15 * b, 3)
            traces.append(
                f"bass stem {round((bass_gain - 1.0) * 100)}%: bass reduction requested"
            )

        stems = StemGainsPlan(vocals=vocals_gain, drums=1.0, bass=bass_gain, other=1.0)

    # 2. Tempo / pitch (varispeed)
    floor_ratio = 65.0 / max(bpm, 30.0)
    if intent.explicit_tempo_ratio is not None:
        tempo_ratio = _clamp(intent.explicit_tempo_ratio, 0.75, 1.35)
        traces.append(f"explicit tempo_ratio={tempo_ratio:.2f}")
    elif style == "slowed_reverb":
        raw_ratio = 1.0 - 0.25 * intensity
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.75, 1.0)
        if floor_ratio > raw_ratio and tempo_ratio < 1.0:
            traces.append(f"tempo floored at 65 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(
                f"varispeed {tempo_ratio:.2f}x ({12.0 * math.log2(tempo_ratio):+.2f} st)"
            )
    elif style == "late_night_drive":
        raw_ratio = 0.88 - 0.02 * intensity
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.82, 0.92)
        if floor_ratio > raw_ratio:
            traces.append(f"tempo floored at 65 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(f"late night drive {tempo_ratio:.2f}x")
    elif style == "sad_heartbreak":
        raw_ratio = 0.81 - 0.03 * intensity
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.78, 0.82)
        if floor_ratio > raw_ratio and tempo_ratio >= 0.82:
            traces.append(f"ultra slowed heartbreak {tempo_ratio:.2f}x (source {bpm:.1f} BPM)")
        else:
            traces.append(f"ultra slowed heartbreak {tempo_ratio:.2f}x")
    elif style == "phonk_drift":
        tempo_ratio = _clamp(max(0.92, floor_ratio), 0.88, 0.94)
        traces.append(f"phonk drift {tempo_ratio:.2f}x")
    elif style == "club_dj":
        raw_ratio = 1.04
        ceiling_ratio = 165.0 / max(bpm, 40.0)
        tempo_ratio = _clamp(min(raw_ratio, ceiling_ratio), 1.0, 1.06)
        traces.append(f"club DJ lift {tempo_ratio:.2f}x")
    elif style == "lofi":
        raw_ratio = 1.0 - 0.14 * intensity
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.80, 1.0)
        if floor_ratio > raw_ratio:
            traces.append(f"tempo floored at 65 BPM (source {bpm:.1f} BPM)")
    elif style == "underwater":
        tempo_ratio = _clamp(max(0.95, floor_ratio), 0.85, 1.0)
        traces.append(f"underwater drift {tempo_ratio:.2f}x")
    elif style == "speed_up":
        raw_ratio = 1.08 + 0.10 * intensity
        ceiling_ratio = 165.0 / max(bpm, 40.0)
        tempo_ratio = _clamp(min(raw_ratio, ceiling_ratio), 1.05, 1.18)
        if ceiling_ratio < raw_ratio:
            traces.append(f"speed-up capped at 165 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(f"speed-up {tempo_ratio:.2f}x")
    elif style == "gym_bass":
        raw_ratio = 1.08 + 0.06 * intensity
        ceiling_ratio = 165.0 / max(bpm, 40.0)
        tempo_ratio = _clamp(min(raw_ratio, ceiling_ratio), 1.04, 1.14)
        if ceiling_ratio < raw_ratio:
            traces.append(f"gym tempo capped at 165 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(f"gym tempo {tempo_ratio:.2f}x")
    elif style == "nightcore":
        raw_ratio = 1.18 + 0.10 * intensity
        ceiling_ratio = 175.0 / max(bpm, 40.0)
        tempo_ratio = _clamp(min(raw_ratio, ceiling_ratio), 1.15, 1.28)
        if ceiling_ratio < raw_ratio:
            traces.append(f"nightcore capped at 175 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(
                f"nightcore {tempo_ratio:.2f}x ({12.0 * math.log2(tempo_ratio):+.2f} st)"
            )
    elif style == "ambient_chill":
        raw_ratio = 1.0 - 0.10 * intensity
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.85, 1.0)
    else:
        tempo_ratio = 1.0

    # 3. Spatial mode (off | stereo_wide | 4d | 8d)
    if intent.spatial_mode is not None:
        spatial_mode: SpatialMode = intent.spatial_mode
    elif intent.spatial_8d or style == "spatial_8d":
        spatial_mode = "8d"
    else:
        spatial_mode = "off"

    bars_per_cycle = round(_clamp(10.0 * bpm / 240.0, 2.0, 8.0), 1)
    if spatial_mode == "4d":
        bars_4d = max(bars_per_cycle, 6.0)
        spatial_8d = Spatial8DPlan(enabled=True, mode="4d", bars_per_cycle=bars_4d, depth=0.38)
        traces.append(f"4D gentle sway ({bars_4d} bars, depth 0.38)")
    elif spatial_mode == "8d":
        depth_8d = round(_clamp(0.65 + 0.25 * intensity, 0.55, 0.85), 2)
        spatial_8d = Spatial8DPlan(
            enabled=True, mode="8d", bars_per_cycle=bars_per_cycle, depth=depth_8d
        )
        orbit_sec = round(240.0 * bars_per_cycle / max(bpm, 30.0), 1)
        traces.append(f"8D spatial pan ({bars_per_cycle} bars, ~{orbit_sec}s orbit)")
    elif spatial_mode == "stereo_wide":
        spatial_8d = Spatial8DPlan(enabled=False, mode="stereo_wide", bars_per_cycle=4.0, depth=0.0)
        traces.append("stereo wide stage (sub-bass mono)")
    else:
        spatial_8d = Spatial8DPlan(enabled=False, mode="off", bars_per_cycle=4.0, depth=0.75)

    # 4. Mid/Side Stereo Width + Mono Sub-Bass
    if style == "old_radio":
        stereo = StereoPlan(width=0.0, mono_below_hz=0.0)
        traces.append("old radio: pure mono (width 0.0)")
    elif style == "another_room":
        stereo = StereoPlan(width=0.50, mono_below_hz=120.0)
        traces.append("another room: narrow stereo (width 0.50)")
    elif style == "ambient_chill":
        stereo = StereoPlan(width=1.30, mono_below_hz=120.0)
        traces.append("ambient chill: wide stereo (1.30, mono <120 Hz)")
    elif style == "late_night_drive":
        stereo = StereoPlan(width=1.25, mono_below_hz=120.0)
        traces.append("late night drive: wide stereo (1.25, mono <120 Hz)")
    elif style == "slowed_reverb":
        stereo = StereoPlan(width=1.15, mono_below_hz=120.0)
    elif style == "gym_bass":
        stereo = StereoPlan(width=1.0, mono_below_hz=120.0)
        traces.append("gym bass: mono sub-bass (<120 Hz)")
    elif style == "phonk_drift":
        stereo = StereoPlan(width=1.0, mono_below_hz=120.0)
        traces.append("phonk drift: mono sub-bass (<120 Hz)")
    elif style == "club_dj":
        stereo = StereoPlan(width=1.18, mono_below_hz=120.0)
        traces.append("club DJ: wide stereo (1.18, mono <120 Hz)")
    else:
        stereo = StereoPlan(width=1.0, mono_below_hz=0.0)

    if spatial_mode == "stereo_wide" and style not in {"old_radio", "another_room"}:
        stereo = StereoPlan(
            width=max(stereo.width, 1.30),
            mono_below_hz=max(stereo.mono_below_hz, 120.0),
        )

    if intent.stereo_feel is not None:
        if intent.stereo_feel == "mono":
            stereo = StereoPlan(width=0.0, mono_below_hz=0.0)
            traces.append("stereo feel: mono (width 0.0)")
        elif intent.stereo_feel == "narrow":
            stereo = StereoPlan(width=0.50, mono_below_hz=120.0)
            traces.append("stereo feel: narrow (width 0.50)")
        elif intent.stereo_feel == "normal":
            stereo = StereoPlan(width=1.0, mono_below_hz=0.0)
            traces.append("stereo feel: normal (width 1.0)")
        elif intent.stereo_feel == "wide":
            stereo = StereoPlan(width=1.30, mono_below_hz=120.0)
            traces.append("stereo feel: wide (1.30, mono <120 Hz)")

    # 5. Abbey Road Reverb
    reverb_profile = intent.reverb_feel
    if spatial_mode in {"4d", "8d"} and reverb_profile == "none":
        reverb_profile = "room"
        traces.append(f"auto-added room reverb for {spatial_mode.upper()} depth")

    reverb_hp = round(250.0 + 300.0 * b, 1)
    reverb_lp = round(10000.0 - 2000.0 * br, 1)

    if style in {"old_radio", "gym_bass"}:
        reverb = ReverbPlan(enabled=False, profile="none")
    elif style == "phonk_drift":
        reverb = ReverbPlan(
            enabled=True,
            profile="room",
            room_size=0.22,
            damping=0.72,
            wet_level=0.14,
            highpass_hz=250.0,
            lowpass_hz=5200.0,
            pre_delay_ms=15.0,
        )
        traces.append("tight dark room reverb (14%, LPF 5200 Hz)")
    elif style == "club_dj":
        reverb = ReverbPlan(
            enabled=True,
            profile="room",
            room_size=0.28,
            damping=0.35,
            wet_level=0.12,
            highpass_hz=300.0,
            lowpass_hz=11500.0,
            pre_delay_ms=18.0,
        )
        traces.append("subtle bright room reverb (12%)")
    elif style == "another_room":
        wet_room = round(_clamp(0.42 - 0.06 * d, 0.36, 0.42), 3)
        reverb = ReverbPlan(
            enabled=True,
            profile="room",
            room_size=0.32,
            damping=0.72,
            wet_level=wet_room,
            highpass_hz=200.0,
            lowpass_hz=2500.0,
            pre_delay_ms=12.0,
        )
        traces.append(f"another room: muffled room reverb ({round(wet_room * 100)}%)")
    elif style == "underwater":
        wet_uw = round(_clamp(0.48 - 0.06 * d, 0.42, 0.48), 3)
        reverb = ReverbPlan(
            enabled=True,
            profile="hall",
            room_size=0.78,
            damping=0.80,
            wet_level=wet_uw,
            highpass_hz=120.0,
            lowpass_hz=1800.0,
            pre_delay_ms=28.0,
        )
        traces.append(f"underwater dark hall reverb ({round(wet_uw * 100)}%)")
    elif style == "speed_up":
        if reverb_profile == "none":
            reverb = ReverbPlan(enabled=False, profile="none")
        else:
            reverb = ReverbPlan(
                enabled=True,
                profile=reverb_profile,
                room_size=0.25,
                damping=0.60,
                wet_level=round(_clamp(0.05 * (1.0 - 0.3 * d), 0.02, 0.05), 3),
                highpass_hz=reverb_hp,
                lowpass_hz=reverb_lp,
                pre_delay_ms=REVERB_PRE_DELAY_MS[reverb_profile],
            )
    elif style == "nightcore":
        nc_profile = "headphone_light" if reverb_profile == "none" else reverb_profile
        nc_wet = round(_clamp(0.08 - 0.03 * d, 0.04, 0.08), 3)
        reverb = ReverbPlan(
            enabled=True,
            profile=nc_profile,
            room_size=0.22,
            damping=0.62,
            wet_level=nc_wet,
            highpass_hz=reverb_hp,
            lowpass_hz=reverb_lp,
            pre_delay_ms=20.0,
        )
        traces.append(f"short nightcore reverb ({round(nc_wet * 100)}%)")
    elif reverb_profile == "none":
        reverb = ReverbPlan(enabled=False, profile="none")
    else:
        if style == "ambient_chill":
            eff_profile = "hall" if reverb_profile == "headphone_light" else reverb_profile
        elif style == "late_night_drive":
            eff_profile = "hall"
        elif style == "sad_heartbreak":
            eff_profile = "cathedral" if intensity >= 0.55 else "hall"
        elif style == "vocal_focus":
            eff_profile = "headphone_light"
        else:
            eff_profile = reverb_profile

        pre_delay_ms = REVERB_PRE_DELAY_MS[eff_profile]
        if style == "lofi":
            wet_level = round(_clamp(0.26 - 0.04 * d - 0.02 * b, 0.20, 0.26), 3)
        elif style == "sad_heartbreak":
            wet_level = round(
                _clamp((0.30 + 0.14 * intensity) * (1.0 - 0.25 * d) * (1.0 - 0.20 * b), 0.24, 0.44),
                3,
            )
        elif style == "vocal_focus":
            wet_level = round(_clamp(0.16 * (1.0 - 0.25 * d), 0.10, 0.18), 3)
        else:
            base_wet = REVERB_STYLE_BASE_WET[eff_profile]
            raw_wet = (base_wet + 0.20 * intensity) * (1.0 - 0.35 * d) * (1.0 - 0.25 * b) * (
                1.0 - 0.20 * v
            )
            wet_level = round(_clamp(raw_wet, 0.14, 0.42), 3)

        room_size_base = {
            "headphone_light": 0.35,
            "room": 0.52,
            "hall": 0.70,
            "cathedral": 0.86,
        }[eff_profile]
        room_size = round(_clamp(room_size_base - 0.10 * d, 0.20, 0.92), 3)
        damping = round(_clamp(0.45 + 0.25 * br, 0.25, 0.85), 3)

        reverb = ReverbPlan(
            enabled=True,
            profile=eff_profile,
            room_size=room_size,
            damping=damping,
            wet_level=wet_level,
            highpass_hz=reverb_hp,
            lowpass_hz=reverb_lp,
            pre_delay_ms=pre_delay_ms,
        )

        if d >= 0.30:
            traces.append(f"reverb -{round(35.0 * d)}%: busy drums")
        if b >= 0.25:
            traces.append(
                f"Abbey Road reverb {int(round(reverb_hp))}-{int(round(reverb_lp))} Hz: "
                f"heavy bass ({norm['bass_energy_ratio']:.2f}), {int(pre_delay_ms)}ms pre-delay"
            )
        else:
            traces.append(
                f"Abbey Road reverb {int(round(reverb_hp))}-{int(round(reverb_lp))} Hz "
                f"({int(pre_delay_ms)}ms pre-delay)"
            )
        if norm["vocal_ratio"] >= 0.0 and v >= 0.45:
            traces.append(f"reverb -{round(20.0 * v)}%: prominent vocals")

    # 6. BPM-Synced Filtered Delay
    if style == "ambient_chill":
        d_ms = bpm_to_delay_ms(bpm, "1/4")
        delay = DelayPlan(enabled=True, delay_ms=d_ms, feedback=0.26, mix=0.14)
        traces.append(f"BPM 1/4 delay ({d_ms:.0f} ms)")
    elif style == "late_night_drive":
        d_ms = bpm_to_delay_ms(bpm, "1/4")
        delay = DelayPlan(enabled=True, delay_ms=d_ms, feedback=0.24, mix=0.14)
        traces.append(f"BPM 1/4 delay ({d_ms:.0f} ms)")
    elif style == "sad_heartbreak":
        d_ms = bpm_to_delay_ms(bpm, "dotted_1/8")
        delay = DelayPlan(enabled=True, delay_ms=d_ms, feedback=0.28, mix=0.15)
        traces.append(f"dotted 1/8 delay ({d_ms:.0f} ms)")
    elif style == "vocal_focus":
        delay = DelayPlan(enabled=True, delay_ms=95.0, feedback=0.12, mix=0.10)
        traces.append("vocal slapback delay (95 ms)")
    else:
        delay = DelayPlan(enabled=False)

    if intent.delay_feel is not None:
        if intent.delay_feel == "none":
            delay = DelayPlan(enabled=False)
        elif intent.delay_feel == "slapback":
            delay = DelayPlan(enabled=True, delay_ms=95.0, feedback=0.14, mix=0.12)
            traces.append("delay: slapback (95 ms)")
        elif intent.delay_feel == "eighth":
            d_ms = bpm_to_delay_ms(bpm, "1/8")
            delay = DelayPlan(enabled=True, delay_ms=d_ms, feedback=0.24, mix=0.15)
            traces.append(f"delay: 1/8 ({d_ms:.0f} ms)")
        elif intent.delay_feel == "dotted_eighth":
            d_ms = bpm_to_delay_ms(bpm, "dotted_1/8")
            delay = DelayPlan(enabled=True, delay_ms=d_ms, feedback=0.28, mix=0.16)
            traces.append(f"delay: dotted 1/8 ({d_ms:.0f} ms)")
        elif intent.delay_feel == "quarter":
            d_ms = bpm_to_delay_ms(bpm, "1/4")
            delay = DelayPlan(enabled=True, delay_ms=d_ms, feedback=0.26, mix=0.15)
            traces.append(f"delay: 1/4 ({d_ms:.0f} ms)")

    # 7. Chorus / Tape Wobble Modulation
    if style == "lofi":
        modulation = ModulationPlan(enabled=True, rate_hz=0.5, depth=0.22, mix=0.18)
        traces.append("lo-fi tape wobble chorus")
    elif style == "ambient_chill":
        modulation = ModulationPlan(enabled=True, rate_hz=0.4, depth=0.28, mix=0.22)
        traces.append("ambient chorus shimmer")
    elif style == "underwater":
        modulation = ModulationPlan(enabled=True, rate_hz=0.45, depth=0.38, mix=0.32)
        traces.append("underwater modulation swirl")
    else:
        modulation = ModulationPlan(enabled=False)

    if intent.wobble is not None:
        if intent.wobble == "none":
            modulation = ModulationPlan(enabled=False)
        elif intent.wobble == "subtle":
            modulation = ModulationPlan(enabled=True, rate_hz=0.45, depth=0.20, mix=0.16)
            traces.append("wobble: subtle chorus (16%)")
        elif intent.wobble == "dreamy":
            modulation = ModulationPlan(enabled=True, rate_hz=0.45, depth=0.30, mix=0.28)
            traces.append("wobble: dreamy chorus (28%)")
        elif intent.wobble == "heavy":
            modulation = ModulationPlan(enabled=True, rate_hz=0.65, depth=0.42, mix=0.42)
            traces.append("wobble: heavy tape/chorus (42%)")

    # 8. Tone / Lo-Fi / Saturation / Radio Bandpass
    drive_db = 0.0
    mid_bump_db = 0.0
    bitcrush_bits: float | None = None

    if style == "lofi":
        lowpass_hz: float | None = round(_clamp(6200.0 - 1700.0 * br, 4500.0, 6200.0), 1)
        highpass_hz: float | None = round(45.0 + 25.0 * b, 1)
        bass_boost_db = round(2.5 * intensity * (1.0 - 0.7 * b), 2)
        bitcrush_bits = 12.0 if intensity >= 0.5 else None
        drive_db = 3.5
        traces.append(f"lo-fi warmth: lowpass {int(round(lowpass_hz))} Hz, drive +3.5 dB")
    elif style == "another_room":
        lowpass_hz = round(_clamp(950.0 - 150.0 * br, 800.0, 950.0), 1)
        highpass_hz = 35.0
        bass_boost_db = round(2.5 + 1.0 * (1.0 - b), 2)
        traces.append(f"wall muffler LPF {int(round(lowpass_hz))} Hz, bass +{bass_boost_db:.1f} dB")
    elif style == "underwater":
        lowpass_hz = round(_clamp(540.0 - 60.0 * br, 480.0, 540.0), 1)
        highpass_hz = 30.0
        bass_boost_db = round(1.5 * (1.0 - 0.5 * b), 2)
        traces.append(f"submerged LPF {int(round(lowpass_hz))} Hz")
    elif style == "old_radio":
        highpass_hz = 300.0
        lowpass_hz = 3400.0
        bass_boost_db = 0.0
        mid_bump_db = 4.5
        drive_db = 6.0
        traces.append("old radio bandpass 300-3400 Hz, +4.5 dB 1.5kHz mid bump, drive +6 dB")
    elif style == "ambient_chill":
        lowpass_hz = None
        highpass_hz = 35.0
        bass_boost_db = 0.0
    elif style in {"slowed_reverb", "late_night_drive", "sad_heartbreak"}:
        target_lp = 10500.0 - 2700.0 * br
        lowpass_hz = round(_clamp(12500.0 - intensity * (12500.0 - target_lp), 7800.0, 10500.0), 1)
        highpass_hz = 35.0
        bass_boost_db = round(2.5 * intensity * (1.0 - b), 2)
        if br >= 0.4:
            traces.append(
                f"warm low-pass {int(round(lowpass_hz))} Hz: bright mix "
                f"({int(round(norm['spectral_centroid_hz']))} Hz)"
            )
        else:
            traces.append(
                f"warm low-pass {int(round(lowpass_hz))} Hz "
                f"(centroid {int(round(norm['spectral_centroid_hz']))} Hz)"
            )
        if bass_boost_db >= 0.5:
            traces.append(f"bass boost +{bass_boost_db:.1f} dB")
        elif b >= 0.6:
            traces.append("bass boost skipped: track already bass-heavy")
    elif style == "speed_up":
        lowpass_hz = None
        highpass_hz = 30.0
        bass_boost_db = round(1.5 + 1.0 * (1.0 - 0.5 * b), 2)
        traces.append(f"bass compensation +{bass_boost_db:.1f} dB (speed-up low-end lift)")
    elif style == "gym_bass":
        lowpass_hz = None
        highpass_hz = 28.0
        bass_boost_db = round(2.5 + 2.0 * (1.0 - b), 2)
        drive_db = 4.0
        traces.append(f"gym bass +{bass_boost_db:.1f} dB, warm saturation +4.0 dB")
    elif style == "nightcore":
        lowpass_hz = None
        highpass_hz = 30.0
        bass_boost_db = round(1.0 + 1.0 * (1.0 - 0.5 * b), 2)
        traces.append(f"bass compensation +{bass_boost_db:.1f} dB (nightcore punch)")
    elif style == "phonk_drift":
        lowpass_hz = None
        highpass_hz = 25.0
        bass_boost_db = round(7.0 + 1.5 * (1.0 - b), 2)
        drive_db = 9.0
        traces.append(f"phonk bass +{bass_boost_db:.1f} dB, warm drive +9.0 dB")
    elif style == "club_dj":
        lowpass_hz = None
        highpass_hz = 30.0
        bass_boost_db = round(1.0 * (1.0 - 0.5 * b), 2)
    else:
        lowpass_hz = None
        highpass_hz = 35.0 if intent.bass != "more" else 25.0
        bass_boost_db = 2.0 * (1.0 - 0.5 * b) if intent.bass == "more" else 0.0

    if intent.muffle is not None:
        if intent.muffle == "none":
            lowpass_hz = None
        elif intent.muffle == "light":
            lowpass_hz = 4500.0
            traces.append("muffle: light lowpass 4500 Hz")
        elif intent.muffle == "medium":
            lowpass_hz = 1000.0
            traces.append("muffle: medium lowpass 1000 Hz")
        elif intent.muffle == "deep":
            lowpass_hz = 520.0
            traces.append("muffle: deep underwater lowpass 520 Hz")
        elif intent.muffle == "radio":
            highpass_hz = 300.0
            lowpass_hz = 3400.0
            mid_bump_db = 4.5
            traces.append("muffle: radio bandpass 300-3400 Hz (+4.5 dB mid)")

    if intent.warmth_drive is not None:
        if intent.warmth_drive == "none":
            drive_db = 0.0
        elif intent.warmth_drive == "warm":
            drive_db = 3.5
            traces.append("warmth: warm drive +3.5 dB")
        elif intent.warmth_drive == "gritty":
            drive_db = 7.0
            traces.append("warmth: gritty drive +7.0 dB")

    tone_lofi = ToneLofiPlan(
        lowpass_hz=lowpass_hz,
        highpass_hz=highpass_hz,
        bass_boost_db=round(bass_boost_db, 2),
        bitcrush_bits=bitcrush_bits,
        drive_db=drive_db,
        mid_bump_db=mid_bump_db,
    )

    # 9. DJ Filter Sweep & Sidechain Pump
    if style == "late_night_drive":
        filter_sweep = FilterSweepPlan(
            enabled=True, intro_sec=6.0, outro_sec=0.0, start_hz=450.0
        )
        traces.append("intro DJ filter sweep (6s from 450 Hz)")
    elif style == "club_dj":
        filter_sweep = FilterSweepPlan(
            enabled=True, intro_sec=6.0, outro_sec=5.0, start_hz=420.0
        )
        traces.append("DJ intro/outro filter sweep (6s / 5s)")
    else:
        filter_sweep = FilterSweepPlan(enabled=False)

    if style == "club_dj":
        sidechain_pump = SidechainPumpPlan(enabled=True, depth=0.28, attack_ms=25.0)
        traces.append("BPM sidechain pump (28% depth)")
    else:
        sidechain_pump = SidechainPumpPlan(enabled=False)

    # 10. Ambience layering (audible +5 dB uplift over v0.2d baseline)
    base_ambience_db = -13.0 - 2.0 * (1.0 - d)
    ambience_layers: list[AmbienceLayerPlan] = []
    for item in intent.ambience:
        rel_db = round(
            _clamp(base_ambience_db + AMBIENCE_LEVEL_OFFSET_DB[item.level], -36.0, -6.0),
            2,
        )
        ambience_layers.append(AmbienceLayerPlan(name=item.name, relative_db=rel_db))
        traces.append(f"ambience {item.name} ({item.level}): {rel_db:.1f} dB")

    if style == "late_night_drive" and not ambience_layers and "light_rain" in amb_available:
        rel_db = round(_clamp(base_ambience_db, -36.0, -6.0), 2)
        ambience_layers.append(AmbienceLayerPlan(name="light_rain", relative_db=rel_db))
        traces.append(f"auto-added light_rain ({rel_db:.1f} dB)")

    plan = RemixPlan(
        stems=stems,
        time_pitch=VarispeedTimePitchPlan(tempo_ratio=round(tempo_ratio, 4)),
        reverb=reverb,
        tone_lofi=tone_lofi,
        spatial_8d=spatial_8d,
        stereo=stereo,
        delay=delay,
        modulation=modulation,
        filter_sweep=filter_sweep,
        sidechain_pump=sidechain_pump,
        ambience=ambience_layers,
        ambience_seed=1234,
        mastering=MasteringPlan(target_lufs=-14.0, true_peak_limit_db=-1.5),
    )
    return plan, traces
