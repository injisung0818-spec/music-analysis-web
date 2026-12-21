# Local VST3 host

This optional companion runs separately from the analysis backend. The first implementation targets **macOS arm64**. The scanner identifies instruments. Each activated track uses a dedicated renderer and returns stereo audio to the editor’s Web Audio mixer.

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

## Control and PCM protocol v1

The loopback manager exposes `ws://127.0.0.1:18333/plugins` for control and `/pcm` on the same port for audio. Host, path and exact Origin are required. Never include secrets in URLs or logs. A user authorizes the UI and roots at launch. WebSocket transport is unencrypted loopback, so use a trusted local account and UI. Authentication cannot protect an already compromised browser or machine.

| Request | Payload in addition to integer v=1, increasing positive integer id and type | Response types |
|---|---|---|
| pair | code from terminal, within 8 seconds of opening | ready with connection-bound session, formats and pcm=1 |
| scan, retry | session | progress, complete, failed |
| cancel | session | cancelled |
| ticket | session, scanned cid and context rate | ticket or denied |
| list | session | list with this connection's last completed catalog |

The browser uses the request ID as the scan generation. A new scan cancels the old task. Only the current connection and current ID may publish results. A request is at most 1 KiB. Invalid authentication, fields, sequence or excessive request frequency close the connection. No client-supplied paths are accepted. Each saved track has an optional `plugin` object containing only `format` (vst3), `cid` (32 uppercase hex characters) and `name`. Built-in program and kit choices stay intact. The editor checks availability against the current catalog. Missing devices never cause automatic substitution by name.

Choose **활성화** after selecting a trusted instrument. Only the assignment persists. Each PCM socket must send a v1 JSON message of type `pcm` with an integer id and a single-use ticket within eight seconds. The ticket expires after eight seconds and binds the scanned class and sample rate to the current control session. Closing that session invalidates grants and closes its streams. Up to eight streams and outstanding grants combined are allowed. This limit does not guarantee real-time performance.

The manager rechecks file identity and starts a separate renderer. It resolves the CID and verifies the executable stamp before instantiation. After setup and one warm-up block the manager returns `renderReady` with the context rate (44100, 48000, 88200 or 96000 Hz), 128 frames, two channels and reported latency in frames. A Worker requests blocks in little-endian binary format.

| Direction | Fields |
|---|---|
| Browser to host | generation u32, first output frame u64, count u32, up to 256 events |
| Each event | sample offset u16, channel, pitch, velocity and flags as four bytes (bit 0 On, bit 1 live), key ID u16 |
| Host to browser | generation u32, first output frame u64, 128 interleaved Float32 stereo pairs |

The AudioWorklet requests six blocks ahead. It discards late data, plays silence on underflow and reports missing blocks in the mixer. The first delivered block enables routing. Stop and seek discard previous timeline events and buffered PCM. Live notes keep independent ownership until key release or input disconnect. The track channel is used for both sources. Overlapping owners of the same key share one voice until the final release. The player compensates reported latency on the timeline, applies CC7 once at the track gain and sends velocity once to the instrument. Preview and pitch bends use built-in playback. MIDI program changes do not select external presets.

If rendering fails, latency exceeds 80 ms or changes, or PCM is continuously missing for half a second, the affected track resumes with built-in sounds. Held keys and remaining pitched notes can restart with a different attack. Instrument tails and phase cannot be reconstructed. Reactivate explicitly after recovery. An instrument with an empty default patch can return valid silent audio. There is no patch editor, preset recall, multi-output routing or native audio-device selection.

## Playback checks for #44

The production UI ran in Chrome 159.0.8154.108 on macOS 27.2.1 (26B131), Apple M5, at 48 kHz. A virtual CoreMIDI source played CHIMERA 0.2.1. Both CHIMERA and Analog Lab V 5.12.4.6686 produced nonzero samples at separate worklet outputs during piano roll playback and after seeking. They reported 0 and 48 frames of internal latency respectively. Killing the CHIMERA renderer during recording left Analog Lab V playing and the recording clock advancing. The next live key sounded through the built-in path. Disconnecting the manager restored both tracks to built-in output.

For 36 isolated Note On events, an AnalyserNode tapped CHIMERA before the mixer. The first sample above 0.0001 in absolute value was located by polling its 2048-sample window. These estimates include polling uncertainty. The second row maps that frame with getOutputTimestamp() and uses the browser callback time as the input reference. It excludes physical key travel and does not measure a speaker or the downstream compressor.

| Interval | Median | p95 | Maximum |
|---|---:|---:|---:|
| Browser MIDI callback to worklet signal on AudioContext clock | 16.33 ms | 17.00 ms | 19.21 ms |
| Browser MIDI callback to estimated device time for that frame | 189.87 ms | 192.09 ms | 192.76 ms |

At the last pre-playback counter sample CHIMERA missed 121 of 10,875 blocks and Analog Lab V missed 0 of 1,125. A shorter run missed 82 of 4,500 and 16 of 1,125 respectively. Counts include startup after the first requested deadline. Missing audio is replaced with silence. The device-time estimate exceeds the [research target](../docs/vst3-au-host-research.md). Treat this as experimental. The output device model, physical USB input, hardware loopback, 1,000-event and ten-minute runs, concurrent analysis load, cross-track onset error, other rates and other platforms remain unverified.
