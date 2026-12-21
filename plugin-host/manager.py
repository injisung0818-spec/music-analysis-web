"""Standalone, single-client VST3 discovery service. Never runs an analysis job."""
import argparse
import asyncio
from contextlib import suppress
from http import HTTPStatus
import json
import logging
import platform
import secrets
import time

from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

from renderer import RATES, stream
from discovery import Discovery, ROOTS, SCANNER

PORT = 18333
ORIGINS = ("http://localhost:8282", "http://127.0.0.1:8282", "http://127.0.0.1:18334")


def request(raw, previous):
    if not isinstance(raw, str) or len(raw.encode()) > 1024:
        raise ValueError
    data = json.loads(raw)
    if not isinstance(data, dict) or type(data.get("v")) is not int or data["v"] != 1:
        raise ValueError
    if type(data.get("id")) is not int or not previous < data["id"] <= 2147483647:
        raise ValueError
    return data


def matches(value, expected):
    return isinstance(value, str) and value.isascii() and secrets.compare_digest(value, expected)


class Manager:
    def __init__(self, discovery, origin, display):
        self.discovery = discovery
        self.origin = origin
        self.display = display
        self.code = None
        self.failures = 0
        self.expires = 0
        self.auth_timeout = 8
        self.tickets = {}
        self.streams = set()

    def issue(self):
        self.code = secrets.token_hex(8)
        self.expires = time.monotonic() + 120
        self.failures = 0
        self.display(self.code)

    def upgrade(self, socket, req):
        address = f"127.0.0.1:{socket.local_address[1]}"
        if (req.path not in ("/plugins", "/pcm") or req.headers.get_all("Host") != [address]
                or req.headers.get_all("Origin") != [self.origin]
                or socket.remote_address[0] != "127.0.0.1"):
            return socket.respond(HTTPStatus.FORBIDDEN, "Forbidden")

    async def pcm(self, ws):
        try:
            data = request(await asyncio.wait_for(ws.recv(), self.auth_timeout), 0)
            if (set(data) != {"v", "id", "type", "ticket"} or data["type"] != "pcm"
                    or not isinstance(data["ticket"], str)):
                raise ValueError
            grant = self.tickets.pop(data["ticket"], None)
            if not grant or time.monotonic() >= grant[0] or len(self.streams) >= 8:
                raise ValueError
        except (ValueError, RecursionError, TimeoutError):
            await ws.close(1008, "Request rejected")
            return
        except ConnectionClosed:
            return
        self.streams.add(ws)
        render = asyncio.create_task(stream(ws, self.discovery, grant[1], grant[2]))
        closed = asyncio.create_task(ws.wait_closed())
        try:
            await asyncio.wait([render, closed], return_when=asyncio.FIRST_COMPLETED)
            if not render.done():
                render.cancel()
            with suppress(ConnectionClosed, asyncio.CancelledError):
                await render
        except Exception:
            await ws.close(1011, "Renderer unavailable")
        finally:
            closed.cancel()
            self.streams.discard(ws)

    async def handle(self, ws):
        if ws.request.path == "/pcm":
            return await self.pcm(ws)
        authenticated = False
        task = None
        catalog = []

        async def send(number, kind, **fields):
            await ws.send(json.dumps({"v": 1, "id": number, "type": kind, **fields}))

        async def scan(number, retry):
            nonlocal catalog
            try:
                async for event in self.discovery.scan(retry):
                    if event["type"] == "complete":
                        catalog = event["items"]
                    await send(number, event.pop("type"), **event)
            except ConnectionClosed:
                return
            except Exception:
                await send(number, "failed")

        async def cancel():
            if task:
                task.cancel()
                with suppress(asyncio.CancelledError, ConnectionClosed):
                    await task

        try:
            pair = request(await asyncio.wait_for(ws.recv(), self.auth_timeout), 0)
            if (set(pair) != {"v", "id", "type", "code"} or pair["type"] != "pair"
                    or not self.code or time.monotonic() >= self.expires
                    or not matches(pair["code"], self.code)):
                if self.code:
                    self.failures += 1
                    if self.failures >= 5:
                        self.issue()
                raise ValueError
            self.code = None
            authenticated = True
            token = secrets.token_urlsafe(32)
            last = pair["id"]
            del pair
            await send(last, "ready", session=token, pcm=1, formats=["macOS-arm64-vst3"])
            start = time.monotonic()
            count = 0
            async for raw in ws:
                if time.monotonic() - start > 1:
                    start, count = time.monotonic(), 0
                count += 1
                data = request(raw, last)
                kind, last = data.get("type"), data["id"]
                fields = {"v", "id", "type", "session"}
                if kind == "ticket":
                    fields.update(("cid", "rate"))
                if count > 12 or not matches(data.get("session"), token) or set(data) != fields:
                    raise ValueError
                if kind == "ticket":
                    now = time.monotonic()
                    self.tickets = {k:v for k,v in self.tickets.items() if v[0] > now}
                    cid, rate = data["cid"], data["rate"]
                    if (not any(item["cid"] == cid for item in catalog) or type(rate) is not int
                            or rate not in RATES or len(self.tickets) + len(self.streams) >= 8):
                        await send(last, "denied")
                        continue
                    ticket = secrets.token_urlsafe(32)
                    self.tickets[ticket] = now + 8, cid, rate
                    await send(last, "ticket", ticket=ticket)
                elif kind in ("scan", "retry"):
                    self.tickets.clear()
                    await cancel()
                    catalog = []
                    task = asyncio.create_task(scan(last, kind == "retry"))
                elif kind == "cancel":
                    await cancel()
                    await send(last, "cancelled")
                elif kind == "list":
                    await send(last, "list", items=catalog)
                else:
                    raise ValueError
        except (ValueError, TimeoutError, RecursionError):
            await ws.close(1008, "Request rejected")
        except ConnectionClosed:
            pass
        finally:
            await cancel()
            if authenticated:
                self.tickets.clear()
                await asyncio.gather(*(s.close(1001) for s in list(self.streams)), return_exceptions=True)
                self.issue()

    def server(self, port=PORT):
        # Do not let library diagnostics log HTTP headers or WebSocket frames.
        logger = logging.getLogger("plugin-host")
        logger.disabled = True
        return serve(self.handle, "127.0.0.1", port, process_request=self.upgrade,
                     origins=[self.origin], compression=None, max_size=2064, max_queue=4,
                     open_timeout=5, close_timeout=2, ping_interval=10, ping_timeout=10,
                     server_header=None, logger=logger)

    async def run(self):
        async with self.server():
            self.issue()
            while True:
                await asyncio.sleep(1)
                if self.code and time.monotonic() >= self.expires:
                    self.issue()


async def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow", action="append", choices=ROOTS, required=True)
    parser.add_argument("--origin", choices=ORIGINS, default=ORIGINS[0])
    args = parser.parse_args()
    if platform.system() != "Darwin" or platform.machine() != "arm64" or not SCANNER.is_file():
        parser.error("Build the macOS arm64 scanner first with ./build.sh")
    roots = [ROOTS[key] for key in dict.fromkeys(args.allow)]
    with open("/dev/tty", "w") as terminal:
        def display(code):
            print(f"Approved UI {args.origin} · Pair within 120 seconds: {code}", file=terminal, flush=True)
        await Manager(Discovery(roots), args.origin, display).run()


if __name__ == "__main__":
    with suppress(KeyboardInterrupt):
        asyncio.run(main())
