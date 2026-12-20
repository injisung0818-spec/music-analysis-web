from __future__ import annotations

import asyncio
import hashlib
import json
import os
import shutil
import re
import signal
import sys
from collections.abc import Awaitable, Callable
from contextlib import suppress
from datetime import datetime, timezone
from importlib.metadata import PackageNotFoundError, version
from pathlib import Path
from time import perf_counter
from typing import Literal, TypeVar

import soundfile

from .midi_cache import cache_signature, mark_midi, reuse_midi
from .music_analysis import analyze_music, prepare_source, unknown_music
from .other_instruments import MODEL_SHA256, detect_other
from .separation import Engine, SeparationPlan, stem_worker

from pydantic import BaseModel


STEMS = ["vocals", "drums", "bass", "guitar", "piano", "other"]
STEM_COLORS = {
    "vocals": "#69caec",
    "drums": "#72d1dc",
    "bass": "#80dce4",
    "guitar": "#97edf2",
    "piano": "#c7fbfd",
    "other": "#e8fbfc",
}
SeparationQuality = Literal["standard", "high"]
SeparationStatus = Literal["pending", "running", "succeeded", "failed", "unverified"]
QUALITY_OPTIONS = {"standard": (1, "0.25"), "high": (3, "0.50")}
MAX_DURATION = int(os.getenv("MUSIC_MAX_DURATION_SECONDS", "1200"))
DEMUCS_TIMEOUT = int(os.getenv("MUSIC_DEMUCS_TIMEOUT_SECONDS", "3600"))
T = TypeVar("T")


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def env_flag(name: str, default: bool = False) -> bool:
    value = os.getenv(name)
    if value is None:
        return default
    return value.strip().lower() not in {"0", "false", "no", "off", ""}


class JobState(BaseModel):
    id: str
    status: str
    progress: float
    message: str
    created_at: str
    updated_at: str
    original_filename: str
    source_path: str
    job_dir: str
    warnings: list[str] = []
    error: str | None = None
    separation_quality: SeparationQuality = "standard"
    separation_status: SeparationStatus = "unverified"
    separation_error: str | None = None
    separation_engine: Engine = "torch"
    actual_separation_engine: Engine | None = None
    separation_cache_hit: bool = False
    audio_digest: str | None = None
    separation_cache_key: str | None = None
    music_cache_key: str | None = None
    music_cache_hit: bool = False
    music_analysis: bool = True
    midi: bool = True
    timings: dict[str, float] = {}


class MusicProcessor:
    def __init__(
        self,
        update_job: Callable[[JobState], Awaitable[None]],
        link_cached_stems: Callable[[str, Path], Awaitable[Path | None]] | None = None,
        load_cached_music: Callable[[str], Awaitable[dict | None]] | None = None,
    ) -> None:
        self.update_job = update_job
        self.link_cached_stems = link_cached_stems
        self.load_cached_music = load_cached_music

    async def process(self, state: JobState) -> None:
        job_dir = Path(state.job_dir)
        source = Path(state.source_path)
        music_task = None
        try:
            await self._set(state, "running", 0.03, "오디오 준비 중")
            audio_wav = job_dir / "source.wav"
            stems_dir = job_dir / "stems"
            midi_dir = job_dir / "midi"
            stems_dir.mkdir(exist_ok=True)

            started = perf_counter()
            converted = await self._prepare_audio(source, audio_wav)
            state.timings["decode"] = perf_counter() - started
            digest = state.audio_digest
            if digest and converted != source and (self.link_cached_stems or self.load_cached_music):
                digest = await asyncio.to_thread(file_digest, converted)
            if converted != source:
                remove_upload_source(source)

            state.separation_status = "running"
            await self._set(state, "running", 0.16, "Demucs 및 htdemucs_6s 모델 준비 중")
            stem_paths: dict[str, Path] = {}
            stem_audio = None
            cached_stem_job = None
            need_music = state.music_analysis or state.midi

            def start_source_analysis():
                nonlocal music_task
                mode = os.getenv("MUSIC_PARALLEL_ANALYSIS")
                parallel = (soundfile.info(converted).duration >= 120 if mode == "long"
                            else env_flag("MUSIC_PARALLEL_ANALYSIS"))
                if need_music and parallel and music_task is None:
                    music_task = asyncio.create_task(finish_thread_on_cancel(prepare_source, converted))

            started = perf_counter()
            try:
                stem_paths, stem_audio, cached_stem_job = await self._separate_stems(
                    converted, stems_dir, state, digest, start_source_analysis)
            except (RuntimeError, OSError) as exc:
                state.separation_status = "failed"
                state.separation_error = str(exc)
                shutil.rmtree(stems_dir, ignore_errors=True)
                if not state.music_analysis:
                    raise
            else:
                state.separation_status = "succeeded"
            state.timings["separation"] = perf_counter() - started
            message = "템포, 박자, 키, 코드 분석 중" if need_music else "스템 파형 생성 중"
            await self._set(state, "running", 0.55, message)

            # Stem evidence is specific to the actual separation plan, including CPU retries.
            music_key = None
            if need_music and digest and self.load_cached_music and (not stem_paths or state.separation_cache_key):
                music_key = music_cache_key(digest, state.separation_cache_key)
            cached_music = await self.load_cached_music(music_key) if music_key and self.load_cached_music else None
            if need_music:
                prepared = await music_task if music_task is not None else None
                music_task = None
                if cached_music is None:
                    music_task = asyncio.create_task(
                        finish_thread_on_cancel(analyze_music, converted, stem_paths, prepared))
            started = perf_counter()
            waveforms = await self._waveforms(stem_paths, state)
            state.timings["waveforms"] = perf_counter() - started
            if cached_music is not None:
                analysis = cached_music
                state.music_cache_hit = True
                state.music_cache_key = music_key
            elif music_task is not None:
                analysis, timings, warning = await music_task
                state.timings.update(timings)
                if warning:
                    state.warnings.append(warning)
                else:
                    state.music_cache_key = music_key
            else:
                analysis = unknown_music(soundfile.info(converted).duration)
            other_instruments = None
            if need_music and "other" in stem_paths:
                await self._set(state, "running", 0.58, "Other 스템 악기 감지 중")
                started = perf_counter()
                other_instruments = await finish_thread_on_cancel(detect_other, stem_paths["other"])
                state.timings["other_instruments"] = perf_counter() - started

            counts, errors = {}, {}
            if stem_paths and state.midi:
                started = perf_counter()
                try:
                    midi_dir.mkdir(exist_ok=True)
                    duration = stem_audio["frames"] / stem_audio["sample_rate"]
                    counts = await self._extract_midi(stem_paths, midi_dir, state, cached_stem_job,
                                                      analysis, duration, errors, other_instruments)
                except Exception as exc:
                    errors.update({name: f"MIDI 처리 실패 · {exc}" for name in stem_paths})
                state.warnings.extend(f"{name} · {error}" for name, error in errors.items())
                if not analysis["bpm"]:
                    state.warnings.append("템포 미검출 · MIDI 시간 기준은 120 BPM이며 원래 타이밍을 유지합니다.")
                state.timings["midi"] = perf_counter() - started

            def midi_url(name):
                filename = f"{name}.mid"
                if state.midi and (midi_dir / filename).is_file():
                    return f"/api/jobs/{state.id}/assets/midi/{filename}"
                return None

            await self._set(state, "running", 0.92, "결과 저장 중")

            started = perf_counter()
            stem_assets = []
            for stem in STEMS:
                stem_path = stem_paths.get(stem)
                status = "disabled"
                if state.midi:
                    status = "failed" if stem in errors or not stem_path else "ready" if counts.get(stem) else "empty"
                stem_assets.append(
                    {
                        "name": stem,
                        "color": STEM_COLORS[stem],
                        "audio_url": f"/api/jobs/{state.id}/assets/{stem_path.relative_to(job_dir)}" if stem_path else None,
                        "midi_url": midi_url(stem),
                        "quantized_midi_url": midi_url(f"{stem}_quantized"),
                        "midi_status": status,
                        "note_count": counts.get(stem, 0),
                        "midi_reason": (errors.get(stem) or state.separation_error if status == "failed" else
                                        "무음·누음 또는 신뢰할 수 있는 음표 없음" if status == "empty" else None),
                        "waveform": waveforms.get(stem, []),
                    }
                )

            result = {
                "job_id": state.id,
                "original_filename": state.original_filename,
                **analysis,
                "stems": stem_assets,
                "stem_audio": stem_audio,
                "other_instruments": other_instruments,
                "separation_quality": state.separation_quality,
                "separation_engine": state.separation_engine,
                "actual_separation_engine": state.actual_separation_engine,
                "separation_cache_hit": state.separation_cache_hit,
                "music_analysis": need_music,
                "midi_version": 2,
                "all_midi_url": midi_url("all_tracks"),
                "quantized_all_midi_url": midi_url("all_tracks_quantized"),
                "music_cache_hit": state.music_cache_hit,
                "midi_requested": state.midi,
                "separation_status": state.separation_status,
                "separation_error": state.separation_error,
                "warnings": state.warnings,
                "generated_at": now_iso(),
                "timings": state.timings,
            }
            audio_wav.unlink(missing_ok=True)
            remove_upload_source(source)
            temporary = job_dir / "analysis.json.tmp"
            temporary.write_text(json.dumps(result, separators=(",", ":")), encoding="utf-8")
            temporary.replace(job_dir / "analysis.json")
            state.timings["result_write"] = perf_counter() - started
            if stem_paths:
                message = "6개 스템 분리 완료"
                if state.midi:
                    message += f" · MIDI {sum(bool(n) for n in counts.values())}개 파트"
            elif state.music_analysis:
                message = "음악 분석 완료 · 스템 분리 실패"
            else:
                message = "스템 분리 실패"
            await self._set(state, "done", 1.0, message)
        except asyncio.CancelledError:
            await stop_analysis(music_task)
            cleanup_failed_artifacts(job_dir, source)
            raise
        except Exception as exc:
            await stop_analysis(music_task)
            cleanup_failed_artifacts(job_dir, source)
            state.error = str(exc)
            if state.separation_status in {"pending", "running", "succeeded"}:
                state.separation_status = "failed"
                state.separation_error = state.error
            await self._set(state, "error", state.progress, "처리 실패")

    async def _set(self, state: JobState, status: str, progress: float, message: str) -> None:
        state.status = status
        state.progress = round(max(0.0, min(progress, 1.0)), 3)
        state.message = message
        await self.update_job(state)

    async def _prepare_audio(self, source: Path, target: Path) -> Path:
        if source.suffix.lower() == ".wav" and not find_executable("ffmpeg"):
            target = source
        else:
            ffmpeg = find_executable("ffmpeg")
            if not ffmpeg:
                raise RuntimeError("MP3 변환에 ffmpeg가 필요합니다.")
            cmd = [
                ffmpeg, "-y", "-nostdin", "-hide_banner", "-loglevel", "error",
                "-i", str(source), "-map", "0:a:0", "-t", str(MAX_DURATION + 1),
                "-c:a", "pcm_s24le", str(target),
            ]
            await self._run_command(cmd, "오디오 디코딩 실패", timeout=180)
        try:
            info = soundfile.info(target)
        except (RuntimeError, OSError) as exc:
            raise RuntimeError("유효한 WAV 오디오를 읽을 수 없습니다.") from exc
        if info.frames <= 0 or info.samplerate <= 0:
            raise RuntimeError("재생할 오디오 샘플이 없습니다.")
        if info.duration > MAX_DURATION:
            raise RuntimeError(f"지원하는 최대 오디오 길이는 {MAX_DURATION}초입니다.")
        return target

    async def _separate_stems(
        self, audio_wav: Path, stems_dir: Path, state: JobState, input_digest: str | None = None,
        start_source_analysis: Callable[[], None] | None = None,
    ) -> tuple[dict[str, Path], dict[str, int], Path | None]:
        if not env_flag("MUSIC_ENABLE_DEMUCS", True):
            raise RuntimeError("이 서버에서는 Demucs 스템 분리가 비활성화되어 있습니다.")
        requested = state.separation_engine
        try:
            plan = await asyncio.to_thread(SeparationPlan.build, requested)
        except RuntimeError as exc:
            if requested == "torch":
                raise
            reason = str(exc)
        else:
            try:
                return await self._run_separation(plan, audio_wav, stems_dir, state, input_digest, start_source_analysis)
            except (RuntimeError, OSError) as exc:
                if not plan.accelerated:
                    raise
                reason = f"{plan.device} · {exc}"

        state.warnings.append(f"가속 분리 실패. 동일한 품질 설정으로 PyTorch CPU 재시도 · {reason}")
        await self._set(state, "running", 0.16, "PyTorch CPU에서 스템 분리 재시도 중")
        try:
            plan = SeparationPlan.build("torch", cpu_retry=True)
            return await self._run_separation(plan, audio_wav, stems_dir, state, input_digest, start_source_analysis)
        except (RuntimeError, OSError) as exc:
            raise RuntimeError(f"가속 분리 실패 · {reason} / PyTorch CPU 재시도 실패 · {exc}") from exc

    async def _run_separation(
        self, plan: SeparationPlan, audio_wav: Path, stems_dir: Path, state: JobState, input_digest: str | None,
        start_source_analysis: Callable[[], None] | None = None,
    ) -> tuple[dict[str, Path], dict[str, int], Path | None]:
        if plan.engine != "mlx" and not demucs_installed():
            raise RuntimeError("이 서버의 Python 환경에 Demucs가 없습니다. start.command 또는 requirements-optional.txt로 설치하세요.")

        out_dir = stems_dir / "_demucs"
        shutil.rmtree(out_dir, ignore_errors=True)
        shifts, overlap = QUALITY_OPTIONS[state.separation_quality]

        async def cache_key() -> str | None:
            if not input_digest:
                return None
            return await asyncio.to_thread(plan.cache_key, input_digest, shifts, overlap)

        key = await cache_key()
        cached_job = await self.link_cached_stems(key, out_dir) if key and self.link_cached_stems else None
        if cached_job is not None:
            cached_paths = {name: out_dir / f"{name}.wav" for name in STEMS}
            try:
                metadata = await finish_thread_on_cancel(validate_stem_wavs, cached_paths, audio_wav)
            except (RuntimeError, OSError):
                shutil.rmtree(out_dir, ignore_errors=True)
            else:
                published = publish_stem_wavs(cached_paths, out_dir, stems_dir)
                state.separation_cache_hit = True
                state.separation_cache_key = key
                state.actual_separation_engine = plan.engine
                await self._set(state, "running", 0.52, "저장된 6개 스템 재사용")
                return published, metadata, cached_job

        if start_source_analysis:
            start_source_analysis()
        inference_start = None
        launch = perf_counter()
        started = False
        completed_passes = 0
        previous_percent = 0

        async def report(line: str) -> None:
            nonlocal started, completed_passes, previous_percent, inference_start
            if line.startswith("Separating track"):
                started = True
                inference_start = perf_counter()
                state.timings["model_startup"] = inference_start - launch
                await self._set(state, "running", 0.18, "음원 분리 중 · htdemucs_6s")
            elif line == "Writing stems":
                if inference_start is not None:
                    state.timings["inference"] = perf_counter() - inference_start
                await self._set(state, "running", 0.51, "스템 WAV 저장 중")
            elif started and (match := re.search(r"(\d+)%\|", line)):
                percent = int(match[1])
                if percent < previous_percent:
                    completed_passes += 1
                previous_percent = percent
                fraction = (completed_passes + percent / 100) / shifts
                progress = min(0.51, 0.18 + 0.33 * fraction)
                if progress - state.progress >= 0.02:
                    await self._set(state, "running", progress, "음원 분리 중 · htdemucs_6s")

        try:
            await stem_worker.run(plan, audio_wav, out_dir, shifts, overlap, report, DEMUCS_TIMEOUT)
        except (RuntimeError, OSError) as exc:
            stage = "스템 처리" if started else "Demucs 시작 또는 htdemucs_6s 모델 로드"
            raise RuntimeError(f"{stage} 실패 · {exc}") from exc

        await self._set(state, "running", 0.52, "6개 스템 WAV 검증 중")
        paths = {name: out_dir / f"{name}.wav" for name in STEMS}
        metadata = await finish_thread_on_cancel(validate_stem_wavs, paths, audio_wav)
        state.actual_separation_engine = plan.engine
        state.separation_cache_key = await cache_key()
        return publish_stem_wavs(paths, out_dir, stems_dir), metadata, None

    async def _run_command(self, cmd: list[str], error_message: str, timeout: int) -> None:
        process = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            output, _ = await asyncio.wait_for(process.communicate(), timeout=timeout)
        except TimeoutError as exc:
            raise RuntimeError(f"{error_message} · {timeout}초 실행 시간 제한을 초과했습니다.") from exc
        finally:
            if process.returncode is None:
                with suppress(ProcessLookupError):
                    os.killpg(process.pid, signal.SIGKILL)
                await process.wait()
        if process.returncode:
            detail = output[-1200:].decode(errors="replace").strip() or f"종료 코드 {process.returncode}"
            raise RuntimeError(f"{error_message} · {detail}")

    async def _waveforms(self, paths: dict[str, Path], state: JobState) -> dict:
        binary = os.getenv("MUSIC_RUST_DSP")
        if binary and paths:
            try:
                # The child sees only paths. Its stdout is bounded by six 2400-point envelopes.
                process = await asyncio.create_subprocess_exec(
                    binary, *(str(path) for path in paths.values()),
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                )
                try:
                    stdout, stderr = await asyncio.wait_for(process.communicate(), timeout=60)
                finally:
                    if process.returncode is None:
                        with suppress(ProcessLookupError):
                            process.kill()
                        await process.wait()
                if process.returncode:
                    raise RuntimeError(stderr.decode(errors="replace").strip()[:300])
                envelopes = json.loads(stdout)
                if len(envelopes) != len(paths) or any(not 0 < len(peaks) <= 2400 for peaks in envelopes):
                    raise ValueError("잘못된 파형 길이")
                return {stem: [round(peak, 4) for peak in peaks] for stem, peaks in zip(paths, envelopes)}
            except (OSError, RuntimeError, ValueError, TimeoutError) as exc:
                state.warnings.append(f"Rust 파형 처리 실패 · Python으로 재시도 · {exc}")
        return await finish_thread_on_cancel(lambda: {stem: waveform_peaks(path) for stem, path in paths.items()})

    async def _extract_midi(
        self, stem_paths: dict[str, Path], midi_dir: Path, state: JobState, cached_job: Path | None,
        analysis: dict, duration: float, errors: dict[str, str], other_instruments: dict | None,
    ) -> dict[str, int]:
        from .midi import write_midis
        from .transcription import analyze_part, filter_string_bleed, screen

        await self._set(state, "running", .6, "음표 분석 · 무음과 누음 확인 중")
        signature = await finish_thread_on_cancel(cache_signature) if state.separation_cache_key else None
        strings = any(c["instrument"] == "strings" for c in (other_instruments or {}).get("candidates", []))
        if signature:
            timing = (analysis["bpm"], analysis["meter"], analysis["beats"])
            identity = (signature, timing, MODEL_SHA256 if strings else None)
            signature = hashlib.sha256(json.dumps(identity).encode()).hexdigest()
        if cached_job and signature:
            counts = await finish_thread_on_cancel(reuse_midi, cached_job / "midi", midi_dir, tuple(stem_paths), signature)
            if counts:
                await self._set(state, "running", .88, "MIDI 생성 · 검증된 결과 재사용")
                await finish_thread_on_cancel(mark_midi, midi_dir, counts, signature)
                return counts

        gates = await finish_thread_on_cancel(screen, stem_paths, errors)
        if strings:
            try:
                gates = await finish_thread_on_cancel(filter_string_bleed, stem_paths, gates)
            except Exception as exc:
                signature = None  # Do not cache unfiltered MIDI as a screened result.
                state.warnings.append(f"현악 누음 추가 검사 실패 · 기본 MIDI 검사를 사용합니다 · {exc}")
        notes = {}
        for index, (part, path) in enumerate(stem_paths.items()):
            await self._set(state, "running", .63 + .04 * index, f"음표 분석 중 · {part} ({index + 1}/6)")
            if part in errors:
                continue
            try:
                notes[part] = await finish_thread_on_cancel(analyze_part, part, path, gates.get(part))
            except Exception as exc:
                errors[part] = f"음표 분석 실패 · {exc}"

        await self._set(state, "running", .88, "MIDI 생성 중 · 원본 타이밍과 박자 정렬")
        await finish_thread_on_cancel(write_midis, midi_dir, notes, analysis, duration, errors)
        counts = {name: len(events) for name, events in notes.items() if name not in errors}
        if signature and not errors and any(counts.values()):
            await finish_thread_on_cancel(mark_midi, midi_dir, counts, signature)
        return counts


async def stop_analysis(task: asyncio.Task | None) -> None:
    if task is not None:
        if not task.done():
            task.cancel()
        with suppress(asyncio.CancelledError, Exception):
            await task


def music_cache_key(digest: str, separation_key: str | None = None) -> str | None:
    try:
        versions = tuple(version(name) for name in ("librosa", "numpy", "scipy", "soxr", "soundfile"))
    except PackageNotFoundError:
        return None
    return hashlib.sha256(json.dumps(("music-analysis-v5", digest, separation_key, versions)).encode()).hexdigest()


def read_cached_music(path: Path) -> dict | None:
    try:
        analysis = json.loads((path / "analysis.json").read_text())
        fields = unknown_music(0).keys()
        return {field: analysis[field] for field in fields}
    except (OSError, ValueError, KeyError, TypeError):
        return None


def file_digest(path: Path) -> str:
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def link_stem_wavs(source: Path, destination: Path) -> bool:
    try:
        destination.mkdir()
    except OSError:
        return False

    try:
        for name in STEMS:
            wav = source / f"{name}.wav"
            if wav.is_symlink():
                raise OSError("unexpected stem symlink")
            os.link(wav, destination / wav.name)
    except OSError:
        shutil.rmtree(destination, ignore_errors=True)
        return False
    return True


def publish_stem_wavs(paths: dict[str, Path], staging: Path, destination: Path) -> dict[str, Path]:
    published = {name: path.replace(destination / path.name) for name, path in paths.items()}
    shutil.rmtree(staging, ignore_errors=True)
    return published


async def finish_thread_on_cancel(function: Callable[..., T], *args) -> T:
    # Threads cannot be cancelled safely while reading or writing job files.
    task = asyncio.create_task(asyncio.to_thread(function, *args))
    try:
        return await asyncio.shield(task)
    except asyncio.CancelledError:
        with suppress(Exception):
            await task
        raise


def demucs_installed() -> bool:
    from importlib.util import find_spec

    return find_spec("demucs") is not None


def find_executable(name: str) -> str | None:
    from_path = shutil.which(name)
    if from_path:
        return from_path
    venv_bin = Path(sys.executable).parent / name
    if venv_bin.is_file() and os.access(venv_bin, os.X_OK):
        return str(venv_bin)
    return None


def validate_stem_wavs(paths: dict[str, Path], source: Path) -> dict[str, int]:
    source_duration = soundfile.info(source).duration
    expected = None
    for name, path in paths.items():
        if not path.is_file():
            raise RuntimeError(f"Demucs가 {name}.wav 파일을 생성하지 않았습니다.")
        try:
            with soundfile.SoundFile(path) as audio:
                metadata = (audio.frames, audio.samplerate, audio.channels)
                valid_format = audio.format in {"WAV", "WAVEX"} and audio.subtype == "PCM_24"
                if not valid_format or audio.frames <= 0 or audio.channels not in {1, 2}:
                    raise RuntimeError("비어 있거나 지원하지 않는 PCM WAV입니다.")
                if abs(audio.frames / audio.samplerate - source_duration) > 0.01:
                    raise RuntimeError("원본과 재생 길이가 일치하지 않습니다.")
                audio.seek(audio.frames - 1)
                if len(audio.buffer_read(1, dtype="int32")) != audio.channels * 4:
                    raise RuntimeError("마지막 오디오 프레임을 읽을 수 없습니다.")
        except (RuntimeError, OSError) as exc:
            raise RuntimeError(f"Demucs 결과 {name}.wav 검증 실패 · {exc}") from exc
        if expected is not None and metadata != expected:
            raise RuntimeError(f"{name}.wav의 프레임 수, 샘플레이트 또는 채널이 다른 스템과 다릅니다.")
        expected = metadata
    assert expected is not None
    frames, sample_rate, channels = expected
    return {"frames": frames, "sample_rate": sample_rate, "channels": channels, "bit_depth": 24}


def waveform_peaks(path: Path, points: int = 2400) -> list[float]:
    import numpy as np

    with soundfile.SoundFile(path) as audio:
        bucket_size = (audio.frames + points - 1) // points
        peaks = []
        while len(samples := audio.read(bucket_size * 32, dtype="float32", always_2d=True)):
            envelope = np.abs(samples).mean(axis=1)
            starts = np.arange(0, len(envelope), bucket_size)
            peaks.extend(round(float(peak), 4) for peak in np.maximum.reduceat(envelope, starts))
    return peaks


def remove_upload_source(source: Path) -> None:
    source.unlink(missing_ok=True)
    if source.parent.exists() and not any(source.parent.iterdir()):
        source.parent.rmdir()


def cleanup_failed_artifacts(job_dir: Path, source: Path) -> None:
    remove_upload_source(source)
    if (job_dir / "analysis.json").exists():
        (job_dir / "source.wav").unlink(missing_ok=True)
        return

    (job_dir / "source.wav").unlink(missing_ok=True)
    (job_dir / "analysis.json.tmp").unlink(missing_ok=True)
    shutil.rmtree(job_dir / "stems", ignore_errors=True)
    shutil.rmtree(job_dir / "midi", ignore_errors=True)
