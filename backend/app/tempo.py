"""Local pulse evidence on librosa's 512-sample onset grid."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

HOP = 512


@dataclass
class Pulse:
    mean: float
    fit: float
    regular: float
    period: float
    support: Callable[[float], float]
    count: int

    @property
    def weight(self):
        return min(1, self.count / 12) * (.25 + .75 * self.regular)


def _grid(times):
    import numpy as np

    intervals = np.diff(times)
    if len(intervals) < 2 or np.any(intervals <= 0):
        return None
    regular = np.abs(intervals / np.median(intervals) - 1) < .2
    grid = np.cumsum(np.r_[0., intervals[regular]])
    mean = 60 / np.mean(intervals)
    fit = 60 / np.polyfit(np.arange(len(grid)), grid, 1)[0] if len(grid) > 2 else mean
    return mean, fit, regular.mean()


def _evidence(onset, fps):
    import librosa
    import numpy as np
    from scipy.signal import find_peaks

    corr = librosa.autocorrelate(onset - np.mean(onset), max_size=int(1.5 * fps) + 2)
    corr = np.maximum(corr / max(corr[0], 1e-12), 0)
    # A fractional period distributes its peak between neighboring frames.
    support = np.convolve(corr, [1., 1., 1.], mode="same")
    first = round(fps / 4)
    pulse = 0.
    if len(corr) > first and corr[first:].max() > 0:
        lag = first + np.argmax(corr[first:])
        window = np.arange(lag - 1, min(lag + 2, len(corr)))
        pulse = 60 * fps / np.average(window, weights=corr[window])
    peaks, _ = find_peaks(onset, distance=int(.16 * fps), prominence=.18 * np.max(onset))
    gaps = np.diff(peaks)

    def measure(bpm):
        lag = 60 * fps / bpm
        offset = round(lag)
        periodic = min(1., support[offset]) if offset < len(support) else 0.
        hits = np.mean(abs(gaps - lag) <= max(1.5, lag * .07)) if len(gaps) else 0.
        return .5 * periodic + .5 * hits

    return pulse, measure


def _close(a, b):
    return abs(a / b - 1) < .05


def compare_tempo(times, onset, sr, drum_times=(), drums=None):
    """Keep legacy diagnostic fields and rank distinct metrical levels."""
    sources = {}
    for name, beats, envelope in (("mix", times, onset), ("drums", drum_times, drums)):
        grid = _grid(beats)
        if grid and envelope is not None and len(envelope):
            pulse, measure = _evidence(envelope, sr / HOP)
            sources[name] = Pulse(*grid, pulse, measure, len(beats) - 1)
    if not sources:
        return 0, 0, {}

    mix = sources.get("mix")
    drum = sources.get("drums")
    split = (mix and drum and mix.regular >= .8 and mix.count >= 12
             and any(_close(mix.fit, drum.fit * r) for r in (.5, 2)))

    # A drum pattern with only every other hit is also consistent with the
    # full-mix pulse. Avoid counting the drum bonus in that comparison.
    weights = {name: s.weight * (1.5 if name == "drums" and not split else 1.)
               for name, s in sources.items()}
    primary = max(weights, key=weights.get)
    mix_prior = .2 if split else 0.

    def score(bpm):
        value = 0.
        for name, s in sources.items():
            grid = .16 * s.regular * _close(s.fit, bpm) + .08 * _close(s.mean, bpm)
            value += weights[name] * (.76 * s.support(bpm) + grid)
        # When the isolated drums suggest a different metrical level, preserve
        # a consistent full-mix grid unless the alternative has a clear lead.
        prior = mix_prior if split and _close(mix.fit, bpm) else 0.
        return (value / sum(weights.values()) + prior) / (1 + mix_prior)

    # Prefer regression precision for nearby candidates. Direct onset intervals
    # help distinguish a pulse from its strong autocorrelation multiples.
    options = []
    for name in sorted(weights, key=weights.get, reverse=True):
        s = sources[name]
        for value in (s.fit, s.mean, s.period):
            for ratio in (1, .5, 2):
                bpm = value * ratio
                if 39 <= bpm <= 245 and not any(_close(bpm, b) for b in options):
                    options.append(bpm)
    if not options:
        return 0, 0, {}
    ranked = sorted(((score(b), b) for b in options), key=lambda item: -item[0])
    best, bpm = ranked[0]
    if split and _close(mix.fit, bpm):
        primary = "mix"
        bpm = mix.fit
        ranked[0] = (best, bpm)
    elif drum and _close(drum.fit, bpm) and (not mix or not _close(mix.fit, bpm)):
        primary = "drums"
    selected = sources[primary]
    margin = best - max((s for s, b in ranked if not _close(b, bpm)), default=0)
    ambiguous = any(any(_close(b, bpm * r) for r in (.5, 2)) and best - s < .18
                    for s, b in ranked[1:])
    ambiguous |= any(_close(s.fit, bpm * r) for s in sources.values() for r in (.5, 2))
    ambiguous |= any(_close(s.period, bpm * r) for s in sources.values() for r in (.5, 2))
    disagreement = any(not _close(s.fit, bpm) for s in sources.values())
    confidence = min(1, selected.count / 16) * selected.regular * min(1, best * 1.4, margin / .22)
    if ambiguous or disagreement or not _close(selected.period, bpm):
        confidence = min(confidence, .55)
    diagnostics = {"beat_mean": round(float(selected.mean), 2), "grid_fit": round(float(selected.fit), 2),
                   "onset": round(float(selected.period), 2), "ambiguous": bool(ambiguous),
                   "sources": {name: round(float(s.period), 2) for name, s in sources.items()},
                   "ranked": [{"bpm": round(float(b), 2), "score": round(float(s), 3)}
                              for s, b in ranked[:4]], "primary": primary}
    return float(bpm), round(float(confidence), 2), diagnostics


def rhythm(onset, drums, sr, duration):
    import librosa
    import numpy as np

    def track(envelope, bpm=None):
        if envelope is None or len(envelope) < 4 or np.max(envelope) <= 0:
            return np.array([], dtype=int)
        return librosa.beat.beat_track(onset_envelope=envelope, sr=sr, bpm=bpm)[1]

    def analyze(mix, drum):
        grids = {"mix": track(mix), "drums": track(drum)}
        bpm, score, candidates = compare_tempo(grids["mix"] * HOP / sr, mix, sr,
                                                grids["drums"] * HOP / sr, drum)
        primary = candidates.get("primary", "mix")
        frames = grids[primary]
        source = drum if primary == "drums" else mix
        if bpm and not _close(candidates["grid_fit"], bpm):
            frames = track(source, bpm)
        return bpm, score, candidates, frames, source

    bpm, score, candidates, frames, source = analyze(onset, drums)
    segments = []
    # Re-track locally so the global tempo prior cannot mask a change.
    count = min(int(duration // 6), max(2, round(duration / 12)))
    if count >= 2:
        edges = np.linspace(0, len(onset), count + 1, dtype=int)
        for a, b in zip(edges, edges[1:]):
            local, strength, *_ = analyze(onset[a:b], None if drums is None else drums[a:b])
            if local and strength >= .25:
                segments.append({"start": round(float(a * HOP / sr), 3),
                                 "end": round(min(duration, float(b * HOP / sr)), 3),
                                 "bpm": round(local, 2), "confidence": strength})
    rates = [s["bpm"] for s in segments]
    if not rates or max(rates) < min(rates) * 1.1:
        segments = []
    else:
        score = min(score, .55)
    accents = [max(source[max(0, i-2):i+3]) for i in frames]
    return bpm, score, candidates, (frames * HOP / sr).tolist(), accents, segments
