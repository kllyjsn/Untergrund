"""Score and edit pre-master hook/backing taps with PR 463's calibration code."""

import argparse
import importlib.util
import json
from pathlib import Path

import numpy as np


def envelope(gain, frames=1440, ramp=96):
    if not 0 <= gain <= 1 or frames < 2 * ramp or ramp < 2:
        raise ValueError('Invalid attack envelope')
    result = np.full(frames, gain)
    result[:ramp] = np.linspace(1, gain, ramp)
    result[-ramp:] = np.linspace(gain, 1, ramp)
    return result


def edit(audio, frame, gain):
    if frame < 0 or frame + 1440 > len(audio):
        raise ValueError('Attack outside excerpt')
    result = audio.copy()
    result[frame:frame + 1440, :2] *= envelope(gain)[:, None]
    return result


def margins(calibration, audio, frame):
    x = audio[frame:frame + 1440]
    result = {}
    for name, window in [('hann', calibration.HANN), ('rect', np.ones(1440))]:
        powers = np.abs(np.fft.rfft(x * window[:, None], axis=0)) ** 2
        stereo = np.stack([powers[:, :2].sum(axis=1), powers[:, 2:].sum(axis=1)], axis=1)
        result[name] = float(calibration.db_ratio(*stereo[calibration.BAND].sum(axis=0)))
        if name == 'hann':
            result['erb'] = calibration.adjacent_contrast(calibration.FILTERS, stereo)
    return result


def solve(calibration, audio, frame, target):
    low, high = 0., 1.
    if not margins(calibration, edit(audio, frame, low), frame)['hann'] <= target < margins(calibration, audio, frame)['hann']:
        raise ValueError('Target cannot be reached by attenuation')
    for _ in range(48):
        gain = (low + high) / 2
        if margins(calibration, edit(audio, frame, gain), frame)['hann'] > target:
            high = gain
        else:
            low = gain
    return (low + high) / 2


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['score', 'prepare'])
    parser.add_argument('work', type=Path)
    args = parser.parse_args()
    spec = importlib.util.spec_from_file_location('calibration', args.work / 'attack-calibration.py')
    calibration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(calibration)
    if args.mode == 'score':
        candidates = []
        for path in sorted((args.work / 'stems').glob('*.json')):
            meta, scores = calibration.onsets(path, erb=True)
            audio = np.fromfile(path.with_suffix('.f32'), '<f4').reshape(-1, 4)
            for frame, natural in scores.items():
                bar = int(np.searchsorted(meta['barFrames'], frame, side='right') - 1)
                if bar < 1 or bar + 1 >= len(meta['barFrames']):
                    continue
                start, end = meta['barFrames'][bar - 1], meta['barFrames'][bar + 1]
                if frame - start < meta['barFrames'][bar] - start or frame + 1440 > end:
                    continue
                candidates.append(dict(seed=meta['seed'], onsetFrame=frame,
                                       bars=[meta['bars'][0] + bar - 1, meta['bars'][0] + bar + 1],
                                       startFrame=start, endFrame=end, localOnsetFrame=frame - start,
                                       beat=1 + 4 * (frame - meta['barFrames'][bar]) / (end - meta['barFrames'][bar]),
                                       natural=natural,
                                       minimumHann=margins(calibration, edit(audio, frame, 0), frame)['hann']))
        print(json.dumps(candidates, allow_nan=False))
        return
    items = json.loads((args.work / 'selection.json').read_text())
    for item in items:
        source = args.work / 'stems' / f"deephouse-{item['seed']}.f32"
        audio = np.fromfile(source, '<f4').reshape(-1, 4)[item['startFrame']:item['endFrame']].copy()
        frame = item['localOnsetFrame']
        gain = 1 if item['control'] else solve(calibration, audio, frame, item['targetDb'])
        treated = edit(audio, frame, gain)
        assert np.array_equal(audio[:, 2:], treated[:, 2:])
        assert np.array_equal(audio[:frame], treated[:frame])
        assert np.array_equal(audio[frame + 1440:], treated[frame + 1440:])
        prefix = args.work / item['item']
        for name, signal in [('natural', audio), ('treated', treated)]:
            path = Path(f'{prefix}-{name}.json')
            path.write_text(json.dumps(dict(seed=item['seed'], bars=item['bars'], starts=[frame])))
            signal.astype('<f4').tofile(path.with_suffix('.f32'))
            _, verified = calibration.onsets(path, erb=True)
            item[name] = verified[frame]
            mix = (signal[:, :2] + signal[:, 2:]).astype('<f4')
            mix.tofile(Path(f'{prefix}-{name}-mix.f32'))
        if not item['control']:
            assert abs(item['treated']['hann'] - item['targetDb']) < .001
        else:
            assert np.array_equal(audio, treated)
        item['softening'] = dict(gain=float(gain), gainDb=float(20 * np.log10(max(gain, 1e-30))),
                                 seconds=.03, rampSeconds=.002, rampShape='linear amplitude', hookOnly=True)
    (args.work / 'prepared.json').write_text(json.dumps(items, indent=2, allow_nan=False) + '\n')
    print('Attack calibration verification PASS: achieved targets within 0.001 dB; backing and non-target samples unchanged.')


if __name__ == '__main__':
    main()
