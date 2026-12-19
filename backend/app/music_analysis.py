"""Tempo, key, and chord analysis using the mix and available stems."""
from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from time import perf_counter

import soundfile

from .harmonic import harmonic_filter
from .tempo import compare_tempo, rhythm


KEY_NAMES = ["C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B"]
MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]
ANALYSIS_SAMPLE_RATE = 22050
CHROMA_HOP_LENGTH = 1024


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
            "tempo_segments": [], "key_segments": [], "modulation": False,
            "beats": [], "chords": [], "meter": 4, "uncertain": ["bpm", "meter", "key"]}


def _chroma(y, tuning, octaves=6):
    import librosa
    import numpy as np

    sr, hop = ANALYSIS_SAMPLE_RATE, CHROMA_HOP_LENGTH
    try:
        # estimate_tuning returns semitones, CQT uses fractions of a CQT bin.
        chroma = librosa.feature.chroma_cqt(y=y, sr=sr, hop_length=hop, norm=None,
                                            tuning=3 * tuning, bins_per_octave=36, n_octaves=octaves)
    except (ValueError, librosa.util.exceptions.ParameterError):
        chroma = librosa.feature.chroma_stft(y=y, sr=sr, hop_length=hop, norm=None,
                                             tuning=tuning, n_fft=4096)
    peaks = chroma.max(axis=0, keepdims=True)
    return np.where(peaks > max(1e-7, peaks.max() * .008), chroma / np.maximum(peaks, 1e-9), 0)


def prepare_source(audio_wav):
    """Compute source-only features while separation runs, if requested."""
    timings = {}
    started = perf_counter()
    try:
        import librosa
        import numpy as np

        y, sr = librosa.load(audio_wav, sr=ANALYSIS_SAMPLE_RATE, mono=True)
        duration = len(y) / sr
        timings["analysis_decode"] = perf_counter() - started
        if duration < .1 or np.max(np.abs(y)) < .0001:
            return None, timings, "음악 정보를 추정할 신호가 부족합니다."
        started = perf_counter()
        onset = librosa.onset.onset_strength(y=y, sr=sr)
        harmonic = harmonic_filter(librosa, y, os.getenv("MUSIC_RUST_DSP"))
        tuning = float(librosa.estimate_tuning(y=harmonic, sr=sr, n_fft=4096))
        chroma = _chroma(harmonic, tuning)
        timings["chroma"] = perf_counter() - started
        return (duration, onset, tuning, chroma), timings, None
    except Exception as exc:
        return None, timings, f"음악 분석 실패 · {exc}"


def _stem_features(stems, tuning, mix):
    import librosa
    import numpy as np

    def load(name):
        if name in stems:
            y, _ = librosa.load(stems[name], sr=ANALYSIS_SAMPLE_RATE, mono=True)
            if len(y) and np.max(np.abs(y)) > .0001:
                return y
        return None

    def aligned(y, octaves):
        return librosa.util.fix_length(_chroma(y, tuning, octaves), size=mix.shape[1])

    drums = load("drums")
    onset = None if drums is None else librosa.onset.onset_strength(y=drums, sr=ANALYSIS_SAMPLE_RATE)
    del drums
    low = load("bass")
    bass = aligned(low, 3) if low is not None else np.zeros_like(mix)
    del low
    backing = None
    for name in ("piano", "guitar", "other"):
        part = load(name)
        if part is not None:
            if backing is None:
                backing = part
            else:
                backing += librosa.util.fix_length(part, size=len(backing))
    harmony = mix
    if backing is not None:
        accompaniment = aligned(backing, 6)
        harmony = np.where(accompaniment.max(axis=0) > 0, .35 * mix + .65 * accompaniment, mix)
    return onset, harmony, bass


def analyze_music(audio_wav: Path, stems=None, prepared=None) -> tuple[dict, dict, str | None]:
    features, timings, warning = prepared or prepare_source(audio_wav)
    if features is None:
        return unknown_music(soundfile.info(audio_wav).duration), timings, warning
    duration, onset, tuning, chroma = features
    try:
        import librosa
        sr = ANALYSIS_SAMPLE_RATE
        started = perf_counter()
        drums, harmony, bass = _stem_features(stems or {}, tuning, chroma)
        timings["stem_features"] = perf_counter() - started
        started = perf_counter()
        tempo, bpm_score, tempos, beats, accents, tempo_segments = rhythm(onset, drums, sr, duration)
        meter, ambiguous = estimate_meter(accents)
        uncertain = ["meter"] if ambiguous else []
        if bpm_score < .6:
            uncertain.append("bpm")
        timings["bpm"] = perf_counter() - started
        started = perf_counter()
        tonal = .85 * harmony + .15 * bass
        key, mode, key_score, keys, ranked = rank_keys(tonal)
        key_segments, modulation = local_keys(tonal, duration)
        if modulation:
            key_score = min(key_score, .55)
        if key_score < .6:
            uncertain.append("key")
        timings["key"] = perf_counter() - started
        started = perf_counter()
        chords = estimate_chords(harmony, sr, librosa, duration, CHROMA_HOP_LENGTH, beats, bass)
        timings["chords"] = perf_counter() - started
        return {
            "duration": round(duration, 3), "bpm": round(tempo, 2),
            "confidence": {"bpm": bpm_score, "key": key_score},
            "candidates": {"bpm": tempos, "key": keys, "keys": ranked, "tuning": round(tuning, 3)},
            "tempo_segments": tempo_segments, "key_segments": key_segments, "modulation": modulation,
            "meter": meter, "uncertain": uncertain, "key": key, "mode": mode,
            "beats": [{"time": round(t, 3), "index": i + 1} for i, t in enumerate(beats)],
            "chords": chords,
        }, timings, None
    except Exception as exc:
        return unknown_music(duration), timings, f"음악 분석 실패 · {exc}"


def local_keys(chroma, duration):
    import numpy as np

    count = min(int(duration // 8), max(2, round(duration / 16)))
    if count < 2:
        return [], False
    edges = np.linspace(0, chroma.shape[1], count + 1, dtype=int)
    segments = []
    for i, (a, b) in enumerate(zip(edges, edges[1:])):
        key, mode, strength, _ = compare_keys(chroma[:, a:b])
        if key:
            segments.append({"start": round(duration * i / count, 3), "end": round(duration * (i+1) / count, 3),
                             "label": f"{key} {mode}", "confidence": strength})
    distinct = {s["label"] for s in segments if s["confidence"] >= .6}
    return segments, len(distinct) > 1


def compare_keys(chroma):
    return rank_keys(chroma)[:4]


def rank_keys(chroma):
    """Combine Krumhansl-Kessler and Temperley pitch-class correlations."""
    import numpy as np

    profile = np.mean(chroma, axis=1)
    if np.std(profile) < 1e-6:
        return "", "", 0, {}, []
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
    ranked = [{"label": " ".join(labels[i]), "score": round(float(combined[i]), 3),
               "KK": round(float(scores[0][i]), 3), "Temperley": round(float(scores[1][i]), 3)}
              for i in np.argsort(-combined)[:3]]
    return key, mode, round(float(strength), 2), candidates, ranked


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


def _boundaries(chroma, beats, duration, step):
    """Snap nearby beats to harmonic changes and keep off-beat changes."""
    import numpy as np
    from scipy.signal import find_peaks

    n = chroma.shape[1]
    radius = max(1, round(.12 / step))
    prefix = np.cumsum(np.pad(chroma, ((0, 0), (1, 0))), axis=1)
    indices = np.arange(n)
    left = prefix[:, indices] - prefix[:, np.maximum(0, indices - radius)]
    right = prefix[:, np.minimum(n, indices + radius)] - prefix[:, indices]
    product = np.linalg.norm(left, axis=0) * np.linalg.norm(right, axis=0)
    novelty = 1 - np.sum(left * right, axis=0) / np.maximum(product, 1e-9)
    novelty[0] = 0
    peaks, _ = find_peaks(novelty, height=.12, prominence=.065, distance=max(1, round(.15 / step)))
    changes = (peaks - .5) * step
    edges = set(changes.tolist())
    for beat in beats if len(beats) >= 3 else np.arange(1, duration, 1):
        if not np.any(abs(changes - beat) < .11):
            edges.add(beat)
    return [0., *sorted(t for t in edges if .07 < t < duration - .07), duration]


def _decode(scores, lengths):
    """Best path with a small cost per change. Strong short events can win."""
    import numpy as np

    costs = scores * np.clip(lengths[:, None] / .35, .55, 1.5)
    parents = []
    for i in range(1, len(costs)):
        previous = costs[i-1]
        best = np.argmax(previous)
        switch = previous[best] - .035
        parents.append(np.where(previous < switch, best, np.arange(len(previous))))
        costs[i] += np.maximum(previous, switch)
    path = [np.argmax(costs[-1])]
    for choices in reversed(parents):
        path.append(choices[path[-1]])
    return path[::-1]


def estimate_chords(chroma, sr, librosa, duration, hop_length, beat_times=None, bass=None):
    import numpy as np

    if duration <= 0 or not chroma.shape[1]:
        return []
    edges = _boundaries(chroma, beat_times or [], duration, hop_length / sr)
    times = librosa.frames_to_time(np.arange(chroma.shape[1]), sr=sr, hop_length=hop_length)
    cuts = np.searchsorted(times, edges)
    cuts[-1] = len(times)
    labels, vectors, penalties = zip(*chord_templates())
    vectors = np.asarray(vectors)
    penalties = np.asarray(penalties)
    roots = np.repeat(np.arange(12), len(labels) // 12)
    labels = (*labels, "N")
    scores = []
    for a, b in zip(cuts, cuts[1:]):
        a = min(a, len(times)-1)
        window = slice(a, max(a+1, b))
        segment = chroma[:, window].mean(axis=1)
        norm = np.linalg.norm(segment)
        fit = vectors @ (segment / max(norm, 1e-9)) - penalties
        if bass is not None:
            low = bass[:, window].mean(axis=1)
            fit += .12 * (low[roots] - low.max() * fit)
        scores.append(np.r_[fit, .56 if norm > .1 else 1.])
    scores = np.array(scores)
    lengths = np.diff(edges)
    path = _decode(scores, lengths)
    changes = np.r_[0, np.flatnonzero(np.diff(path)) + 1, len(path)]
    chords = []
    for a, b in zip(changes, changes[1:]):
        selected = path[a]
        fit = np.average(scores[a:b], weights=lengths[a:b], axis=0)
        others = [i for i in np.argsort(-fit) if i != selected]
        margin = float(fit[selected] - fit[others[0]])
        confidence = max(0., min(1., float(fit[selected]), margin / .10))
        if labels[selected] == "N":
            confidence = 0.
        confidence = round(confidence, 3)
        chords.append({"start": round(float(edges[a]), 3), "end": round(float(edges[b]), 3),
                       "label": labels[selected], "confidence": confidence,
                       "uncertain": confidence < .7, "margin": round(margin, 3),
                       "candidates": [{"label": labels[i], "score": round(float(fit[i]), 3)}
                                      for i in [selected, *others[:2]]]})
    return chords
