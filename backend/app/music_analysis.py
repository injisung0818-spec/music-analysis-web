"""Tempo, key, and chord analysis for the original audio."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from time import perf_counter

import soundfile

from .harmonic import harmonic_filter


KEY_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
ANALYSIS_SAMPLE_RATE = 22050
CHROMA_HOP_LENGTH = 2048


def estimate_meter(accents) -> tuple[int, bool]:
    """Choose 3/4 or 4/4 only when a repeated accent pattern stands out."""
    import numpy as np

    if len(accents) < 12 or np.std(accents) < 1e-6:
        return 4, True
    scores = {}
    for meter in (3, 4):
        phases = [np.mean(accents[i::meter]) for i in range(meter)]
        scores[meter] = (max(phases) - np.mean(accents)) / np.std(accents)
    best = max(scores, key=scores.get)
    uncertain = scores[best] < .45 or abs(scores[3] - scores[4]) < .2
    return (4 if uncertain else best), uncertain


def unknown_music(duration):
    return {"duration": round(duration, 3), "bpm": 0, "key": "", "mode": "",
            "confidence": {"bpm": 0, "key": 0}, "candidates": {},
            "beats": [], "chords": [], "meter": 4, "uncertain": ["bpm", "meter", "key"]}


def analyze_music(audio_wav: Path) -> tuple[dict, dict, str | None]:
    timings = {}
    started = perf_counter()
    try:
        import librosa
        import numpy as np

        y, sr = librosa.load(audio_wav, sr=ANALYSIS_SAMPLE_RATE, mono=True)
        duration = float(librosa.get_duration(y=y, sr=sr))
        timings["analysis_decode"] = perf_counter() - started
        started = perf_counter()
        if np.max(np.abs(y)) < .0001 or duration < .1:
            return unknown_music(duration), timings, "음악 정보를 추정할 신호가 부족합니다."
        onset = librosa.onset.onset_strength(y=y, sr=sr)
        _, beat_frames = librosa.beat.beat_track(onset_envelope=onset, sr=sr, units="frames")
        beat_times = librosa.frames_to_time(beat_frames, sr=sr).tolist()
        intervals = np.diff(beat_times)
        tempo_value, bpm_score, tempos = compare_tempo(beat_times, onset, sr)
        accents = np.array([max(onset[max(0, i-2):i+3]) for i in beat_frames])
        meter, ambiguous = estimate_meter(accents)
        uncertain = ["meter"] if ambiguous else []
        # Strong subdivisions can make a half-time estimate equally plausible.
        midpoints = (beat_frames[:-1] + beat_frames[1:]) // 2
        offbeats = [max(onset[max(0, i-2):i+3]) for i in midpoints]
        if len(intervals) and tempo_value < 110 and np.mean(offbeats) > .68 * np.mean(accents):
            bpm_score = min(bpm_score, .45)
        if bpm_score < .6:
            uncertain.append("bpm")
        timings["bpm"] = perf_counter() - started
        started = perf_counter()
        try:
            harmonic = harmonic_filter(librosa, y, os.getenv("MUSIC_RUST_DSP"))
            chroma = librosa.feature.chroma_cqt(
                y=harmonic,
                sr=sr,
                hop_length=CHROMA_HOP_LENGTH,
                bins_per_octave=36,
            )
        except Exception:
            chroma = librosa.feature.chroma_stft(y=y, sr=sr, hop_length=CHROMA_HOP_LENGTH, n_fft=4096)
        chroma = normalize_chroma(chroma)
        timings["chroma"] = perf_counter() - started
        started = perf_counter()
        key, mode, key_score, keys = compare_keys(chroma)
        if key_score < .6:
            uncertain.append("key")
        timings["key"] = perf_counter() - started
        started = perf_counter()
        chords = estimate_chords(chroma, sr, librosa, duration, CHROMA_HOP_LENGTH, beat_times)
        timings["chords"] = perf_counter() - started
        return {
            "duration": round(duration, 3),
            "bpm": round(float(tempo_value), 2),
            "confidence": {"bpm": bpm_score, "key": key_score},
            "candidates": {"bpm": tempos, "key": keys},
            "meter": meter, "uncertain": uncertain,
            "key": key,
            "mode": mode,
            "beats": [{"time": round(float(t), 3), "index": i + 1} for i, t in enumerate(beat_times)],
            "chords": chords,
        }, timings, None
    except Exception as exc:
        return unknown_music(soundfile.info(audio_wav).duration), timings, f"음악 분석 실패 · {exc}"


def compare_tempo(times, onset, sr):
    """Reject isolated missed beats without changing the detected beat grid."""
    import librosa
    import numpy as np

    intervals = np.diff(times)
    if len(intervals) < 2:
        return 0, 0, {}
    mean = 60 / np.mean(intervals)
    # Average regular intervals to smooth frame rounding and reject missed beats.
    median = np.median(intervals)
    regular = np.abs(intervals / median - 1) < .2
    # Fit a straight beat grid to regular intervals to reduce endpoint jitter.
    grid = np.cumsum(np.r_[0., intervals[regular]])
    stable = 60 / np.polyfit(np.arange(len(grid)), grid, 1)[0] if len(grid) > 2 else mean
    corr = librosa.autocorrelate(onset - np.mean(onset), max_size=int(sr * 1.5 / 512) + 1)
    first = int(sr * 60 / (512 * 240)) + 1
    pulse = 0
    if len(corr) > first and corr[0] > 0:
        lag = first + int(np.argmax(corr[first:]))
        if corr[lag] > 0:
            pulse = 60 * sr / (512 * lag)
    agreement = abs(pulse / stable - 1) < .05
    # A pulse at half/double time supports the period but not its metrical level.
    related = any(abs(pulse / stable / ratio - 1) < .05 for ratio in (.5, 1, 2))
    selected = stable if regular.mean() >= .8 and related else mean
    score = min(1, len(intervals) / 16) * regular.mean() * (1 if agreement else .55)
    values = {"beat_mean": mean, "grid_fit": stable, "onset": pulse}
    return float(selected), round(float(score), 2), {k: round(float(v), 2) for k, v in values.items()}


def compare_keys(chroma):
    """Combine Krumhansl-Kessler and Temperley pitch-class correlations."""
    import numpy as np

    profile = np.mean(chroma, axis=1)
    if np.std(profile) < 1e-6:
        return "", "", 0, {}
    profiles = {
        "KK": (MAJOR_PROFILE, MINOR_PROFILE),
        "Temperley": ([5, 2, 3.5, 2, 4.5, 4, 2, 4.5, 2, 3.5, 1.5, 4],
                      [5, 2, 3.5, 4.5, 2, 4, 2, 4.5, 3.5, 2, 1.5, 4]),
    }
    labels = [(key, mode) for key in KEY_NAMES for mode in ("major", "minor")]
    scores = []
    candidates = {}
    for name, pair in profiles.items():
        templates = [np.roll(row, shift) for shift in range(12) for row in pair]
        correlations = np.corrcoef([profile, *templates])[0, 1:]
        scores.append(correlations)
        candidates[name] = " ".join(labels[np.argmax(correlations)])
    combined = np.mean(scores, axis=0)
    best, second = np.argsort(-combined)[:2]
    margin = combined[best] - combined[second]
    strength = min(max(0, combined[best]), margin / .15, 1)
    if len(set(candidates.values())) > 1:
        strength = min(strength, .5)
    key, mode = labels[best]
    return key, mode, round(float(strength), 2), candidates


def normalize_chroma(chroma):
    import numpy as np

    chroma = np.asarray(chroma, dtype=float)
    column_max = np.max(chroma, axis=0, keepdims=True)
    return chroma / np.maximum(column_max, 1e-9)


def estimate_chords(chroma, sr: int, librosa, duration: float, hop_length: int, beat_times: list[float] | None = None) -> list[dict]:
    import numpy as np

    frames = chroma.shape[1]
    if frames == 0:
        return []
    times = librosa.frames_to_time(np.arange(frames), sr=sr, hop_length=hop_length)
    boundaries = chord_boundaries(duration, beat_times)
    chords = []
    for start_time, end_time in zip(boundaries, boundaries[1:]):
        start = int(np.searchsorted(times, start_time, side="left"))
        end = int(np.searchsorted(times, end_time, side="right"))
        start = min(start, frames - 1)
        segment = np.mean(chroma[:, start:max(start + 1, end)], axis=1)
        label, confidence = estimate_chord_label(segment)
        chords.append(
            {
                "start": round(min(float(duration), start_time), 3),
                "end": round(max(start_time, end_time), 3),
                "label": label,
                "confidence": round(confidence, 3),
            }
        )
    return normalize_chords(merge_adjacent_chords(smooth_chords(chords)), duration)


def chord_boundaries(duration: float, beat_times: list[float] | None) -> list[float]:
    if duration <= 0:
        return [0.0]
    beats = sorted({round(float(t), 3) for t in beat_times or [] if 0 < float(t) < duration})
    if len(beats) >= 4:
        return [0.0, *beats, round(duration, 3)]

    step = 1.0
    boundaries = [0.0]
    current = step
    while current < duration:
        boundaries.append(round(current, 3))
        current += step
    boundaries.append(round(duration, 3))
    return boundaries


@lru_cache(maxsize=1)
def chord_templates() -> list[tuple[str, object, float]]:
    import numpy as np

    templates = {
        "": [1, 0, 0, 0, 0.82, 0, 0, 0.9, 0, 0, 0, 0],
        "m": [1, 0, 0, 0.82, 0, 0, 0, 0.9, 0, 0, 0, 0],
        "7": [1, 0, 0, 0, 0.78, 0, 0, 0.84, 0, 0, 0.62, 0],
        "m7": [1, 0, 0, 0.78, 0, 0, 0, 0.84, 0, 0, 0.62, 0],
        "maj7": [1, 0, 0, 0, 0.78, 0, 0, 0.84, 0, 0, 0, 0.62],
        "sus4": [1, 0, 0, 0, 0, 0.72, 0, 0.84, 0, 0, 0, 0],
        "dim": [1, 0, 0, 0.76, 0, 0, 0.72, 0, 0, 0, 0, 0],
    }
    result = []
    extension_penalty = {"7": 0.07, "m7": 0.07, "maj7": 0.07, "sus4": 0.035, "dim": 0.035}
    for i, name in enumerate(KEY_NAMES):
        for suffix, template in templates.items():
            template_vector = np.roll(np.array(template, dtype=float), i)
            template_vector = template_vector / np.linalg.norm(template_vector)
            label = f"{name}{suffix}"
            result.append((label, template_vector, extension_penalty.get(suffix, 0.0)))
    return result


def estimate_chord_label(chroma_vector) -> tuple[str, float]:
    import numpy as np

    vector = np.asarray(chroma_vector, dtype=float)
    norm = np.linalg.norm(vector)
    if norm <= 1e-9:
        return "N", 0.0
    vector = vector / norm
    best = (-1.0, "N")
    for label, template, penalty in chord_templates():
        score = float(np.dot(vector, template)) - penalty
        best = max(best, (score, label), key=lambda item: item[0])
    confidence = min(1.0, max(0.0, best[0]))
    if confidence < 0.5:
        return "N", confidence
    return best[1], confidence


def smooth_chords(chords: list[dict]) -> list[dict]:
    if len(chords) < 3:
        return chords
    smoothed = [dict(chord) for chord in chords]
    for index in range(1, len(chords) - 1):
        previous_label = smoothed[index - 1]["label"]
        next_label = chords[index + 1]["label"]
        current = smoothed[index]
        duration = float(current["end"]) - float(current["start"])
        if previous_label == next_label and current["label"] != previous_label and (duration < 0.9 or current["confidence"] < 0.62):
            current["label"] = previous_label
            current["confidence"] = round((current["confidence"] + smoothed[index - 1]["confidence"]) / 2, 3)
    return smoothed


def merge_adjacent_chords(chords: list[dict]) -> list[dict]:
    merged: list[dict] = []
    for chord in chords:
        if merged and merged[-1]["label"] == chord["label"]:
            merged[-1]["end"] = chord["end"]
            merged[-1]["confidence"] = round((merged[-1]["confidence"] + chord["confidence"]) / 2, 3)
        else:
            merged.append(chord)
    return merged


def normalize_chords(chords: list[dict], duration: float) -> list[dict]:
    if duration <= 0:
        return chords
    if not chords:
        return [{"start": 0.0, "end": round(duration, 3), "label": "N", "confidence": 0.0}]

    normalized: list[dict] = []
    previous_end = 0.0
    for chord in chords:
        start = max(0.0, min(float(chord["start"]), duration))
        end = max(start, min(float(chord["end"]), duration))
        if normalized and start > previous_end:
            normalized[-1]["end"] = round(start, 3)
        normalized.append({**chord, "start": round(start, 3), "end": round(end, 3)})
        previous_end = end

    normalized[0]["start"] = 0.0
    normalized[-1]["end"] = round(duration, 3)
    return normalized
