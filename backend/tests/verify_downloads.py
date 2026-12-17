"""Validate a completed local HTTP job. Optionally render the downloaded MIDI with FluidSynth."""
import argparse
import io
import json
from pathlib import Path
import subprocess
import tempfile
from urllib.parse import urlsplit
from urllib.request import urlopen
import zipfile

import mido
import soundfile as sf


def check_part(track, part, count, length):
    channels = {"vocals": 0, "bass": 1, "guitar": 2, "piano": 3, "other": 4, "drums": 9}
    programs = {"vocals": 53, "bass": 33, "guitar": 27, "piano": 0, "other": 0, "drums": 0}
    assert track.name and [m.program for m in track if m.type == "program_change"] == [programs[part]]
    active = {}
    tick = notes = bend = bends = 0
    for msg in track:
        assert msg.time >= 0
        tick += msg.time
        if msg.is_meta:
            continue
        assert msg.channel == channels[part]
        if msg.type == "note_on":
            assert 0 < msg.velocity <= 127 and 0 <= msg.note <= 127 and msg.note not in active
            assert part not in ("bass", "vocals") or not active
            active[msg.note] = tick
        elif msg.type == "note_off":
            assert tick > active.pop(msg.note)
            notes += 1
        elif msg.type == "pitchwheel":
            bend = msg.pitch
            bends += 1
    assert notes == count > 0 and not active and not bend and tick == length
    return notes, bends


def compare(source, midi, soundfont):
    import librosa
    import numpy as np

    render = midi.with_suffix(".wav")
    subprocess.run(["fluidsynth", "-ni", "-q", "-R", "0", "-C", "0", "-F", str(render),
                    "-r", "44100", str(soundfont), str(midi)], check=True)
    y, sr = librosa.load(source, sr=22050)
    audio, _ = librosa.load(render, sr=sr)
    def features(x):
        chroma = librosa.feature.chroma_stft(y=x, sr=sr, n_fft=4096, norm=2)
        attacks = librosa.onset.onset_detect(y=x, sr=sr, hop_length=220, units="time")
        return chroma, attacks
    a, x = features(y)
    b, z = features(librosa.util.fix_length(audio, size=len(y)))
    active = (a.max(axis=0) > 0) & (b.max(axis=0) > 0)
    print(midi.name, "chroma cosine", round(float((a * b).sum(axis=0)[active].mean()), 4))
    if len(x) and len(z):
        diff = abs(x[:, None] - z)
        print("median nearest attack ms", round(float(np.median(diff.min(axis=1))) * 1000, 2),
              "within 50 ms (source/render)", *(round(float((diff.min(axis=k) <= .05).mean()), 3) for k in (1, 0)))


def verify(url, source=None, soundfont=None):
    parsed = urlsplit(url)
    base = f"{parsed.scheme}://{parsed.netloc}"
    def get(path):
        with urlopen(path, timeout=300) as response:
            return response.read()
    analysis = json.loads(get(url + "/analysis"))
    audio = analysis["stem_audio"]
    duration = audio["frames"] / audio["sample_rate"]
    print("music", {k: analysis[k] for k in ("bpm", "meter", "key", "mode", "uncertain")})
    print("parts", [(s["name"], s["midi_status"], s["note_count"]) for s in analysis["stems"]])
    parts = [s for s in analysis["stems"] if s["midi_status"] == "ready"]
    assert analysis["separation_status"] == "succeeded"
    files = {}
    for stem in analysis["stems"]:
        if stem not in parts:
            assert not stem["midi_url"] and not stem["quantized_midi_url"] and not stem["note_count"]
    with tempfile.TemporaryDirectory() as work:
        for prefix in ("", "quantized_"):
            link = analysis[prefix + "all_midi_url"]
            if not parts:
                assert not link
                continue
            data = get(base + link)
            files[Path(link).name] = data
            full = mido.MidiFile(file=io.BytesIO(data))
            assert full.type == 1 and full.ticks_per_beat == 960 and len(full.tracks) == len(parts) + 1
            assert abs(full.length - duration) < .001
            meta = full.tracks[0]
            tempo, = [m.tempo for m in meta if m.type == "set_tempo"]
            meter, = [(m.numerator, m.denominator) for m in meta if m.type == "time_signature"]
            assert tempo == mido.bpm2tempo(analysis["bpm"] or 120) and meter == (analysis["meter"], 4)
            for idx, stem in enumerate(parts, 1):
                part_url = stem[prefix + "midi_url"]
                blob = get(base + part_url)
                files[Path(part_url).name] = blob
                part = mido.MidiFile(file=io.BytesIO(blob))
                assert part.type == 1 and part.ticks_per_beat == 960 and part.tracks == [meta, full.tracks[idx]]
                result = check_part(part.tracks[1], stem["name"], stem["note_count"], sum(m.time for m in meta))
                print(prefix + stem["name"], "notes, bends", result)
            if source and soundfont:
                midi = Path(work) / Path(link).name
                midi.write_bytes(data)
                compare(source, midi, soundfont)
        archive_path = Path(work) / "results.zip"
        archive_path.write_bytes(get(url + "/export/stems?mode=results"))
        with zipfile.ZipFile(archive_path) as archive:
            assert archive.testzip() is None
            assert {f for f in archive.namelist() if f.endswith(".mid")} == {"midi/" + f for f in files}
            for filename, blob in files.items():
                assert archive.read("midi/" + filename) == blob
            for stem in analysis["stems"]:
                name = stem["name"]
                for fmt in ("wav", "mp3"):
                    data = get(url + f"/export/stems?mode=single&stem={name}&format={fmt}")
                    assert archive.read(f"{fmt}/{name}.{fmt}") == data
                    info = sf.info(io.BytesIO(data))
                    assert info.format.lower() in (fmt, "wavex") and abs(info.duration - duration) < .001
            print("verified", len(files), "MIDI files, 12 audio files and ZIP")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("job_url")
    parser.add_argument("--source", type=Path)
    parser.add_argument("--soundfont", type=Path)
    args = parser.parse_args()
    verify(args.job_url.rstrip("/"), args.source, args.soundfont)
