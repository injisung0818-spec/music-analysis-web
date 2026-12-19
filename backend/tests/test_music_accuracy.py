import asyncio
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import AsyncMock, Mock, patch

import librosa
import mido
import numpy as np
import soundfile as sf

from app.midi import Note, write_midis
from app.music_analysis import (
    MAJOR_PROFILE, MINOR_PROFILE, analyze_music, estimate_chords, local_keys, rank_keys,
)
from app.processor import JobState, MusicProcessor, music_cache_key, read_cached_music
from app.reanalysis import update_analysis
from app.tempo import compare_tempo, rhythm
from calibrate_music import examples, fit
from evaluate_music import render, SR


class AccuracyTests(unittest.TestCase):
    def setUp(self):
        tmp = TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)

    def test_silence(self):
        path = self.root / "quiet.wav"
        sf.write(path, np.zeros(SR), SR)
        result, _, warning = analyze_music(path)
        self.assertTrue(warning)
        self.assertEqual((result["bpm"], result["key"], result["chords"]), (0, "", []))
        self.assertEqual(result["confidence"], {"bpm": 0, "key": 0})

    def test_missed_hits_and_half_double(self):
        for period, multiplier in [(22, 2), (43, .5)]:
            onset = np.zeros(2000)
            onset[::period] = 1
            step = period * 512 / SR
            times = np.delete(np.arange(40) * step * multiplier, [5, 12])
            bpm, score, diagnostics = compare_tempo(times, onset, SR)
            self.assertAlmostEqual(bpm, 60 / step, places=2)
            self.assertTrue(diagnostics["ambiguous"])
            self.assertLess(score, .6)

    def test_tempo_change_and_absolute_midi(self):
        onset = np.zeros(1034)
        onset[5:517:26] = 1
        onset[517::17] = 1
        bpm, score, _, grid, _, sections = rhythm(onset, None, SR, 24)
        self.assertLess(score, .6)
        self.assertEqual([round(s["bpm"]) for s in sections], [100, 152])
        music = {"bpm": bpm, "beats": [{"time": t} for t in grid], "tempo_segments": sections}
        write_midis(self.root, {"piano": [Note(15.213, 16.1, 65, 90)]}, music, 24, {})
        for suffix in ("", "_quantized"):
            midi = mido.MidiFile(self.root / f"all_tracks{suffix}.mid")
            self.assertEqual((midi.type, midi.ticks_per_beat), (1, 960))
            self.assertEqual(sum(m.type == "set_tempo" for m in midi.tracks[0]), 1)
            self.assertAlmostEqual(midi.length, 24, delta=.001)
            seconds = 0
            for msg in midi:
                seconds += msg.time
                if msg.type == "note_on":
                    break
            self.assertAlmostEqual(seconds, 15.213, delta=.036 if suffix else .001)

    def test_relative_keys_and_modulation(self):
        major = np.asarray(MAJOR_PROFILE)
        minor = np.roll(MINOR_PROFILE, 9)
        _, _, strength, _, ranked = rank_keys((.4 * major + .6 * minor)[:, None])
        self.assertLess(strength, .6)
        self.assertEqual({c["label"] for c in ranked[:2]}, {"C major", "A minor"})
        chroma = np.repeat(np.stack([major, np.roll(MINOR_PROFILE, 4)], axis=1), 100, axis=1)
        segments, change = local_keys(chroma, 20)
        self.assertTrue(change)
        self.assertEqual([s["label"] for s in segments], ["C major", "E minor"])
        self.assertFalse(local_keys(chroma[:, :100], 20)[1])

    def test_short_syncopation_and_uncertain_third(self):
        notes = np.zeros((12, 100))
        notes[[0, 4, 7]] = 1
        notes[:, 39:50] = np.roll(notes[:, 39:50], 5, axis=0)
        chords = estimate_chords(notes, 50, librosa, 2, 1, [.5, 1, 1.5])
        self.assertEqual([c["label"] for c in chords], ["C", "F", "C"])
        self.assertAlmostEqual(chords[1]["start"], .78, delta=.04)
        self.assertAlmostEqual(chords[1]["end"], 1., delta=.04)
        notes[:] = 0
        notes[[0, 7]] = 1
        chord = estimate_chords(notes, 50, librosa, 2, 1)[0]
        self.assertTrue(chord["uncertain"])
        self.assertLess(chord["margin"], .07)
        self.assertEqual(len(chord["candidates"]), 3)

    def test_bass_resolves_shared_notes(self):
        chroma = np.zeros((12, 100))
        chroma[[0, 4, 7, 9]] = 1
        for root, expected in [(0, "C"), (9, "Am7")]:
            bass = np.zeros_like(chroma)
            bass[root] = 1
            chords = estimate_chords(chroma, 50, librosa, 2, 1, bass=bass)
            self.assertEqual([c["label"] for c in chords], [expected])

    def test_stable_mix_and_half_time_drums_are_ambiguous(self):
        mix, drums = np.zeros(1800), np.zeros(1800)
        mix[::20] = 1
        drums[::40] = 1
        times = np.arange(80) * 20 * 512 / SR
        bpm, score, candidates = compare_tempo(times, mix, SR, times[::2], drums)
        self.assertTrue(candidates["ambiguous"])
        self.assertLess(score, .6)
        self.assertAlmostEqual(bpm, 60 * SR / (20 * 512))
        self.assertEqual(candidates["primary"], "mix")

    def test_score_calibration_uses_annotated_time_only(self):
        result = {"chords": [{"label": "F", "confidence": .3, "start": 0, "end": 2},
                             {"label": "C", "confidence": .8, "start": 2, "end": 4}]}
        rows = list(examples(result, {"chords": [{"label": "C", "start": 1, "end": 4}]}))
        self.assertEqual(rows, [("chord", .3, False, 1), ("chord", .8, True, 2)])
        self.assertEqual(fit(rows)["chord"]["observed"], [0, 1])

    def test_parallel_pipeline_cache_and_reanalysis(self):
        mix, stems, _, _ = render(self.root, 8, 149)
        job = JobState(id="test", job_dir=str(self.root), source_path=str(mix), original_filename=mix.name,
                       created_at="", updated_at="", progress=0, status="queued", message="", midi=False,
                       audio_digest="source")
        plan = Mock(engine="mlx", accelerated=False)
        plan.cache_key.return_value = "separated"

        async def separate(plan, audio, out, *args):
            out.mkdir()
            for name, path in stems.items():
                sf.write(out / path.name, sf.read(path)[0], SR, subtype="PCM_24")

        processor = MusicProcessor(AsyncMock(), load_cached_music=AsyncMock(return_value=None))
        with (patch.dict(os.environ, MUSIC_PARALLEL_ANALYSIS="1", MUSIC_ENABLE_DEMUCS="1"),
              patch("app.processor.SeparationPlan.build", return_value=plan),
              patch("app.processor.stem_worker.run", separate)):
            asyncio.run(processor.process(job))
        self.assertEqual(job.status, "done", job.error)
        data = read_cached_music(self.root)
        self.assertEqual(data["key"], "E")
        self.assertEqual(set(data["candidates"]["bpm"]["sources"]), {"mix", "drums"})
        self.assertAlmostEqual(data["candidates"]["tuning"], .28, delta=.1)
        self.assertIsNotNone(job.music_cache_key)
        self.assertNotEqual(music_cache_key("source", "separated"), music_cache_key("source"))
        (self.root / "job.json").write_text(job.model_dump_json())
        refreshed = asyncio.run(update_analysis(self.root))
        self.assertEqual(refreshed["key"], "E")
        self.assertIn("drums", refreshed["candidates"]["bpm"]["sources"])
        self.assertIsNone(json.loads((self.root / "job.json").read_text())["music_cache_key"])
