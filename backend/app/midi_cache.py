"""Reuse real Basic Pitch MIDI only from the job that supplied the exact WAVs."""
from __future__ import annotations

import hashlib
import json
import os
import platform
import sys
from contextlib import suppress
from functools import lru_cache
from importlib.metadata import PackageNotFoundError, distribution, version
from pathlib import Path

MARKER = ".basic-pitch.json"


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


@lru_cache(maxsize=1)
def cache_signature() -> str | None:
    try:
        package = distribution("basic-pitch")
        models = [file for file in package.files or () if "/saved_models/" in str(file)]
        if not models:
            return None
        releases = {}
        for name in (
            "ai-edge-litert", "coremltools", "tensorflow", "tensorflow-cpu", "tensorflow-intel", "tensorflow-macos",
            "tf-nightly", "tflite-runtime", "onnxruntime", "onnxruntime-gpu", "onnxruntime-silicon",
            "librosa", "numpy", "scipy", "soxr", "soundfile", "pretty-midi", "mido",
        ):
            try:
                releases[name] = version(name)
            except PackageNotFoundError:
                releases[name] = None
        artifacts = {str(file): digest(package.locate_file(file)) for file in models}
        return hashlib.sha256(json.dumps((
            5, sys.version, platform.platform(), package.version, releases, artifacts,
        ), sort_keys=True).encode()).hexdigest()
    except (PackageNotFoundError, OSError):
        return None


def reuse_midi(source: Path, destination: Path, stems: tuple[str, ...], signature: str) -> dict:
    from .midi import VARIANTS

    linked = []
    try:
        if (source / MARKER).is_symlink():
            return {}
        stamp = json.loads((source / MARKER).read_text())
        counts = stamp["counts"]
        if stamp["signature"] != signature or set(counts) != set(stems) or not any(counts.values()):
            return {}
        for name in [s for s in stems if counts[s]] + ["all_tracks"]:
            for suffix in VARIANTS:
                filename = f"{name}{suffix}.mid"
                original = source / filename
                target = destination / filename
                if original.is_symlink() or not original.is_file():
                    raise OSError("invalid cached MIDI path")
                os.link(original, target)
                linked.append(target)
                if digest(target) != stamp["files"][filename]:
                    raise ValueError("cached MIDI checksum mismatch")
        return counts
    except (OSError, ValueError, KeyError, TypeError):
        for path in linked:
            path.unlink(missing_ok=True)
        return {}


def mark_midi(destination: Path, counts: dict, signature: str) -> None:
    stamp = destination / MARKER
    temp = stamp.with_suffix(".tmp")
    try:
        files = {path.name: digest(path) for path in destination.glob("*.mid")}
        temp.write_text(json.dumps({"signature": signature, "files": files, "counts": counts}))
        temp.replace(stamp)
    except OSError:
        with suppress(OSError):
            temp.unlink(missing_ok=True)
