import asyncio
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import AsyncMock, patch

import numpy as np
import soundfile as sf

from app.midi import Note
from app.other_instruments import bleed_windows
from app.processor import JobState, MusicProcessor
from app.transcription import filter_string_bleed


def scores(index, value=.5):
    result = np.zeros(521)
    result[index] = value
    return result


class BleedTests(unittest.TestCase):
    def test_quiet_lead_in_and_repeated_applause(self):
        with TemporaryDirectory() as tmp:
            path = Path(tmp) / "drums.wav"
            sf.write(path, np.r_[np.zeros(32000), np.full(32000, .1)], 16000)
            with patch("app.other_instruments._classifier", return_value=lambda _: scores(62)):
                result = list(bleed_windows(path, "drums"))
                self.assertTrue(result)
                self.assertGreater(result[0][0], 1)
                self.assertTrue(all(reject for _, _, reject in result))
                self.assertFalse(list(bleed_windows(path, "guitar")))

    def test_no_rejection_across_silence_or_from_low_scores(self):
        windows = [(0, 1, scores(185)), (3, 4, scores(185)), (3.5, 4.5, scores(185, .01))]
        with (patch("app.other_instruments._windows", return_value=windows),
              patch("app.other_instruments._classifier", return_value=lambda x: x)):
            self.assertEqual(list(bleed_windows(Path("guitar.wav"), "guitar")), [])

    def test_target_wins_in_overlapping_windows(self):
        for part, target in (("guitar", 138), ("drums", 160)):
            windows = [(0, 1, scores(185)), (.5, 1.5, scores(185)),
                       (1, 2, scores(185) + scores(target, .08))]
            original = np.full(100, 2.)
            gates = {part: original, "other": np.full(100, 6.)}
            with (patch("app.other_instruments._windows", return_value=windows),
                  patch("app.other_instruments._classifier", return_value=lambda x: x)):
                filtered = filter_string_bleed({part: Path(part)}, gates)
            self.assertTrue(np.all(filtered[part][:40] == 0))
            np.testing.assert_array_equal(filtered[part][40:], original[40:])
            self.assertTrue(np.all(original == 2))
            self.assertIs(filtered["other"], gates["other"])

    def test_strong_parts_skip_classifier(self):
        gates = {name: np.ones(30) for name in ("drums", "other", "guitar")}
        with patch("app.other_instruments._classifier") as classifier:
            filter_string_bleed({}, gates)
            classifier.assert_not_called()

    def test_failure_falls_back_without_caching_and_context_separates_cache(self):
        processor = MusicProcessor(AsyncMock())
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            state = JobState(id="test", status="queued", progress=0, message="", created_at="",
                             updated_at="", original_filename="", source_path="", job_dir=tmp,
                             separation_cache_key="key")
            paths = {"guitar": root / "guitar.wav"}
            gate = np.ones(10)
            music = dict(bpm=100, meter=4, beats=[])
            strings = {"candidates": [{"instrument": "strings", "confidence": .5}]}
            with (patch("app.processor.cache_signature", return_value="test"),
                  patch("app.processor.reuse_midi", return_value={}) as reuse,
                  patch("app.processor.mark_midi") as mark,
                  patch("app.transcription.screen", return_value={"guitar": gate}),
                  patch("app.transcription.filter_string_bleed", side_effect=RuntimeError("model")) as check,
                  patch("app.transcription.analyze_part", return_value=[Note(.1, .3, 60, 80)]) as analyze):
                for context in (strings, None):
                    asyncio.run(processor._extract_midi(paths, root, state, root, music, 1, {}, context))
                    self.assertIs(analyze.call_args.args[-1], gate)
                check.assert_called_once()
                self.assertIn("model", state.warnings[0])
                self.assertNotEqual(reuse.call_args_list[0].args[-1], reuse.call_args_list[1].args[-1])
                mark.assert_called_once()
