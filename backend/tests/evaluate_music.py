"""Deterministic local evaluation. Use PYTHONPATH to select the analyzer revision."""
import argparse
from inspect import signature
import json
from pathlib import Path
from tempfile import TemporaryDirectory

import numpy as np
import soundfile as sf

from app.music_analysis import analyze_music, KEY_NAMES

SR = 22050
TEMPOS = (60, 72, 83, 95, 108, 116, 124, 137, 149, 163, 181, 204)


def render(directory, index, bpm):
    """24 beats with a short passing chord, a syncopation and a missed hit."""
    tonic = (index * 5) % 12
    minor = index % 2
    third = 3 if minor else 4
    beat = 60 / bpm
    n = round(24 * beat * SR)
    tracks = {s: np.zeros(n) for s in ("drums", "bass", "piano", "other", "vocals", "guitar")}
    rng = np.random.default_rng(index)
    for i in range(24):
        if i == 11:
            continue
        p = round(i * beat * SR)
        tracks["drums"][p:p+900] = (.28 if i % 4 == 0 else .16) * rng.normal(size=900) * np.exp(-np.arange(900)/190)
    reference = []
    sections = [(0, 0, minor), (3, 7, 0), (3.75, 0, minor), (7.5, 5, minor),
                (12, 7, 0), (16, third if minor else 9, 1-minor), (20, 0, minor)]
    for (a, step, m), b in zip(sections, [s[0] for s in sections[1:]] + [24]):
        root = (tonic + step) % 12
        reference.append((a * beat, b * beat, KEY_NAMES[root] + ("m" if m else "")))
        start, end = round(a * beat * SR), round(b * beat * SR)
        t = np.arange(end-start) / SR
        window = np.minimum(1, 100 * np.minimum(t, t[-1] - t))
        detune = (-.32, 0, .28)[index % 3]

        def tone(note):
            angle = 2 * np.pi * 440 * 2 ** ((note + detune - 69) / 12) * t
            return window * (np.sin(angle) + .22 * np.sin(2 * angle))

        tracks["bass"][start:end] = .13 * tone(36 + root)
        for offset in (0, 3 if m else 4, 7):
            tracks["piano"][start:end] += .105 * tone(60 + root + offset)
        # Sustained vocal over the harmony, sometimes emphasizing the relative key.
        tracks["vocals"][start:end] = .12 * tone(60 + tonic + (third if minor else 9))
    paths = {name: directory / f"{name}.wav" for name in tracks}
    for name, path in paths.items():
        sf.write(path, tracks[name], SR, subtype="FLOAT")
    mix = directory / "mix.wav"
    sf.write(mix, sum(tracks.values()), SR, subtype="FLOAT")
    return mix, paths, KEY_NAMES[tonic] + (" minor" if minor else " major"), reference


def measure(result, bpm, key, reference):
    ratio = result["bpm"] / bpm
    matched = sum(max(0, min(end, c["end"]) - max(start, c["start"]))
                  for start, end, label in reference for c in result["chords"] if c["label"] == label)
    # Match chronological changes one-to-one within 100 ms.
    changes = iter(c["start"] for c in result["chords"][1:])
    predicted = next(changes, float("inf"))
    hits = 0
    for start, _, _ in reference[1:]:
        while predicted < start - .1:
            predicted = next(changes, float("inf"))
        if predicted <= start + .1:
            hits += 1
            predicted = next(changes, float("inf"))
    return (abs(result["bpm"] - bpm), abs(ratio / .5 - 1) <= .04, abs(ratio / 2 - 1) <= .04,
            result["key"] + " " + result["mode"] == key, hits,
            max(0, len(result["chords"]) - 1) + len(reference) - 1, matched, reference[-1][1])


def evaluate(mix_only=False):
    rows = []
    with TemporaryDirectory() as tmp:
        for i, bpm in enumerate(TEMPOS):
            mix, paths, key, reference = render(Path(tmp), i, bpm)
            kwargs = {"stems": paths} if not mix_only and "stems" in signature(analyze_music).parameters else {}
            result, _, warning = analyze_music(mix, **kwargs)
            if warning:
                raise RuntimeError(warning)
            rows.append(measure(result, bpm, key, reference))
            print(bpm, key, "=>", result["bpm"], result["key"], result["mode"],
                  result["confidence"], round(rows[-1][-2] / rows[-1][-1], 4), flush=True)
    error, half, double, keys, hits, boundaries, matched, total = np.mean(rows, axis=0)
    print(json.dumps(dict(n=len(rows), mae=error, half=half, double=double, keys=keys,
                          chords=matched/total, boundary_f1=2*hits/boundaries)))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--mix-only", action="store_true")
    evaluate(parser.parse_args().mix_only)
