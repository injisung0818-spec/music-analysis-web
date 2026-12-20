import unittest

import numpy as np

from evaluate_other import RATE, dictionary, estimate_mask, evaluate, normalize, spectrum


class OtherSeparationTest(unittest.TestCase):
    def setUp(self):
        # Non-hop-aligned stereo input with two non-overlapping frequency bands.
        t = np.arange(RATE // 2 + 13) / RATE
        self.a = np.column_stack((np.sin(440 * np.pi * t), np.cos(440 * np.pi * t)))
        self.b = np.column_stack((np.cos(1760 * np.pi * t), np.sin(1760 * np.pi * t)))

    def test_exact_sum_does_not_guarantee_isolation(self):
        result = evaluate(self.a, self.b, None)
        self.assertLess(result["sum_error_db"], -100)
        self.assertEqual(result["leak_db"], [-6.02, -6.02])

    def test_disjoint_tones_and_channel_preservation(self):
        templates = [dictionary(x, 1) for x in (self.a, self.b)]
        result = evaluate(self.a, self.b, templates)
        self.assertLess(result["sum_error_db"], -100)
        self.assertLess(max(result["leak_db"]), -20)
        self.assertGreater(min(result["sdr_db"]), 20)

    def test_silence_and_indistinguishable_sources(self):
        with self.assertRaises(ValueError):
            normalize(np.zeros_like(self.a))
        template = dictionary(self.a, 1)
        for signal in (self.a, np.zeros_like(self.a)):
            mask = estimate_mask(spectrum(signal), template, template)
            np.testing.assert_allclose(mask, .5)
