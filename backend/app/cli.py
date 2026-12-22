from __future__ import annotations

import argparse
import json
import os
import random
import sys
from pathlib import Path

os.environ.setdefault("PYTHONUTF8", "1")
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")

from app.audio.adaptive import resolve_remix_plan
from app.audio.analysis import analyze_audio_file
from app.audio.render import ENGINE_VERSION, render_audio
from app.schemas.intent import Intent
from app.schemas.remix import (
    RemixPlan,
    ReverbPlan,
    StemGainsPlan,
    ToneLofiPlan,
    VarispeedTimePitchPlan,
)


def build_starter_plan(style: str) -> RemixPlan:
    """Starter RemixPlan presets for the standalone v0.2b CLI."""
    if style == "slowed":
        return RemixPlan(
            time_pitch=VarispeedTimePitchPlan(tempo_ratio=0.88),
            reverb=ReverbPlan(enabled=True, profile="headphone_light"),
            tone_lofi=ToneLofiPlan(lowpass_hz=12000.0, highpass_hz=30.0, bass_boost_db=1.2),
        )
    if style == "lofi":
        return RemixPlan(
            time_pitch=VarispeedTimePitchPlan(tempo_ratio=0.90),
            reverb=ReverbPlan(enabled=True, profile="room", wet_level=0.25, highpass_hz=220.0),
            tone_lofi=ToneLofiPlan(
                lowpass_hz=6800.0,
                highpass_hz=45.0,
                bass_boost_db=2.0,
                bitcrush_bits=12.0,
            ),
        )
    if style == "instrumental":
        return RemixPlan(
            stems=StemGainsPlan(vocals=0.0, drums=1.0, bass=1.0, other=1.0),
            time_pitch=VarispeedTimePitchPlan(tempo_ratio=1.0),
            reverb=ReverbPlan(enabled=True, profile="headphone_light", wet_level=0.15),
        )
    if style == "speed_up":
        return RemixPlan(
            time_pitch=VarispeedTimePitchPlan(tempo_ratio=1.15),
            reverb=ReverbPlan(enabled=False, profile="none"),
            tone_lofi=ToneLofiPlan(highpass_hz=35.0),
        )
    raise ValueError(f"Unknown starter style: {style!r}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="wavecraft", description="WaveCraft Render CLI")
    subparsers = parser.add_subparsers(dest="command", required=True)

    render_cmd = subparsers.add_parser("render", help="Render an audio file with a starter style")
    render_cmd.add_argument("input_path", type=Path, help="Input audio file path")
    render_cmd.add_argument(
        "-o",
        "--output",
        type=Path,
        default=None,
        help="Output FLAC path (defaults to <input>_<style>.flac)",
    )
    render_cmd.add_argument(
        "--style",
        choices=["slowed", "lofi", "instrumental", "speed_up"],
        default="slowed",
        help="Starter remix profile (default: slowed)",
    )
    render_cmd.add_argument(
        "--stems-dir",
        type=Path,
        default=None,
        help=(
            "Directory containing vocals/drums/bass/other FLAC/WAV stems "
            "(required for instrumental)"
        ),
    )
    render_cmd.add_argument(
        "--compare-static",
        action="store_true",
        help="Generate unlabeled blind A.flac / B.flac (static vs song-adaptive) in output dir",
    )

    args = parser.parse_args(argv)
    if args.command != "render":
        return 1

    input_path: Path = args.input_path.resolve()
    if not input_path.is_file():
        print(f"Input file not found: {input_path}", file=sys.stderr)
        return 1

    if args.compare_static:
        out_dir = (
            args.output.resolve()
            if args.output is not None
            else input_path.with_name(f"{input_path.stem}_blind")
        )
        out_dir.mkdir(parents=True, exist_ok=True)
        song_dna, _, _, _ = analyze_audio_file(input_path)
        static_plan = build_starter_plan("slowed")
        adaptive_plan, traces = resolve_remix_plan(
            Intent(style="slowed_reverb", intensity=0.6, reverb_feel="headphone_light"),
            song_dna,
        )
        pair = [
            ("static", static_plan, []),
            ("adaptive", adaptive_plan, traces),
        ]
        random.shuffle(pair)
        key_data: dict[str, dict] = {}
        for label, (kind, plan_obj, trace_list) in zip(("A", "B"), pair, strict=True):
            out_file = out_dir / f"{label}.flac"
            res = render_audio(source_path=input_path, plan=plan_obj, output_path=out_file)
            key_data[label] = {
                "variant": kind,
                "lufs": res.integrated_lufs,
                "true_peak_dbtp": res.true_peak_dbtp,
                "rule_traces": trace_list,
                "plan": plan_obj.model_dump(mode="json"),
            }
        key_path = out_dir / "answer_key.json"
        key_path.write_text(json.dumps(key_data, indent=2), encoding="utf-8")
        print(f"Blind A/B pair generated in {out_dir}")
        print(f"Listen to A.flac and B.flac first, then inspect {key_path.name}.")
        return 0

    output_path: Path = (
        args.output.resolve()
        if args.output is not None
        else input_path.with_name(f"{input_path.stem}_{args.style}.flac")
    )
    plan = build_starter_plan(args.style)
    result = render_audio(
        source_path=input_path,
        plan=plan,
        stems_dir=args.stems_dir.resolve() if args.stems_dir else None,
        output_path=output_path,
    )

    print(
        f"WaveCraft Render v{ENGINE_VERSION} | style={args.style} | "
        f"used_stems={result.used_stems} | pitch={result.pitch_semitones:+.3f} st"
    )
    print(
        f"Output: {output_path} | duration={result.duration_sec:.2f}s | "
        f"LUFS={result.integrated_lufs:.2f} | true_peak={result.true_peak_dbtp:.2f} dBTP"
    )
    print(f"Stage timings (s): {result.stage_timings}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
