"""Report estimates for local WAV files or directories containing six stems."""
import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

import soundfile as sf

from app.music_analysis import analyze_music
from app.processor import STEMS


def compare(path):
    with TemporaryDirectory() as tmp:
        audio = path
        if path.is_dir():
            audio = Path(tmp) / "mix.wav"
            mix = None
            for stem in STEMS:
                samples, rate = sf.read(path / f"{stem}.wav", dtype="float32")
                if mix is None:
                    mix, sr = samples, rate
                elif rate != sr or samples.shape != mix.shape:
                    raise ValueError("Stem format mismatch")
                else:
                    mix += samples
            sf.write(audio, mix, sr, subtype="FLOAT")
        stems = {s: path / f"{s}.wav" for s in STEMS} if path.is_dir() else None
        result, _, warning = analyze_music(audio, stems)
        if warning:
            raise ValueError(warning)
        fields = ("duration", "bpm", "key", "mode", "candidates", "confidence")
        print(path, json.dumps({k: result[k] for k in fields}))


if __name__ == "__main__":
    for source in sys.argv[1:]:
        compare(Path(source))
