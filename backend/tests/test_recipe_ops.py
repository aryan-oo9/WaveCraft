from __future__ import annotations

import pytest
from pydantic import ValidationError

from app.ai.chat_service import apply_plan_to_params, neutral_params
from app.ai.recipe_ops import (
    PARAMS,
    ModeOp,
    Op,
    Plan,
    apply_mode_ops,
    apply_ops,
    has_number,
    resolve,
)


def test_clamping_at_lo_and_hi() -> None:
    params = {"tempo_ratio": 1.32, "bass_boost_db": -11.5}
    new_params, diff = apply_ops(
        params,
        [
            Op(target="tempo_ratio", action="increase", amount="strong"),
            Op(target="bass_boost_db", action="decrease", amount="medium"),
        ],
    )
    assert new_params["tempo_ratio"] == PARAMS["tempo_ratio"].hi  # 1.35
    assert new_params["bass_boost_db"] == PARAMS["bass_boost_db"].lo  # -12.0
    assert diff == [
        {"target": "tempo_ratio", "action": "increase", "from": 1.32, "to": 1.35},
        {"target": "bass_boost_db", "action": "decrease", "from": -11.5, "to": -12.0},
    ]


def test_slight_medium_strong_steps() -> None:
    base = {"reverb_wet": 0.20}
    slight_p, _ = apply_ops(base, [Op(target="reverb_wet", action="increase", amount="slight")])
    med_p, _ = apply_ops(base, [Op(target="reverb_wet", action="increase", amount="medium")])
    strong_p, _ = apply_ops(base, [Op(target="reverb_wet", action="increase", amount="strong")])
    assert slight_p["reverb_wet"] == 0.26
    assert med_p["reverb_wet"] == 0.32
    assert strong_p["reverb_wet"] == 0.42


def test_echo_alias_resolution() -> None:
    # Increase with no delay or reverb -> delay_mix
    assert resolve(Op(target="echo", action="increase"), {}) == "delay_mix"
    # Increase with active reverb_wet and no delay -> reverb_wet
    assert resolve(Op(target="echo", action="increase"), {"reverb_wet": 0.25}) == "reverb_wet"
    # Active delay_mix wins over reverb_wet
    assert (
        resolve(Op(target="echo", action="decrease"), {"delay_mix": 0.18, "reverb_wet": 0.30})
        == "delay_mix"
    )
    # Remove with active reverb_wet only -> reverb_wet
    assert resolve(Op(target="echo", action="remove"), {"reverb_wet": 0.30}) == "reverb_wet"


def test_remove_resets_to_neutral_and_set_ignores_none() -> None:
    params = {"bass_boost_db": 5.0, "tempo_ratio": 0.85}
    new_params, diff = apply_ops(
        params,
        [
            Op(target="bass_boost_db", action="remove"),
            Op(target="tempo_ratio", action="set", value=None),
            Op(target="tempo_ratio", action="set", value=0.90),
        ],
    )
    assert new_params["bass_boost_db"] == 0.0
    assert new_params["tempo_ratio"] == 0.90
    assert diff == [
        {"target": "bass_boost_db", "action": "remove", "from": 5.0, "to": 0.0},
        {"target": "tempo_ratio", "action": "set", "from": 0.85, "to": 0.9},
    ]


def test_pydantic_extra_forbid_and_has_number() -> None:
    with pytest.raises(ValidationError):
        Op(target="reverb_wet", action="increase", extra_field=123)  # type: ignore[call-arg]
    with pytest.raises(ValidationError):
        Plan(intent="tweak", ops=[], unknown="nope")  # type: ignore[call-arg]

    assert has_number("set tempo to 0.85x")
    assert has_number("drop bass -3 dB")
    assert not has_number("make it warmer and slower")


def test_mode_ops_spatial_time_bitcrush_and_coupling() -> None:
    base = neutral_params()
    after_modes, m_diff = apply_mode_ops(
        base,
        [
            ModeOp(target="spatial_mode", value="4d"),
            ModeOp(target="time_mode", value="stretch"),
            ModeOp(target="reverb_profile", value="hall"),
            ModeOp(target="filter_sweep", value="on"),
        ],
    )
    assert after_modes["spatial_mode"] == "4d"
    assert after_modes["time_mode"] == "stretch"
    assert after_modes["reverb_profile"] == "hall"
    assert float(after_modes["reverb_wet"]) > 0.0
    assert float(after_modes["filter_sweep_intro_sec"]) == 6.0
    assert any(d["target"] == "spatial_mode" and d["to"] == "4d" for d in m_diff)

    plan = Plan(
        intent="tweak",
        ops=[
            Op(target="tempo_ratio", action="decrease", amount="slight"),
            Op(target="bitcrush_bits", action="decrease", amount="slight"),
        ],
        modes=[
            ModeOp(target="spatial_mode", value="8d"),
            ModeOp(target="time_mode", value="varispeed"),
        ],
    )
    final, diff, _, _ = apply_plan_to_params(
        plan=plan,
        user_message="8d headphone swirl lagao, bitcrush halka",
        active_params=after_modes,
        presets_by_id={},
        song_dna=None,
    )
    assert final["spatial_mode"] == "8d"
    assert final["time_mode"] == "varispeed"
    assert float(final["bitcrush_bits"]) == 20.0
    assert any(d["param"] == "spatial_mode" and d["after"] == "8d" for d in diff)
    assert any(d["param"] == "bitcrush_bits" and d["after"] == 20.0 for d in diff)
