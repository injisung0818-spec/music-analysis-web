"""Signal-based stem screening, pitched note decoding and percussion detection."""
from __future__ import annotations

from dataclasses import replace
from pathlib import Path

import librosa
import numpy as np
from scipy import ndimage, signal

from .coreml_midi import predictions
from .midi import MONO, Note

SR = 22050
GATE_HOP = 551
RANGES = {"vocals": (36, 91), "bass": (23, 62), "guitar": (35, 93), "piano": (21, 108), "other": (24, 103)}


def envelope(y):
    return librosa.feature.rms(y=y, frame_length=2 * GATE_HOP, hop_length=GATE_HOP)[0]


def screen(paths: dict[str, Path], errors: dict) -> dict:
    """Compare absolute energy, local dominance and correlated bleed before normalization."""
    levels, previews = {}, {}
    for name, path in paths.items():
        try:
            y, _ = librosa.load(path, sr=SR, mono=True)
            levels[name] = envelope(y)
            previews[name] = y[::64].copy()
        except Exception as exc:
            errors[name] = f"오디오 읽기 실패 · {exc}"
    if not levels:
        return {}
    loudest = np.maximum.reduce(list(levels.values()))
    gates = {}
    for name, level in levels.items():
        floor = np.maximum(0.00025, np.maximum(loudest * .065, loudest.max() * .008))
        # A few isolated, low-level traces over a long recording seldom constitute a part.
        active = np.count_nonzero(level > floor)
        if active < 3 or (active < .005 * len(level) and np.max(level / floor) < 4):
            continue
        x = previews[name]
        if any(np.linalg.norm(other) > 1.5 * np.linalg.norm(x) and
               abs(np.dot(x, other)) > .86 * np.linalg.norm(x) * np.linalg.norm(other)
               for other in previews.values()):
            continue
        gates[name] = level / floor
    return gates


def filter_string_bleed(paths, gates):
    """Return new MIDI gates. Keep the original gates intact on classifier failure."""
    from .other_instruments import bleed_windows

    filtered = gates.copy()
    if "other" not in gates:
        return filtered
    # All gates use the same time-varying floor. Only inspect secondary parts.
    limit = .5 * np.linalg.norm(gates["other"])
    for part in ("drums", "guitar"):
        if part not in gates or np.linalg.norm(gates[part]) >= limit:
            continue
        gate = gates[part]
        reject = np.zeros(len(gate), dtype=bool)
        protect = np.zeros_like(reject)
        for start, end, bleed in bleed_windows(paths[part], part):
            mask = reject if bleed else protect
            mask[round(start * SR / GATE_HOP):round(end * SR / GATE_HOP)] = True
        filtered[part] = np.where(reject & ~protect, 0, gate)
    return filtered


def velocity(strength):
    return int(np.clip(round(116 * float(strength) ** .55), 1, 127))


def drum_hits(y, gate):
    """Independent low, mid and high attack envelopes permit simultaneous hits."""
    hop = 110
    bands = [(36, 32, 135), (38, 290, 1800), (42, 5500, 10000)]
    notes = []
    envelopes = {}
    for pitch, low, high in bands:
        sos = signal.butter(3, [low, high], btype="bandpass", fs=SR, output="sos")
        filtered = signal.sosfilt(sos.astype("float32"), y)
        power = librosa.feature.rms(y=filtered, frame_length=440, hop_length=hop)[0]
        envelopes[pitch] = power / max(.0003, np.percentile(power, 99.5), .25 * power.max())
        # Compare with the preceding 15 ms and a local noise floor.
        flux = np.maximum(0, power - np.pad(power, (3, 0))[:len(power)])
        scale = max(.00015, np.percentile(flux, 99.5), flux.max() * .15)
        floor = ndimage.median_filter(flux, size=31) * 4 + scale * .19
        peaks = signal.find_peaks(np.pad(flux, 1), height=np.pad(floor, 1),
                                  distance=13 if pitch == 42 else 18, prominence=scale * .11)[0] - 1
        for index in peaks:
            start = max(0, (index * hop - 110) / SR)
            if gate[min(len(gate) - 1, round(start * SR / GATE_HOP))] < 1:
                continue
            peak = power[index:index + 7].max()
            if peak < max(.00025, power.max() * .04):
                continue
            # A kick also excites the mid band and a snare may trigger the cymbal band.
            # Require independent energy in the target band for simultaneous hits.
            window = slice(max(0, index - 3), index + 10)
            relative = {key: band[window].max() for key, band in envelopes.items()}
            if pitch == 38 and relative[38] < .5 * relative[36]:
                continue
            if pitch == 42 and relative[42] < max(.27 * relative[36], .55 * relative[38]):
                continue
            decay = np.flatnonzero(power[index + 7:index + 50] < peak * .28)
            duration = (7 + int(decay[0]) if len(decay) else 50) * hop / SR
            end = min(len(y) / SR, start + duration)
            if end - start >= .02:
                drum = 46 if pitch == 42 and duration > .15 else pitch
                notes.append(Note(start, end, drum, velocity(flux[index] / scale)))
    return sorted(notes, key=lambda n: n.start)


def bass_pitch(samples, pitch, attack, confidence):
    """Test fundamental + upper partials against the octave below a proposed bass note."""
    if len(samples) < SR * .06:
        return None
    x = samples[:int(.22 * SR)]
    spectrum = abs(np.fft.rfft(x * np.hanning(len(x)), n=16384))
    fundamental = float(librosa.midi_to_hz(pitch))

    def peak(freq):
        k = round(freq * 16384 / SR)
        width = max(2, round(k * .025))
        return spectrum[k - width:k + width + 1].max()

    base, second, third = [peak(fundamental * n) for n in (1, 2, 3)]
    if pitch >= 35 and peak(fundamental / 2) > .56 * base and peak(fundamental * 1.5) > .18 * base:
        return pitch - 12
    support = (base + .6 * second + .35 * third) / max(1e-8, spectrum.max())
    if support < .35 or (attack < 1.1 and confidence < .45 and support < .85):
        return None
    return pitch


def bends_for(contour, pitch, confidence):
    if confidence < .46 or len(contour) < 9:
        return ()
    center = (pitch - 21) * 3
    region = contour[:, center - 5:center + 6]
    offsets = region.argmax(axis=1) - 5
    strong = region.max(axis=1) > .3
    if strong.mean() < .7 or np.mean(abs(np.diff(offsets)) > 2) > .1:
        return ()
    smooth = ndimage.median_filter(np.where(strong, offsets, 0), size=3)[::2]
    if not np.any(smooth):
        return ()
    return tuple(int(round(delta * 4096 / 3)) for delta in smooth)


def pitched_notes(part, y, gate):
    from basic_pitch.note_creation import output_to_notes_polyphonic

    times, output = predictions(y)
    if len(times) < 8 or output["note"].max() < .3:
        return []
    lo, hi = RANGES[part]
    # Include the leading edge of notes already sounding in the first frame.
    frames = np.pad(output["note"], ((2, 1), (0, 0)))
    onsets = np.pad(output["onset"], ((2, 1), (0, 0)))
    candidates = output_to_notes_polyphonic(
        frames, onsets, onset_thresh=.43 if part == "guitar" else .49, frame_thresh=.29,
        min_note_len=5 if part == "guitar" else 6, infer_onsets=True,
        min_freq=None, max_freq=None, melodia_trick=False, energy_tol=5,
    )
    rms = envelope(y)
    reference = max(np.percentile(rms, 95), rms.max() * .25, .0001)
    scored = []
    for i, j, pitch, confidence in candidates:
        i, j, pitch = max(0, int(i) - 2), min(len(times) - 1, int(j) - 2), int(pitch)
        if not lo <= pitch <= hi or confidence < .31 or j <= i:
            continue
        start, end = float(times[i]), float(times[j])
        left, right = round(start * SR / GATE_HOP), round(end * SR / GATE_HOP)
        if end - start < .06 or np.mean(gate[left:right] >= 1) < .55:
            continue
        power = float(rms[left:min(left + 6, right)].max())
        attack = power / max(.0001, float(rms[max(0, left - 2)]))
        if power < reference * .041:
            continue
        if part == "bass":
            pitch = bass_pitch(y[round(start * SR):round(end * SR)], pitch, attack, confidence)
            if pitch is None:
                continue
        bends = bends_for(output["contour"][i:j], pitch, confidence) if part in MONO else ()
        strength = .6 * min(1, power / reference) + .4 * confidence
        scored.append((Note(start, end, pitch, velocity(strength), bends), confidence))

    if part == "piano":
        # An octave with a much weaker activation at the same attack is often a partial.
        peaks = {}
        for note, confidence in scored:
            key = (round(note.start * 30), note.pitch)
            peaks[key] = max(peaks.get(key, 0), confidence)
        scored = [(note, confidence) for note, confidence in scored
                  if confidence >= .65 * max(
                      peaks.get((round(note.start * 30) + shift, note.pitch + octave), 0)
                      for shift in (-1, 0, 1) for octave in (-12, 12)
                  )]

    # Select one melody/bass voice. Keep simultaneous chord tones and repeated attacks elsewhere.
    result = []
    for note, score in sorted(scored, key=lambda pair: pair[0].start):
        if part in MONO and result and result[-1][0].end > note.start:
            prev, previous_score = result[-1]
            if note.start - prev.start < .06 or note.end <= prev.end:
                if score <= previous_score:
                    continue
                result.pop()
            else:
                result[-1] = (replace(prev, end=note.start, bends=()), previous_score)
        result.append((note, score))
    return [note for note, _ in result]


def analyze_part(part, path, gate):
    if gate is None:
        return []
    y, _ = librosa.load(path, sr=SR, mono=True)
    if part == "drums":
        return drum_hits(y, gate)
    return pitched_notes(part, y, gate)
