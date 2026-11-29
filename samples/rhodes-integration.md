# Recorded Rhodes integration

The 18-note tim.kahn CC BY 4.0 set replaces FM electric piano only in `neosoul`, `rnb`, `lofihiphop` and `jazzfunk`. Minimal's felt keys and other styles retain their previous voices. Both `keys` and `jazzKeys` enter the recorded player; Jazz-Funk's existing `stab` dispatch reaches `keys`. Cold/unavailable recordings fall through to the existing FM implementation without recursion. The existing per-song recording lock is retained.

Chords have deterministic 2–8 ms hammer offsets, velocity-dependent low-pass/high-shelf tone and natural recorded decay while held. Neo Soul, R&B and Lo-Fi retain a 30 ms release time constant (40 dB attenuation in 138 ms) and shallow 1.1 Hz stereo motion. Jazz-Funk is dry: its recorded comp holds for `decay * 0.5` (90 ms at decay 0.18), with an 80 ms minimum before ENV scaling, then damps with a 12 ms release time constant (40 dB in 55 ms). Comp chords can therefore end about 150 ms before the next hit, as in seed 1 around 9.3–9.45 s: an intended staccato rest, not a dropout. Its comp EQ is a −15 dB low shelf at 300 Hz followed by peaking filters at 250 Hz/−8 dB/Q1.5, 400 Hz/−16 dB/Q2.2, 800 Hz/−8 dB/Q0.8 and 250 Hz/+6 dB/Q5, before the existing channel strip. Source level is `v * 1.2 * 10 ** (15 / 20)` per square-root voice count. A 10 ms fade reaches 0.6 gain, stays there through one-quarter of the hold, reaches unity at half the hold, then tapers to 0.8 at the unchanged damper onset. Single lines, upper velocity tone and other instruments are unchanged. Existing comp trims remain in place.

ENV scales the recorded hold exponentially; DETUNE adds a small alternating pitch offset; TINE adjusts the velocity shelf and low-pass. Controls are centered on their generated palette values, so untouched controls retain the default sound. `node test/rhodes-controls.mjs --base /path/to/879973a-worktree --unchanged neosoul,rnb,lofihiphop` checks that each knob changes recorded PCM in all four styles and that the other three styles still null against the merged integration.

## Register policy

Neo Soul retains de91a94's whole-chord downward transposition to MIDI 68 or below. Jazz-Funk lowers only voices above 68 by octave, keeping its written bass and inner voices instead of lowering them with the top note. For example, `[57,63,74]` becomes `[57,62,63]`, not `[45,51,62]`. Both remove exact duplicates and notes below 40, with at most one voice below 48. R&B lowers the whole chord by the fewest octaves needed to put its top at 68 or below, then drops voices below 52. If fewer than three remain, low chord tones are raised by octave within 52–68, including octave doublings where needed; FM is used only if three distinct MIDI voices still cannot fit. Its recorded comp alone has two cascaded −24 dB low shelves at 400 Hz and 28.8 dB source compensation, leaving single lines and the shared bus unchanged. Lo-Fi retains the requested chord register (or raises the whole chord to at least 48); if all voices cannot fit 48–68, the original FM chord plays instead. It never lowers or thins a Lo-Fi chord to fit the recordings. Chords never use the high sample island.

Lo-Fi lead, harmony, counterline and lick players choose one register per phrase, including snapped pitches, anticipated harmony and key lifts. Recorded phrases move up to 60–68, or retain an already-high phrase wholly in 82–104. Otherwise FM plays the phrase, preserving its register except for raising any phrase that would go below 48. No phrase is dropped for a range mismatch. Other styles retain their previous phrase policy. Polymetric lick planning uses the same absolute-step chord-row gate as playback, including 13-step rows.

`node test/preload.mjs` measures generated seeds 1–40 over their full arrangements, including chords, tapekeys, counterlines and licks. It asserts that no recorded pitch falls in 69–81, no duplicate voicing pitches survive, and corrected sample stretch is at most four semitones. FM fallback pitches need not avoid the recording gap.

| Style | Requested chords | Played chords | Requested lines | Played lines | Chord / line notes |
| --- | --- | --- | --- | --- | ---: |
| neosoul | 44–91 | 40–68 | 60–85 | 48–67 | 6,530 / 46 |
| rnb (recorded) | 56–98 | 52–68 | 76–97 | 48–68 | 8,643 / 67 |
| lofihiphop (recorded) | 48–68 | 48–68 | 39–96 | 60–96 | 731 / 2,142 |
| lofihiphop (FM fallback) | — | 45–102 | — | 48–81 | 13,388 / 2,925 |
| jazzfunk | 48–76 | 48–68 | none | none | see preload report |

R&B uses recordings for all 2,658 eligible voice-1 comp triggers across full arrangements for seeds 1–40 (seed 3: 167; seed 4: 101), excluding single lines. At equal full-mix loudness, native integrated 100–250 Hz deltas versus main are +0.32/+0.96 dB for seeds 3/4; isolated keys-channel loudness deltas are +0.59/+0.96 LU.

Maximum corrected stretch is 3.9485 semitones for chords and R&B lines, 3.9937 for Lo-Fi lines, and 2.9485 for Neo Soul lines. All 5,067 Lo-Fi line notes play, recorded or FM, and the test verifies a constant octave shift for each player's bar phrase.

## Loudness

`JAZZ_MIX.jazzfunk.output` is −0.15 dB, +1 dB over the old −1.15 dB, on every route: recorded, FM and unloaded. There is no recording-availability gate or first-note trim refresh. The −14.0 LUFS target is unchanged; full recorded arrangements on seeds 11/42/77/1234 measure about −14.4 to −14.7 LUFS at −1.23 dBTP on the worklet path. FM keeps its different source balance and receives the same master gain, not independent normalization. No loudness targets, reference baselines or tolerances change.

With #437, the no-AudioWorklet fallback keeps 0.47 dB of true-peak margin below −1 dBTP (worst measured seed 42, −1.47 dBTP). Jazz-Funk must add no more than this +1 dB.

The 800 Hz balance varies by seed against pre-#429 main (`0dd8809`): per-note upper-voice folding moves second harmonics into or out of the band. The tail and voicing are retained. Full-mix, loudness-matched third-octave deltas below use bars 0–8 plus four-second tails at 48 kHz stereo.

| Seed | 630 Hz | 800 Hz | 1000 Hz |
| ---: | ---: | ---: | ---: |
| 1 | −0.264 dB | −0.229 dB | +0.042 dB |
| 2 | −0.191 dB | −0.471 dB | +0.057 dB |
| 3 | −0.376 dB | −0.298 dB | −0.052 dB |
| 17 | −0.083 dB | +0.684 dB | +0.094 dB |
| 11 | +0.148 dB | −0.453 dB | +0.113 dB |
| 42 | −0.608 dB | −1.474 dB | −0.057 dB |
| 77 | +0.193 dB | −0.894 dB | +0.075 dB |
| 1234 | −0.317 dB | +1.542 dB | −0.057 dB |

`node test/rhodes-render.mjs --levels` measures eight bars of the same generated comp, hooks and licks disabled, tapping the stab channel after its existing strip and fader, before master processing. RMS excludes the final one-second tail. The table below records the initial integration, before the Jazz-Funk shelf and higher-register Lo-Fi/FM fallback revision; it is not a measurement of the revised player.

| Style / seed | FM | Recorded | Difference |
| --- | ---: | ---: | ---: |
| neosoul / 5 | -27.44 | -27.94 | -0.50 dB |
| neosoul / 11 | -25.97 | -27.24 | -1.26 dB |
| rnb / 3 | -23.48 | -22.31 | +1.16 dB |
| rnb / 4 | -25.50 | -25.61 | -0.11 dB |
| lofihiphop / 1 | -26.98 | -26.80 | +0.18 dB |
| lofihiphop / 2 | -28.13 | -27.82 | +0.31 dB |
| jazzfunk / 1 | -27.46 | -27.42 | +0.04 dB |
| jazzfunk / 2 | -27.44 | -27.40 | +0.04 dB |

## Unaffected render and shipping

`node test/rhodes-render.mjs --main /path/to/main-worktree` compares SHA-256 hashes of both Float32 PCM channels for trap seed 42, two active bars plus four seconds of tail, against main. It uses the existing test-only stable summation helper to eliminate Chromium's node-address-dependent summation rounding. Production audio code is not patched by this check.

`BAND_FILES` derives automatically from `BAND`; all 18 files are therefore included. `scripts/build.mjs` copies `samples` and all JS modules, hashes the shell, and precaches the new module automatically. `sw.js` already handles every `/samples/` URL. No cache revision bump is needed for new filenames (the revision is for replacing existing recordings).

Attribution is in `live/LICENSE.md`, `rhodes-sources.json`, and `/legal/`, with the main footer updated to include CC BY instruments. No listening-by-ear or visual UI verification was performed.

## Test result

The preload regression covers recording availability, tone, release, controls, style gating, full-arrangement ranges, FM fallbacks and the 13-step lick gate. The separate control renderer performs PCM checks; the full project gate remains `npm test`. No reference baselines or thresholds are relaxed for the revised player.
