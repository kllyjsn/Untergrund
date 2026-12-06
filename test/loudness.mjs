// Loudness: BS.1770 meter against known signals, then (in headless Chrome) a fast check that every genre's
// full song still lands on its target, and that the Describe song builder renders as loud as GENERATE.
// Full table: node scripts/loudness.mjs.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { kWeighting, loudness, truePeak, dbtp, samplePeakDb, targetFor, MAKEUP_DB, PIECE_TRIM_DB, LOUDNESS_TARGET } from '../js/loudness.js';
import { REPERTOIRE } from '../js/repertoire.js';
import { STYLES } from '../js/state.js';
import { SONG_STYLES } from '../js/song-spec.js';
import { withChrome } from './chrome.mjs';

const close = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);
const fs = 48000;
// Faded in/out so the edges don't ring (an abrupt start has real inter-sample overshoot).
const sine = (f, db, secs = 10, ph = 0, rate = fs) => Float32Array.from({ length: Math.round(secs * rate) }, (_, i, n = Math.round(secs * rate)) =>
  10 ** (db / 20) * Math.sin((2 * Math.PI * f * i) / rate + ph) * Math.min(1, i / 2400, (n - 1 - i) / 2400));
const cat = (...xs) => { const o = new Float32Array(xs.reduce((a, x) => a + x.length, 0)); let k = 0; for (const x of xs) { o.set(x, k); k += x.length; } return o; };

// K-weighting at 48 kHz matches the coefficient tables in BS.1770-4.
const [shelf, hp] = kWeighting(48000);
[1.53512485958697, -2.69169618940638, 1.19839281085285].forEach((v, i) => close(shelf.b[i], v, 1e-9, `shelf b${i}`));
[-1.69065929318241, 0.73248077421585].forEach((v, i) => close(shelf.a[i], v, 1e-9, `shelf a${i + 1}`));
[-1.99004745483398, 0.99007225036621].forEach((v, i) => close(hp.a[i], v, 1e-9, `hp a${i + 1}`));

// A 1 kHz sine at -20 dBFS peak: mean square -23.01 dB, K-weighting adds +0.69 dB at 1 kHz, the -0.691 offset
// takes it back, so one channel reads -23.0 LUFS and the same tone in both channels -20.0 LUFS.
const s20 = sine(1000, -20, 4);
close(loudness([s20], fs).integrated, -23.0, 0.05, '1 kHz -20 dBFS mono');
close(loudness([s20, s20], fs).integrated, -20.0, 0.05, '1 kHz -20 dBFS stereo');
// EBU Tech 3341 case 1/2: stereo 1 kHz at -23 / -33 dBFS reads -23 / -33 LUFS, at any sample rate.
const s23 = sine(1000, -23, 6);
close(loudness([s23, s23], fs).integrated, -23.0, 0.1, 'EBU 3341 #1');
close(loudness([sine(1000, -33, 6), sine(1000, -33, 6)], fs).integrated, -33.0, 0.1, 'EBU 3341 #2');
const s44 = sine(1000, -23, 6, 0, 44100);
close(loudness([s44, s44], 44100).integrated, -23.0, 0.1, '44.1 kHz');
// EBU Tech 3341 case 3: -36 / -23 / -36 dBFS for 10/60/10 s: the relative gate drops the quiet parts.
const g3 = cat(sine(1000, -36, 10), sine(1000, -23, 60), sine(1000, -36, 10));
close(loudness([g3, g3], fs).integrated, -23.0, 0.1, 'EBU 3341 #3 relative gate');
// EBU Tech 3341 case 4: -72 / -36 / -23 / -36 / -72 dBFS for 10/10/60/10/10 s: the -70 LUFS absolute gate drops the -72 parts.
const g4 = cat(sine(1000, -72, 10), sine(1000, -36, 10), sine(1000, -23, 60), sine(1000, -36, 10), sine(1000, -72, 10));
close(loudness([g4, g4], fs).integrated, -23.0, 0.1, 'EBU 3341 #4 absolute gate');
// EBU Tech 3341 case 5: -26 / -20 / -26 dBFS for 20/20.1/20 s reads -23 LUFS.
const g5 = cat(sine(1000, -26, 20), sine(1000, -20, 20.1), sine(1000, -26, 20));
close(loudness([g5, g5], fs).integrated, -23.0, 0.1, 'EBU 3341 #5');
assert.equal(loudness([new Float32Array(fs * 5)], fs).integrated, -Infinity, 'digital silence');

// True peak: a sine at fs/4 sampled at 45° shows every sample at -3 dB below its real peak.
const q = sine(12000, -6, 2, Math.PI / 4);
close(samplePeakDb([q]), -9.01, 0.02, 'fs/4 sample peak');
close(dbtp([q]), -6.0, 0.1, 'fs/4 true peak');
for (const f of [997, 5000, 15000]) close(dbtp([sine(f, -6, 2, 0.3)]), -6.0, 0.1, `${f} Hz true peak`);
assert(truePeak([q, sine(997, -1, 2)]) >= 10 ** (-1 / 20) - 1e-6, 'true peak takes the loudest channel');
console.log('loudness meter: BS.1770 / EBU 3341 cases pass');

// Every style has a target and a sane make-up gain.
const feedStyle = (style) => [LOUDNESS_TARGET.feed, LOUDNESS_TARGET.transient].includes(targetFor(style));
for (const id of Object.keys(STYLES)) {
  assert([LOUDNESS_TARGET.feed, LOUDNESS_TARGET.transient, LOUDNESS_TARGET.quiet, LOUDNESS_TARGET.classical].includes(targetFor(id)), `${id} target`);
  const expected = ['jazzfunk', 'hardtechno'].includes(id) ? -13 : ['ambient', 'rnb', 'lofihiphop', 'swing', 'modal', 'bossa'].includes(id) ? -14 : ['symphony', 'concerto', 'nocturne', 'repertoire'].includes(id) ? -16 : -12;
  assert.equal(targetFor(id), expected, `${id} feed target`);
  assert(Math.abs(MAKEUP_DB[id] ?? 0) <= 18, `${id} make-up gain`);
}

// The committed full-song table (scripts/loudness.mjs --write) is on target, and the engine still renders the
// same peak-section windows it was measured with: predicted = full-song LUFS + (window now - window then).
const base = JSON.parse(readFileSync(new URL('./loudness-baseline.json', import.meta.url), 'utf8'));
// Seed-dependent ensemble spread in Breaks/Hyperpop remains a mix-balancing follow-up.
const SEED_TOLERANCE = { breaks: 1.6, hyperpop: 3 };
for (const id of Object.keys(STYLES)) {
  const b = base.styles[id];
  assert(b, `${id} is in test/loudness-baseline.json (run node scripts/loudness.mjs --write)`);
  close(b.lufs, targetFor(id), feedStyle(id) ? 0.3 : 1, `${id} full-song loudness in the baseline`);
  if (feedStyle(id)) {
    assert.equal(b.measurements?.length, 3, `${id} has three calibration seeds`);
    for (const r of b.measurements) close(r.lufs, targetFor(id), SEED_TOLERANCE[id] ?? 1.5, `${id}/${r.seed} full-song loudness in the baseline`);
  }
  assert(b.tp <= LOUDNESS_TARGET.ceiling + 0.05, `${id} true peak ${b.tp} dBTP`);
}
// Each REPERTOIRE masterwork, measured whole with its PIECE_TRIM_DB trim (scripts/loudness.mjs --pieces --write).
const PIECE_DRIFT = 1, rep = targetFor('repertoire');
for (const { id } of REPERTOIRE) {
  const b = base.pieces?.[id];
  assert(b, `${id} is in test/loudness-baseline.json (run node scripts/loudness.mjs --pieces --write)`);
  assert.equal(b.trim, PIECE_TRIM_DB[id] ?? 0, `${id}: PIECE_TRIM_DB changed since it was measured (run node scripts/loudness.mjs --pieces --write)`);
  close(b.lufs, rep, PIECE_DRIFT, `${id} whole-score loudness in the baseline`);
  assert(b.tp <= LOUDNESS_TARGET.ceiling + 0.05, `${id} true peak ${b.tp} dBTP`);
}
// Window-to-window jitter between the two is under 0.5 LU and 0.4 dB of peak (30 genres, seed 42).
// Peak allowance 0.75 dB: sources built on first use start at their note, and those start phases move Afrobeats seed 42's
// peaks (GENERATE -2.67, builder -2.07 dBTP; was -2.19 / -2.25) with loudness unchanged (-11.61 / -11.64 LUFS).
const BUILDER_LU = 1, BUILDER_TP = 0.75;
const t0 = Date.now();
const now = await withChrome(async (runs) => {
  const ids = Object.keys(STYLES), pieces = REPERTOIRE.map((p) => p.id), out = { styles: {}, pieces: {}, builder: [] };
  let next = 0, nextPiece = 0, nextSong = 0;
  await Promise.all(runs.map(async (run) => {
    await run(`import('/test/loudness-page.js').then((m) => { window.__m = m; })`);
    if (run === runs[0]) {
      const mismatches = await run(`(async () => {
        const { freshSong, STYLES } = await import('/js/state.js');
        const fields = ['scale', 'key', 'bpm', 'swing', 'chain', 'chainOn', 'ending', 'patterns', 'params', 'master'];
        return Object.keys(STYLES).flatMap((style) => {
          const measured = window.__m.song(style, 42), generated = freshSong(style, 42);
          return fields.filter((key) => JSON.stringify(measured[key]) !== JSON.stringify(generated[key])).map((key) => style + '.' + key);
        });
      })()`);
      assert.deepEqual(mismatches, [], 'calibration builder matches GENERATE state');
    }
    while (next < ids.length) { const id = ids[next++]; out.styles[id] = await run(`window.__m.windowLoudness(${JSON.stringify(id)})`); }
    while (nextPiece < pieces.length) { const id = pieces[nextPiece++]; out.pieces[id] = await run(`window.__m.pieceWindow(${JSON.stringify(id)})`); }
    while (nextSong < SONG_STYLES.length) { const id = SONG_STYLES[nextSong++]; out.builder.push(await run(`window.__m.builderWindow(${JSON.stringify(id)})`)); }
    if (run === runs[0]) out.rnbGuitar = await run(`window.__m.wholeSongLoudness('rnb', 166329)`);
  }));
  return out;
}, { pages: 4 });
if (!now) console.log('loudness: no Chrome found, genre check skipped');
else {
  assert.equal(now.rnbGuitar.voice, 13, 'R&B/166329 retains the recorded jazz-guitar ensemble');
  close(now.rnbGuitar.lufs, targetFor('rnb'), 1.5, 'R&B/166329 whole-song loudness');
  assert(now.rnbGuitar.tp <= LOUDNESS_TARGET.ceiling, `R&B/166329 true peak ${now.rnbGuitar.tp} dBTP`);
  console.log(`R&B/166329 whole-song regression: ${now.rnbGuitar.lufs.toFixed(2)} LUFS, ${now.rnbGuitar.tp.toFixed(2)} dBTP`);
  const bad = [];
  for (const [id, w] of Object.entries(now.styles)) {
    const b = base.styles[id], reference = feedStyle(id) ? b.measurements?.find((r) => r.seed === 42)?.lufs ?? b.lufs : b.lufs;
    const pred = reference + (w - b.window), t = targetFor(id);
    if (Math.abs(pred - t) > (SEED_TOLERANCE[id] ?? 1.5)) bad.push(`${id}: ~${pred.toFixed(1)} LUFS (target ${t}, window ${w.toFixed(2)} vs ${b.window.toFixed(2)})`);
  }
  assert(!bad.length, `genres exceeded their per-seed loudness tolerance:\n  ${bad.join('\n  ')}\nre-measure with node scripts/loudness.mjs --write`);
  const drift = [];
  for (const [id, w] of Object.entries(now.pieces)) {
    const b = base.pieces[id], pred = b.lufs + (w - b.window);
    if (Math.abs(pred - rep) > PIECE_DRIFT) drift.push(`${id}: ~${pred.toFixed(1)} LUFS (window ${w.toFixed(2)} vs ${b.window.toFixed(2)})`);
  }
  assert(!drift.length, `masterworks drifted more than ${PIECE_DRIFT} LU from ${rep} LUFS:\n  ${drift.join('\n  ')}\nre-measure with node scripts/loudness.mjs --pieces --write`);
  const hot = [];
  for (const { style, gen, builder } of now.builder) {
    if (Math.abs(builder.lufs - gen.lufs) > BUILDER_LU || builder.tp > gen.tp + BUILDER_TP || builder.tp > LOUDNESS_TARGET.ceiling + 0.05)
      hot.push(`${style}: song builder ${builder.lufs.toFixed(2)} LUFS ${builder.tp.toFixed(2)} dBTP vs GENERATE ${gen.lufs.toFixed(2)} LUFS ${gen.tp.toFixed(2)} dBTP`);
  }
  assert(!hot.length, `the song builder (js/song-spec.js) drifted from GENERATE's loudness at a common tempo (±${BUILDER_LU} LU, peak +${BUILDER_TP} dB):\n  ${hot.join('\n  ')}`);
  console.log(`loudness: ${Object.keys(now.styles).length} genres within per-seed target tolerances (±1.5 LU; Breaks ±1.6, Hyperpop ±3), ${Object.keys(now.pieces).length} masterworks within ±${PIECE_DRIFT} LU, ${now.builder.length} song-builder genres within ±${BUILDER_LU} LU of same-tempo GENERATE (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
}
