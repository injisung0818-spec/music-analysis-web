"""Run an isolated production job. The processor consumes its upload, so copy it."""
import argparse
import asyncio
import json
import shutil
from pathlib import Path

from app.processor import JobState, MusicProcessor, now_iso
from app.separation import default_engine


async def run(source: Path, directory: Path):
    directory.mkdir(parents=True, exist_ok=False)
    upload = directory / ("input" + source.suffix)
    shutil.copyfile(source, upload)

    async def progress(state):
        print(state.message, flush=True)

    state = JobState(id="evaluation", status="pending", progress=0, message="",
                     created_at=now_iso(), updated_at=now_iso(), original_filename=source.name,
                     source_path=str(upload), job_dir=str(directory), separation_engine=default_engine())
    await MusicProcessor(progress).process(state)
    if state.error or state.separation_status != "succeeded":
        raise RuntimeError(state.error or state.separation_error or state.message)
    result = json.loads((directory / "analysis.json").read_text())
    if any(s["midi_status"] == "failed" for s in result["stems"]) or not result["all_midi_url"]:
        raise RuntimeError(result["warnings"] or "MIDI export failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    asyncio.run(run(args.source.resolve(), args.directory.resolve()))
