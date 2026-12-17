"""Engine selection and identity for reusable, validated stem WAVs."""
from __future__ import annotations

import asyncio
import hashlib
import importlib.metadata as metadata
import json
import os
import platform
import subprocess
import sys
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal, cast

MODEL = "htdemucs_6s"
Engine = Literal["torch", "mps", "mlx"]
MLX_VERSION = "1.6.1"


def default_engine() -> Engine:
    configured = os.getenv("MUSIC_SEPARATION_ENGINE", "torch")
    if configured not in {"torch", "mps", "mlx"}:
        raise ValueError(f"지원하지 않는 MUSIC_SEPARATION_ENGINE 설정입니다. {configured}")
    return cast(Engine, configured)


@lru_cache(maxsize=1)
def torch_device() -> str:
    if device := os.getenv("MUSIC_DEMUCS_DEVICE"):
        return device
    try:
        import torch
        return "cuda" if torch.cuda.is_available() else "cpu"
    except ImportError:
        return "cpu"


@dataclass(frozen=True)
class SeparationPlan:
    engine: Engine
    device: str
    python: str
    repo: Path | None = None
    mlx_cache: Path | None = None

    @classmethod
    def build(cls, engine: Engine, *, cpu_retry: bool = False) -> SeparationPlan:
        raw_repo = os.getenv("MUSIC_DEMUCS_REPO")
        repo = Path(raw_repo).expanduser().resolve() if raw_repo else None
        if engine == "mlx":
            if platform.system() != "Darwin" or platform.machine() != "arm64":
                raise RuntimeError("MLX 실행에는 Apple Silicon macOS가 필요합니다.")
            if repo:
                raise RuntimeError("MLX는 MUSIC_DEMUCS_REPO의 PyTorch 체크포인트를 사용할 수 없습니다.")
            separate_python = Path(__file__).resolve().parents[1] / ".venv-mlx" / "bin" / "python"
            python = os.getenv("MUSIC_MLX_PYTHON") or (
                str(separate_python) if separate_python.is_file() else sys.executable
            )
            cache = Path(os.getenv("DEMUCS_MLX_CACHE_DIR") or Path.home() / ".cache" / "demucs-mlx")
            return cls(engine, "metal", str(Path(python).expanduser()), mlx_cache=cache.expanduser().resolve())
        device = "cpu" if cpu_retry else "mps" if engine == "mps" else torch_device()
        return cls("mps" if device == "mps" else "torch", device, sys.executable, repo=repo)

    @property
    def accelerated(self) -> bool:
        return self.engine in {"mps", "mlx"} or self.device != "cpu"

    def cache_key(self, digest: str, shifts: int, overlap: str) -> str | None:
        # A cold installation has no model identity until its first successful run.
        try:
            files = self._model_files()
            if not files:
                return None
            if self.engine == "mlx":
                versions = subprocess.check_output(
                    [self.python, "-c", "from importlib.metadata import version; print("
                     "version('demucs-mlx'), version('mlx'), version('mlx-audio-io'), version('mlx-spectro'))"],
                    text=True, stderr=subprocess.DEVNULL, timeout=5,
                ).strip()
            else:
                versions = " ".join(metadata.version(name) for name in ("demucs", "torch", "sphn", "julius"))
            identity = []
            for path in sorted(files):
                info = path.stat()
                identity.append((str(path.resolve()), info.st_size, info.st_mtime_ns, info.st_ctime_ns))
        except (OSError, subprocess.SubprocessError, metadata.PackageNotFoundError):
            return None
        key = (1, digest, self.engine, self.device, MODEL, shifts, overlap, versions, identity)
        return hashlib.sha256(json.dumps(key).encode()).hexdigest()

    def _model_files(self) -> list[Path]:
        if self.mlx_cache is not None:
            return [self.mlx_cache / f"{MODEL}.safetensors", self.mlx_cache / f"{MODEL}_config.json"]
        if self.repo:
            return [self.repo / f"{MODEL}.yaml", *self.repo.glob("*.th")]
        cache_home = Path(os.getenv("XDG_CACHE_HOME") or Path.home() / ".cache").expanduser()
        torch_home = Path(os.getenv("TORCH_HOME") or cache_home / "torch").expanduser()
        checkpoint = torch_home / "hub" / "checkpoints" / "5c90dfd2-34c22ccb.th"
        paths = [checkpoint] if checkpoint.is_file() else []
        if metadata.version("demucs").startswith("4.1."):
            from huggingface_hub.constants import HF_HUB_CACHE

            repo = Path(HF_HUB_CACHE) / "models--adefossez--HTDemucs-6s"
            reference = repo / "refs" / "main"
            if reference.is_file():
                snapshot = repo / "snapshots" / reference.read_text().strip()
                weights = list(snapshot.glob("*.safetensors"))
                if weights:
                    paths.extend([snapshot / f"{MODEL}.yaml", *weights])
        return paths


class StemWorker:
    """Only one separation runs at a time. Restart on device change, timeout or cancellation."""

    def __init__(self):
        self.plan = None
        self.process = None
        self.lock = asyncio.Lock()

    async def close(self):
        if self.process is not None:
            if self.process.returncode is None:
                try:
                    self.process.kill()
                except ProcessLookupError:
                    pass
            await self.process.wait()
            self.process = None

    async def run(self, plan, source, output, shifts, overlap, report, timeout):
        async with self.lock:
            try:
                async with asyncio.timeout(timeout):
                    if plan != self.plan or self.process is None or self.process.returncode is not None:
                        await self.close()
                        env = os.environ.copy()
                        if plan.mlx_cache:
                            env["DEMUCS_MLX_CACHE_DIR"] = str(plan.mlx_cache)
                        if plan.device == "mps":
                            env["PYTORCH_ENABLE_MPS_FALLBACK"] = "0"
                        self.process = await asyncio.create_subprocess_exec(
                            plan.python, "-u", str(Path(__file__).with_name("stem_worker.py")),
                            plan.engine, plan.device, str(plan.repo or ""), env=env,
                            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                            stderr=asyncio.subprocess.STDOUT,
                        )
                        self.plan = plan
                    process = self.process
                    request = [str(source), str(output), shifts, float(overlap)]
                    process.stdin.write((json.dumps(request) + "\n").encode())
                    await process.stdin.drain()
                    tail = pending = ""
                    while chunk := await process.stdout.read(4096):
                        tail = (tail + chunk.decode(errors="replace"))[-1200:]
                        lines = (pending + chunk.decode(errors="replace")).replace("\r", "\n").split("\n")
                        pending = lines.pop()[-4096:]
                        for line in lines:
                            if line == "STEMS_COMPLETE":
                                return
                            await report(line)
                    raise RuntimeError(tail.strip() or "Demucs 워커가 종료되었습니다.")
            except TimeoutError as exc:
                await self.close()
                raise RuntimeError(f"음원 분리 제한 시간 {timeout}초 초과") from exc
            except BaseException:
                await self.close()
                raise


stem_worker = StemWorker()
