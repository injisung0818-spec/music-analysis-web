import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import mido
import numpy as np

from app.midi import Note, write_midis
from app.music_analysis import MAJOR_PROFILE, MINOR_PROFILE, compare_keys, compare_tempo, unknown_music
from app.processor import read_cached_music


class MusicTests(unittest.TestCase):
    def test_missed_beat_and_midi_timing(self):
        onset = np.zeros(1000)
        onset[::22] = 1
        times = np.delete(np.arange(40) * .5, 12)
        bpm, score, candidates = compare_tempo(times, onset, 22050)
        self.assertAlmostEqual(bpm, 120)
        self.assertLess(candidates["beat_mean"], 119)
        self.assertGreater(score, .6)
        with TemporaryDirectory() as directory:
            music = dict(unknown_music(2), bpm=round(bpm, 2))
            write_midis(Path(directory), {"piano": [Note(.5, 1, 60, 90)]}, music, 2, {})
            midi = mido.MidiFile(Path(directory) / "all_tracks.mid")
            self.assertEqual(midi.type, 1)
            self.assertEqual(next(m.tempo for m in midi.tracks[0] if m.type == "set_tempo"), 500000)
            self.assertAlmostEqual(midi.length, 2)
            self.assertEqual(sum(m.time for m in midi.tracks[1] if m.type == "note_on"), midi.ticks_per_beat)

    def test_ambiguous_pulse_and_sparse_beats(self):
        onset = np.zeros(1000)
        onset[::43] = 1
        self.assertLess(compare_tempo(np.arange(40) * .5, onset, 22050)[1], .6)
        self.assertEqual(compare_tempo([], onset, 22050), (0, 0, {}))

    def test_key_profiles(self):
        for profile, shift, label in [(MAJOR_PROFILE, 5, ("F", "major")), (MINOR_PROFILE, 9, ("A", "minor"))]:
            key, mode, score, candidates = compare_keys(np.roll(profile, shift)[:, None])
            self.assertEqual((key, mode), label)
            self.assertTrue(0 < score <= 1)
            self.assertEqual(set(candidates), {"KK", "Temperley"})
        self.assertEqual(compare_keys(np.ones((12, 8))), ("", "", 0, {}))

    def test_cache_schema(self):
        with TemporaryDirectory() as directory:
            path = Path(directory)
            data = unknown_music(2)
            data["candidates"] = {"bpm": {"beat_mean": 120}}
            (path / "analysis.json").write_text(json.dumps(data))
            self.assertEqual(read_cached_music(path), data)
            del data["confidence"]
            (path / "analysis.json").write_text(json.dumps(data))
            self.assertIsNone(read_cached_music(path))
