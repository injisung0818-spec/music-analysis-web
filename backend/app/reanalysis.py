"""Recompute musical metadata from the stored stems."""
import asyncio
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory

import soundfile as sf

from .music_analysis import analyze_music
from .other_instruments import detect_other
from .processor import STEMS

locks: dict[str, asyncio.Lock] = {}


def recompute(root: Path) -> dict:
    paths = [root / "stems" / f"{name}.wav" for name in STEMS]
    if not all(path.is_file() for path in paths):
        raise ValueError("재분석에 필요한 6개 스템이 없습니다. 원본 곡을 다시 업로드하세요.")
    with TemporaryDirectory(dir=root) as tmp:
        mix_path = Path(tmp) / "mix.wav"
        mix = None
        for path in paths:
            samples, rate = sf.read(path, dtype="float32")
            if mix is None:
                mix, sr = samples, rate
            elif rate != sr or samples.shape != mix.shape:
                raise ValueError("스템의 오디오 형식이 일치하지 않습니다.")
            else:
                mix += samples
        sf.write(mix_path, mix, sr, subtype="FLOAT")
        del mix, samples
        result, _, warning = analyze_music(mix_path, {path.stem: path for path in paths})
        if warning:
            raise ValueError(warning)
    return {**result, "other_instruments": detect_other(root / "stems" / "other.wav")}


async def update_analysis(root: Path) -> dict:
    lock = locks.setdefault(str(root), asyncio.Lock())
    async with lock:
        path = root / "analysis.json"
        if not path.is_file():
            raise ValueError("완료된 분석 결과가 없습니다.")
        result = await asyncio.to_thread(recompute, root)
        previous = json.loads(path.read_text())
        previous.update(result)
        previous["music_analysis"] = True
        previous["music_cache_hit"] = False
        # Invalidate the stored music cache identity after analyzing reconstructed audio.
        job_path = root / "job.json"
        job = json.loads(job_path.read_text())
        job["music_analysis"] = True
        job["music_cache_key"] = None
        job["music_cache_hit"] = False
        for dest, data in ((job_path, job), (path, previous)):
            temp = dest.with_suffix(".reanalyze.tmp")
            temp.write_text(json.dumps(data, ensure_ascii=False))
            os.replace(temp, dest)
        return previous
