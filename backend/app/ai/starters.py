from __future__ import annotations

from typing import Any

PRESET_SLOWED_REVERB = "00000000-0000-4000-8000-000000000101"
PRESET_LOFI_CHILL = "00000000-0000-4000-8000-000000000102"
PRESET_GENTLE_REVERB = "00000000-0000-4000-8000-000000000105"
PRESET_LATE_NIGHT_DRIVE = "00000000-0000-4000-8000-000000000110"
PRESET_GYM_BASS = "00000000-0000-4000-8000-000000000112"


def generate_starters(song_dna: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Return 4 song-adaptive starter cards purely from song_dna (0 ms, no LLM)."""
    dna = song_dna or {}
    cards: list[dict[str, Any]] = []

    bpm = dna.get("bpm")
    onset = dna.get("onset_strength")
    vocal_ratio = dna.get("vocal_ratio")
    bass_ratio = dna.get("bass_energy_ratio")
    centroid = dna.get("spectral_centroid_hz")

    if (isinstance(bpm, (int, float)) and bpm >= 112.0) or (
        isinstance(onset, (int, float)) and onset >= 0.45
    ):
        cards.append(
            {
                "id": "starter_slowed_reverb",
                "title": "Slowed + Reverb",
                "subtitle": "Dreamy slowed pocket with space",
                "preset_id": PRESET_SLOWED_REVERB,
                "ops": [],
            }
        )

    if isinstance(vocal_ratio, (int, float)) and vocal_ratio >= 0.48:
        cards.append(
            {
                "id": "starter_soft_dreamy_vocals",
                "title": "Soft Dreamy Vocals",
                "subtitle": "Tuck vocals into warm reverb",
                "preset_id": PRESET_SLOWED_REVERB,
                "ops": [
                    {"target": "vocals_gain", "action": "decrease", "amount": "slight"},
                    {"target": "reverb_wet", "action": "increase", "amount": "slight"},
                ],
            }
        )

    if isinstance(bass_ratio, (int, float)) and bass_ratio < 0.55:
        cards.append(
            {
                "id": "starter_warm_bass_lift",
                "title": "Warm Bass Lift",
                "subtitle": "Clean sub warmth, zero mud",
                "preset_id": PRESET_GYM_BASS,
                "ops": [
                    {"target": "bass_boost_db", "action": "increase", "amount": "medium"},
                ],
            }
        )

    if isinstance(centroid, (int, float)) and centroid >= 2300.0:
        cards.append(
            {
                "id": "starter_lofi_dark_tone",
                "title": "Lo-Fi Dark Tone",
                "subtitle": "Soften highs for tape warmth",
                "preset_id": PRESET_LOFI_CHILL,
                "ops": [
                    {"target": "lowpass_hz", "action": "decrease", "amount": "medium"},
                ],
            }
        )

    if isinstance(bpm, (int, float)) and bpm <= 92.0 and len(cards) < 4:
        cards.append(
            {
                "id": "starter_late_night_wide",
                "title": "Late Night Wide",
                "subtitle": "Open stereo for cruising",
                "preset_id": PRESET_LATE_NIGHT_DRIVE,
                "ops": [
                    {"target": "stereo_width", "action": "increase", "amount": "slight"},
                ],
            }
        )

    # Always pad to 4 cards so the 2x2 grid is balanced
    if len(cards) < 4:
        existing_ids = {c["id"] for c in cards}
        defaults = [
            {
                "id": "starter_gentle_reverb",
                "title": "Gentle Headphone Reverb",
                "subtitle": "Balanced space for headphones",
                "preset_id": PRESET_GENTLE_REVERB,
                "ops": [],
            },
            {
                "id": "starter_lofi_chill",
                "title": "Lo-Fi Chill",
                "subtitle": "Cozy warmth with soft room",
                "preset_id": PRESET_LOFI_CHILL,
                "ops": [],
            },
            {
                "id": "starter_slowed_reverb",
                "title": "Slowed + Reverb",
                "subtitle": "Dreamy slowed pocket with space",
                "preset_id": PRESET_SLOWED_REVERB,
                "ops": [],
            },
            {
                "id": "starter_late_night_wide",
                "title": "Late Night Wide",
                "subtitle": "Open stereo for cruising",
                "preset_id": PRESET_LATE_NIGHT_DRIVE,
                "ops": [
                    {"target": "stereo_width", "action": "increase", "amount": "slight"},
                ],
            },
        ]
        for card in defaults:
            if card["id"] not in existing_ids:
                cards.append(card)
                existing_ids.add(card["id"])
            if len(cards) >= 4:
                break

    return cards[:4]
