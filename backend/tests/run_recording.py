"""Run an isolated production job. The processor consumes its upload, so copy it."""
import argparse
import asyncio
import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import soundfile as sf

from app.processor import STEMS, JobState, MusicProcessor, now_iso
from app.separation import default_engine


async def run(source: Path, directory: Path):
    directory.mkdir(parents=True, exist_ok=False)
    upload = directory / ("input" + source.suffix)
    shutil.copyfile(source, upload)

    with upload.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").hexdigest()

    async def progress(state):
        print(state.message, flush=True)

    state = JobState(id="evaluation", status="pending", progress=0, message="",
                     created_at=now_iso(), updated_at=now_iso(), original_filename=source.name,
                     source_path=str(upload), job_dir=str(directory), separation_engine=default_engine())
    await MusicProcessor(progress).process(state)
    if state.error or state.separation_status != "succeeded":
        raise RuntimeError(state.error or state.separation_error or state.message)
    result = json.loads((directory / "analysis.json").read_text())
    levels = {}
    for stem in STEMS:
        energy, size = 0.0, 0
        for block in sf.blocks(directory / "stems" / f"{stem}.wav", blocksize=65536):
            energy += float(np.sum(block ** 2))
            size += block.size
        levels[stem] = round(10 * np.log10(energy / size), 1) if energy else None
    summary = {k: result[k] for k in ("bpm", "key", "mode", "other_instruments", "warnings")}
    summary.update(sha256=digest, rms_dbfs=levels)
    report = json.dumps(summary, ensure_ascii=False, indent=2)
    (directory / "evaluation.json").write_text(report, encoding="utf-8")
    print(report)
    if any(s["midi_status"] == "failed" for s in result["stems"]) or not result["all_midi_url"]:
        raise RuntimeError(result["warnings"] or "MIDI export failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    asyncio.run(run(args.source.resolve(), args.directory.resolve()))
