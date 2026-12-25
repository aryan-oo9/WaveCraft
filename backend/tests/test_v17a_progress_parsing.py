from __future__ import annotations

from app.audio.separation import _DemucsTqdmCapture
from app.audio.structure import parse_progress_line


def test_parse_progress_line_valid_clamping_and_noise() -> None:
    assert parse_progress_line("PROGRESS 40 Running All-In-One inference…") == (
        40,
        "Running All-In-One inference…",
    )
    assert parse_progress_line("  PROGRESS 150 Over cap  ") == (100, "Over cap")
    assert parse_progress_line("Loading CUDA kernels...") is None
    assert parse_progress_line("PROGRESS 50   ") is None
    assert parse_progress_line("PROGRESS abc Bad") is None


def test_demucs_tqdm_capture_maps_and_rate_limits() -> None:
    events: list[tuple[str, int]] = []
    cap = _DemucsTqdmCapture(lambda step, pct: events.append((step, pct)))

    cap.write("  0%|          | 0/10 [00:00<?, ?it/s]")
    cap.write("  1%|          | 0/10 [00:00<?, ?it/s]")  # <2% delta -> skipped
    cap.write(" 50%|█████     | 5/10 [00:05<00:05,  1.00it/s]")
    cap.write("100%|██████████| 10/10 [00:10<00:00,  1.00it/s]")

    assert events[0] == ("Separating stems…", 51)
    assert events[-1] == ("Separating stems…", 82)
    assert len(events) == 2
