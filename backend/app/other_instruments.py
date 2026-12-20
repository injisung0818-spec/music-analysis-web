"""Local YAMNet tagging of the residual Demucs stem."""
from __future__ import annotations

import hashlib
import logging
import os
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.request import urlopen

import soundfile as sf

MODEL_URL = "https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite"
MODEL_SHA256 = "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf"
SAMPLE_RATE = 16000
WINDOW = 15600
# Zero-based indices in the label file embedded in this model. Related labels
# overlap, so a trumpet and its brass parent count as a single observation.
FAMILIES = {
    "strings": (184, 185, 186, 187, 188, 189),
    "synth": (153,),
    "winds": (180, 181, 182, 183, 190, 191, 192, 193),
    "organ": (150, 151, 152),
}
logger = logging.getLogger(__name__)


def model_bytes() -> bytes:
    storage = Path(os.getenv("MUSIC_APP_DATA_DIR", Path(__file__).resolve().parents[1] / "storage"))
    path = storage.expanduser() / "models" / "yamnet.tflite"
    if path.is_file():
        data = path.read_bytes()
        if hashlib.sha256(data).hexdigest() == MODEL_SHA256:
            return data
    if os.getenv("HF_HUB_OFFLINE", "").lower() in {"1", "yes", "true", "on"}:
        raise FileNotFoundError("YAMNet is not cached or failed validation in offline mode")
    with urlopen(MODEL_URL, timeout=10) as response:
        data = response.read(5_000_000)
    if hashlib.sha256(data).hexdigest() != MODEL_SHA256:
        raise ValueError("YAMNet checksum mismatch")
    path.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=path.parent) as directory:
        temp = Path(directory) / path.name
        temp.write_bytes(data)
        temp.replace(path)
    return data


def _windows(path: Path):
    import numpy as np
    import soxr

    with sf.SoundFile(path) as audio:
        size = round(WINDOW * audio.samplerate / SAMPLE_RATE)
        blocks = audio.blocks(blocksize=size, overlap=size // 2, dtype="float32", always_2d=True)
        for index, block in enumerate(blocks):
            if len(block) < audio.samplerate / 4:
                break
            mono = block.mean(axis=1)
            rms = np.sqrt(np.mean(mono ** 2))
            if rms < .001:  # Skip residual noise below -60 dBFS RMS.
                continue
            # Bring quiet stems closer to the model's usual level without clipping
            # or amplifying faint separation artifacts by more than 20 dB.
            mono *= min(.05 / rms, 1 / np.max(np.abs(mono)), 10)
            samples = soxr.resample(mono, audio.samplerate, SAMPLE_RATE)[:WINDOW]
            if len(samples) < WINDOW:
                samples = np.pad(samples, (0, WINDOW - len(samples)))
            start = index * (size - size // 2) / audio.samplerate
            yield start, start + len(block) / audio.samplerate, samples


def _classifier():
    from ai_edge_litert.interpreter import Interpreter

    # Each analysis owns its interpreter so concurrent jobs never share tensors.
    model = Interpreter(model_content=model_bytes(), num_threads=1)
    model.allocate_tensors()
    input_index = model.get_input_details()[0]["index"]
    output_index = model.get_output_details()[0]["index"]

    def predict(samples):
        model.set_tensor(input_index, samples)
        model.invoke()
        return model.get_tensor(output_index)[0]

    return predict


def _rank(scores: dict[str, list[float]]) -> list[dict]:
    candidates = []
    for family, values in scores.items():
        # Average the strongest 5% (4–8 windows) so short solos can surface.
        # Reject isolated spikes when there is more than one audible window.
        best = sorted(values, reverse=True)[:max(4, min(8, round(len(values) * .05)))]
        if not best or (len(best) > 1 and best[1] < .04):
            continue
        confidence = sum(best) / len(best)
        if confidence >= .10:
            candidates.append({"instrument": family, "confidence": round(confidence, 4)})
    return sorted(candidates, key=lambda item: -item["confidence"])


def detect_other(path: Path) -> dict:
    scores = {name: [] for name in FAMILIES}
    predict = None
    try:
        for _, _, samples in _windows(path):
            if predict is None:
                try:
                    predict = _classifier()
                except Exception:
                    logger.warning("Could not prepare YAMNet", exc_info=True)
                    return {"status": "unavailable", "candidates": []}
            output = predict(samples)
            for family, indices in FAMILIES.items():
                scores[family].append(max(float(output[i]) for i in indices))
    except Exception:
        logger.exception("Other stem detection failed")
        return {"status": "failed", "candidates": []}
    if predict is None:
        return {"status": "insufficient_audio", "candidates": []}
    candidates = _rank(scores)
    return {"status": "ready" if candidates else "uncertain", "candidates": candidates}


# YAMNet label indices for the sounds mapped to these MIDI parts.
_TARGETS = {
    "guitar": (135, 136, 138, 139, 140, 141),  # exclude bass guitar
    "drums": (156, 157, 158, 159, 160, 161, 162, 163, 166, 167),
}
_ORCHESTRA = (179, *FAMILIES["strings"])
_APPLAUSE = 62


def bleed_windows(path: Path, part: str):
    """Flag repeated competing sounds, keeping windows with positive part evidence."""
    predict = _classifier()
    previous = None
    for start, end, samples in _windows(path):
        output = predict(samples)
        target = max(output[i] for i in _TARGETS[part])
        competing = max(output[i] for i in _ORCHESTRA)
        if part == "drums":
            competing = max(competing, output[_APPLAUSE])
        # Silence is skipped by _windows. Never join detections across a gap.
        if target >= .04:
            yield start, end, False
            previous = None
        elif competing >= .04 and competing >= 2 * target:
            if previous is not None and start < previous[1]:
                yield previous[0], end, True
            previous = (start, end)
        else:
            previous = None
