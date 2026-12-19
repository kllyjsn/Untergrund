---
title: Is a hook attack buried at zero decibels?
date: 2026-11-29
summary: A Deep House before-and-after checks whether a broadband attack margin agrees with a model of auditory masking.
card: WHEN A HOOK CUTS THROUGH
data: audio-benchmark
---
**Keep the 0 dB Hann line as a mix diagnostic, not an audibility threshold. Test −6 dB next in a blind listening task.** The 0 dB screen says the hook has less 2–5 kHz energy than its backing over 30 ms. It does not say the listener can't hear the hook as a separate attack. A narrow band can carry a cue even when the backing wins across the whole band.

## The Deep House anchors

We rerendered the first parent [a6ee10ea](https://github.com/kllyjsn/Untergrund/commit/a6ee10eab9ebfd60902f78d48dc096bda232a83a) and merge [ad3fea31](https://github.com/kllyjsn/Untergrund/commit/ad3fea31bf3e43ac617d0f67404c47706a5020f3) of the [Deep House attack change](https://github.com/kllyjsn/Untergrund/pull/454). Match the 110 attacks by seed and scheduled onset frame, using the hook and the sum of all other pre-master stems, including effects. Use the same inclusive 2–5 kHz power band and 30 ms Hann and rectangular windows as the review, without folding stereo to mono.

- **Seed 2, bars 28–36 (end exclusive), 34 attacks:** median Hann margin +7.24 → +10.36 dB. Below 0 dB: Hann 4 → 4, rectangular 0 → 0.
- **Seed 11, bars 32–40, 38 attacks:** median Hann margin −1.45 → +1.61 dB. Below 0 dB: Hann 22 → 16, rectangular 18 → 13.
- **Seed 42, bars 32–40, 38 attacks:** median Hann margin +4.65 → +6.72 dB. Below 0 dB: Hann 13 → 8, rectangular 10 → 5.

Hann margin rose on 109 of 110 paired attacks. That verifies a mix change, not 109 perceptual fixes. The review did not label individual onsets heard or not heard. Using the before and after versions as if they were those labels gives an AUC of 0.61 and at most 56.4% balanced accuracy on the candidate lines we checked. The treatment moves the distributions but does not separate them.

## An auditory-band proxy

Weight the same 30 ms Hann-windowed stereo power spectra with nine fourth-order gammatone-shaped filters, with centers evenly spaced on the ERB-rate scale from 2 to 5 kHz. Treat an onset as having a possible separate cue when the hook has at least as much excitation as the backing in two adjacent filters. Evaluate the broadband lines at −18, −15, −12, −9, −6, −3, 0 and +3 dB against that criterion.

−6 dB agrees with the proxy on 212/220 attack observations across the two versions; 0 dB agrees on 185/220. The best proxy match is not the same for each seed: −6 dB fits seed 11 best on this grid, while −3 dB fits seed 42 best. This is simultaneous band contrast, not a fitted hearing model: it omits forward masking, binaural cues, level-dependent hearing and the musical expectation that a hook will recur. The ground-truth audible line remains **UNMEASURED**.

## What the window and the frequency band change

On the pinned 42-style survey, either window at 0 dB flags the same 38 styles, with four unmeasured. At −6 dB, Hann flags 37 and rectangular still flags 38. So changing the window changes individual decisions but does not explain the broad 38-style result. The taper can underweight energy at the beginning of the 30 ms window; these data do not show that early energy alone accounts for the difference.

Extend the same adjacent-filter comparison down to 180–2000 Hz with 17 ERB-spaced filters as a check on dark hooks. For seed 42, **R&B** has a low-band cue on 25/31 attacks, even though its 2–5 kHz median is −21.93 dB Hann versus −5.69 dB rectangular. **Minimal** has a low-band cue on 34/34, with a high-band median of −20.83 dB Hann versus −6.45 dB rectangular. The proxy favors distinct low-band cues for both, more consistently for Minimal. Whether those cues are heard as their own attacks is **UNMEASURED**. Don't prescribe a boost on the high-band result alone.

## Reproduce it and close the listening gap

Use the [rendered-onset version of the excerpt tool](https://github.com/kllyjsn/Untergrund/blob/48166bf8b54728b22b4d7fc495675d072ec756dc/scripts/genre-stems.mjs) from each detached engine checkout: `node /path/to/genre-stems.mjs OUT_DIR deephouse`. Run `python3 scripts/attack-calibration.py BEFORE_DIR AFTER_DIR` with NumPy and SciPy. For the genre impact, pass `--survey ALL_STEMS_DIR` with a full fixed-onset render at the same pinned merge; add `--probe rnb-42 minimal-42` to run the low-band checks. The script outputs paired margins and reports how many genres would flag at each candidate; it does not change the diagnostic.

For a short blind test, take unused musical seeds and choose attacks near −12, −9, −6, −3, 0 and +3 dB, balanced across clap overlap and across seeds. Use two intervals with identical playback gain, continuous backing and surrounding hook context; soften just the target transient in one, using fades to avoid an edit cue. Randomize the intervals and ask which contains a distinct hook attack at the target beat. Repeat some pairs and include a no-difference control. Lock responses before revealing treatments; estimate the margin for 75% correct with uncertainty, rather than turning a pair preference into a detection label. Do not move the line before the listening result supports it.

## Earlier context: mix measurements are not listening judgments

The charts below reuse the earlier audio benchmark to show how aggregate level, dynamics and section shape differ from a 30 ms local masking check. They are not data from this calibration.

{{chart loudness}}

{{chart squash}}

{{chart energy deephouse}}
