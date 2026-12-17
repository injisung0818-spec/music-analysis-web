"""Basic Pitch prediction windows with bounded Core ML batches and exact sample offsets."""
from functools import lru_cache
from itertools import islice
from threading import Lock

import numpy as np


@lru_cache(maxsize=1)
def pitch_model():
    from basic_pitch import ICASSP_2022_MODEL_PATH
    from basic_pitch.inference import Model

    return Model(ICASSP_2022_MODEL_PATH)


_inference_lock = Lock()


def predictions(audio):
    # Multiple Go workers can share one model even during simultaneous cold starts.
    with _inference_lock:
        return _predict(audio)


def _predict(audio):
    from basic_pitch import inference

    model = pitch_model()
    batched = model.model_type == inference.Model.MODEL_TYPES.COREML
    trim = 15
    stride = inference.AUDIO_N_SAMPLES - 2 * trim * inference.FFT_HOP
    windows = inference.window_audio_file(np.pad(audio, (trim * inference.FFT_HOP, 0)), stride)
    keys = {"note": "Identity_1", "onset": "Identity_2", "contour": "Identity"}
    outputs = {key: [] for key in keys}
    while batch := list(islice(windows, 8)):
        inputs = [x[None, ...] for x, _ in batch]
        if batched:
            try:
                values = model.model.predict([{"input_2": x} for x in inputs])
                results = [{key: value[feature] for key, feature in keys.items()} for value in values]
                if len(results) != len(inputs):
                    raise ValueError("Incomplete Core ML batch")
            except Exception:
                batched = False
        if not batched:
            results = [model.predict(x) for x in inputs]
        for result in results:
            for key in keys:
                outputs[key].append(result[key][0, trim:-trim])
    # The retained model frames span slightly less than n_frames * FFT_HOP.
    # Restart the sample clock at each actual window to avoid drift on long songs.
    width = len(outputs["note"][0])
    frames = np.arange(width * len(outputs["note"]))
    samples = (frames // width) * stride + (frames % width) * inference.FFT_HOP
    count = np.searchsorted(samples, len(audio))
    return samples[:count] / inference.AUDIO_SAMPLE_RATE, {
        key: np.concatenate(values)[:count] for key, values in outputs.items()
    }
