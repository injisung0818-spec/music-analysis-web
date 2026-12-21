# Local VST3 discovery manager

This optional companion runs separately from the analysis backend. The first implementation targets **macOS arm64**. It discovers and identifies instruments. Playback still uses the editor's Web Audio engine.

## Build and run

From the repository root, install the Xcode Command Line Tools, Git, Python 3.11 and the frontend dependencies. The first build downloads the pinned SDK headers and Python package. Launch the UI and the manager in separate terminals.

```sh
npm --prefix frontend run dev -- --host 127.0.0.1 --port 18334 --strictPort
```

```sh
cd plugin-host
./build.sh
.cache/venv/bin/python -m unittest -v
.cache/venv/bin/python manager.py --origin http://127.0.0.1:18334 --allow system
```

- Open [the local UI](http://127.0.0.1:18334). Use the same origin to reopen IndexedDB projects. The browser keeps data for different hosts or ports separate.
- Specify at least one approved root. Use `--allow system` for `/Library/Audio/Plug-Ins/VST3`, `--allow user` for `~/Library/Audio/Plug-Ins/VST3`, or both flags. The manager also accepts a single explicitly selected UI origin of `http://127.0.0.1:8282` or `http://localhost:8282` (default). Bind that UI to loopback as well.
- In MIDI mode open **가상악기**, enter the current terminal code, select **연결** and **악기 검색**. Reopen the panel to cancel or retry. Pick a class in a track and save the edit. A code is single-use, expires after 120 seconds and rotates after five failed attempts. One client at a time. Disconnect or exit MIDI mode for a new code. Stop the manager with Ctrl+C.
- The build checks [VST SDK 3.8.1 build 84](https://github.com/steinbergmedia/vst3sdk/tree/v3.8.1_build_84) at `3cdf9ca5d1f5b1b21e0a86832aa4abe55607bd96` and [pluginterfaces](https://github.com/steinbergmedia/vst3_pluginterfaces/tree/4f547e8e102b47de4a8b8aaf343c73b700786372) at `4f547e8e102b47de4a8b8aaf343c73b700786372`. Both use MIT. Retain the [SDK notice](https://github.com/steinbergmedia/vst3sdk/blob/v3.8.1_build_84/LICENSE.txt) and [interface notice](https://github.com/steinbergmedia/vst3_pluginterfaces/blob/4f547e8e102b47de4a8b8aaf343c73b700786372/LICENSE.txt) when redistributing applicable code. [websockets 16.1.1](https://pypi.org/project/websockets/16.1.1/) is installed in the private virtual environment. Build products, upstream checkouts and their notices stay under ignored `.cache/`. No third-party instrument is bundled.

## Trust boundary and recovery

Only scan folders containing trusted instruments. Discovery **executes installed code**. The manager rejects symlinks and nonlocal filesystems when traversing candidates and checking the property list and executable. Do not change files during a scan. It compares file identities before and after inspection. These checks cannot prevent every concurrent replacement or constrain the code a loaded third-party module runs. The individual child has ordinary user privileges. Process separation limits crash propagation but provides no OS sandbox, signature guarantee or restrictions on the plug-in's own network or filesystem access. Some instruments may require activation.

A child receives the local bundle and binary paths, a minimal environment and no WebSocket handles. The manager only accepts bounded JSON results. The scanner uses the VST3 factory v2 class metadata and checks instrument classification, event input and audio output after initialization. No native rendering, plug-in editor window or audio-device setup is requested. Unsupported modules may fail or return no instruments. At most 10,000 directory entries, 512 candidate bundles and 128 returned classes per bundle are accepted. The scan is sequential. A crash, bad scanner response or 10-second timeout quarantines the unchanged candidate in manager memory. **격리 항목 재시도** explicitly scans again including quarantined entries. A malformed bundle rejected before loading stays excluded. No file is moved or deleted. Duplicate CIDs are withheld. Multiple distinct CIDs with the same name remain selectable.

## Protocol v1 and handoff to #44

The manager listens on `ws://127.0.0.1:18333/plugins` only. Host, path and exact Origin are required. Never include secrets in URLs or logs. A user authorizes the UI and roots at launch. WebSocket transport is unencrypted loopback, so use a trusted local account and UI. Authentication cannot protect an already compromised browser or machine.

| Request | Payload in addition to integer v=1, increasing positive integer id and type | Response types |
|---|---|---|
| pair | code from terminal, within 8 seconds of opening | ready with connection-bound session and formats |
| scan, retry | session | progress, complete, failed |
| cancel | session | cancelled |
| list | session | list with this connection's last completed catalog |

The browser uses the request ID as the scan generation. A new scan cancels the old task. Only the current connection and current ID may publish results. A request is at most 1 KiB. Invalid authentication, fields, sequence or excessive request frequency close the connection. No client-supplied paths are accepted. Each saved track has an optional `plugin` object containing only `format` (vst3), `cid` (32 uppercase hex characters) and `name`. Built-in program and kit choices stay intact. The editor checks availability against the current catalog. Missing devices never cause automatic substitution by name.

For #44, resolve the CID again inside the manager and recheck the local file identity before creating a separate renderer. Add a new capability negotiation and renderer-ready acknowledgement. The discovery scanner exits after enumeration and cannot be reused as a renderer. Define session-scoped instance handles, timestamped event queues, separate PCM authorization, clock alignment, stale-generation rejection, note cleanup and per-track fallback before switching off built-in playback. See the [design and test plan](../docs/vst3-au-host-research.md).
