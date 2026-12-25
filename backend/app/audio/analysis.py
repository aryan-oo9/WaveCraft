from __future__ import annotations

import math
import subprocess
import tempfile
from collections.abc import Callable
from pathlib import Path
from typing import Any

import librosa
import numpy as np
import pyloudnorm as pyln
import soundfile as sf
import soxr
from scipy import signal

ANALYSIS_VERSION = "1.0"
PITCH_CLASSES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
KRUMHANSL_MAJOR = np.array(
    [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88],
    dtype=np.float64,
)
KRUMHANSL_MINOR = np.array(
    [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17],
    dtype=np.float64,
)


def _clamp(val: float, low: float, high: float) -> float:
    return max(low, min(high, val))


def probe_audio_duration_sec(path: Path) -> float:
    """Return audio duration in seconds via soundfile or ffprobe."""
    try:
        with path.open("rb") as f:
            info = sf.info(f)
        if info.frames > 0 and info.samplerate > 0:
            return float(info.frames / info.samplerate)
    except Exception:
        pass

    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(path),
    ]
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=15,
        check=True,
    )
    duration = float(proc.stdout.strip())
    if not math.isfinite(duration) or duration <= 0:
        raise ValueError(f"Invalid audio duration from ffprobe: {proc.stdout!r}")
    return duration


def load_audio_stereo_float32(path: Path) -> tuple[np.ndarray, int]:
    """Load audio into shape (samples, 2) float32; fall back to ffmpeg 44.1 kHz stereo WAV."""
    try:
        with path.open("rb") as f:
            data, sr = sf.read(f, dtype="float32", always_2d=True)
        if data.size == 0:
            raise ValueError("Empty audio buffer from soundfile")
    except Exception:
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
            tmp_wav = Path(tmp.name)
        try:
            cmd = [
                "ffmpeg",
                "-y",
                "-v",
                "error",
                "-i",
                str(path),
                "-vn",
                "-acodec",
                "pcm_f32le",
                "-ar",
                "44100",
                "-ac",
                "2",
                str(tmp_wav),
            ]
            subprocess.run(cmd, check=True, encoding="utf-8", errors="replace")
            with tmp_wav.open("rb") as f:
                data, sr = sf.read(f, dtype="float32", always_2d=True)
        finally:
            tmp_wav.unlink(missing_ok=True)

    if data.shape[1] == 1:
        data = np.repeat(data, 2, axis=1)
    elif data.shape[1] > 2:
        data = data[:, :2]

    return np.ascontiguousarray(data, dtype=np.float32), int(sr)


def _estimate_key(mono: np.ndarray, sr: int) -> tuple[str, float]:
    try:
        chroma = librosa.feature.chroma_cqt(y=mono, sr=sr)
    except Exception:
        chroma = librosa.feature.chroma_stft(y=mono, sr=sr)

    chroma_mean = np.mean(chroma, axis=1).astype(np.float64)
    if float(np.std(chroma_mean)) < 1e-9:
        return "C major", 0.0

    best_label = "C major"
    best_corr = -1.0
    for idx, pitch in enumerate(PITCH_CLASSES):
        rolled = np.roll(chroma_mean, -idx)
        maj_r = float(np.corrcoef(rolled, KRUMHANSL_MAJOR)[0, 1])
        min_r = float(np.corrcoef(rolled, KRUMHANSL_MINOR)[0, 1])
        if maj_r > best_corr:
            best_corr = maj_r
            best_label = f"{pitch} major"
        if min_r > best_corr:
            best_corr = min_r
            best_label = f"{pitch} minor"

    confidence = _clamp((best_corr + 1.0) / 2.0, 0.0, 1.0) if math.isfinite(best_corr) else 0.0
    return best_label, round(confidence, 3)


def _estimate_bpm(
    mono: np.ndarray, sr: int
) -> tuple[float, float, list[float], float, list[float]]:
    onset_env = librosa.onset.onset_strength(y=mono, sr=sr)
    tempo_arr, beat_frames = librosa.beat.beat_track(onset_envelope=onset_env, sr=sr)
    bpm = float(np.atleast_1d(tempo_arr)[0])
    if not math.isfinite(bpm) or bpm <= 0:
        bpm = 120.0
    beat_times = [round(float(t), 4) for t in librosa.frames_to_time(beat_frames, sr=sr)]

    tempogram = librosa.feature.tempogram(onset_envelope=onset_env, sr=sr)
    tg_mean = np.mean(tempogram, axis=1)
    tg_sum = float(np.sum(tg_mean))
    bpm_confidence = (
        _clamp(float(np.max(tg_mean)) / tg_sum * 12.0, 0.0, 1.0) if tg_sum > 1e-9 else 0.0
    )

    candidates = (
        [round(bpm / 2.0, 2), round(bpm, 2)]
        if bpm >= 100.0
        else [round(bpm, 2), round(bpm * 2.0, 2)]
    )

    onsets = librosa.onset.onset_detect(onset_envelope=onset_env, sr=sr)
    duration_sec = max(len(mono) / sr, 1e-3)
    onset_density = float(len(onsets) / duration_sec)
    return round(bpm, 2), round(bpm_confidence, 3), candidates, round(onset_density, 3), beat_times


def _compute_bass_energy_ratio(mono: np.ndarray, sr: int) -> float:
    nperseg = min(4096, len(mono))
    if nperseg < 16:
        return 0.0
    freqs, psd = signal.welch(mono, fs=sr, nperseg=nperseg)
    total_mask = (freqs >= 20.0) & (freqs <= min(16000.0, sr / 2.0))
    bass_mask = (freqs >= 20.0) & (freqs <= 250.0)
    total_power = float(np.sum(psd[total_mask]))
    if total_power <= 1e-18:
        return 0.0
    bass_power = float(np.sum(psd[bass_mask]))
    return round(_clamp(bass_power / total_power, 0.0, 1.0), 4)


def _compute_dynamic_range_db(mono: np.ndarray, sr: int) -> float:
    frame_len = max(1, int(0.05 * sr))
    hop_len = max(1, frame_len // 2)
    rms = librosa.feature.rms(y=mono, frame_length=frame_len, hop_length=hop_len)[0]
    active = rms[rms > 1e-3]
    if len(active) < 2:
        return 0.0
    rms_db = 20.0 * np.log10(active)
    dr = float(np.percentile(rms_db, 95) - np.percentile(rms_db, 10))
    return round(max(0.0, dr), 2)


def _compute_preview_start_sec(mono: np.ndarray, sr: int, window_sec: float = 30.0) -> float:
    duration_sec = len(mono) / sr
    if duration_sec <= window_sec:
        return 0.0
    sec_blocks = int(duration_sec)
    if sec_blocks <= int(window_sec):
        return 0.0
    trimmed = mono[: sec_blocks * sr].reshape(sec_blocks, sr)
    sec_energy = np.mean(trimmed * trimmed, axis=1)
    win = int(window_sec)
    rolling = np.convolve(sec_energy, np.ones(win, dtype=np.float32), mode="valid")
    return float(int(np.argmax(rolling)))


def extract_waveform_peaks(audio: np.ndarray, num_peaks: int = 600) -> list[float]:
    """Extract normalized peak amplitudes in [0.0, 1.0] for WaveSurfer.js."""
    mono = np.mean(audio, axis=1)
    abs_mono = np.abs(mono)
    max_val = float(np.max(abs_mono)) if abs_mono.size else 0.0
    if max_val <= 1e-9:
        return [0.0] * num_peaks

    if len(abs_mono) < num_peaks:
        indices = np.linspace(0, len(abs_mono) - 1, num_peaks)
        sampled = np.interp(indices, np.arange(len(abs_mono)), abs_mono) / max_val
        return [round(float(v), 4) for v in sampled]

    chunks = np.array_split(abs_mono, num_peaks)
    peaks = [round(float(np.max(c) / max_val), 4) for c in chunks]
    return peaks


def analyze_audio_file(
    path: Path,
    on_progress: Callable[[str, int], None] | None = None,
) -> tuple[dict[str, Any], list[float], int, int]:
    """Compute Song DNA (docs/03) and waveform peaks from an audio file."""
    if on_progress is not None:
        on_progress("Loading audio…", 10)
    audio, sr = load_audio_stereo_float32(path)
    duration_sec = round(float(audio.shape[0] / sr), 3)
    channels = int(audio.shape[1])
    mono = np.mean(audio, axis=1).astype(np.float32)

    if on_progress is not None:
        on_progress("Detecting BPM & key…", 28)
    bpm, bpm_conf, tempo_candidates, onset_density, beat_times = _estimate_bpm(mono, sr)
    musical_key, key_conf = _estimate_key(mono, sr)

    if on_progress is not None:
        on_progress("Measuring loudness & energy…", 52)
    meter = pyln.Meter(sr)
    lufs = float(meter.integrated_loudness(audio))
    if not math.isfinite(lufs):
        lufs = -70.0

    oversampled = soxr.resample(audio, sr, sr * 4, quality="VHQ")
    peak_lin = float(np.max(np.abs(oversampled)))
    true_peak_dbtp = 20.0 * math.log10(max(peak_lin, 1e-12))

    centroid = float(np.mean(librosa.feature.spectral_centroid(y=mono, sr=sr)))
    bass_ratio = _compute_bass_energy_ratio(mono, sr)
    dynamic_range = _compute_dynamic_range_db(mono, sr)
    preview_start = _compute_preview_start_sec(mono, sr)

    if on_progress is not None:
        on_progress("Building waveform peaks…", 72)
    peaks = extract_waveform_peaks(audio, num_peaks=600)

    song_dna: dict[str, Any] = {
        "analysis_version": ANALYSIS_VERSION,
        "bpm": bpm,
        "bpm_confidence": bpm_conf,
        "tempo_candidates": tempo_candidates,
        "musical_key": musical_key,
        "key_confidence": key_conf,
        "duration_sec": duration_sec,
        "sample_rate": sr,
        "channels": channels,
        "integrated_lufs": round(lufs, 2),
        "true_peak_dbtp": round(true_peak_dbtp, 2),
        "dynamic_range_db": dynamic_range,
        "spectral_centroid_hz": round(centroid, 1),
        "bass_energy_ratio": bass_ratio,
        "onset_density": onset_density,
        "vocal_ratio": None,
        "preview_start_sec": preview_start,
        "beat_times": beat_times,
    }
    return song_dna, peaks, sr, channels
