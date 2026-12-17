import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import AsyncMock, patch

import mido
import numpy as np
import soundfile as sf

from app.midi import Note, Timeline, write_midis
from app.midi_cache import mark_midi, reuse_midi
from app.music_analysis import estimate_meter, unknown_music
from app.processor import JobState, MusicProcessor, STEMS
from app.transcription import bass_pitch, screen, SR


class MidiTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.music = dict(unknown_music(2), bpm=120, beats=[{"time": n / 2} for n in range(5)])

    def test_rhythm(self):
        clock = Timeline(self.music, 2)
        self.assertEqual(clock.snap(.333), 640)
        self.assertEqual(clock.snap(.261), 480)
        self.assertEqual(clock.snap(.305), 640)
        self.assertEqual(clock.snap(.203), clock.tick(.203))
        self.assertEqual(Timeline(unknown_music(2), 2).snap(.261), clock.tick(.261))
        self.assertEqual(estimate_meter([3, 1, 1] * 8), (3, False))
        self.assertEqual(estimate_meter([1] * 20), (4, True))

    def test_empty_bleed_and_harmonics(self):
        tone = np.sin(2 * np.pi * 55 * np.arange(SR) / SR)
        paths = {}
        for name, scale in (("bass", .8), ("other", .15), ("piano", 0)):
            paths[name] = self.root / f"{name}.wav"
            sf.write(paths[name], tone * scale, SR)
        self.assertEqual(list(screen(paths, {})), ["bass"])
        angles = 2 * np.pi * 55 * np.arange(SR) / SR
        sample = .8 * tone + np.sin(angles * 2) + .3 * np.sin(angles * 3)
        self.assertEqual(bass_pitch(sample, 45, 1.5, .7), 33)

    def test_empty_and_invalid_events(self):
        errors = {}
        write_midis(self.root, {"piano": []}, self.music, 2, errors)
        self.assertFalse(list(self.root.glob("*.mid")))
        write_midis(self.root, {"piano": [Note(.1, .5, 130, 100)],
                               "other": [Note(.5, .9, 65, 80)]}, self.music, 2, errors)
        self.assertIn("piano", errors)
        self.assertFalse((self.root / "piano.mid").exists())
        self.assertEqual(mido.MidiFile(self.root / "all_tracks.mid").tracks[1].name, "Other")

    def test_chord_repeat_and_cache(self):
        notes = {"guitar": [Note(.5, .9, 60, 80), Note(.5, .85, 64, 90), Note(.8, 1, 60, 75)], "piano": []}
        write_midis(self.root, notes, self.music, 2, {})
        self.assertFalse((self.root / "piano.mid").exists())
        track = mido.MidiFile(self.root / "guitar.mid").tracks[1]
        self.assertEqual([m.note for m in track if m.type == "note_on"].count(60), 2)
        self.assertEqual(sum(m.time for m in track), 3840)
        self.assertEqual(track[2].time, 960)
        counts = {"guitar": 3, "piano": 0}
        mark_midi(self.root, counts, "v2")
        copy = self.root / "copy"
        copy.mkdir()
        self.assertEqual(reuse_midi(self.root, copy, tuple(notes), "v2"), counts)
        self.assertEqual(len(list(copy.glob("*.mid"))), 4)
        (self.root / "all_tracks.mid").write_bytes(b"broken")
        new = self.root / "new"
        new.mkdir()
        self.assertFalse(reuse_midi(self.root, new, tuple(notes), "v2"))
        self.assertFalse(list(new.iterdir()))

    def test_failed_part_keeps_audio_and_other_midi(self):
        source = self.root / "input.wav"
        sf.write(source, np.zeros(SR * 2), SR)
        job = JobState(id="test", status="queued", created_at="", updated_at="", progress=0, message="",
                       job_dir=str(self.root), original_filename=source.name, source_path=str(source))
        processor = MusicProcessor(AsyncMock())

        async def separate(_, directory, *args):
            paths = {part: directory / f"{part}.wav" for part in STEMS}
            for path in paths.values():
                sf.write(path, np.zeros(SR * 2), SR, subtype="PCM_24")
            return paths, {"frames": SR * 2, "sample_rate": SR}, None

        def analyze(part, *_):
            if part == "vocals":
                raise RuntimeError("local model failed")
            if part == "drums":
                return [Note(.25, .35, 36, 98)]
            return []

        with (patch.object(processor, "_separate_stems", separate),
              patch("app.processor.analyze_music", return_value=(self.music, {}, None)),
              patch("app.transcription.analyze_part", analyze)):
            asyncio.run(processor.process(job))
        self.assertEqual(job.status, "done")
        result = json.loads((self.root / "analysis.json").read_text())
        parts = {s["name"]: s for s in result["stems"]}
        self.assertTrue(all(s["audio_url"] for s in parts.values()))
        self.assertIn("local model failed", parts["vocals"]["midi_reason"])
        self.assertIsNone(parts["vocals"]["midi_url"])
        self.assertEqual(parts["piano"]["midi_status"], "empty")
        self.assertEqual(parts["drums"]["midi_status"], "ready")
        full = mido.MidiFile(self.root / "midi/all_tracks.mid")
        self.assertEqual(len(full.tracks), 2)
        self.assertEqual([m.channel for m in full.tracks[1] if m.type == "note_on"], [9])


if __name__ == "__main__":
    unittest.main()
