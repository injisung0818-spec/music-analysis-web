"""Write the same absolute-time performances to individual and combined SMFs."""
from __future__ import annotations

import bisect
from dataclasses import dataclass
from pathlib import Path

import mido

PPQ = 960
# Zero-based GM channels and program numbers. Do not guess a specific instrument for other.
PARTS = {
    "vocals": (0, 53, "Vocal melody"),
    "bass": (1, 33, "Bass"),
    "guitar": (2, 27, "Guitar"),
    "piano": (3, 0, "Piano"),
    "other": (4, 0, "Other"),
    "drums": (9, 0, "Drums"),
}
MONO = {"vocals", "bass"}
VARIANTS = ("", "_quantized")


@dataclass(frozen=True)
class Note:
    start: float
    end: float
    pitch: int
    velocity: int
    bends: tuple[int, ...] = ()


class Timeline:
    def __init__(self, analysis: dict, duration: float):
        self.tempo = mido.bpm2tempo(analysis["bpm"] or 120)
        self.meter = analysis.get("meter") or 4
        self.beats = [b["time"] for b in analysis["beats"]]
        self.length = max(1, self.tick(duration))
        self.meta = mido.MidiTrack([
            mido.MetaMessage("track_name", name="Tempo"),
            mido.MetaMessage("set_tempo", tempo=self.tempo),
            mido.MetaMessage("time_signature", numerator=self.meter, denominator=4),
            mido.MetaMessage("end_of_track", time=self.length),
        ])

    def tick(self, seconds: float) -> int:
        return round(seconds * PPQ * 1_000_000 / self.tempo)

    def snap(self, t: float) -> int:
        # Follow measured local beats, preserving pickups, swing and off-grid attacks.
        if len(self.beats) < 3:
            return self.tick(t)
        i = max(0, min(bisect.bisect_right(self.beats, t) - 1, len(self.beats) - 2))
        step = self.beats[i + 1] - self.beats[i]
        if not 0.6 < step * 1e6 / self.tempo < 1.5:
            return self.tick(t)
        x = (t - self.beats[i]) / step
        grid = min((round(x * d) / d for d in (4, 3)), key=lambda g: abs(x - g))
        if abs(x - grid) > 0.075 or abs(x - grid) * step > 0.035:
            return self.tick(t)
        return self.tick(max(0, self.beats[i] + grid * step))

    def track(self, part: str, notes: list[Note], quantized: bool) -> mido.MidiTrack:
        channel, program, name = PARTS[part]
        track = mido.MidiTrack([
            mido.MetaMessage("track_name", name=name),
            mido.Message("program_change", channel=channel, program=program),
        ])
        if any(note.bends for note in notes):
            # RPN 0, pitch bend sensitivity +/-2 semitones, then deselect RPN.
            for cc, value in ((101, 0), (100, 0), (6, 2), (38, 0), (101, 127), (100, 127)):
                track.append(mido.Message("control_change", channel=channel, control=cc, value=value))

        events = []
        following = {}
        for note in reversed(sorted(notes, key=lambda n: n.start)):
            voice = 0 if part in MONO else note.pitch
            limit = following.get(voice, self.length)
            start = self.snap(note.start) if quantized else self.tick(note.start)
            if start >= limit or limit - start < self.tick(.015):
                start = self.tick(note.start)
            start = max(0, min(start, limit - 1))
            end = min(limit, start + max(1, self.tick(note.end - note.start)))
            if start >= end:
                raise ValueError("음표 경계를 정렬할 수 없습니다.")
            following[voice] = start
            events.append((start, 3, mido.Message("note_on", channel=channel, note=note.pitch, velocity=note.velocity)))
            events.append((end, 0, mido.Message("note_off", channel=channel, note=note.pitch, velocity=0)))
            last = 0
            for index, value in enumerate(note.bends):
                if value != last:
                    tick = start + index * (end - start) // len(note.bends)
                    events.append((tick, 2, mido.Message("pitchwheel", channel=channel, pitch=value)))
                    last = value
            if last:
                events.append((end, 1, mido.Message("pitchwheel", channel=channel, pitch=0)))
        previous = 0
        for tick, _, event in sorted(events, key=lambda item: item[:2]):
            track.append(event.copy(time=tick - previous))
            previous = tick
        track.append(mido.MetaMessage("end_of_track", time=self.length - previous))
        return track

    def save(self, path: Path, tracks: list[mido.MidiTrack]) -> None:
        file = mido.MidiFile(type=1, ticks_per_beat=PPQ)
        file.tracks = [self.meta, *tracks]
        tmp = path.with_suffix(".tmp")
        try:
            file.save(tmp)
            tmp.replace(path)
        finally:
            tmp.unlink(missing_ok=True)


def write_midis(directory: Path, notes: dict[str, list[Note]], analysis: dict, duration: float,
                errors: dict[str, str]) -> None:
    timeline = Timeline(analysis, duration)
    combined = {suffix: [] for suffix in VARIANTS}
    for part, performance in notes.items():
        if not performance:
            continue
        try:
            tracks = {s: timeline.track(part, performance, bool(s)) for s in VARIANTS}
            for suffix, track in tracks.items():
                timeline.save(directory / f"{part}{suffix}.mid", [track])
        except Exception as exc:
            errors[part] = f"MIDI 생성 실패 · {exc}"
            for suffix in VARIANTS:
                (directory / f"{part}{suffix}.mid").unlink(missing_ok=True)
            continue
        for suffix, track in tracks.items():
            combined[suffix].append(track)
    for suffix, tracks in combined.items():
        if tracks:
            try:
                timeline.save(directory / f"all_tracks{suffix}.mid", tracks)
            except Exception as exc:
                errors["all_tracks"] = f"전체 MIDI 생성 실패 · {exc}"
