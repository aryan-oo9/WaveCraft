from __future__ import annotations

import json
import sys

import httpx
from sqlalchemy import delete, func, select

import app.main  # noqa: E402
from app.ai.embeddings import DeterministicHashEmbedder  # noqa: E402
from app.ai.eval_prompts import (  # noqa: E402
    AVAILABLE_AMBIENCE_CANONICAL,
    EVAL_PROMPTS_40,
    run_eval_suite,
)
from app.ai.examples_data import SEED_PROMPT_EXAMPLES  # noqa: E402
from app.ai.graph import parse_prompt_to_intent  # noqa: E402
from app.ai.rag import retrieve_similar_examples  # noqa: E402
from app.ai.repair import validate_and_repair_intent  # noqa: E402
from app.ai.seed_examples import seed_prompt_examples  # noqa: E402
from app.audio.adaptive import resolve_remix_plan  # noqa: E402
from app.core.config import Settings  # noqa: E402
from app.db.models import PromptExample  # noqa: E402
from app.db.session import SessionLocal  # noqa: E402
from app.schemas.intent import Intent  # noqa: E402


def test_all_52_seed_examples_validate_against_intent() -> None:
    assert len(SEED_PROMPT_EXAMPLES) == 52
    en_count = sum(1 for ex in SEED_PROMPT_EXAMPLES if ex["language"] == "en")
    hi_count = sum(1 for ex in SEED_PROMPT_EXAMPLES if ex["language"] == "hinglish")
    assert en_count == 26
    assert hi_count == 26
    for ex in SEED_PROMPT_EXAMPLES:
        validated = Intent.model_validate(ex["intent"])
        assert validated.style == ex["intent"]["style"]


def test_seed_prompt_examples_idempotent_and_rag_retrieval() -> None:
    embedder = DeterministicHashEmbedder()
    with SessionLocal() as db:
        backup = [
            {
                "id": r.id,
                "prompt_text": r.prompt_text,
                "intent": r.intent,
                "language": r.language,
                "embedding": list(r.embedding),
                "embedding_model": r.embedding_model,
            }
            for r in db.scalars(select(PromptExample)).all()
        ]
        db.execute(delete(PromptExample))
        db.commit()
        try:
            first = seed_prompt_examples(db, embedder=embedder)
            assert first == {"inserted": 52, "updated": 0, "skipped": 0}

            second = seed_prompt_examples(db, embedder=embedder)
            assert second == {"inserted": 0, "updated": 0, "skipped": 52}

            total_rows = db.scalar(select(func.count()).select_from(PromptExample))
            assert total_rows == 52

            q_vec = embedder.embed_query("padhai ke liye lofi chill vinyl crackle")
            matches = retrieve_similar_examples(db, q_vec, top_k=4)
            assert len(matches) == 4
            assert any(m["intent"]["style"] == "lofi" for m in matches)
            assert matches[0]["similarity"] >= matches[-1]["similarity"]
        finally:
            db.execute(delete(PromptExample))
            for item in backup:
                db.add(PromptExample(**item))
            db.commit()


def test_validate_and_repair_intent_clamps_and_sanitizes() -> None:
    repaired, warnings = validate_and_repair_intent(
        {
            "style": "nonsense_style",
            "intensity": 4.2,
            "vocals": "invalid",
            "bass": "more",
            "reverb_feel": "space_station",
            "ambience": [
                {"name": "unicorn_forest", "level": "loud"},
                {"name": "light_rain", "level": "invalid_level"},
                {"name": "vinyl_crackle", "level": "subtle"},
                {"name": "cafe_ambience", "level": "medium"},
            ],
            "spatial_8d": True,
            "explicit_tempo_ratio": 0.40,
            "extra_junk": 123,
        },
        available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
    )
    assert repaired.style == "slowed_reverb"
    assert repaired.intensity == 1.0
    assert repaired.vocals == "keep"
    assert repaired.bass == "more"
    assert repaired.reverb_feel == "headphone_light"
    assert repaired.explicit_tempo_ratio == 0.75
    assert [a.name for a in repaired.ambience] == ["light_rain", "vinyl_crackle"]
    assert len(warnings) >= 5


def test_langgraph_groq_happy_path_and_repair() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        assert request.url.path.endswith("/chat/completions")
        body = {
            "choices": [
                {
                    "message": {
                        "content": json.dumps(
                            {
                                "style": "lofi",
                                "intensity": 1.8,
                                "vocals": "softer",
                                "bass": "keep",
                                "reverb_feel": "room",
                                "ambience": [
                                    {"name": "light_rain", "level": "medium"},
                                    {"name": "fake_storm", "level": "subtle"},
                                ],
                                "spatial_8d": False,
                                "explicit_tempo_ratio": None,
                            }
                        )
                    }
                }
            ]
        }
        return httpx.Response(200, json=body)

    client = httpx.Client(transport=httpx.MockTransport(handler))
    cfg = Settings(groq_api_key="test-key-123", groq_model="openai/gpt-oss-20b")
    res = parse_prompt_to_intent(
        prompt="night study lofi with light rain",
        db=None,
        available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
        embedder=DeterministicHashEmbedder(),
        groq_client=client,
        settings=cfg,
    )
    assert res.provider == "groq"
    assert res.fallback_reason is None
    assert res.intent.style == "lofi"
    assert res.intent.intensity == 1.0  # repaired from 1.8
    assert [a.name for a in res.intent.ambience] == ["light_rain"]
    assert any("Clamped intensity" in w for w in res.warnings)


def test_langgraph_fallbacks_on_missing_key_timeout_429_and_bad_json() -> None:
    embedder = DeterministicHashEmbedder()

    # 1. Missing API key
    res_no_key = parse_prompt_to_intent(
        "gym speed up heavy bass",
        db=None,
        available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
        embedder=embedder,
        settings=Settings(groq_api_key=""),
    )
    assert res_no_key.provider == "offline_fallback"
    assert res_no_key.fallback_reason == "missing_groq_api_key"
    assert res_no_key.intent.style == "speed_up"
    assert res_no_key.intent.bass == "more"

    # 2. Simulated timeout
    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    res_timeout = parse_prompt_to_intent(
        "sirf music chahiye vocals hatao",
        db=None,
        available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
        embedder=embedder,
        groq_client=httpx.Client(transport=httpx.MockTransport(timeout_handler)),
        settings=Settings(groq_api_key="test-key"),
    )
    assert res_timeout.provider == "offline_fallback"
    assert res_timeout.fallback_reason == "groq_timeout"
    assert res_timeout.intent.style == "instrumental"
    assert res_timeout.intent.vocals == "remove"

    # 3. HTTP 429 rate limit
    res_429 = parse_prompt_to_intent(
        "8d surround headphone pan",
        db=None,
        available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
        embedder=embedder,
        groq_client=httpx.Client(
            transport=httpx.MockTransport(lambda req: httpx.Response(429, json={"error": "rate"}))
        ),
        settings=Settings(groq_api_key="test-key"),
    )
    assert res_429.provider == "offline_fallback"
    assert res_429.fallback_reason == "groq_http_429"
    assert res_429.intent.spatial_8d is True

    # 4. Malformed JSON from LLM
    res_bad_json = parse_prompt_to_intent(
        "slowed and reverb late night",
        db=None,
        available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
        embedder=embedder,
        groq_client=httpx.Client(
            transport=httpx.MockTransport(
                lambda req: httpx.Response(
                    200, json={"choices": [{"message": {"content": "not json at all"}}]}
                )
            )
        ),
        settings=Settings(groq_api_key="test-key"),
    )
    assert res_bad_json.provider == "offline_fallback"
    assert res_bad_json.fallback_reason is not None
    assert res_bad_json.fallback_reason.startswith("groq_parse_error")
    assert res_bad_json.intent.style == "slowed_reverb"


def test_40_prompt_offline_eval_set() -> None:
    assert len(EVAL_PROMPTS_40) == 40
    report = run_eval_suite(force_offline=True, use_db_rag=False)
    assert report["schema_valid"] == 40
    failures = [r for r in report["details"] if not r["ok"]]
    assert report["pass_rate"] >= 0.90, f"Eval failures: {failures}"


def test_identical_prompt_produces_dna_driven_differences_and_no_torch() -> None:
    res = parse_prompt_to_intent(
        "raat ka drive slowed and reverb",
        db=None,
        available_ambience=AVAILABLE_AMBIENCE_CANONICAL,
        embedder=DeterministicHashEmbedder(),
        settings=Settings(groq_api_key=""),
    )
    heavy_bass_dna = {
        "bpm": 115.0,
        "bass_energy_ratio": 0.80,
        "onset_density": 4.6,
        "spectral_centroid_hz": 2600.0,
        "vocal_ratio": 0.35,
    }
    acoustic_ballad_dna = {
        "bpm": 72.0,
        "bass_energy_ratio": 0.46,
        "onset_density": 1.7,
        "spectral_centroid_hz": 1700.0,
        "vocal_ratio": 0.50,
    }
    p_heavy, t_heavy = resolve_remix_plan(res.intent, heavy_bass_dna)
    p_ballad, t_ballad = resolve_remix_plan(res.intent, acoustic_ballad_dna)

    assert p_heavy.reverb.highpass_hz is not None and p_ballad.reverb.highpass_hz is not None
    assert p_heavy.reverb.highpass_hz > p_ballad.reverb.highpass_hz
    assert p_ballad.time_pitch.tempo_ratio > p_heavy.time_pitch.tempo_ratio
    assert t_heavy != t_ballad
    assert app.main.app is not None
    assert "torch" not in sys.modules
    assert "sentence_transformers" not in sys.modules
