"""Persistent, killable model process for the serial job queue (Torch or MLX)."""
import json
import sys
from pathlib import Path

from separation import MODEL


def main():
    engine, device, repo = sys.argv[1:]
    if engine == "mlx":
        from mlx_stems import load_separator, separate
        separator = load_separator()
    else:
        from demucs.api import Separator, save_audio
        separator = Separator(model=MODEL, repo=Path(repo) if repo else None, device=device, progress=True)
    for line in sys.stdin:
        source, output, shifts, overlap = json.loads(line)
        separator.update_parameter(shifts=shifts, overlap=overlap)
        print("Separating track", flush=True)
        if engine == "mlx":
            separate(separator, source, output)
        else:
            _, stems = separator.separate_audio_file(Path(source))
            print("Writing stems", flush=True)
            Path(output).mkdir(parents=True, exist_ok=True)
            for name, stem in stems.items():
                save_audio(stem, str(Path(output) / f"{name}.wav"), samplerate=separator.samplerate, bits_per_sample=24)
            del stems, stem, _
        print("STEMS_COMPLETE", flush=True)


if __name__ == "__main__":
    main()
