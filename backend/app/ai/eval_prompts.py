from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

from app.ai.embeddings import DeterministicHashEmbedder
from app.ai.graph import parse_prompt_to_intent
from app.core.config import Settings, get_settings
from app.db.session import SessionLocal
from app.schemas.intent import Intent

AVAILABLE_AMBIENCE_CANONICAL = [
    "light_rain",
    "night_crickets",
    "vinyl_crackle",
    "rain_thunder",
    "city_traffic",
    "cafe_ambience",
]


@dataclass(frozen=True)
class EvalCase:
    prompt: str
    language: str
    expected: dict[str, Any]


EVAL_PROMPTS_40: list[EvalCase] = [
    # --- 20 English eval cases ---
    EvalCase(
        "slowed and reverb late night drive",
        "en",
        {"style": "slowed_reverb", "reverb_feel": "headphone_light"},
    ),
    EvalCase(
        "deeply slowed with cathedral echo and softer vocals",
        "en",
        {"style": "slowed_reverb", "vocals": "softer", "reverb_feel": "cathedral"},
    ),
    EvalCase(
        "lofi study chill with vinyl crackle and softer voice",
        "en",
        {"style": "lofi", "vocals": "softer", "ambience_names": ["vinyl_crackle"]},
    ),
    EvalCase(
        "cozy cafe lofi beats with light rain",
        "en",
        {"style": "lofi", "ambience_names": ["light_rain", "cafe_ambience"]},
    ),
    EvalCase(
        "pure instrumental karaoke track, remove vocals",
        "en",
        {"style": "instrumental", "vocals": "remove"},
    ),
    EvalCase(
        "dry instrumental with heavy bass and no reverb",
        "en",
        {"style": "instrumental", "vocals": "remove", "bass": "more", "reverb_feel": "none"},
    ),
    EvalCase(
        "speed up gym hype mix with more bass",
        "en",
        {"style": "speed_up", "bass": "more", "reverb_feel": "none"},
    ),
    EvalCase(
        "sped up 1.14x with clearer vocals",
        "en",
        {"style": "speed_up", "vocals": "clearer", "explicit_tempo_ratio": 1.14},
    ),
    EvalCase(
        "anime nightcore edit with tight headphone reverb",
        "en",
        {"style": "nightcore", "reverb_feel": "headphone_light"},
    ),
    EvalCase(
        "super fast nightcore at 1.26x with punchy bass",
        "en",
        {"style": "nightcore", "bass": "more", "explicit_tempo_ratio": 1.26},
    ),
    EvalCase(
        "8d surround headphone pan in a smooth room",
        "en",
        {"style": "spatial_8d", "spatial_8d": True, "reverb_feel": "room"},
    ),
    EvalCase(
        "slowed 8d surround with hall reverb and crickets",
        "en",
        {
            "style": "slowed_reverb",
            "spatial_8d": True,
            "reverb_feel": "hall",
            "ambience_names": ["night_crickets"],
        },
    ),
    EvalCase(
        "peaceful ambient meditation with distant thunder and night crickets",
        "en",
        {"style": "ambient_chill", "ambience_names": ["rain_thunder", "night_crickets"]},
    ),
    EvalCase(
        "city traffic ambient chill with less bass",
        "en",
        {"style": "ambient_chill", "bass": "less", "ambience_names": ["city_traffic"]},
    ),
    EvalCase(
        "keep original tempo, just add headphone reverb and clearer vocals",
        "en",
        {
            "style": "custom",
            "vocals": "clearer",
            "reverb_feel": "headphone_light",
            "explicit_tempo_ratio": 1.0,
        },
    ),
    EvalCase(
        "15% slower dreamy vibe with light rain",
        "en",
        {"style": "slowed_reverb", "explicit_tempo_ratio": 0.85, "ambience_names": ["light_rain"]},
    ),
    EvalCase(
        "15% faster party version no reverb",
        "en",
        {"style": "speed_up", "reverb_feel": "none", "explicit_tempo_ratio": 1.15},
    ),
    EvalCase(
        "slowed down 0.50x extreme space unicorn ambience",
        "en",
        {"style": "slowed_reverb", "explicit_tempo_ratio": 0.75, "ambience_empty": True},
    ),
    EvalCase(
        "2.5x hyper speed with ocean whale waterfall forest cafe",
        "en",
        {"explicit_tempo_ratio": 1.35, "max_ambience": 2},
    ),
    EvalCase(
        "just add concert hall echo and softer vocals at original speed",
        "en",
        {
            "style": "custom",
            "vocals": "softer",
            "reverb_feel": "hall",
            "explicit_tempo_ratio": 1.0,
        },
    ),
    # --- 20 Hinglish / Hindi-Romanized eval cases ---
    EvalCase(
        "raat ka drive vibe dheema slowed aur headphone reverb",
        "hinglish",
        {"style": "slowed_reverb", "reverb_feel": "headphone_light"},
    ),
    EvalCase(
        "bohot dheema dreamy hall echo aur awaz kam rakhna",
        "hinglish",
        {"style": "slowed_reverb", "vocals": "softer", "reverb_feel": "hall"},
    ),
    EvalCase(
        "padhai ke liye lofi chill purana vinyl crackle ke saath",
        "hinglish",
        {"style": "lofi", "ambience_names": ["vinyl_crackle"]},
    ),
    EvalCase(
        "baarish aur garaj ke saath study lofi vibe",
        "hinglish",
        {"style": "lofi", "ambience_names": ["rain_thunder"]},
    ),
    EvalCase(
        "sirf music chahiye vocals hatao karaoke jaisa",
        "hinglish",
        {"style": "instrumental", "vocals": "remove"},
    ),
    EvalCase(
        "bina awaz ka clean beat, bhari bass aur no reverb",
        "hinglish",
        {"style": "instrumental", "vocals": "remove", "bass": "more", "reverb_feel": "none"},
    ),
    EvalCase(
        "gym workout ke liye tez speed up heavy bass ke saath",
        "hinglish",
        {"style": "speed_up", "bass": "more"},
    ),
    EvalCase(
        "gaana 1.12x tez karo aur saaf vocals rakho",
        "hinglish",
        {"style": "speed_up", "vocals": "clearer", "explicit_tempo_ratio": 1.12},
    ),
    EvalCase(
        "super tez nightcore anime mix 1.25x speed",
        "hinglish",
        {"style": "nightcore", "explicit_tempo_ratio": 1.25},
    ),
    EvalCase(
        "full fast nightcore bhari bass ke saath",
        "hinglish",
        {"style": "nightcore", "bass": "more"},
    ),
    EvalCase(
        "8d ghoomta hua headphone surround sound feel",
        "hinglish",
        {"style": "spatial_8d", "spatial_8d": True},
    ),
    EvalCase(
        "slowed 8d audio with hall echo aur jhingur ki awaz",
        "hinglish",
        {
            "style": "slowed_reverb",
            "spatial_8d": True,
            "reverb_feel": "hall",
            "ambience_names": ["night_crickets"],
        },
    ),
    EvalCase(
        "shaant sukoon ambient chill raat ke jhingur ke saath",
        "hinglish",
        {"style": "ambient_chill", "ambience_names": ["night_crickets"]},
    ),
    EvalCase(
        "shehar ki traffic aur halka sukoon ambient vibe",
        "hinglish",
        {"style": "ambient_chill", "ambience_names": ["city_traffic"]},
    ),
    EvalCase(
        "speed wahi rakho bas headphone reverb aur saaf awaz",
        "hinglish",
        {
            "style": "custom",
            "vocals": "clearer",
            "reverb_feel": "headphone_light",
            "explicit_tempo_ratio": 1.0,
        },
    ),
    EvalCase(
        "chai cafe background ke saath warm lofi",
        "hinglish",
        {"style": "lofi", "ambience_names": ["cafe_ambience"]},
    ),
    EvalCase(
        "halka baarish ke saath 0.86x slowed vibe",
        "hinglish",
        {
            "style": "slowed_reverb",
            "explicit_tempo_ratio": 0.86,
            "ambience_names": ["light_rain"],
        },
    ),
    EvalCase(
        "mandir cathedral jaisa bada echo aur vocals kam",
        "hinglish",
        {"vocals": "softer", "reverb_feel": "cathedral"},
    ),
    EvalCase(
        "bass kam karo aur bilkul dry bina reverb ke rakhna",
        "hinglish",
        {"bass": "less", "reverb_feel": "none"},
    ),
    EvalCase(
        "night study vibe, light rain plus distant thunder, subtle headphone reverb, softer vocals",
        "hinglish",
        {
            "style": "lofi",
            "vocals": "softer",
            "ambience_names": ["light_rain", "rain_thunder"],
        },
    ),
    # --- 10 v1.1c Studio Styles & Spatial Mode Eval Prompts ---
    EvalCase(
        "party next door, doosre kamre wala muffled feel",
        "hinglish",
        {"style": "another_room"},
    ),
    EvalCase(
        "paani ke andar underwater submerged dreamy vibe",
        "hinglish",
        {"style": "underwater"},
    ),
    EvalCase(
        "purana vintage radio effect telephone tone",
        "hinglish",
        {"style": "old_radio"},
    ),
    EvalCase(
        "raat ko car drive highway pe light rain ke saath",
        "hinglish",
        {"style": "late_night_drive", "ambience_names": ["light_rain"]},
    ),
    EvalCase(
        "dil toot gaya sad heartbreak daycore echo",
        "hinglish",
        {"style": "sad_heartbreak"},
    ),
    EvalCase(
        "gym workout heavy bass for car speakers",
        "en",
        {"style": "gym_bass", "bass": "more"},
    ),
    EvalCase(
        "sirf awaz clear rakho vocal focus acoustic mix",
        "hinglish",
        {"style": "vocal_focus"},
    ),
    EvalCase(
        "gentle 4d calm sway surround in headphones",
        "en",
        {"spatial_mode": "4d"},
    ),
    EvalCase(
        "wide stereo headphone stage with ambient chill",
        "en",
        {"style": "ambient_chill", "spatial_mode": "stereo_wide"},
    ),
    EvalCase(
        "submerged underwater muffled slow vibe",
        "en",
        {"style": "underwater"},
    ),
]

EVAL_PROMPTS_50 = EVAL_PROMPTS_40


def check_eval_case(intent: Intent, expected: dict[str, Any]) -> tuple[bool, list[str]]:
    failures: list[str] = []
    if "style" in expected and intent.style != expected["style"]:
        failures.append(f"style={intent.style!r} != {expected['style']!r}")
    if "vocals" in expected and intent.vocals != expected["vocals"]:
        failures.append(f"vocals={intent.vocals!r} != {expected['vocals']!r}")
    if "bass" in expected and intent.bass != expected["bass"]:
        failures.append(f"bass={intent.bass!r} != {expected['bass']!r}")
    if "reverb_feel" in expected and intent.reverb_feel != expected["reverb_feel"]:
        failures.append(f"reverb_feel={intent.reverb_feel!r} != {expected['reverb_feel']!r}")
    if "spatial_8d" in expected and intent.spatial_8d != expected["spatial_8d"]:
        failures.append(f"spatial_8d={intent.spatial_8d!r} != {expected['spatial_8d']!r}")
    if "spatial_mode" in expected and intent.spatial_mode != expected["spatial_mode"]:
        failures.append(f"spatial_mode={intent.spatial_mode!r} != {expected['spatial_mode']!r}")
    if "explicit_tempo_ratio" in expected:
        exp_t = expected["explicit_tempo_ratio"]
        if intent.explicit_tempo_ratio is None or abs(intent.explicit_tempo_ratio - exp_t) > 0.02:
            failures.append(f"tempo={intent.explicit_tempo_ratio!r} != {exp_t!r}")
    if "ambience_names" in expected:
        got_names = {a.name for a in intent.ambience}
        for req_name in expected["ambience_names"]:
            if req_name not in got_names:
                failures.append(f"missing ambience {req_name!r} in {sorted(got_names)}")
    if expected.get("ambience_empty") and intent.ambience:
        failures.append(f"expected empty ambience, got {intent.ambience}")
    if "max_ambience" in expected and len(intent.ambience) > expected["max_ambience"]:
        failures.append(f"ambience len {len(intent.ambience)} > {expected['max_ambience']}")
    return (len(failures) == 0), failures


def run_eval_suite(
    force_offline: bool = True,
    use_db_rag: bool = False,
) -> dict[str, Any]:
    cfg = get_settings()
    if force_offline:
        cfg = Settings(
            database_url=cfg.database_url,
            groq_api_key="",
            groq_model=cfg.groq_model,
        )

    passed = 0
    schema_valid = 0
    details: list[dict[str, Any]] = []
    embedder = DeterministicHashEmbedder() if not use_db_rag else None

    db = SessionLocal() if use_db_rag else None
    try:
        for idx, case in enumerate(EVAL_PROMPTS_40, start=1):
            res = parse_prompt_to_intent(
                prompt=case.prompt,
                db=db,
                available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
                embedder=embedder,
                settings=cfg,
            )
            Intent.model_validate(res.intent.model_dump(mode="python"))
            schema_valid += 1
            ok, failures = check_eval_case(res.intent, case.expected)
            if ok:
                passed += 1
            details.append(
                {
                    "id": idx,
                    "language": case.language,
                    "prompt": case.prompt,
                    "provider": res.provider,
                    "ok": ok,
                    "failures": failures,
                }
            )
    finally:
        if db is not None:
            db.close()

    total = len(EVAL_PROMPTS_40)
    return {
        "total": total,
        "passed": passed,
        "pass_rate": round(passed / total, 4),
        "schema_valid": schema_valid,
        "details": details,
    }


def main() -> int:
    logging.basicConfig(level=logging.WARNING)
    offline_report = run_eval_suite(force_offline=True, use_db_rag=False)
    print(
        f"Offline Fallback Eval: {offline_report['passed']}/{offline_report['total']} "
        f"({offline_report['pass_rate'] * 100:.1f}%) | "
        f"Schema valid: {offline_report['schema_valid']}/{offline_report['total']}"
    )
    for row in offline_report["details"]:
        if not row["ok"]:
            print(f"  [FAIL #{row['id']} {row['language']}] {row['prompt']} -> {row['failures']}")

    cfg = get_settings()
    if cfg.groq_api_key.strip():
        groq_report = run_eval_suite(force_offline=False, use_db_rag=True)
        print(
            f"Groq + RAG Eval: {groq_report['passed']}/{groq_report['total']} "
            f"({groq_report['pass_rate'] * 100:.1f}%)"
        )
    else:
        print("Groq Eval skipped (GROQ_API_KEY not set in .env).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
