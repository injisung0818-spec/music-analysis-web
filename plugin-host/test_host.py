import asyncio
import json
from pathlib import Path
import plistlib
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosedError, InvalidStatus

from discovery import Discovery, run_child
from renderer import HEADER, validate
from manager import Manager, ORIGINS, request


class FakeScan:
    def __init__(self):
        self.stopped = asyncio.Event()

    async def scan(self, retry):
        try:
            yield {"type": "progress", "done": 0, "total": 1}
            await asyncio.sleep(10)
        finally:
            self.stopped.set()


class Protocol(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.manager = Manager(FakeScan(), ORIGINS[0], lambda code: None)
        self.manager.issue()
        self.server = await self.manager.server(0)
        address, self.port = self.server.sockets[0].getsockname()
        self.assertEqual(address, "127.0.0.1")

    async def asyncTearDown(self):
        self.server.close()
        await self.server.wait_closed()

    def client(self, origin=ORIGINS[0], host="127.0.0.1", path="/plugins"):
        return connect(f"ws://{host}:{self.port}{path}", host="127.0.0.1", port=self.port,
                       origin=origin, proxy=None)

    async def pair(self, ws):
        await ws.send(json.dumps(dict(v=1, id=1, type="pair", code=self.manager.code)))
        response = json.loads(await ws.recv())
        self.assertEqual(response["type"], "ready")
        self.assertNotIn("items", response)
        return response["session"]

    async def rejected(self, ws):
        with self.assertRaises(ConnectionClosedError):
            await ws.recv()
        self.assertEqual(ws.close_code, 1008)

    async def test_upgrade_rejects_origin_host_and_query(self):
        for args in ({"origin": None}, {"origin": ORIGINS[1]}, {"origin": "null"},
                     {"host": "localhost"}, {"path": "/plugins?test=1"}):
            with self.assertRaises(InvalidStatus) as error:
                async with self.client(**args):
                    self.fail()
            self.assertEqual(error.exception.response.status_code, 403)

    def test_pcm_order_size_and_generation(self):
        previous = (1, 256)
        for data in (HEADER.pack(1, 256, 0), HEADER.pack(1, 384, 1), b"",
                     HEADER.pack(0, 512, 0), HEADER.pack(2, 128, 257) + bytes(257*8)):
            with self.assertRaises(ValueError):
                validate(data, previous)
        self.assertEqual(validate(HEADER.pack(2, 128, 0), previous), (2, 128))

    async def test_audio_grant_single_use_and_session_lifetime(self):
        cid = "A"*32

        async def scan(retry):
            yield {"type":"complete", "items":[dict(cid=cid, name="Keys")]}

        async def render(ws, discovery, selected, rate):
            await ws.send(json.dumps([selected, rate]))
            await ws.wait_closed()

        self.manager.discovery.scan = scan
        with self.assertRaises(InvalidStatus):
            async with self.client(origin="null", path="/pcm"):
                self.fail()
        with patch("manager.stream", render):
            async with self.client() as control, self.client(path="/pcm") as audio:
                session = await self.pair(control)

                async def command(i, kind, **extra):
                    await control.send(json.dumps(dict(v=1, id=i, session=session, type=kind, **extra)))
                    return json.loads(await control.recv())

                await command(2, "scan")
                for i, key, rate in [(3, "B"*32, 48000), (4, cid, 1234)]:
                    self.assertEqual((await command(i, "ticket", cid=key, rate=rate))["type"], "denied")
                grant = await command(5, "ticket", cid=cid, rate=48000)
                auth = json.dumps(dict(v=1, id=1, type="pcm", ticket=grant["ticket"]))
                await audio.send(auth)
                self.assertEqual(json.loads(await audio.recv()), [cid, 48000])
                async with self.client(path="/pcm") as replay:
                    await replay.send(auth)
                    await self.rejected(replay)
                await command(6, "ticket", cid=cid, rate=48000)
                await control.close()
                await asyncio.wait_for(audio.wait_closed(), 2)
                self.assertFalse(self.manager.tickets)

    async def test_pair_required_expired_and_timeout(self):
        for msg in (dict(type="list"), dict(type="pair",code="wrong")):
            async with self.client() as ws:
                await ws.send(json.dumps(dict(v=1, id=1, **msg)))
                await self.rejected(ws)
        self.manager.expires = 0
        async with self.client() as ws:
            await ws.send(json.dumps(dict(v=1, id=1, type="pair", code=self.manager.code)))
            await self.rejected(ws)
        self.manager.auth_timeout = .05
        async with self.client() as ws:
            await self.rejected(ws)

    async def test_one_time_session_and_sequence(self):
        code = self.manager.code
        async with self.client() as ws:
            token = await self.pair(ws)
            async with self.client() as second:
                await second.send(json.dumps(dict(v=1, id=1, type="pair", code=code)))
                await self.rejected(second)
            msg = json.dumps(dict(v=1, id=2, type="list", session=token))
            await ws.send(msg)
            self.assertEqual(json.loads(await ws.recv())["items"], [])
            await ws.send(msg)
            await self.rejected(ws)
        async with self.client() as ws:
            await self.pair(ws)
            await ws.send(json.dumps(dict(v=1, id=2, type="list", session=token)))
            await self.rejected(ws)

    def test_version_and_request_id(self):
        for v, number in [(2,1), (True,1), (1,False), (1,0), (1,1.1), (1,"1")]:
            with self.assertRaises(ValueError):
                request(json.dumps(dict(v=v, id=number)), 0)

    async def test_cancel_scan_and_reject_arbitrary_paths(self):
        async with self.client() as ws:
            token = await self.pair(ws)
            for number, command, reply in [(2,"scan","progress"), (3,"cancel","cancelled")]:
                await ws.send(json.dumps(dict(v=1, id=number, type=command, session=token)))
                event = json.loads(await ws.recv())
                self.assertEqual((event["type"], event["id"]), (reply, number))
            self.assertTrue(self.manager.discovery.stopped.is_set())
            await ws.send(json.dumps(dict(v=1, id=4, type="scan", session=token, path="/")))
            await self.rejected(ws)


class Scanner(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name).resolve()
        self.root = self.base / "approved"
        self.bundle = self.root / "Vendor" / "Unit.vst3"
        self.binary = self.bundle / "Contents/MacOS/Test"
        self.binary.parent.mkdir(parents=True)
        self.binary.touch()
        (self.bundle/"Contents/Info.plist").write_bytes(plistlib.dumps({"CFBundleExecutable":"Test"}))
        self.discovery = Discovery([self.root])

    async def result(self, retry=False):
        events = [e async for e in self.discovery.scan(retry)]
        return events[1], events[-1]

    async def test_paths_and_invalid_bundle(self):
        outside = self.base / "Outside.vst3"
        outside.mkdir()
        (self.root/"link").symlink_to(outside)
        self.assertEqual(self.discovery.paths.candidates([self.root]), ([self.bundle],1))
        self.assertFalse(self.discovery.paths.allowed(self.root/".."/"Outside.vst3"))
        self.binary.unlink()
        self.binary.symlink_to(outside)
        with patch("discovery.run_child") as run:
            self.assertEqual((await self.result())[0]["error"], "invalid")
            run.assert_not_called()

    async def test_rejected_volume_is_never_enumerated(self):
        paths = self.discovery.paths
        check = paths.check
        def local_only(path):
            return False if path == bytes(self.root) else check(path)
        with patch.object(paths, "check", local_only), patch("discovery.os.scandir") as scan:
            self.assertEqual(paths.candidates([self.root]), ([], 1))
            scan.assert_not_called()

    async def test_recheck_identity_before_render(self):
        cid = "A"*32
        with patch("discovery.run_child", return_value=([dict(cid=cid,name="Keys")],None)):
            await self.result()
        self.assertEqual(self.discovery.resolve(cid)[1], self.binary)
        self.binary.write_bytes(b"changed")
        with self.assertRaises(ValueError):
            self.discovery.resolve(cid)

    async def test_changed_executable_drops_results(self):
        async def changed(command):
            self.binary.write_bytes(b"updated")
            return [{"cid": "A"*32, "name": "Piano"}], None
        with patch("discovery.run_child", changed):
            progress, result = await self.result()
            self.assertEqual(progress["error"], "changed")
            self.assertEqual(result["items"], [])

    async def test_multiple_instruments_duplicate_names_and_ambiguous_cid(self):
        items = [dict(cid=key*32, name="Piano") for key in "AB"]
        with patch("discovery.run_child", return_value=(items,None)):
            self.assertEqual((await self.result())[1]["items"], items)
        with patch("discovery.run_child", return_value=(items + items[:1],None)):
            result = (await self.result())[1]
            self.assertEqual(result["items"], items[1:])
            self.assertEqual(result["duplicates"], 1)

    async def test_crash_quarantine_and_retry(self):
        with patch("discovery.run_child", return_value=(None, "crash")) as run:
            self.assertEqual((await self.result())[0]["error"], "crash")
            self.assertEqual((await self.result())[0]["error"], "quarantined")
            self.assertEqual(run.await_count, 1)
            await self.result(True)
            self.binary.write_bytes(b"changed")
            await self.result()
            self.assertEqual(run.await_count, 3)

    async def test_child_exit_timeout_and_bad_results(self):
        for code, reason in [('import os; os.kill(os.getpid(),9)', "crash"),
                             ('import time; time.sleep(5)', "timeout"),
                             ('print("bad")', "invalid"), ('print("x"*100000)', "invalid")]:
            _, error = await run_child([sys.executable, "-c", code], .4)
            self.assertEqual(error, reason)

    async def test_cancel_child(self):
        task = asyncio.create_task(run_child([sys.executable, "-c", "import time; time.sleep(10)"]))
        await asyncio.sleep(.1)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await asyncio.wait_for(task, 2)
