import importlib.util
from pathlib import Path
import unittest

import numpy as np

spec = importlib.util.spec_from_file_location('audio', Path(__file__).resolve().parents[1] / 'scripts/attack-margin-audio.py')
audio = importlib.util.module_from_spec(spec)
spec.loader.exec_module(audio)


class AttackTest(unittest.TestCase):
    def test_envelope(self):
        e = audio.envelope(.25)
        self.assertEqual(e[0], 1)
        self.assertEqual(e[-1], 1)
        self.assertTrue(np.all(e[96:-96] == .25))
        self.assertTrue(np.all(np.diff(e[:96]) <= 0))
        self.assertTrue(np.all(np.diff(e[-96:]) >= 0))

    def test_hook_only(self):
        source = np.ones((3000, 4), dtype=np.float32)
        edited = audio.edit(source, 1000, .25)
        self.assertTrue(np.array_equal(source[:, 2:], edited[:, 2:]))
        self.assertTrue(np.array_equal(source[:1000], edited[:1000]))
        self.assertTrue(np.array_equal(source[2440:], edited[2440:]))
        self.assertTrue(np.array_equal(source, audio.edit(source, 1000, 1)))
        self.assertEqual(edited[1500, 0], .25)

    def test_invalid(self):
        for gain in [-1, 2, float('nan')]:
            with self.assertRaises(ValueError):
                audio.envelope(gain)
        for frame in [-1, 2000]:
            with self.assertRaises(ValueError):
                audio.edit(np.ones((3000, 4)), frame, .25)


if __name__ == '__main__':
    unittest.main()
