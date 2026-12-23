from __future__ import annotations

import json
import time
from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any, Literal, TypedDict

import httpx
from langgraph.graph import END, StateGraph
from sqlalchemy.orm import Session

from app.ai.embeddings import (
    EmbeddingProvider,
    get_sentence_transformer_embedder,
)
from app.ai.fallback import parse_prompt_offline
from app.ai.rag import retrieve_similar_examples
from app.ai.repair import validate_and_repair_intent
from app.core.config import Settings, get_settings
from app.schemas.intent import Intent

GROQ_CHAT_URL = "https://api.groq.com/openai/v1/chat/completions"


@dataclass(frozen=True)
class PromptParseResult:
    intent: Intent
    provider: Literal["groq", "offline_fallback"]
    fallback_reason: str | None
    rag_examples: list[dict[str, Any]]
    warnings: list[str]
    latency_ms: float


class PromptGraphState(TypedDict, total=False):
    raw_prompt: str
    normalized_prompt: str
    available_ambience: list[str]
    rag_examples: list[dict[str, Any]]
    intent_dict: dict[str, Any]
    provider: str
    fallback_reason: str | None
    groq_failed: bool
    warnings: list[str]


def _extract_json_object(content: str) -> dict[str, Any]:
    text = content.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 3:
            text = "\n".join(lines[1:-1]).strip()
    start = text.find("{")
    end = text.rfind("}")
    if start == -1 or end == -1 or end <= start:
        raise ValueError("No JSON object found in Groq response")
    parsed = json.loads(text[start : end + 1])
    if not isinstance(parsed, dict):
        raise ValueError("Groq JSON payload is not an object")
    return parsed


def _build_groq_messages(
    prompt: str,
    available_ambience: list[str],
    rag_examples: list[dict[str, Any]],
) -> list[dict[str, str]]:
    ambience_str = ", ".join(available_ambience) if available_ambience else "none"
    system_msg = (
        "You translate English or Hinglish music remix requests into a strict JSON Intent.\n"
        "Pick a built-in style when it fits cleanly, OR use style='custom' with the optional "
        "composable dials whenever the user asks for a novel hybrid vibe.\n"
        "Allowed JSON fields ONLY:\n"
        "- style: one of slowed_reverb | lofi | instrumental | speed_up | nightcore | "
        "spatial_8d | ambient_chill | another_room | underwater | old_radio | "
        "late_night_drive | sad_heartbreak | gym_bass | vocal_focus | phonk_drift | "
        "club_dj | custom\n"
        "- intensity: float in [0.0, 1.0]\n"
        "- vocals: keep | softer | clearer | remove\n"
        "- bass: keep | more | less\n"
        "- reverb_feel: none | headphone_light | room | hall | cathedral\n"
        f"- ambience: array (max 2) of {{name, level}} where name MUST be in [{ambience_str}] "
        "and level is subtle | medium | present\n"
        "- spatial_8d: boolean\n"
        "- spatial_mode: null or one of off | stereo_wide | 4d | 8d\n"
        "- explicit_tempo_ratio: null or float in [0.75, 1.35]\n"
        "- muffle: null or one of none | light | medium | deep | radio\n"
        "- delay_feel: null or one of none | slapback | eighth | dotted_eighth | quarter\n"
        "- wobble: null or one of none | subtle | dreamy | heavy\n"
        "- warmth_drive: null or one of none | warm | gritty\n"
        "- stereo_feel: null or one of mono | narrow | normal | wide\n"
        "Return ONLY valid JSON."
    )
    examples_block = ""
    if rag_examples:
        formatted = [
            f"Prompt: {ex['prompt_text']}\nIntent: {json.dumps(ex['intent'])}"
            for ex in rag_examples
        ]
        examples_block = "Reference examples:\n" + "\n\n".join(formatted) + "\n\n"

    user_msg = f"{examples_block}Target prompt: {prompt}"
    return [
        {"role": "system", "content": system_msg},
        {"role": "user", "content": user_msg},
    ]


def parse_prompt_to_intent(
    prompt: str,
    db: Session | None,
    available_ambience: Iterable[str] = (),
    embedder: EmbeddingProvider | None = None,
    groq_client: httpx.Client | None = None,
    settings: Settings | None = None,
) -> PromptParseResult:
    """Parse natural-language EN/Hinglish prompt into validated Intent via LangGraph."""
    cfg = settings or get_settings()
    allowed_ambience = [a.strip() for a in available_ambience if a.strip()]
    t_start = time.perf_counter()

    def normalize_node(state: PromptGraphState) -> PromptGraphState:
        cleaned = " ".join(state["raw_prompt"].strip().split())
        return {
            "normalized_prompt": cleaned,
            "warnings": [],
            "groq_failed": False,
            "fallback_reason": None,
        }

    def retrieve_rag_node(state: PromptGraphState) -> PromptGraphState:
        if db is None or not cfg.groq_api_key.strip():
            return {"rag_examples": []}
        try:
            active_embedder = embedder or get_sentence_transformer_embedder(
                model_name=cfg.embedding_model,
                device=cfg.embedding_device,
            )
            query_vec = active_embedder.embed_query(state["normalized_prompt"])
            matches = retrieve_similar_examples(db, query_vec, top_k=4)
            return {"rag_examples": matches}
        except Exception as exc:
            warnings = list(state.get("warnings", []))
            warnings.append(f"RAG retrieval skipped: {exc}")
            return {"rag_examples": [], "warnings": warnings}

    def groq_parse_node(state: PromptGraphState) -> PromptGraphState:
        if not cfg.groq_api_key.strip():
            return {"groq_failed": True, "fallback_reason": "missing_groq_api_key"}

        messages = _build_groq_messages(
            state["normalized_prompt"],
            state["available_ambience"],
            state.get("rag_examples", []),
        )
        payload = {
            "model": cfg.groq_model,
            "messages": messages,
            "temperature": 0.0,
            "response_format": {"type": "json_object"},
        }
        headers = {
            "Authorization": f"Bearer {cfg.groq_api_key.strip()}",
            "Content-Type": "application/json",
        }

        try:
            if groq_client is not None:
                resp = groq_client.post(
                    GROQ_CHAT_URL,
                    json=payload,
                    headers=headers,
                    timeout=cfg.groq_timeout_sec,
                )
            else:
                with httpx.Client(timeout=cfg.groq_timeout_sec) as client:
                    resp = client.post(GROQ_CHAT_URL, json=payload, headers=headers)

            resp.raise_for_status()
            data = resp.json()
            content = data["choices"][0]["message"]["content"]
            raw_obj = _extract_json_object(content)
            repaired, repair_warnings = validate_and_repair_intent(
                raw_obj, state["available_ambience"]
            )
            warnings = list(state.get("warnings", [])) + repair_warnings
            return {
                "intent_dict": repaired.model_dump(mode="json"),
                "provider": "groq",
                "groq_failed": False,
                "fallback_reason": None,
                "warnings": warnings,
            }
        except httpx.TimeoutException:
            return {"groq_failed": True, "fallback_reason": "groq_timeout"}
        except httpx.HTTPStatusError as exc:
            return {
                "groq_failed": True,
                "fallback_reason": f"groq_http_{exc.response.status_code}",
            }
        except httpx.HTTPError as exc:
            return {"groq_failed": True, "fallback_reason": f"groq_network_error: {exc}"}
        except Exception as exc:
            return {"groq_failed": True, "fallback_reason": f"groq_parse_error: {exc}"}

    def offline_fallback_node(state: PromptGraphState) -> PromptGraphState:
        raw_intent = parse_prompt_offline(
            state["normalized_prompt"], state["available_ambience"]
        )
        repaired, repair_warnings = validate_and_repair_intent(
            raw_intent.model_dump(mode="json"), state["available_ambience"]
        )
        warnings = list(state.get("warnings", [])) + repair_warnings
        return {
            "intent_dict": repaired.model_dump(mode="json"),
            "provider": "offline_fallback",
            "warnings": warnings,
        }

    def route_after_groq(state: PromptGraphState) -> str:
        return "offline_fallback" if state.get("groq_failed") else END

    builder = StateGraph(PromptGraphState)
    builder.add_node("normalize", normalize_node)
    builder.add_node("retrieve_rag", retrieve_rag_node)
    builder.add_node("groq_parse", groq_parse_node)
    builder.add_node("offline_fallback", offline_fallback_node)

    builder.set_entry_point("normalize")
    builder.add_edge("normalize", "retrieve_rag")
    builder.add_edge("retrieve_rag", "groq_parse")
    builder.add_conditional_edges(
        "groq_parse",
        route_after_groq,
        {"offline_fallback": "offline_fallback", END: END},
    )
    builder.add_edge("offline_fallback", END)

    compiled = builder.compile()
    final_state = compiled.invoke(
        {
            "raw_prompt": prompt,
            "available_ambience": allowed_ambience,
        }
    )

    latency_ms = round((time.perf_counter() - t_start) * 1000.0, 2)
    return PromptParseResult(
        intent=Intent.model_validate(final_state["intent_dict"]),
        provider="groq" if final_state.get("provider") == "groq" else "offline_fallback",
        fallback_reason=final_state.get("fallback_reason"),
        rag_examples=final_state.get("rag_examples", []),
        warnings=final_state.get("warnings", []),
        latency_ms=latency_ms,
    )
