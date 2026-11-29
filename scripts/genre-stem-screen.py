"""Measure the hook/backing excerpts from genre-stems.mjs (requires NumPy and SciPy)."""

import json
from pathlib import Path
import runpy
import sys

import numpy as np

screen = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'test' / 'lead-resonance.py'))
RATE, FFT_SIZE, LIMIT_DB = (screen[name] for name in ('RATE', 'FFT_SIZE', 'LIMIT_DB'))
ATTACK_FRAMES = int(0.030 * RATE)
ATTACK_BINS = (np.fft.rfftfreq(ATTACK_FRAMES, 1 / RATE) >= 2000) & (
    np.fft.rfftfreq(ATTACK_FRAMES, 1 / RATE) <= 5000
)


def measure(path):
    row = json.loads(path.read_text())
    if 'reason' in row:
        return row
    audio = np.fromfile(path.with_suffix('.f32'), '<f4').reshape(-1, 4)
    hook = audio[row.pop('resonanceStart'):row.pop('resonanceEnd'), :2].astype(float)
    if len(hook) < FFT_SIZE or not np.isfinite(audio).all() or not np.any(hook):
        return {**row, 'reason': 'short, non-finite, or silent hook audio'}
    peaks = screen['peaks'](hook)
    row['resonance'] = (
        dict(hz=peaks[0][0], prominenceDb=peaks[0][1], fail=bool(peaks[0][1] >= LIMIT_DB)) if peaks else None
    )
    starts = row.pop('starts')
    for label, window in [('hann', np.hanning(ATTACK_FRAMES)), ('rectangular', np.ones(ATTACK_FRAMES))]:
        margins = []
        for start in starts:
            if start < 0:
                continue
            excerpt = audio[start:start + ATTACK_FRAMES]
            if len(excerpt) < ATTACK_FRAMES:
                continue
            powers = np.abs(np.fft.rfft(excerpt * window[:, None], axis=0))[ATTACK_BINS] ** 2
            lead, backing = powers[:, :2].sum(), powers[:, 2:].sum()
            if max(lead, backing) == 0:
                continue
            margins.append(10 * np.log10(max(lead, 1e-30) / max(backing, 1e-30)))
        row[label] = dict(n=len(margins), expected=len(starts), buried=sum(bool(m < 0) for m in margins),
                          medianDb=float(np.median(margins)) if margins else None)
    return row


if __name__ == '__main__':
    print(json.dumps([measure(p) for p in sorted(Path(sys.argv[1]).glob('*.json'))], indent=2, allow_nan=False))
