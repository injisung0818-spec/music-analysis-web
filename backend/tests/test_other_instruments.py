import asyncio
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

import numpy as np
import soundfile as sf

from app.music_analysis import unknown_music
from app.other_instruments import WINDOW, detect_other, model_bytes
from app.processor import STEMS, read_cached_music
from app.reanalysis import update_analysis


class OtherInstrumentTests(unittest.TestCase):
    def setUp(self):
        directory = TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        (self.root / "stems").mkdir()
        self.path = self.root / "stems/other.wav"

    def test_stereo_grouping_and_order(self):
        sf.write(self.path, np.full((44100 * 3, 2), .1), 44100)
        scores = np.zeros(521)
        scores[[153, 182, 183, 185, 186]] = [.48, .65, .6, .27, .22]

        def predict(samples):
            self.assertEqual(samples.shape, (WINDOW,))
            self.assertEqual(samples.dtype, np.float32)
            return scores

        with patch("app.other_instruments._classifier", return_value=predict):
            result = detect_other(self.path)
        self.assertEqual(result, {"status": "ready", "candidates": [
            {"instrument": "winds", "confidence": .65},
            {"instrument": "synth", "confidence": .48},
            {"instrument": "strings", "confidence": .27},
        ]})

    def test_no_model_for_silence_or_brief_audio(self):
        with patch("app.other_instruments._classifier") as classifier:
            for signal in (np.zeros(32000), np.ones(1000)):
                sf.write(self.path, signal, 16000)
                self.assertEqual(detect_other(self.path), {"status": "insufficient_audio", "candidates": []})
            classifier.assert_not_called()

    def test_isolated_spike_and_weak_predictions(self):
        sf.write(self.path, np.full(64000, .1), 16000)
        scores = np.zeros(521)
        scores[153] = .05
        spike = scores.copy()
        spike[190] = .99
        with patch("app.other_instruments._classifier") as classifier:
            classifier.return_value.side_effect = [spike] + [scores] * 10
            self.assertEqual(detect_other(self.path), {"status": "uncertain", "candidates": []})

    def test_offline_corrupt_cache(self):
        with patch.dict(os.environ, MUSIC_APP_DATA_DIR=str(self.root), HF_HUB_OFFLINE="1"):
            (self.root / "models").mkdir()
            (self.root / "models/yamnet.tflite").write_bytes(b"broken")
            with patch("app.other_instruments.urlopen") as download:
                with self.assertRaises(FileNotFoundError):
                    model_bytes()
                download.assert_not_called()

    def test_reanalysis_keeps_music_when_model_unavailable(self):
        for name in STEMS:
            sf.write(self.root / f"stems/{name}.wav", np.full(16000, .1), 16000)
        (self.root / "job.json").write_text("{}")
        (self.root / "analysis.json").write_text('{"stems": ["existing"]}')
        music = dict(unknown_music(1), bpm=122)
        with (patch("app.reanalysis.analyze_music", return_value=(music, {}, None)),
              patch("app.other_instruments._classifier", side_effect=ImportError),
              self.assertLogs("app.other_instruments", "WARNING")):
            result = asyncio.run(update_analysis(self.root))
        self.assertEqual(result["other_instruments"], {"status": "unavailable", "candidates": []})
        self.assertEqual(result["stems"], ["existing"])
        self.assertEqual(json.loads((self.root / "analysis.json").read_text()), result)
        self.assertEqual(read_cached_music(self.root), music)
