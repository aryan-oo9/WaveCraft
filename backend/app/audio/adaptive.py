from __future__ import annotations

import math
from typing import Any

from app.schemas.intent import Intent
from app.schemas.remix import (
    AmbienceLayerPlan,
    MasteringPlan,
    RemixPlan,
    ReverbPlan,
    Spatial8DPlan,
    StemGainsPlan,
    ToneLofiPlan,
    VarispeedTimePitchPlan,
)

AMBIENCE_LEVEL_OFFSET_DB = {
    "subtle": -5.0,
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


def _normalize_dna(song_dna: dict[str, Any] | None) -> dict[str, float]:
    dna = song_dna or {}
    bpm = float(dna.get("bpm") or 120.0)
    bass_energy_ratio = float(dna.get("bass_energy_ratio") or 0.45)
    onset_density = float(dna.get("onset_density") or 1.5)
    spectral_centroid_hz = float(dna.get("spectral_centroid_hz") or 2000.0)
    raw_vocal = dna.get("vocal_ratio")

    # v0.3 recalibrated bass curve so real-world tracks (0.63, 0.65, 0.82) separate cleanly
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
) -> tuple[RemixPlan, list[str]]:
    """Deterministically resolve Intent + SongDNA into a validated RemixPlan and rule traces."""
    norm = _normalize_dna(song_dna)
    bpm = norm["bpm"]
    b = norm["b"]
    d = norm["d"]
    br = norm["br"]
    v = norm["v"]
    intensity = intent.intensity

    traces: list[str] = []

    # 1. Stems (vocals & bass preferences)
    vocals_pref = "remove" if intent.style == "instrumental" else intent.vocals
    vocals_gain = VOCAL_GAIN_MAP[vocals_pref]
    if vocals_pref != "keep":
        traces.append(f"vocals {vocals_pref}: gain={vocals_gain:.2f}")

    bass_gain = 1.0
    if intent.bass == "more":
        bass_gain = round(1.15 - 0.10 * b, 3)
        traces.append(f"bass stem +{round((bass_gain - 1.0) * 100)}%: bass boost requested")
    elif intent.bass == "less":
        bass_gain = round(0.80 - 0.15 * b, 3)
        traces.append(f"bass stem {round((bass_gain - 1.0) * 100)}%: bass reduction requested")

    stems = StemGainsPlan(vocals=vocals_gain, drums=1.0, bass=bass_gain, other=1.0)

    # 2. Tempo / pitch (varispeed)
    if intent.explicit_tempo_ratio is not None:
        tempo_ratio = _clamp(intent.explicit_tempo_ratio, 0.75, 1.35)
        traces.append(f"explicit tempo_ratio={tempo_ratio:.2f}")
    elif intent.style == "slowed_reverb":
        # Center around 0.85x (-2.81 st) at default intensity=0.6
        raw_ratio = 1.0 - 0.25 * intensity
        floor_ratio = 65.0 / max(bpm, 30.0)
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.75, 1.0)
        if floor_ratio > raw_ratio and tempo_ratio < 1.0:
            traces.append(f"tempo floored at 65 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(
                f"varispeed {tempo_ratio:.2f}x ({12.0 * math.log2(tempo_ratio):+.2f} st)"
            )
    elif intent.style == "lofi":
        raw_ratio = 1.0 - 0.14 * intensity
        floor_ratio = 65.0 / max(bpm, 30.0)
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.80, 1.0)
        if floor_ratio > raw_ratio:
            traces.append(f"tempo floored at 65 BPM (source {bpm:.1f} BPM)")
    elif intent.style == "speed_up":
        # 1.10-1.18x range
        raw_ratio = 1.08 + 0.10 * intensity
        ceiling_ratio = 165.0 / max(bpm, 40.0)
        tempo_ratio = _clamp(min(raw_ratio, ceiling_ratio), 1.05, 1.18)
        if ceiling_ratio < raw_ratio:
            traces.append(f"speed-up capped at 165 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(f"speed-up {tempo_ratio:.2f}x")
    elif intent.style == "nightcore":
        # 1.20-1.28x targeting 140-175 BPM
        raw_ratio = 1.18 + 0.10 * intensity
        ceiling_ratio = 175.0 / max(bpm, 40.0)
        tempo_ratio = _clamp(min(raw_ratio, ceiling_ratio), 1.15, 1.28)
        if ceiling_ratio < raw_ratio:
            traces.append(f"nightcore capped at 175 BPM (source {bpm:.1f} BPM)")
        else:
            traces.append(f"nightcore {tempo_ratio:.2f}x ({12.0 * math.log2(tempo_ratio):+.2f} st)")
    elif intent.style == "ambient_chill":
        raw_ratio = 1.0 - 0.10 * intensity
        floor_ratio = 65.0 / max(bpm, 30.0)
        tempo_ratio = _clamp(max(raw_ratio, floor_ratio), 0.85, 1.0)
    else:
        tempo_ratio = 1.0

    # 3. 8D Spatial Surround flag & calm 8-12 s orbit
    spatial_enabled = intent.spatial_8d or intent.style == "spatial_8d"
    # period_sec = 240 * bars_per_cycle / bpm -> target ~10 s
    bars_per_cycle = round(_clamp(10.0 * bpm / 240.0, 2.0, 8.0), 1)
    spatial_8d = Spatial8DPlan(
        enabled=spatial_enabled,
        bars_per_cycle=bars_per_cycle,
        depth=round(_clamp(0.55 + 0.35 * intensity, 0.35, 0.90), 2),
    )
    if spatial_enabled:
        orbit_sec = round(240.0 * bars_per_cycle / max(bpm, 30.0), 1)
        traces.append(f"8D spatial pan ({bars_per_cycle} bars, ~{orbit_sec}s orbit)")

    # 4. Abbey Road Reverb (pre-delay + HP/LP send EQ + DNA scaling)
    reverb_profile = intent.reverb_feel
    if spatial_enabled and reverb_profile == "none":
        reverb_profile = "room"
        traces.append("auto-added room reverb (25%) for 8D depth")

    if intent.style == "speed_up":
        if reverb_profile == "none":
            reverb = ReverbPlan(enabled=False, profile="none")
        else:
            reverb = ReverbPlan(
                enabled=True,
                profile=reverb_profile,
                room_size=0.25,
                damping=0.60,
                wet_level=round(_clamp(0.05 * (1.0 - 0.3 * d), 0.02, 0.05), 3),
                highpass_hz=round(250.0 + 300.0 * b, 1),
                lowpass_hz=round(10000.0 - 2000.0 * br, 1),
                pre_delay_ms=REVERB_PRE_DELAY_MS[reverb_profile],
            )
    elif intent.style == "nightcore":
        nc_profile = "headphone_light" if reverb_profile == "none" else reverb_profile
        nc_wet = round(_clamp(0.08 - 0.03 * d, 0.04, 0.08), 3)
        reverb = ReverbPlan(
            enabled=True,
            profile=nc_profile,
            room_size=0.22,
            damping=0.62,
            wet_level=nc_wet,
            highpass_hz=round(250.0 + 300.0 * b, 1),
            lowpass_hz=round(10000.0 - 2000.0 * br, 1),
            pre_delay_ms=20.0,
        )
        traces.append(f"short nightcore reverb ({round(nc_wet * 100)}%)")
    elif reverb_profile == "none":
        reverb = ReverbPlan(enabled=False, profile="none")
    else:
        reverb_hp = round(250.0 + 300.0 * b, 1)
        reverb_lp = round(10000.0 - 2000.0 * br, 1)
        pre_delay_ms = REVERB_PRE_DELAY_MS[reverb_profile]

        if intent.style == "lofi":
            wet_level = round(_clamp(0.26 - 0.04 * d - 0.02 * b, 0.20, 0.26), 3)
        else:
            base_wet = REVERB_STYLE_BASE_WET[reverb_profile]
            raw_wet = (base_wet + 0.20 * intensity) * (1.0 - 0.35 * d) * (1.0 - 0.25 * b) * (
                1.0 - 0.20 * v
            )
            wet_level = round(_clamp(raw_wet, 0.14, 0.42), 3)

        room_size_base = {
            "headphone_light": 0.35,
            "room": 0.52,
            "hall": 0.70,
            "cathedral": 0.86,
        }[reverb_profile]
        room_size = round(_clamp(room_size_base - 0.10 * d, 0.20, 0.92), 3)
        damping = round(_clamp(0.45 + 0.25 * br, 0.25, 0.85), 3)

        reverb = ReverbPlan(
            enabled=True,
            profile=reverb_profile,
            room_size=room_size,
            damping=damping,
            wet_level=wet_level,
            highpass_hz=reverb_hp,
            lowpass_hz=reverb_lp,
            pre_delay_ms=pre_delay_ms,
        )

        if d >= 0.30:
            drum_pct = round(35.0 * d)
            traces.append(f"reverb -{drum_pct}%: busy drums")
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
            voc_pct = round(20.0 * v)
            traces.append(f"reverb -{voc_pct}%: prominent vocals")

    # 5. Tone / Lo-Fi EQ & Speed-Up Bass Compensation
    if intent.style == "lofi":
        lowpass_hz = round(_clamp(6500.0 - 2000.0 * br, 4500.0, 6500.0), 1)
        highpass_hz = round(45.0 + 25.0 * b, 1)
        bass_boost_db = round(2.5 * intensity * (1.0 - 0.7 * b), 2)
        bitcrush_bits = 12.0 if intensity >= 0.5 else None
        traces.append(f"lo-fi warmth: lowpass {int(round(lowpass_hz))} Hz")
    elif intent.style == "slowed_reverb":
        # Warm low-pass 7.8-10.5 kHz
        target_lp = 10500.0 - 2700.0 * br
        lowpass_hz = round(_clamp(12500.0 - intensity * (12500.0 - target_lp), 7800.0, 10500.0), 1)
        highpass_hz = 35.0
        bass_boost_db = round(2.5 * intensity * (1.0 - b), 2)
        bitcrush_bits = None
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
    elif intent.style == "speed_up":
        lowpass_hz = None
        highpass_hz = 30.0
        bass_boost_db = round(1.5 + 1.0 * (1.0 - 0.5 * b), 2)
        bitcrush_bits = None
        traces.append(f"bass compensation +{bass_boost_db:.1f} dB (speed-up low-end lift)")
    elif intent.style == "nightcore":
        lowpass_hz = None
        highpass_hz = 30.0
        bass_boost_db = round(1.0 + 1.0 * (1.0 - 0.5 * b), 2)
        bitcrush_bits = None
        traces.append(f"bass compensation +{bass_boost_db:.1f} dB (nightcore punch)")
    else:
        lowpass_hz = None
        highpass_hz = 35.0 if intent.bass != "more" else 25.0
        bass_boost_db = 2.0 * (1.0 - 0.5 * b) if intent.bass == "more" else 0.0
        bitcrush_bits = None

    tone_lofi = ToneLofiPlan(
        lowpass_hz=lowpass_hz,
        highpass_hz=highpass_hz,
        bass_boost_db=round(bass_boost_db, 2),
        bitcrush_bits=bitcrush_bits,
    )

    # 6. Ambience layering
    base_ambience_db = -18.0 - 3.0 * (1.0 - d)
    ambience_layers: list[AmbienceLayerPlan] = []
    for item in intent.ambience:
        rel_db = round(
            _clamp(base_ambience_db + AMBIENCE_LEVEL_OFFSET_DB[item.level], -36.0, -6.0),
            2,
        )
        ambience_layers.append(AmbienceLayerPlan(name=item.name, relative_db=rel_db))
        traces.append(f"ambience {item.name} ({item.level}): {rel_db:.1f} dB")

    plan = RemixPlan(
        stems=stems,
        time_pitch=VarispeedTimePitchPlan(tempo_ratio=round(tempo_ratio, 4)),
        reverb=reverb,
        tone_lofi=tone_lofi,
        spatial_8d=spatial_8d,
        ambience=ambience_layers,
        ambience_seed=1234,
        mastering=MasteringPlan(target_lufs=-14.0, true_peak_limit_db=-1.5),
    )
    return plan, traces
