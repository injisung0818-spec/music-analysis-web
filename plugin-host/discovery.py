"""Local-only candidate enumeration and process supervision."""
import asyncio
import ctypes
from contextlib import suppress
import json
import os
from pathlib import Path
import plistlib
import re
import signal
import subprocess
from xml.parsers.expat import ExpatError

CACHE = Path(__file__).resolve().parent / ".cache"
ROOTS = {"user": Path.home() / "Library/Audio/Plug-Ins/VST3",
         "system": Path("/Library/Audio/Plug-Ins/VST3")}
SCANNER = CACHE / "scanner"
MAX_RESULT = 65536
MAX_BUNDLES = 512


class LocalPaths:
    def __init__(self):
        self.check = ctypes.CDLL(str(CACHE / "local.dylib")).local_path
        self.check.argtypes = [ctypes.c_char_p]
        self.check.restype = ctypes.c_int

    def allowed(self, path):
        return (path.is_absolute() and ".." not in path.parts and
                all(self.check(os.fsencode(p)) for p in [*reversed(path.parents), path]))

    def candidates(self, roots):
        pending = list(roots)
        found = []
        skipped = 0
        visited = 0
        while pending:
            directory = pending.pop()
            if not self.allowed(directory):
                skipped += 1
                continue
            try:
                with os.scandir(directory) as entries:
                    for entry in entries:
                        visited += 1
                        if visited > 10000:
                            raise ValueError("limit")
                        path = Path(entry.path)
                        if not self.check(os.fsencode(path)):
                            skipped += 1
                        elif entry.is_dir(follow_symlinks=False):
                            if path.suffix.lower() == ".vst3":
                                if len(found) >= MAX_BUNDLES:
                                    raise ValueError("limit")
                                found.append(path)
                            else:
                                pending.append(path)
            except OSError:
                skipped += 1
        return sorted(found), skipped


async def run_child(command, timeout=10):
    # No inherited terminal, WebSocket handles or manager environment.
    child = await asyncio.create_subprocess_exec(
        *command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
        env={"PATH": "/usr/bin:/bin", "HOME": str(Path.home())}, cwd="/",
        start_new_session=True, limit=MAX_RESULT)
    finished = False
    try:
        async with asyncio.timeout(timeout):
            try:
                await child.stdout.readexactly(MAX_RESULT + 1)
                return None, "invalid"
            except asyncio.IncompleteReadError as eof:
                data = eof.partial
            await child.wait()
            finished = True
    except TimeoutError:
        return None, "timeout"
    finally:
        if not finished:
            with suppress(ProcessLookupError):
                os.killpg(child.pid, signal.SIGKILL)
            with suppress(TimeoutError):
                async with asyncio.timeout(1):
                    while await child.stdout.read(8192):
                        pass
                    await child.wait()
    if child.returncode:
        return None, "crash" if child.returncode < 0 else "invalid"
    try:
        items = json.loads(data)
        if not isinstance(items, list) or len(items) > 128:
            raise ValueError
        result = []
        for item in items:
            cid, name = item["cid"], item["name"]
            if not re.fullmatch("[0-9A-F]{32}", cid) or not isinstance(name, str):
                raise ValueError
            if not 0 < len(name) <= 128 or not name.isprintable() or "/" in name or "\\" in name:
                raise ValueError
            result.append({"cid": cid, "name": name})
        return result, None
    except (ValueError, TypeError, KeyError, RecursionError):
        return None, "invalid"


def identity(paths, bundle):
    info = bundle / "Contents/Info.plist"
    if not paths.allowed(info) or not info.is_file() or info.stat().st_size > 1024 * 1024:
        raise ValueError
    metadata = plistlib.loads(info.read_bytes())
    name = metadata.get("CFBundleExecutable") if isinstance(metadata, dict) else None
    if not isinstance(name, str) or not name or Path(name).name != name:
        raise ValueError
    binary = bundle / "Contents/MacOS" / name
    if not paths.allowed(binary) or not binary.is_file():
        raise ValueError

    def stamp(path):
        st = path.stat()
        return st.st_dev, st.st_ino, st.st_mtime_ns, st.st_size
    return binary, (stamp(bundle), stamp(info), stamp(binary))


class Discovery:
    def __init__(self, roots):
        self.roots = roots
        self.paths = LocalPaths()
        self.quarantine = {}
        self.instruments = {}

    async def inspect(self, bundle, retry):
        try:
            binary, stamp = identity(self.paths, bundle)
            if not retry and self.quarantine.get(bundle) == stamp:
                return [], "quarantined"
            items, error = await run_child([SCANNER, bundle, binary])
            if identity(self.paths, bundle) != (binary, stamp):
                return [], "changed"
            if error:
                self.quarantine[bundle] = stamp
                return [], error
            self.quarantine.pop(bundle, None)
            for item in items:
                self.instruments[item["cid"]] = (bundle, binary, stamp)
            return items, None
        except (OSError, ValueError, plistlib.InvalidFileException, OverflowError, ExpatError, RecursionError):
            return [], "invalid"

    def resolve(self, cid):
        bundle, binary, stamp = self.instruments[cid]
        if identity(self.paths, bundle) != (binary, stamp):
            raise ValueError("changed")
        return bundle, binary, stamp

    async def scan(self, retry=False):
        self.instruments.clear()
        bundles, skipped = await asyncio.to_thread(self.paths.candidates, self.roots)
        state = {"done": 0, "total": len(bundles), "skipped": skipped}
        yield {"type": "progress", **state}
        classes = {}
        duplicates = set()
        for bundle in bundles:
            items, error = await self.inspect(bundle, retry)
            for item in items:
                cid = item["cid"]
                if cid in classes:
                    duplicates.add(cid)
                classes[cid] = item
            state["done"] += 1
            yield {"type": "progress", **state, "error": error,
                   "candidate": bundle.name[:128] if error else None}
        # Never silently choose between installations advertising the same ID.
        for cid in duplicates:
            self.instruments.pop(cid, None)
        result = [item for cid, item in classes.items() if cid not in duplicates]
        yield {"type": "complete", **state, "duplicates": len(duplicates), "items": result}
