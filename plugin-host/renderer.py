"""One authenticated socket and one child per track. No audio on disk."""
import asyncio
from contextlib import suppress
import json
import os
from pathlib import Path
import signal
import struct
import time

from discovery import CACHE

FRAMES = 128
RATES = (44100, 48000, 88200, 96000)
HEADER = struct.Struct("<IQI")  # generation, first output frame, event count


def validate(data, previous):
    if not isinstance(data, bytes) or len(data) < HEADER.size:
        raise ValueError
    generation, frame, count = HEADER.unpack_from(data)
    if (generation < 1 or (generation, frame) <= previous or frame >= 2**53
            or count > 256 or len(data) != HEADER.size + count * 8):
        raise ValueError
    return generation, frame


async def stream(ws, discovery, cid, rate):
    bundle, binary, stamp = discovery.resolve(cid)
    child = await asyncio.create_subprocess_exec(
        CACHE / "renderer", bundle, binary, cid, str(rate), ":".join(map(str, stamp[2])),
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL, start_new_session=True, cwd="/",
        env={"PATH": "/usr/bin:/bin", "HOME": str(Path.home())})
    try:
        ready = await asyncio.wait_for(child.stdout.readexactly(4), 15)
        latency, = struct.unpack("<I", ready)
        if latency > rate * .08 or discovery.resolve(cid) != (bundle, binary, stamp):
            raise ValueError
        await ws.send(json.dumps(dict(v=1, type="renderReady", frames=FRAMES, channels=2,
                                      rate=rate, latency=latency)))
        previous = (0, 0)
        since, count = time.monotonic(), 0
        async for data in ws:
            previous = validate(data, previous)
            if time.monotonic() - since > 1:
                since, count = time.monotonic(), 0
            count += 1
            if count > rate // FRAMES + 128:
                raise ValueError
            child.stdin.write(data[12:])
            pcm = await asyncio.wait_for(child.stdout.readexactly(FRAMES * 8), 1)
            await ws.send(data[:12] + pcm)
    finally:
        child.stdin.close()
        try:
            await asyncio.wait_for(child.wait(), .5)
        except TimeoutError:
            with suppress(ProcessLookupError):
                os.killpg(child.pid, signal.SIGKILL)
            await child.wait()
