---
title: Finding the next mix fault by genre
date: 2026-11-29
summary: Three audio checks isolate different faults: ringing in a hook, backing that masks its attack, and a master that overshoots its ceiling.
card: GENRE MIX TRIAGE
data: true-peak-sweep
---
This method was applied to main at [ad3fea3](https://github.com/kllyjsn/Untergrund/commit/ad3fea31bf3e43ac617d0f67404c47706a5020f3). The unit of comparison is a `STYLES` key, not a display name. Freeze the engine revision and the seeds before listening; then keep the render window and threshold with each finding so a producer can reproduce it.

## Three checks, three different faults

- **Hook resonance.** Render the hook on its own stereo pre-master stem, without muting the other parts in the engine. The [lead screen](https://github.com/kllyjsn/Untergrund/blob/ad3fea31bf3e43ac617d0f67404c47706a5020f3/test/lead-resonance.py) averages stereo power using a Welch spectrum at 48 kHz (16,384-frame Hann windows, 50% overlap). In 2–6 kHz, flag a local peak at least 10 dB above the surrounding 81-bin median. Keep the frequency and prominence. A note harmonic can trigger this screen too; listen before cutting it.
- **Hook attack.** Following the [Deep House review](https://github.com/kllyjsn/Untergrund/pull/454), take the first 30 ms at each scheduled hook onset. Sum the other pre-master stems, including effect returns, in stereo before measuring. In the inclusive 2–5 kHz band, compare hook power with backing power, summing the two channels' powers rather than folding down to mono. A margin below 0 dB flags a buried attack. Use Hann for the ranking and rectangular as a sensitivity check; retain the count of flagged onsets and the number tested. The diagnostic flags masking, not a requirement that every hook always be in front.
- **Whole-song true peak.** Run the [true-peak sweep](/research/true-peak-sweep): seeds 11, 42 and 1234 plus ensemble coverage, historical regressions and any known breaches. Render the actual offline master from the first bar to an eight-second tail, then meter at 4× oversampling. A song above −1 dBTP fails the audio screen even if CI tolerates a documented known breach. Metering just the hook can miss the overshoot.

## How to rerun the triage

On the research branch (which keeps the measured engine unchanged), run `node scripts/genre-stems.mjs OUT_DIR` in a fresh output directory and then `python3 scripts/genre-stem-screen.py OUT_DIR` with NumPy and SciPy installed. The renderer takes the densest eight-bar window by note count at seeds 11, 42 and 1234, except for Deep House: rerun the three review windows at seeds 2, 11 and 42 (zero-based starts 28, 32 and 32). Run `npm run test:true-peak -- --json PEAKS_JSON` separately; the excerpt renderer is not a substitute.

For each measure, **FAIL** means at least one sampled case crossed its threshold. **PASS** means the sampled cases had a usable signal and none crossed. If a case cannot be decided and none fails, report **UNMEASURED**: no hook, no usable onset or spectral result, or an incomplete render is not a pass. Neither pass nor fail generalizes beyond the sampled material.

Route the genres with recorded faults first. Sort by number of measures that flagged a fault, then by the largest whole-song ceiling overshoot, the highest fraction of buried attacks in a tested excerpt, and the strongest resonance above threshold, in that order. For these comparisons, a measure without a known fault adds no severity; it is still not a pass. After the measurements, use a comparable, explicit, blinded preference only to break a tie, then sort by style key. Send the producer just one fault: the first recorded one in the same metric order, with its value and threshold.

## Where listening decides

In a level-matched blind comparison, lock the listener's pick before revealing which version they heard. Exclude null controls from win/loss counts and don't infer a pick from a tone comment. Older comparisons can inform listening but can't certify the pinned revision. Automation helps find where to listen; it does not decide whether a sound serves the song.

## Earlier calibration: why we meter the whole song

The charts below reuse the historical true-peak sweep snapshot linked at the foot of this post. They are calibration context, not results from the pinned genre triage.

{{chart sweep}}

{{chart truepeak}}

{{chart peakwhere}}
