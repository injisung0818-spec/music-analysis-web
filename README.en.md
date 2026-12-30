# Local Music Analysis 1.0.0

[한국어](README.md) | **English** | [Terms of Use](TERMS.md#english)

[1.0.0 release notes](docs/releases/1.0.0.en.md) · [Run locally](#run-locally) · [Architecture](#architecture) · [Benchmarks](#performance-validation)

## Overview

A personal, local-first tool for musicians who want to understand a song and prepare material for an arrangement or remix. Upload an MP3 or WAV to inspect stems, waveforms, tempo, key, and chords on one DAW-style timeline. Listen to parts separately and export sample-aligned WAV or FLAC files, mixes, or MIDI drafts.

The project includes a React multitrack player, a Go job queue and cache, a Python audio pipeline, and Rust routines for waveform peaks and harmonic filtering. It uses pretrained Demucs and Basic Pitch models for stem separation and note inference, and librosa for music feature extraction.

## Features

| Feature | Details |
| --- | --- |
| MP3 / WAV upload | Processes either format as an asynchronous job. |
| Six-stem separation | When Demucs `htdemucs_6s` is installed: vocals, drums, bass, guitar, piano, and other. |
| Music analysis | Uses librosa for duration, BPM, beat grid, key/mode, and a chroma-based chord timeline. |
| MIDI generation | Local Basic Pitch and drum onset analysis produce individual and combined MIDI in original and beat-aligned versions. |
| DAW-style player | Per-stem mute, solo, volume, pan, waveform lanes, transport, metronome, and chord display. |
| Library | Keeps job names, folders, and pinned state in browser storage and can reopen completed jobs. |
| Export | Exports instrumentals, full or selected mixes, individual stems, and stem ZIPs as WAV, MP3, FLAC, or M4A. |
| Storage | Keeps separated PCM WAV and creates MP3, FLAC or M4A when requested. |
| Graceful fallback | Reports separation failures while continuing source tempo, key, and chord analysis. |

## Run locally

### Requirements

- Verified locally on Apple Silicon macOS with Chrome. Windows and Linux have not been validated for 1.0.0.
- Python 3.11 and npm
- Node.js 20+ for builds, 22.6+ for MIDI tests. Node.js 24 is recommended.
- FFmpeg with libmp3lame for MP3 conversion, audio mixing, and FLAC/M4A export

### Full demo on macOS

Run from the project root. On first launch, follow prompts for FFmpeg, optional analysis packages, and the Demucs model. MIDI transcription is enabled by default.

```bash
MUSIC_ENABLE_DEMUCS=1 ./start.command
```

1. Open `http://localhost:8282`, upload a short MP3 or WAV, and choose **Standard** quality.
2. When the six stem waveforms and chord timeline appear, solo a part and seek along the timeline. Song analysis appears below the selected song in the library.
3. Use the export panel to download WAV, MP3 or MIDI per part, the combined MIDI, or the complete ZIP. Expand the remaining options for mixes and audio-only archives.

The default Render deployment provides tempo, key, and chord analysis with Demucs disabled. See [Deployment](#deployment).

Stopping the launcher also stops the servers it started.

### Manual setup

Start the backend and frontend in separate terminals.

```bash
# Terminal 1 — Backend
cd backend
python3.11 -m venv .venv311
source .venv311/bin/activate
python -m pip install -r requirements.txt -r requirements-optional.txt
uvicorn app.main:app --reload --port 8000
```

```bash
# Terminal 2 — Frontend
cd frontend
npm ci
npm run dev -- --host localhost --strictPort
```

Open [http://localhost:8282](http://localhost:8282). Reuse the same address to access existing browser projects. The development server proxies `/api` requests to `http://127.0.0.1:8000`.

### Recommended analysis tools

Install these for accurate conversion, stem separation, analysis, and MIDI extraction.

```bash
# macOS example
brew install ffmpeg

# In the activated Python environment, from the project root
pip install -r backend/requirements-optional.txt
```

On Apple Silicon, use Python 3.11 and native arm64 PyTorch. `start.command` prompts to install missing packages and checks Demucs and its model cache. The first `htdemucs_6s` separation downloads model weights. To prepare the model in advance:

```bash
backend/.venv311/bin/python -c 'from demucs.pretrained import get_model; print(get_model("htdemucs_6s").sources)'
```

### Instruments in the Other stem

Select a song in the library and open **곡 분석 → 나머지 · 악기 후보** to see strings, synth, winds (brass and woodwinds) and organ ranked by confidence. **스템만 분리** skips detection. Use **곡 다시 분석** in the song menu to analyze a previously saved `other.wav`. The tags leave stem files and MIDI programs unchanged.

- LiteRT from `backend/requirements-optional.txt` runs YAMNet locally. The first analysis of an audible Other stem downloads and verifies the [4 MB model](https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite) and caches it at `backend/storage/models/yamnet.tflite` or under `models/` in `MUSIC_APP_DATA_DIR`. Audio stays local.
- For offline use, put the model in the cache first and set `HF_HUB_OFFLINE=1`. If the model is unavailable, other analysis continues. Check the installation and model, then retry with **곡 다시 분석**.
- Confidence averages each family's strongest 5% of audible windows (typically 4–8 windows). It measures model evidence and does not represent accuracy or mix volume. Scores below 10% and isolated spikes are hidden. Scores below 60% are marked **낮음** (low). Separation can route an instrument to another stem, and similar sounds such as synth pads and winds can be confused.
- The analysis API and `analysis.json` expose `other_instruments` with a status and ranked `candidates`, each containing `instrument` and `confidence` from 0 to 1. Skipped detection returns `null`.

### Local MIDI

Basic Pitch 0.4.0 includes model weights in the Python package. Prepare Demucs once using the command above. It caches weights under `~/.cache/huggingface/hub` or `~/.cache/torch/hub/checkpoints`. Docker uses `/app/storage/models`. Inference runs locally. The separation worker retains its model until the engine or device changes, cancellation or failure.

The default `midi=true` request includes music analysis. Only detected parts get Type 1, 960 PPQ files. Each part and `all_tracks.mid` has a corresponding `_quantized.mid` version. Both start at WAV time zero. The combined file includes only successful tracks. Use `GET /api/jobs/{job_id}/export/stems?mode=results` for WAV, MP3, MIDI and analysis JSON. Stem fields include `midi_status`, `midi_reason`, `note_count`, `midi_url` and `quantized_midi_url`. The top-level links are `all_midi_url` and `quantized_all_midi_url`.

Use **곡 다시 분석** in the song menu to recompute BPM, key and chords from the six stored stems. Existing MIDI and stems remain unchanged. Upload the original again if stems are missing. Manual BPM and key corrections remain active until reset.

**Compare BPM, key and chord candidates**

Open **곡 분석 → 분석 비교 및 수정** from the library. Use **곡 다시 분석** for older songs. Select a segment to jump to its start.

- **BPM** compares mean beat intervals, grid regression, autocorrelation and attack spacing in the mix and drums. Check the alternatives when half or double time is plausible. Local estimates appear when they differ by at least 10%. The server-generated MIDI retains a single tempo and absolute note timing.
- **Key** combines tuning-corrected mix, accompaniment and bass chroma. Compare the KK and Temperley choices and the three highest mean correlations. Different strong local keys suggest possible modulation.
- **Chords** follow beats, harmonic changes, bass notes and the surrounding progression. The zoomed-out timeline can show dominant chords. Expand **코드와 후보** for all intervals, including brief changes and alternative labels. `N` marks an unresolved chord.
- **Confidence** is a heuristic score from 0 to 1. It does not estimate the probability of a correct answer. Sparse beats, conflicting methods or close key and chord candidates reduce confidence. Low scores are marked below 0.60 for BPM and key and below 0.70 for chords.

Save either field to keep the correction for that song in this browser. **자동 분석값 복원** resets tempo segments, global BPM and key while retaining saved chord edits. [Scoring, evaluation, calibration and limitations](backend/music-evaluation.md)

**Edit and compare chord segments**

1. Open **곡 분석 → 코드 편집** in the library. Select even brief segments with the list or arrows. Review the key, meter and original confidence, then click a candidate or enter a chord. Use A–G with an optional `#` or `b`. Supported qualities include major (no suffix), `m`, `7`, `m7`, `maj7`, `dim`, `sus4`, `sus2`, `aug` and `add9`. Use `N` for silence.
2. Enter start and end times in seconds. Adjacent boundaries move together by default. Uncheck **이웃 구간 경계도 함께 이동** to edit them separately. Segments must have positive duration and cover the entire song from zero to the end without gaps or overlaps.
3. **원본 듣기** (Original) and **편집 듣기** (Edited) pause song playback and restart the same edited time window using the same synthesized tone. Press **미리듣기 중지** or close the editor to stop.
4. **코드 저장** (Save chords) updates the current chord and timeline and stores the edits per song in this browser. Closing discards unsaved changes. **원본 코드 복원** resets all chord edits for this song while keeping BPM and key corrections. If reanalysis changes the original labels or boundaries of edited segments, the editor warns you and skips the outdated edits. Original analysis, audio, MIDI and server exports stay unchanged.

**Generate MIDI accompaniment from chords**

1. In **곡 분석 → 코드 편집 → MIDI 반주**, choose a track name, instrument and velocity (1–127, default 88). The default block pattern holds all chord tones together until the next chord. The bar and beat patterns repeat the block at each respective boundary. Chord changes take effect immediately, including between beats. `N` creates rests. The key guides octave placement while preserving chord tones.
2. **원본 반주** (Original) and **편집 반주** (Edited) audition just the accompaniment in the same edited time window with the same instrument, pattern and velocity. Press **반주 중지** to stop. The existing chord preview buttons still use a simple synthesized tone.
3. **반주 생성 · 피아노 롤 열기** generates the whole song from the current draft. Use **코드 저장** separately to save the corrections. The editor first loads the song’s saved MIDI project, then its analysis MIDI if no edit exists. Accompaniment follows the saved project’s tempo and meter. If neither exists, it creates a 960 PPQ project using analysis and corrections. New projects prefer custom segments, then manual BPM, then local tempo estimates.
4. The new track uses an unused channel, excluding drum channel 10. Generation stops if no channel is free or every chord is silent. After confirmation, regeneration replaces only the marked accompaniment, including hand-edited notes on that track. Other tracks with the same name stay intact. Undo or redo the entire generation in one step.
5. Edit in the piano roll and click **저장** to keep notes and settings in the song’s browser project. Download **전체 MIDI** for the ensemble or use the track download in the mixer. Standard MIDI files retain notes and instrument programs but omit the generation marker and undo history.

Vocals and bass use monophonic lines with selected bends. Guitar, piano and other allow chords. Band attacks map to kick, snare and hi-hats on GM channel 10. The beat-aligned version snaps close attacks to sixteenths or triplets within 35 ms and 7.5% of one local beat. MIDI uses a single tempo. Question marks flag uncertainty. Meter selection covers 3/4 and 4/4 with a 4/4 fallback. Missing tempo uses 120 BPM without moving notes. Bleed, soft parts, double-time ambiguity and simultaneous percussion can produce errors.

When Other contains a strings candidate, local YAMNet checks relatively weak drum and guitar tracks for repeated orchestral sounds and, on drums, applause. Windows with evidence of the target instrument are protected. Quiet notes may still be missed and bleed can remain. If classification is unavailable, standard transcription continues. Existing MIDI exports and stem audio are unchanged.

From backend, run `python -m unittest discover -s tests -v` and `python tests/verify_downloads.py http://127.0.0.1:8000/api/jobs/JOB_ID`. Add `--source song.mp3 --soundfont GM.sf2` for FluidSynth comparison.

### MIDI mode and piano roll

**Local track effects**

In MIDI mode, choose **내 편집본** (My edit) and click **FX** beside a track name. Click **우회 중** (Bypassed) to enable a processor or **사용 중** (Active) to bypass it while retaining its values. Adjust sliders during playback. **초기화** (Reset) restores one processor to its bypassed defaults. **전체 초기화** (Reset all) does the same for all three processors on the open track.

| Processing order | Controls and defaults |
| --- | --- |
| EQ | Adjust the low (200 Hz), mid (1 kHz) and high (5 kHz) bands from −12 to +12 dB. All start at 0 dB. |
| Compressor | Starts with a −24 dB threshold, 4-to-1 ratio, 10 ms attack and 250 ms release. |
| Reverb | Mixes in a 1.6-second stereo room response generated in the browser. The default wet mix is 20% with a 6 kHz high cut. |

- Piano roll playback, live MIDI and virtual instrument output share the track chain, followed by the track fader, mute and solo. Reference audio bypasses track effects and joins MIDI at the existing shared compressor and master volume. Drum loops and instrument previews also use the track’s effect settings.
- Click **저장** (Save) to keep settings with the edited MIDI project in this browser. Older projects open with all effects bypassed. Each slider drag counts as one edit. After adjusting FX or track volume with the arrow keys, press **Ctrl+S** (**⌘S** on Mac) to save the project while the slider still has focus. Saving is disabled while viewing the original or recording. In staff view, open the **FX** panel to access project undo and redo. MIDI downloads exclude effects and rendered audio. Track volume still maps to CC7.
- Web Audio processes effects locally. Reverb on many tracks can increase processing load. Bypass unused effects to release resources.

**Drum steps**

1. In MIDI mode, open **내 편집본 → 드럼 스텝** (My edit → Drum steps). Choose a channel 10 track or click **드럼 트랙 추가** (Add drum track) if none exists. The rows use GM kicks (35, 36), snares (38, 40) and hi-hats (42, 44, 46).
2. Use **이전** (Previous), **다음** (Next) or **현재 마디** (Current bar) to navigate. The grid is shared with the piano roll. Sixteenth notes give 16 steps in 4/4 and 12 in 6/8. Triplet grids are available. A meter change starts a new bar.
3. Click an empty pad to add a hit at velocity 100 or a colored pad to delete it. Type 1–127 below the pad and press Enter to apply or Esc to cancel. Editing velocity keeps the original length. New hits end at the next step or the next same-pitch onset, whichever comes first. An earlier hit that still sounds blocks insertion.
4. Only exact grid onsets appear. Changing the grid never moves notes. Edit off-grid hits, stacked hits in the same cell and other percussion in the piano roll.
5. **드럼 루프 재생** (Loop drums) pauses song playback and repeats all hits in one bar of the selected track using the tempo map. Mute, solo and volume apply. Click **루프 정지** (Stop loop), change the bar, track or view, or start normal playback to stop looping. Bars shorter than 50 ms cannot loop.
6. Undo, redo and **저장** (Save) are shared with the piano roll. Download the track in the mixer or use **전체 MIDI** (Full MIDI). Repetitions do not duplicate notes in the file.

**Tempo and meter maps**

1. In **분석 비교 및 수정** (Compare and edit), enable **구간별 템포 보정** (Custom tempo segments). Add, change or delete start times in seconds and BPM values, then save. Turning segments off restores the stored global BPM. Clear it as well to use automatic estimates. Corrections affect the song display, metronome and new MIDI projects in this browser. Server analysis, server downloads and saved MIDI maps remain intact.
2. In **내 편집본** (My edit), seek to a position and open **템포·박자** (Tempo and meter). Edit tempo and meter independently. The first row of each stays at zero. Use 4–999 BPM, a numerator from 1 to 255 and a power-of-two denominator from 1 to 128. Two changes of the same kind cannot share a tick.
3. Analyzed songs and projects with attached reference audio use seconds. Both note endpoints, controllers, bends and other events move to the nearest new tick for their original time. The edit is rejected if rounding collapses a note. Standalone MIDI without reference audio keeps musical ticks and changes playback time.
4. **맵 적용** (Apply map) pauses playback and commits the entire map as one undo step. Click **저장** to keep it in this browser. Meter changes end the previous bar immediately and start a new downbeat. Tempo changes alone preserve bar boundaries. **메트로놈** (Metronome) clicks on each denominator unit and accents the first beat.
5. Full and single-track MIDI, staff notation, PDF and MusicXML use the current version’s map. Save before generating new chord accompaniment so it uses your latest map. Display rounding never changes MIDI ticks.

**Staff notation by track**

- In MIDI mode, select **오선보** (Staff) below the mixer. Pick one instrument from **악보 트랙** (Staff track) or the mixer, including a generated chord accompaniment. Playback follows the existing mute and solo settings.
- The blue line follows playback. Click a measure to seek to its start, except during recording. Measures wrap by available width, with up to 16 per page. Use **이전** (Previous), **다음** (Next) and **현재 마디** (Current measure) to navigate.
- The staff is read-only. Edit notes in **피아노 롤** (Piano roll) and switch back to see the changes. Switching views retains the transport position, selected notes, edit history and MIDI export data.
- Each track uses one treble or bass clef based on its register. The display supports single notes, chords, rests, dots, ties, ledger lines, sharps and naturals. Meter changes start new measures. The header shows quarter-note BPM and tempo changes within the measure. Rests complete the last bar.
- Display timing snaps to a 32nd-note grid. Groups with both internal divisions near thirds can appear as quarter through 32nd-note triplets. Very short notes and overlapping unisons are approximated. Independent voices, key-aware enharmonic spelling, pitch bends and irregular tuplets are unsupported. Conversion stops at 10,000 measures. For channel 10, use the GM percussion names in the piano roll.
- [Notation design (Korean)](docs/midi-notation.md) · [Third-party notices](frontend/public/notation-notices.txt)

**PDF and MusicXML for the selected track**

- Select a track under **오선보 → 악보 트랙** (Staff → Staff track). Finish any recording first. Both formats include all measures, even when the screen shows only 16.
- Choose **A4** or **Letter**, then **PDF 인쇄** (Print PDF). Allow pop-ups for this site if the preview does not open. Click **인쇄 / PDF 저장** (Print / Save PDF). Check the matching paper size, default scale and all pages, then select a printer or **Save as PDF**. The layout uses portrait orientation and 12 mm margins.
- **MusicXML 다운로드** (Download MusicXML) saves a single-part .musicxml file with meter, tempo and key changes for score editors. Print uses the same accidentals as the staff view.
- Both formats use the display timing and chord grouping described above. Original and edited MIDI data stay intact. Empty tracks, GM drums and scores exceeding 10,000 measures cannot be exported. See [export details and validation (Korean)](docs/midi-notation.md#악보-출력).

**Local instrument playback on Apple Silicon Macs**

In Chrome, play a VST3 instrument from the keyboard and piano roll together. This experimental feature may introduce latency and dropouts depending on the output device and system load. AU, Windows and Linux are unsupported. [Host setup and limitations](plugin-host/README.md) · [Design and validation plan (Korean)](docs/vst3-au-host-research.md)

1. Install the Xcode Command Line Tools, Git, Python 3.11 and frontend dependencies. From the project root, run these commands in separate terminals. The first build downloads the pinned VST SDK 3.8.1 build 84 and Python dependency.

   ```sh
   npm --prefix frontend run dev -- --host 127.0.0.1 --port 18334 --strictPort
   ```

   ```sh
   cd plugin-host
   ./build.sh
   .cache/venv/bin/python manager.py --origin http://127.0.0.1:18334 --allow system
   ```

2. This allows only `/Library/Audio/Plug-Ins/VST3`. Substitute `--allow user` for `~/Library/Audio/Plug-Ins/VST3` or supply both flags. Scanning runs installed code in separate processes without a filesystem or network sandbox. Approve only folders containing trusted instruments.
3. In the [local UI](http://127.0.0.1:18334), open **MIDI 모드 → 가상악기**, enter the one-time code displayed in the terminal within two minutes and click **연결 → 악기 검색** (Connect → Scan). Use **검색 취소** to cancel or **격리 항목 재시도** to retry items quarantined after a crash or timeout during this manager run.
4. Open a MIDI file, select instruments in the mixer and click **저장** (Save). Class IDs distinguish identical names. Reopen at the same origin and port to access the same browser storage. Missing instruments or a lost connection preserve the assignment and built-in playback. Standard MIDI exports omit plug-in assignments. Stop the manager with Ctrl+C.
5. Click **활성화** (Activate) in the mixer. **VST3 출력** indicates that keyboard and timeline events share that instrument. Hover over the status to check reported instrument latency and missed blocks. Click **비활성화** (Deactivate) to return to built-in sounds.
6. Built-in sounds remain in use during startup and on tracks with pitch bends. Renderer failure restores that track, while a manager disconnect restores all external tracks. Scan and activate again after reopening or reconnecting. Plug-in editors, preset storage and multiple outputs are unsupported.

**USB MIDI keyboard setup** — Open the app in Chrome over HTTPS or localhost. In MIDI mode, click **MIDI 입력 검색** (Search MIDI inputs), allow MIDI access, then choose your keyboard under **MIDI 입력 선택** (Select MIDI input). The list updates automatically. Select the keyboard again after unplugging it or leaving MIDI mode. If you denied access, allow MIDI in site settings and click **MIDI 재시도** (Retry MIDI). File editing works without permission or a device.

**Live keyboard playback** — Open a MIDI file and click a track name or lane. In **전체 합주** (All tracks), use the piano roll’s **음표 추가 트랙** (Add notes to track) selector. The arrow in the header points to the target track. If **연주 소리 켜기** (Enable live audio) appears, click it to start audio.

Play chords or repeat notes while the song plays. All input channels use the target track’s instrument. Drum tracks use the GM drum map. Velocity, track volume, mute, solo and master volume apply. Switching devices or target tracks releases held notes. Playing before recording starts leaves the score unchanged.

**Track volume and note velocity**

- **볼륨** (Volume) adjusts the level of the entire track while preserving note velocities. MIDI exports reflect this setting in channel volume (CC7).
- Drag **강세 ±** in the mixer to see the offset. Release to add or subtract that amount from every note on that track. The slider returns to center and the numbers show the updated velocity range. For example, adding 15 to 40 and 100 gives 55 and 115.
- Select notes in the piano roll to see their velocity below it. **강세 혼합** (Mixed velocities) shows the minimum and maximum. **절대값** (Absolute) sets all selected notes to one value. **상대값 ±** (Relative) adds the same offset to each note. Enter a number and press Enter or release the slider to apply.
- Results are limited to 1–127, so differences can shrink at either limit. Undo or redo a whole slider gesture in one step. Saving and exporting MIDI preserve the edited Note On velocities.

**Recording a MIDI keyboard**

1. In **내 편집본** (My edit), select an input device and target track, then move the playhead to the starting position.
2. Under **녹음 타이밍** (Recording timing), keep **원본 연주 타이밍** (Original timing, the default) or select **박자 정렬** (Quantize). Quantization uses the straight or triplet interval selected in the piano roll’s **격자** (Grid) menu, even when manual snapping is off.
3. Choose no count-in, one bar or two bars under **카운트인** and click **녹음 시작** (Start recording). The clicks follow the time signature and BPM at the starting position. The display counts down the remaining beats. Keys pressed during the count-in are ignored. Click **녹음 중지** (Stop recording) during the count-in to cancel.
4. Play when **녹음 중** (Recording) appears. Recording continues past the end of the song. Click **녹음 중지** to finish held notes and add the take to the piano roll. Switching or disconnecting the input device or changing the target track also ends the take on its original track.
5. Check the selected notes’ start ticks, lengths and velocities. Click **저장** (Save) or **전체 MIDI** (Export all tracks).

**Timing and overlaps** — The editor converts event times to ticks using the tempo map. Quantization moves only note starts to the nearest grid line, preserving tick lengths and velocities. The grid restarts at each time signature change. At the final positions, existing notes take priority over new notes of the same pitch on the same track. If two new notes overlap at the same pitch, the first one processed wins. The editor reports the number skipped. Chords and notes that meet exactly at their endpoints are allowed.

**Undoing a take** — One **실행 취소** (Undo) restores the previous score, note selection, target track and playhead. **다시 실행** (Redo) restores the same recorded result even if the grid has changed. Cancelled takes and takes with no added notes leave history unchanged.

Run `npm --prefix frontend ci` from the repository root, then restart the development server or rebuild. Editing and Web Audio playback run in the browser. Once the samples are installed, playback works offline without an external inference API.

**Instrument sounds** are selected in the track's voice menu. Local samples cover 14 piano, guitar, bass, string and synth voices plus 47 standard GM drum hits on channel 10 (notes 35–81). Pitch and bends change playback speed. Velocity controls gain. The built-in synth plays unsupported sounds, including rock, electronic and brush kits, and any note whose sample is missing or late. Exported MIDI files contain no sample audio, so other players may sound different.

Click **듣기** (Listen) beside a voice selector to hear a short phrase or drum pattern in that voice. Click **중지** (Stop) or preview another track to end the previous phrase. Previewing leaves the playhead and edit history unchanged. Adjust the preview with the MIDI master volume. Track volume, mute and solo apply only to song playback.

The optional [soundfont-for-samplers 0.0.3](https://www.npmjs.com/package/soundfont-for-samplers/v/0.0.3) package uses Frank Wen's [FluidR3](https://sources.debian.org/src/fluid-soundfont/3.1-6/COPYING/). It downloads about 104 MiB and occupies about 124.5 MiB after installation. Both `npm run dev` and `npm run build` prepare 355 MP3 files and the MIT notice in `frontend/public/midi-samples/`. When deploying, include `LICENSE.txt` with the rest of `dist/midi-samples/` (about 7.1 MiB).

**전체 볼륨** is set separately in each mode. Audio mode controls the stems and metronome, while MIDI mode controls sampled and synthesized MIDI and reference audio. Each level is retained when you switch modes.

1. Pick a transcribed song in **음원 모드** (audio) and switch to **MIDI 모드**. This opens the original-timing ensemble. **가져오기** imports a Standard MIDI File even without a song. Use a Type 0 or 1 file with PPQ timing up to 8 MB. You can also import the beat-aligned download.
2. The upper timeline previews the MIDI notes on each instrument track. Click a track name or its colored lane to show that track in the lower piano roll. Select **전체 합주** to show all tracks again. Click the upper time ruler to move the playhead. Drag the divider between the tracks and the piano roll up or down to resize them. When the divider has focus, use the Up and Down arrow keys. Channel 10 uses named drum rows. Click the bar, beat and time ruler to seek. Space toggles playback when the piano roll has keyboard focus. Track selection changes which notes appear in the piano roll. With no solo enabled, playback includes all unmuted tracks. M mutes a track and S solos it. Use the piano roll’s zoom-out button to see more of the timeline. **곡 전체 보기** fits the entire song to the available width.
3. Drag a note to change pitch or onset and drag either edge to resize. Double-click empty space or use the pencil to insert notes. In ensemble view, select the destination next to the pencil. The magnet switches between free placement and quarter through thirty-second grids including triplets. Changing the grid leaves existing notes in place.
4. Shift-click or drag a rectangle to select multiple notes. Enter exact pitch, start and length in ticks or set velocity for the whole selection below the roll. Use Ctrl/Cmd+A, C or V to select all, copy or paste at the playhead, Delete to remove, Ctrl/Cmd+Z to undo and Shift+Ctrl/Cmd+Z to redo.
5. Analysis and imported originals are read-only. In **내 편집본** (my edit), use **저장** or Ctrl/Cmd+S and reopen the song or select a saved project from the menu. Download the current version using a track's download icon or **전체 MIDI** for all tracks. The server analysis and results ZIP stay unchanged.

**Saving and recovering MIDI projects**

- Choose **내 편집본 → 저장** (My edit → Save) and check for **저장됨** (Saved). Use **저장한 MIDI 열기** (Open saved MIDI) in the same browser and origin. Each project keeps the original and edited scores separately. It restores notes, velocity, pitch bends, instrument programs, volume, mute, solo, tempo and meter changes, accompaniment settings, FX values and bypass states, and plug-in references. Undo history lasts for the current session.
- Project records use `formatVersion: 1`, independent of the IndexedDB schema version. The database stays in place. Unversioned projects migrate in memory on open and are upgraded on the next successful save. Missing effects default to bypass. Early accompaniment records with only a flag use held chords and the first note’s velocity (88 if empty) for future generation. Existing notes stay intact.
- The editor refuses to open or overwrite newer formats and records with invalid required data. For a newer format, update the app before reopening. Plug-in references contain only the format, class ID and name. Reference audio remains in a separate store.
- The project, its list entry and any temporary reference commit together on first save. If saving fails, the last saved copy and list entry remain intact. Current edits stay in memory. **Before closing or reloading**, check available storage and site permissions and retry. Download **전체 MIDI** (Full MIDI) if needed. MIDI downloads omit FX, plug-in assignments, mute, solo and reference audio.

**Recovering project audio and instruments**

- MIDI editing and saving remain available if the reference is missing or unreadable. Switch from the read-only original to **내 편집본** (your edit). Use **음원 재연결** or **음원 연결** to pick a local WAV or MP3 with the same start time. Once decoded, the audio is available immediately in **함께** (combined playback).
- **음원 임시 연결** means the reference is held in the current editing session. Click **저장** (Save) to keep it with the project. Opening another file, returning to audio mode or reloading without saving discards the temporary link. If saving fails, keep the editor open, check storage space and permissions, then retry.
- For previously saved projects, replacing a reference saves it immediately. File or storage errors leave the previous audio intact. Save MIDI changes separately with **저장**. Discarding a temporary link or saving MIDI alone preserves the original audio stored during analysis.
- For **미확인** (unverified), use **관리자 열기** to connect and scan. Check allowed folders and scan failures if necessary. **누락** (missing) means a successful scan did not find the saved class ID in those folders. After installation, use **재검색 → 활성화** (rescan, then activate). **설치 확인** means the scan found the instrument. Look for **VST3 출력** to confirm active output.
- Missing instruments and connection failures fall back to built-in sounds while retaining the saved selection. A matching name with a different ID never replaces it automatically. To use a substitute, select it on that track and save the project.

**Reference audio and storage** — Uploads with MIDI enabled, saved references and projects are stored in IndexedDB for the current browser and origin. Original, MIDI and combined playback share time zero. Older projects and browsers without storage space may offer a stem mix instead. Attach a browser-decodable WAV or MP3 with a matching start via **음원 연결**. The editor trash button deletes the local project and reference. Deleting the library song also removes that song's local data. Download your edits before clearing site data or switching origins.

**Format and limits** — Type 1 export retains the input PPQ, tempo and meter changes, channels, programs and pitch bends. Multichannel tracks are split by channel. Isolated notes carry bends when moved or resized. Polyphonic bends stay at their channel times. Choosing a new voice replaces program changes for that track. Volume scales CC7. Mute and solo affect monitoring only. The lightweight synth approximates GM families and does not emulate every controller, pedal or effect. Editing prevents ambiguous overlaps of equal pitches within one track.

From the root, run `npm --prefix frontend run build` and, with Node.js 22.6 or newer, `npm --prefix frontend run test:midi` for editing and round-trip tests.

## How to use

1. In the upload dialog, choose Standard or High Quality, select an MP3/WAV, then click **분석 시작** to start analysis. Standard uses shifts 1 and overlap 0.25; High Quality uses shifts 3 and overlap 0.50. High Quality takes longer and improvement varies by track.
2. Check the separation status. If separation fails, the error and BPM/key/chord analysis remain available. Stem playback and export require all six stems.
3. Choose an output format and export an instrumental, full mix, individual stems, or all six stems as a ZIP. Instrumental combines the five non-vocal stems. A shared gain reduction is applied only if the combined peak exceeds the limit. Player Solo/Mute/Volume/Pan settings do not affect exports.
4. Use WAV or FLAC for DAW editing to preserve sample alignment. WAV provides generated 24-bit PCM; FLAC losslessly compresses the same PCM samples. Existing AAC-only files can be converted, but lost signal cannot be restored. Waveforms for older jobs are generated on a new separation.

### Troubleshooting

| Symptom | Check |
| --- | --- |
| Stems are missing | Check the separation error, whether Demucs is enabled, and whether `htdemucs_6s` is installed. Source analysis still runs when separation fails. |
| Missing MIDI | Check the reason beside the part. Install requirements-optional.txt in the server environment and restart for missing models. Re-upload jobs from the older MIDI format. |
| MP3 upload or mix export fails | Run `ffmpeg -version` in the backend environment and confirm FFmpeg is available on PATH. |

## Architecture

This is the local hybrid-mode architecture. Standalone FastAPI mode uses the same Python pipeline and job storage format.

```mermaid
flowchart TD
    UI["React / TypeScript multitrack player"] <-->|"Upload, status, playback, export"| API["Go HTTP API / job queue"]
    API <-->|"Unix socket"| Worker["Python audio worker"]
    Worker --> FFmpeg["FFmpeg decoding / export"]
    Worker --> Demucs["Demucs six-stem separation / MLX, MPS, CPU"]
    Worker --> Librosa["librosa tempo, key, chords"]
    Worker --> MIDI["Basic Pitch MIDI transcription"]
    Worker --> Rust["Rust waveform peaks / harmonic filtering"]
    Worker --> Store["Local storage / analysis JSON, WAV, MIDI"]
    API <--> Store
```

| Design | Implementation |
| --- | --- |
| Go API + Python worker | Go handles streaming uploads, job limits, status, and audio ranges. Python uses the existing audio and ML libraries for inference and analysis. |
| Rust DSP + librosa | Rust handles the profiled median filter for harmonic separation and PCM waveform peaks. librosa handles STFT, chroma, and other music features. |
| Stem playback sync | The first playable stem is the clock for the timeline. Small drift is corrected through playback rate; drift over 75 ms seeks to the shared position. SVG waveform paths are recalculated only when waveform data or duration changes. |
| Stage caches | Stem identity includes input hash, engine, model, and quality. Music analysis has a separate cache. MIDI is reused only when the WAV, model details, and checksum match. |

## Performance validation

This compares the Rust harmonic filter, Core ML MIDI batching, and MIDI cache before and after optimization. The synthetic MP3s were processed on an Apple M5 with 16 GB memory using MLX Standard and real Basic Pitch MIDI inference. Times are medians of three upload-to-completion runs; uncached runs started after deleting prior results.

| Track length | Before, uncached | After, uncached | Reduction | Cache hit, before → after |
| --- | ---: | ---: | ---: | ---: |
| 1 minute | 7.84 s | 4.65 s | 40.7% | 2.30 → 0.27 s |
| 3 minutes | 17.81 s | 14.89 s | 16.4% | 9.03 → 0.66 s |
| 5 minutes | 36.35 s | 29.73 s | 18.2% | 18.88 → 0.94 s |

For a five-minute uncached track, harmonic filtering fell from 16.31 s to 1.59 s and Basic Pitch inference from 6.09 s to 2.45 s. MIDI post-processing still took 10.76 s after optimization.

BPM, key, chords, and waveform peaks matched for the benchmark inputs; stem WAV and MIDI files matched byte for byte. This comparison covers processing time on synthetic tracks and output equivalence before and after optimization. See [first-run timings and stage breakdown](backend/README.md#hybrid-pipeline-optimization).

## Outputs and storage

Each job creates files under `backend/storage/jobs/<job_id>/`. In deployment, set `MUSIC_APP_DATA_DIR` to change the storage location.

```text
backend/storage/jobs/<job_id>/
├── job.json                # Job status and warnings
├── analysis.json           # BPM, key, chords, waveform, asset URLs
├── stems/
│   ├── vocals.wav          # 24-bit PCM when separation succeeds
│   ├── drums.wav
│   ├── bass.wav
│   ├── guitar.wav
│   ├── piano.wav
│   └── other.wav
└── midi/
    ├── vocals.mid
    ├── drums.mid
    ├── bass.mid
    ├── guitar.mid
    ├── piano.mid
    ├── other.mid
    ├── all_tracks.mid
    └── *_quantized.mid
```

The separation model determines sample rate and channel layout. In the current model, six stereo 44.1 kHz, 24-bit WAVs use about 95 MB per minute. Temporary conversion and export files are removed; saved WAVs are deleted when a job is removed from the library.

Separation and analysis quality depend on the source mix, installed models and tools, and available compute. Treat chord/key estimates and automatic MIDI as starting points and review them by ear before commercial or precision work.

## Hybrid backend

```bash
brew install go rust
MUSIC_BACKEND=hybrid ./start.command
```

With Go 1.24 or later and Rust installed, the launcher builds the Go API, Rust waveform executable, and Rust DSP library. Existing binaries can also be used. Automatic mode selects an available hybrid backend and falls back to FastAPI if needed. Set `MUSIC_BACKEND=python` to explicitly use FastAPI. The browser URL is [localhost:8282](http://localhost:8282/). Stop an existing backend on port 8000 before switching modes.

| Location | Role |
| --- | --- |
| `backend/go` | Public HTTP API, streaming upload, bounded job queue, duplicate detection, cache listing, cancellation/deletion, audio range delivery, and DAW WAV ZIP |
| `backend/rust` | PCM WAV waveform peaks and median calculation for the harmonic filter |
| `backend/app/hybrid_worker.py` | Python worker receiving requests on a dedicated Unix socket |
| `backend/app/processor.py`, `separation.py`, `mlx_stems.py` | Decoding, Demucs MLX/MPS/CPU, librosa BPM/key/chords, and Basic Pitch |
| `backend/app/exports.py` | FFmpeg mixes and format conversion, legacy formats, FLAC/M4A ZIP |
| `backend/app/main.py` | Standalone FastAPI mode and shared export API |

Go and Python use the same `job.json` and result files. The Unix socket request includes a job ID and cache list. The Rust waveform executable reads WAV and returns peaks as JSON. The Python worker uses Rust DSP for two median calculations in the harmonic filter. librosa handles STFT, masks, inverse transforms, and chroma. If the Rust library is unavailable, librosa performs the full filter.

Only one server can connect to the storage directory at a time. Go defaults to one worker; adjust limits with `MUSIC_JOB_WORKERS` and `MUSIC_MAX_PENDING_JOBS`. Memory use when separating several long tracks concurrently on a 16 GB system still needs measurement. Deleting an active job returns 409. To cancel a Go job, use the API below. Queued jobs stop immediately; running jobs update after inference/DSP cleanup or the Python analysis stage exits.

```bash
curl -X POST http://127.0.0.1:8000/api/jobs/JOB_ID/cancel
```

Stem and BPM/key/chord caches are separate. Music cache v5 includes the input, library versions and actual stem separation cache key. Mix-only results from failed separation are cached separately. The Python worker reuses one Basic Pitch model across jobs. Basic Pitch 0.4.0's Core ML path infers up to eight input windows at a time and retries with the previous single-window path if batching fails. Existing MIDI is reused only when model/dependency information and file checksum match.

`MUSIC_PARALLEL_ANALYSIS=long` overlaps source analysis and stem separation for tracks of 120 seconds or more. Shorter tracks start source analysis after separation. Set it to `0` to force sequential processing or `1` to parallelize every duration. The existing Docker/Render setup continues to use FastAPI.

## Apple Silicon acceleration

Choose **PyTorch MPS** or **Fast · MLX** as the separation engine in the upload dialog. The server default is the existing PyTorch path. Standard and High Quality use the same shifts and overlap for either engine. If acceleration fails or its result validation fails, the error is shown and the job retries with PyTorch CPU at the same quality.

PyTorch MPS uses the existing PyTorch virtual environment. To set up Fast · MLX in a separate environment:

```bash
python3.11 -m venv backend/.venv-mlx
backend/.venv-mlx/bin/python -m pip install 'demucs-mlx==1.6.1'
```

The first MLX separation downloads separate `htdemucs_6s` weights, normally to `~/.cache/demucs-mlx`. **Stems only** skips BPM/key/chord analysis and MIDI but still provides stem waveforms and exports.

Completed WAVs are reused for the same input, engine, model, and quality. Changing the job name or analysis/MIDI options does not prevent reuse of separated WAVs. Delete individual jobs from the library.

### Project footprint

On the Apple M5 16 GB development machine, project disk usage fell from **2,243.4 MiB to 2,190.1 MiB**. Removing unused Essentia reduced the Python environment by about 47.2 MiB; the deployment Go binary fell from 9.82 MiB to 6.76 MiB. Model caches and existing job files were reused.

The frontend was reorganized to separate modal and timeline components and avoid recalculating stem SVG waveforms during playback. Ten pairs of screenshots at 1440px and 1280px matched pixel for pixel, and the baseline job, stem WAVs, and MIDI matched byte for byte. See [footprint validation](backend/README.md#project-footprint-validation) for startup, 60/180/300-second, and memory measurements.

### Engine comparison benchmark

The test used the same 60-second synthetic MP3. Total processing time excludes upload queueing and downloads and covers WAV conversion through result storage, including real Basic Pitch extraction. The first job used a fresh app process with model weights and OS GPU caches already prepared.

| Stage | CPU first / repeat | MLX first / repeat |
| --- | ---: | ---: |
| MP3 → WAV | 0.09 / 0.06 s | 0.08 / 0.06 s |
| Full separation (model startup, inference, WAV save, validation) | 13.69 / 13.43 s | 2.90 / 2.71 s |
| BPM/key/chords and stem waveforms | 3.50 / 1.95 s | 3.41 / 1.79 s |
| Real MIDI extraction | 3.24 / 2.21 s | 3.31 / 2.16 s |
| Result storage | 0.002 / 0.002 s | 0.002 / 0.002 s |
| Full job | 20.52 / 17.65 s | 9.71 / 6.72 s |
| Instrumental WAV export | 0.13 / 0.13 s | 0.12 / 0.12 s |

A separate inference benchmark used the same input WAV and Standard settings. It reports first inference and the median of two repeats in the same process. Memory is the maximum process footprint from macOS `/usr/bin/time -l`.

| Engine | Model load | First inference | Repeat after setup | Peak memory |
| --- | ---: | ---: | ---: | ---: |
| PyTorch CPU | 0.24 s | 12.14 s | 13.49 s | 2.14 GiB |
| PyTorch MPS | 0.19 s | 10.29 s | 5.96 s | 3.89 GiB |
| MLX FP32 | 0.11 s | 7.88 s | 2.59 s | 5.07 GiB |

All three engines produced six stereo, 44.1 kHz, 24-bit PCM WAVs with 2,646,000 samples per channel. Standard waveform SNR against CPU stems was 96.9–123.4 dB for MPS and 44.1–60.9 dB for MLX. High Quality MLX results using the same shift seed measured 49.7–61.3 dB; all six files had matching duration and format. SNR measures waveform agreement against CPU output.

An MLX stems-only job took 2.81 s; a repeat stems-only API request took 0.32 s. A 180-second track separated in 7.03 s with a peak of 6.56 GiB. These historic measurements used a fresh subprocess per job. First-download speed, listening quality on real Suno tracks, and memory use at the 20-minute maximum have not been validated.

See [backend benchmark](backend/README.md#hybrid-release-validation) for the initial hybrid 60/180-second comparison and API throughput.

## Environment variables

| Variable | Default | Description |
| --- | --- | --- |
| `MUSIC_STEM_BITRATE` | `256k` | MP3/M4A bitrate for stems and mixes. |
| `MUSIC_EXPORT_BITRATE` | Same as stem bitrate | MP3/M4A bitrate for mix/instrumental. |
| `MUSIC_ENABLE_DEMUCS` | Local `1` / Docker·Render `0` | Enables separation. |
| `MUSIC_DEMUCS_DEVICE` | unset | CUDA if available, otherwise CPU. |
| `MUSIC_SEPARATION_ENGINE` | `torch` | Server default: `torch`, `mps`, or `mlx`. |
| `MUSIC_MLX_PYTHON` | `backend/.venv-mlx/bin/python` | Python path for the separate MLX environment. |
| `DEMUCS_MLX_CACHE_DIR` | `~/.cache/demucs-mlx` | MLX weight storage location. |
| `MUSIC_DEMUCS_REPO` | Model default cache | Path to a prepared Demucs model repository. |
| `MUSIC_DEMUCS_TIMEOUT_SECONDS` | `3600` | Maximum model preparation and separation time. |
| `MUSIC_MAX_UPLOAD_MB` / `MUSIC_MAX_DURATION_SECONDS` | `150` / `1200` | Upload size and audio duration limits. |
| `MUSIC_BACKEND` | `auto` | Local mode: `auto`, `hybrid`, or `python`. |
| `MUSIC_JOB_WORKERS` | `1` | Concurrent jobs in the Go backend. |
| `MUSIC_MAX_PENDING_JOBS` | `8` | Maximum queue size, including running jobs. |
| `MUSIC_FRONTEND_DIR` | unset | Absolute path to the built `frontend/dist` for same-origin serving. |
| `VITE_API_BASE` | empty | Frontend build setting for a separate API origin. Omit the trailing slash and `/api`. |
| `MUSIC_APP_DATA_DIR` | `backend/storage` | Directory for uploads and job results. |
| `CORS_ORIGINS` | Localhost only | Comma-separated deployed frontend origins, e.g. `https://your-frontend.example.com`. |

Run the backend with real MIDI extraction:

```bash
cd backend
uvicorn app.main:app --reload --port 8000
```

## API summary

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `POST` | `/api/jobs` | Create job with multipart `file` and optional `quality`, `engine`, `music_analysis`, and `midi` |
| `GET` | `/api/jobs` | List saved jobs |
| `GET` | `/api/jobs/{job_id}` | Get progress and warnings |
| `GET` | `/api/jobs/{job_id}/analysis` | Get completed analysis data |
| `GET` | `/api/jobs/{job_id}/assets/{asset_path}` | Download stem or MIDI asset |
| `GET` | `/api/jobs/{job_id}/export/mix` | Export full stem mix; `format=wav\|mp3\|flac\|m4a` |
| `GET` | `/api/jobs/{job_id}/export/stems` | Export selected stems; `mode=mix\|single\|zip\|results`, `format=wav\|mp3\|flac\|m4a`; omit stems for all in ZIP mode |
| `GET` | `/api/jobs/{job_id}/export/instrumental` | Export mix of five non-vocal stems; WAV by default |
| `POST` | `/api/jobs/{job_id}/cancel` | Cancel queued or running Go job |
| `DELETE` | `/api/jobs/{job_id}` | Delete job results and uploaded source |

## Deployment

### Serve the local build

Run these commands from the full repository root with FFmpeg and the Python dependencies installed. Leave `VITE_API_BASE` unset for same-origin requests.

```bash
npm --prefix frontend ci
npm --prefix frontend run build
export MUSIC_FRONTEND_DIR="$PWD/frontend/dist"
export MUSIC_APP_DATA_DIR="${MUSIC_APP_DATA_DIR:-$PWD/backend/storage}"
cd backend
.venv311/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Open [the app](http://127.0.0.1:8000) and check [API health](http://127.0.0.1:8000/api/health). Verify FFmpeg and the separation settings, then process a short test file to check the model. The browser keeps separate projects for each origin. Use one backend per data directory and back up the directory before upgrading. Keep browser site data and export important MIDI edits separately.

Deploy all of `frontend/dist`, including `LICENSE`, `TERMS.md`, `third-party-notices.txt`, `notation-notices.txt` and the optional sample directory with its notice. The build reads the root license and terms. Keep audio, weights, credentials and server storage outside the static directory. Only public configuration belongs in `VITE_*`.

### Separate hosting

The example deployment uses any static frontend hosting service and a Render Docker Web Service for audio processing.

1. Create a Render service from `backend/Dockerfile`, using `render.yaml`.
2. Set `CORS_ORIGINS` on Render to the actual origin of the deployed frontend.
3. Deploy the frontend on your chosen host with this build environment variable:

```bash
VITE_API_BASE=https://your-backend-domain.onrender.com
```

The default Render configuration provides BPM, key, and chord analysis with Demucs disabled. Uploads are limited to 40 MB and five minutes, with at most two running or queued jobs. For a custom Docker environment that needs separation, build with `--build-arg INSTALL_AUDIO_MODELS=1` and run with `MUSIC_ENABLE_DEMUCS=1`. Configure model cache and persistent storage for `/app/storage`, then measure processing time and memory use in that environment.

Render's FastAPI service handles one analysis job at a time in a single Uvicorn process. Queued jobs can be cancelled by deletion; deleting a running job returns 409. If a server restart interrupts a job, the job page reports it.

## Project structure

```text
backend/
├── go/                     # Go API, queue, cache, file serving, WAV ZIP
├── rust/                   # WAV waveform DSP and harmonic median filter
├── app/hybrid_worker.py    # Python inference worker
├── app/main.py             # FastAPI mode and shared API
├── app/processor.py        # Conversion, separation, MIDI, job orchestration
├── app/stem_worker.py      # Persistent Demucs model
├── app/transcription.py    # Bleed filtering, notes and percussion
├── app/midi.py             # Individual and multitrack SMF export
├── tests/                  # Failure, download and rendering checks
├── app/music_analysis.py   # BPM, key, and chord analysis
├── app/exports.py          # Mix, individual stems, and ZIP exports
├── requirements.txt        # Required Python dependencies
└── requirements-optional.txt
frontend/
├── src/App.tsx             # DAW-style job view
├── src/ModalLayer.tsx      # Add, upload, and export dialogs
├── src/Timeline.tsx        # Seeking, waveform, and chord timeline
├── src/api.ts              # Backend API client
└── src/styles.css          # Tailwind CSS v4 and waveform/timeline styles
start.command               # One-command local launcher
render.yaml                 # Render deployment configuration
```

The frontend uses React 18, TypeScript, Vite, and Tailwind CSS v4. Tailwind builds through the Vite plugin; waveforms and the timeline use dynamic styles. Use Node.js 20 or later for deployment builds.

## Privacy and usage notes

- The default configuration does not call external paid music-analysis APIs.
- In local mode, uploaded files and results stay in storage on the computer running the server.
- In deployment, uploads and generated files are stored on the server's persistent disk. Follow copyright and service rules when uploading or sharing other people's music.
- This release targets local use. A public service needs its own authentication, access control, upload limits, malicious-file checks, background job handling, and monitoring.

## License

Current project code is licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE). When redistributing code, include the license text or official URL and the applicable `Required Notice:` line from `LICENSE`. See [Terms of Use](TERMS.md#english) for information about audio rights and storage. The [historical MIT notice](licenses/legacy-mit/LICENSE) applies only to earlier MIT distributions.
