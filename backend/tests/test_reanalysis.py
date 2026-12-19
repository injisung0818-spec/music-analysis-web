import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from app.reanalysis import update_analysis


class ReanalysisTests(unittest.TestCase):
    def test_updates_metadata_preserving_assets(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "analysis.json").write_text(json.dumps({"bpm": 90, "stems": ["existing"]}))
            (root / "job.json").write_text(json.dumps({"music_cache_key": "old"}))
            with patch("app.reanalysis.recompute", return_value={"bpm": 120, "key": "C"}):
                result = asyncio.run(update_analysis(root))
            self.assertEqual(result["bpm"], 120)
            self.assertEqual(result["stems"], ["existing"])
            self.assertIsNone(json.loads((root / "job.json").read_text())["music_cache_key"])

    def test_missing_stems_preserves_result(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "analysis.json").write_text('{"bpm": 90}')
            with self.assertRaises(ValueError):
                asyncio.run(update_analysis(root))
            self.assertEqual(json.loads((root / "analysis.json").read_text())["bpm"], 90)
