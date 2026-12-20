"""Offline two-source study. No downloads, model training service or persistent audio writes."""
import argparse
import hashlib
import json
import time
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import istft, stft

RATE = 44100
FFT = 4096
HOP = 1024
WINDOW = dict(nperseg=FFT, noverlap=FFT - HOP)


def spectrum(audio):
    # Use a common gain for both channels to preserve inter-channel phase.
    return stft(audio.T, **WINDOW)[2]


def magnitude(z):
    return np.sqrt(np.mean(abs(z)**2, axis=0))


def dictionary(audio, size):
    power = magnitude(spectrum(audio))
    atoms = np.stack([part.mean(axis=1) for part in np.array_split(power, size, axis=1)], axis=1)
    return atoms / np.maximum(np.linalg.norm(atoms, axis=0), 1e-12)


def estimate_mask(mixture, left, right):
    # Fixed dictionary NMF. Only activations are estimated on the test clip.
    basis = np.column_stack((left, right))
    target = basis.T @ magnitude(mixture)
    gram = basis.T @ basis
    weights = np.ones_like(target)
    for _ in range(30):
        weights *= target / np.maximum(gram @ weights, 1e-12)
    a = (left @ weights[:left.shape[1]])**2
    b = (right @ weights[left.shape[1]:])**2
    return np.divide(a, a + b, out=np.full_like(a, .5), where=a + b > 0)


def render(z, mask, length):
    return istft(z * mask, **WINDOW)[1].T[:length]


def energy(x):
    return float(np.sum(x**2, dtype=np.float64))


def ratio(x, reference):
    return round(10 * np.log10(max(energy(x), 1e-30) / energy(reference)), 2)


def evaluate(a, b, templates):
    mix = a + b
    start = time.perf_counter()
    z = spectrum(mix)
    mask = .5 if templates is None else estimate_mask(z, *templates)
    first = render(z, mask, len(a))
    second = render(z, 1 - mask, len(a))
    elapsed = time.perf_counter() - start
    # Freeze the mixture mask before tracing each known component through it.
    return dict(
        process_ms=round(elapsed * 1000, 2),
        leak_db=[ratio(render(spectrum(a), 1 - mask, len(a)), a),
                 ratio(render(spectrum(b), mask, len(b)), b)],
        sdr_db=[-ratio(first - a, a), -ratio(second - b, b)],
        sum_error_db=ratio(first + second - mix, mix),
    )


def read_clip(path, seconds):
    samples, rate = sf.read(path, frames=seconds * RATE, dtype="float32", always_2d=True)
    if rate != RATE or samples.shape != (seconds * RATE, 2):
        raise ValueError(f"Expected at least {seconds}s stereo at {RATE} Hz")
    return samples


def normalize(samples):
    rms = np.sqrt(np.mean(samples**2))
    if not np.isfinite(rms) or rms < 1e-6:
        raise ValueError("Empty or invalid source")
    return samples * (.05 / rms)


def classify(samples):
    from tempfile import TemporaryDirectory
    from app.other_instruments import detect_other

    with TemporaryDirectory() as tmp:
        path = Path(tmp) / "probe.wav"
        sf.write(path, samples, RATE, subtype="FLOAT")
        return detect_other(path)


def study(strings, trumpet, tags=False):
    # Two seconds of isolated reference per source, never reused for scoring.
    solo = [normalize(x[:2*RATE]) for x in (strings, trumpet)]
    b = normalize(trumpet[2*RATE:5*RATE])
    offsets = (2, 17, 32)
    if tags:
        yield dict(trumpet=classify(b), mixes=[
            classify(normalize(strings[i*RATE:(i+3)*RATE]) + b) for i in offsets
        ])
    for count in (0, 1, 16):
        start = time.perf_counter()
        templates = [dictionary(x, count) for x in solo] if count else None
        setup_ms = (time.perf_counter() - start) * 1000
        rows = []
        for offset in offsets:
            a = normalize(strings[offset*RATE:(offset+3)*RATE])
            rows.append(evaluate(a, b, templates))
        yield dict(atoms_per_source=count, setup_ms=round(setup_ms, 2),
                   bytes=sum(x.nbytes for x in templates or []), trials=rows)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("strings", type=Path)
    parser.add_argument("trumpet", type=Path)
    parser.add_argument("--tags", action="store_true", help="Also run cached YAMNet offline")
    args = parser.parse_args()
    if args.tags:
        import os
        os.environ["HF_HUB_OFFLINE"] = "1"
    for path in (args.strings, args.trumpet):
        with path.open("rb") as stream:
            print(hashlib.file_digest(stream, "sha256").hexdigest())
    for row in study(read_clip(args.strings, 35), read_clip(args.trumpet, 5), args.tags):
        print(json.dumps(row, allow_nan=False))
