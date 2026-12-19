"""Compare paired hook attacks; inputs are genre-stems.mjs output directories."""

import argparse
from collections import defaultdict
import json
from pathlib import Path

import numpy as np
from scipy.stats import mannwhitneyu

RATE = 48000
FRAMES = 1440
FREQUENCIES = np.fft.rfftfreq(FRAMES, 1 / RATE)
BAND = (FREQUENCIES >= 2000) & (FREQUENCIES <= 5000)
LOW_BAND = (FREQUENCIES >= 180) & (FREQUENCIES <= 2000)
HANN = np.hanning(FRAMES)
LINES = (-18, -15, -12, -9, -6, -3, 0, 3)


def filterbank(low, high, n):
    scale = np.geomspace(1 + 0.00437 * low, 1 + 0.00437 * high, n)
    centres, erb = (scale - 1) / 0.00437, 24.7 * scale
    return (1 + ((FREQUENCIES - centres[:, None]) / (1.019 * erb[:, None])) ** 2) ** -4


FILTERS = filterbank(2000, 5000, 9)
LOW_FILTERS = filterbank(180, 2000, 17)


def db_ratio(lead, backing):
    return 10 * np.log10(np.maximum(lead, 1e-30) / np.maximum(backing, 1e-30))


def adjacent_contrast(filters, stereo):
    contrast = db_ratio(*(filters @ stereo).T)
    return float(np.minimum(contrast[:-1], contrast[1:]).max())


def onsets(path, erb=False, low=False):
    meta = json.loads(path.read_text())
    if 'reason' in meta:
        return meta, {}
    audio = np.fromfile(path.with_suffix('.f32'), '<f4').reshape(-1, 4)
    results = {}
    for frame in meta['starts']:
        if frame < 0 or frame + FRAMES > len(audio):
            continue
        x = audio[frame:frame + FRAMES]
        if not np.isfinite(x).all():
            continue
        scores = {}
        for name, window in [('hann', HANN), ('rect', 1)]:
            transformed = np.fft.rfft(x * np.broadcast_to(window, (FRAMES,))[:, None], axis=0)
            powers = np.abs(transformed) ** 2
            stereo = np.stack([powers[:, :2].sum(axis=1), powers[:, 2:].sum(axis=1)], axis=1)
            lead, backing = stereo[BAND].sum(axis=0)
            if max(lead, backing) > 0:
                scores[name] = float(db_ratio(lead, backing))
            if erb and name == 'hann':
                scores['erb'] = adjacent_contrast(FILTERS, stereo)
            if low and name == 'hann':
                scores['lowHann'] = float(db_ratio(*stereo[LOW_BAND].sum(axis=0)))
                scores['lowErb'] = adjacent_contrast(LOW_FILTERS, stereo)
        if 'hann' in scores and 'rect' in scores:
            results[frame] = scores
    return meta, results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('before', type=Path)
    parser.add_argument('after', type=Path)
    parser.add_argument('--survey', type=Path)
    parser.add_argument('--probe', nargs='*', default=[], metavar='STYLE-SEED')
    args = parser.parse_args()
    if args.probe and not args.survey:
        parser.error('--probe requires --survey')
    paired = []
    for p in sorted(args.before.glob('*.json')):
        b, x = onsets(p, erb=True)
        a, y = onsets(args.after / p.name, erb=True)
        if (b['bars'], x.keys()) != (a['bars'], y.keys()) or not x:
            raise ValueError(f'Expected identical windows and matched onsets for {p.name}')
        paired.extend(dict(seed=b['seed'], frame=k, before=x[k], after=y[k]) for k in x)
    if not paired:
        raise ValueError('No paired onsets found')

    split = []
    for seed in sorted({p['seed'] for p in paired}):
        rows = [p for p in paired if p['seed'] == seed]
        scores = {name: np.array([[p['before'][name], p['after'][name]] for p in rows])
                  for name in ('hann', 'rect', 'erb')}
        split.append(dict(seed=seed, n=len(rows), **{
            key: dict(median=np.median(v, axis=0).tolist(), belowZero=(v < 0).sum(axis=0).tolist(),
                      improves=int((v[:, 1] > v[:, 0]).sum()))
            for key, v in scores.items()
        }))
    hann = np.array([[p['before']['hann'], p['after']['hann']] for p in paired])
    proxy = np.array([[p['before']['erb'], p['after']['erb']] for p in paired])
    thresholds = []
    probes = []
    if args.survey:
        survey = defaultdict(list)
        for p in args.survey.glob('*.json'):
            meta, results = onsets(p)
            survey[meta['style']].extend(results.values())
    for case in args.probe:
        meta, results = onsets(args.survey / f'{case}.json', erb=True, low=True)
        summary = {}
        for name in ('hann', 'rect', 'erb', 'lowHann', 'lowErb'):
            v = np.array([scores[name] for scores in results.values()])
            summary[name] = dict(median=float(np.median(v)) if len(v) else None, nonnegative=int((v >= 0).sum()))
        probes.append(dict(style=meta['style'], seed=meta['seed'], bars=meta.get('bars'), n=len(results), **summary))
    for line in LINES:
        row = dict(lineDb=line,
                   beforeAfterBalancedAccuracy=float(((hann[:, 0] < line).mean() + (hann[:, 1] >= line).mean()) / 2),
                   erbAgreement=float(((hann >= line) == (proxy >= 0)).mean()))
        if args.survey:
            flagged = {key: {style for style, values in survey.items() if any(v[key] < line for v in values)}
                       for key in ('hann', 'rect')}
            row.update(flagged=len(flagged['hann']), rectFlagged=len(flagged['rect']),
                       windowDisagreement=sorted(flagged['hann'] ^ flagged['rect']),
                       unmeasured=sum(not values for values in survey.values()), styles=len(survey))
        thresholds.append(row)
    n = len(paired)
    auc = mannwhitneyu(hann[:, 1], hann[:, 0]).statistic / n**2
    print(json.dumps(dict(anchors=split, versionAuc=auc, thresholds=thresholds, probes=probes, onsets=paired),
                     indent=2, allow_nan=False))


if __name__ == '__main__':
    main()
