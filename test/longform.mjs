// Long-form composition: every generated song runs 3-4 minutes at its own tempo (a sketch about a minute and a
// half), keeps its genre's section roles, repeats with development, and never pads time with copied loops.
// Principles and research basis: docs/long-form.md.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import './festival-build.mjs';
import { STYLES, SONG_STYLES, songPlan, sanitize, freshSong, refreshSong } from '../js/state.js';
import { Recorder } from '../js/midi.js';
import { realize, validateSpec, localSpec } from '../js/song-spec.js';
import { planSections, formChain, formSeconds, developSong, developFinalDrop, finalPeak, writePeak, LENGTHS, MAX_SONG_BARS } from '../js/longform.js';
import { editGridStep, gridSteps, patternAt, setTake } from '../js/scope.js';
import { Sequencer } from '../js/engine.js';
import { isJazz } from '../js/jazz.js';
import { buildSong, playSong, scoreSong, aggregateComposition, compositionRegressions, peakDevices, SEEDS, loopStyles, runComposition } from '../scripts/composition.mjs';
import { FEELS } from '../js/feel.js';
import { sungNotes } from '../js/sing-score.js';
import { liveSets } from '../js/livekit.js';

const LETTERS = 'ABCDEFGH';
const SECTION_STYLES = [...SONG_STYLES].filter((style) => !isJazz(style));
const secs = (s) => (s.chain.length * 240) / s.bpm;
// What plays at a bar: its pattern and which of that pattern's takes (if any) covers the bar.
const sig = (s, pos) => {
  const i = LETTERS.indexOf(s.chain[pos]), at = s.patterns[i].at || [];
  let t = -1; for (let k = at.length - 1; k >= 0; k--) if (at[k].b[0] <= pos && pos <= at[k].b[1]) { t = k; break; }
  return `${i}.${t}`;
};
const spans = (S) => { let at = 0; return S.map(([k, n]) => { const x = { k, at, bars: n }; at += n; return x; }); };
const hitsPerBar = (log, from, bars) => log.filter((L) => L.k === 'trigger' && L.step >= from * 16 && L.step < (from + bars) * 16).length / bars;

{
  const state = freshSong('neosoul', 960733779), pattern = state.patterns[0], ui = {};
  const h = (tag, props, ...children) => ({ props, children, append(...items) { this.children.push(...items); } });
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const ctx = { state, ui, h, STEPS: 16, pat: () => pattern, gridPosition: () => 0, gridSteps, editGridStep,
    pushUndo() {}, auditionNote() {}, renderRoll() {}, renderRow() {}, renderPatterns() {}, persist() {}, reviseRoomHits() {} };
  runInNewContext(['buildRoll', 'applyStep'].map(name => main.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))[0]).join('\n'), ctx);
  ctx.buildRoll();
  const click = (step, row) => ui.rollCols[step].children[row].props.onpointerdown({ preventDefault() {} });
  const note = step => playSong(state).log.find(e => e.k === 'acid' && e.step === step)?.a[1];
  assert.equal(note(2).n, 0);
  click(2, 12 - 5);
  assert.equal(note(2).n, 5, 'piano-roll pitch reaches the generated opening bass');
  click(2, 25);
  assert.equal(note(2).a, true);
  click(2, 26);
  assert.equal(note(2).s, true);
  click(2, 12 - 5);
  assert.equal(note(2), undefined);
  click(2, 12);
  assert.equal(note(2).n, 0, 'placing the root also activates the note');
  state.chainOn = false;
  click(2, 12 - 7);
  assert.equal(pattern.steps.acid[2].n, 7);
  assert.equal(patternAt(pattern, 0).steps.acid[2].n, 0, 'editing in pattern mode leaves the song take alone');
}

{
  const style = 'neosoul';
  for (const [seed, introBars] of [[199562495, 4], [960733779, 8]]) {
    const state = (soulOpening, soulBassFill = true) => sanitize({
      ...freshSong(style, seed, { soulOpening, soulBassFill }), artist: { style, seed }, fresh: 1,
    });
    const song = state(true), legacy = state(false);
    assert.equal(song.chain.indexOf('D'), introBars - 1);
    assert.equal(song.swing, legacy.swing);
    assert.deepEqual(song.params, legacy.params);
    const { log } = playSong(song);
    const opening = log.filter(({ step }) => step < introBars * 16);
    assert.deepEqual(opening.filter(({ k, step }) => k === 'acid' && step < 16).map(({ step }) => step), [2, 8]);
    for (let bar = 0; bar < introBars; bar++) {
      const events = opening.filter(({ step, k }) => k === 'trigger' && step >> 4 === bar);
      assert(events.some(({ a }) => a[0] === 'stab'), 'comping starts in bar one and carries through the pickup');
      for (const beat of [4, 12]) assert(events.some(({ step, a }) => step % 16 === beat && a[0] === 'snare'));
    }
    assert(!opening.some(({ k }) => k === 'hook'), 'the lead waits for the first section');
    const pickup = patternAt(song.patterns[3], introBars - 1);
    assert.deepEqual(pickup.steps.snare.flatMap((v, i) => v ? [i] : []), [4, 12, 13, 15]);
    assert.equal(pickup.steps.snare[15], 2);
    assert.equal(pickup.steps.ch[15], 0);
    for (let bar = introBars; bar < song.chain.length; bar++) {
      const i = LETTERS.indexOf(song.chain[bar]);
      const effective = ({ patterns }) => { const { at, ...p } = patternAt(patterns[i], bar); return p; };
      assert.deepEqual(effective(song), effective(legacy), 'later sections and outro keep their written material');
    }
    assert.deepEqual(refreshSong(legacy).patterns, legacy.patterns, 'an existing untouched replay keeps its original opening');
    const originalPickup = state(true, false);
    assert.deepEqual(refreshSong(originalPickup).patterns, originalPickup.patterns, 'comp-and-backbeat saves keep their original pickup and bass entrance');
    assert.deepEqual(refreshSong(song).patterns, song.patterns, 'the new opening survives save and replay');
    const edited = { ...song, fresh: 0 };
    assert.equal(refreshSong(edited), edited);
  }
  console.log('Neo soul: short and long openings carry comping and backbeat into the pickup; replay and outro are preserved');
}

{
  const song = freshSong('neosoul', 960733779);
  const [intro, , verse, fill] = song.patterns, pickupBar = song.chain.indexOf('D');
  const chord = verse.steps.stab.findIndex(Boolean);
  verse.steps.stab[chord] = 0;
  assert.equal(patternAt(intro, 0).steps.stab[chord], 1, 'editing the verse does not rewrite the opening comp');
  assert.equal(patternAt(fill, pickupBar).steps.stab[chord], 1, 'editing the verse does not rewrite the pickup comp');
}

{
  const song = sanitize(freshSong('neosoul', 960733779));
  const [intro, , , fill] = song.patterns, pickup = song.chain.indexOf('D');
  const later = song.chain.indexOf('D', pickup + 1);
  const step = 14;
  assert.equal(gridSteps(fill, 'snare', true, pickup)[step], 0);
  assert.equal(gridSteps(fill, 'snare', true, later)[step], 2, 'the grid shows the sounding later fill');
  editGridStep(fill, 'snare', step, 1, pickup);
  editGridStep(fill, 'snare', step, 0, later);
  assert.equal(patternAt(fill, later).steps.snare[step], 0, 'later fill edits reach playback');
  assert.equal(patternAt(fill, pickup).steps.snare[step], 1, 'the later edit leaves the opening pickup alone');
  assert.equal(gridSteps(intro, 'snare', true)[4], 1);
  assert.equal(gridSteps(intro, 'snare', false)[4], 0);
  const scoped = patternAt(intro, 1);
  const snare = [...scoped.steps.snare]; snare[4] = 2;
  setTake(intro, 1, { ...scoped, steps: { ...scoped.steps, snare } });
  editGridStep(intro, 'snare', 4, 0);
  assert.equal(patternAt(intro, 0).steps.snare[4], 0);
  assert.equal(patternAt(intro, 1).steps.snare[4], 2, 'an explicitly scoped edit still wins');
  assert.equal(patternAt(intro, 2).steps.snare[4], 0);
  const chord = gridSteps(intro, 'stab', true).findIndex(Boolean);
  editGridStep(intro, 'stab', chord, 0);
  assert.equal(patternAt(intro, 0).steps.stab[chord], 0);
  assert.equal(patternAt(fill, pickup).steps.stab[chord], 1, 'editing A does not rewrite D');
  editGridStep(fill, 'snare', 15, 0);
  assert.equal(patternAt(fill, pickup).steps.snare[15], 0);
  const note = { mode: 'on', val: true };
  editGridStep(fill, 'acid', 2, note);
  assert.equal(patternAt(fill, pickup).steps.acid[2].on, true);
}

{
  const song = buildSong('minimal', 42), measured = scoreSong(song);
  assert(measured.melodyWindows > 0 && Number.isFinite(measured.motifRecall));
  for (const p of song.patterns) delete p.hook;
  const empty = scoreSong(song);
  assert.equal(empty.melodyWindows, 0);
  assert.equal(empty.motifRecall, null, 'no hook windows cannot establish recall');
  const rows = [{ motifRecall: null }, { motifRecall: 0.4 }, { motifRecall: 0.8 }];
  assert.deepEqual(aggregateComposition(rows), { motifRecall: 0.6 });
  assert.deepEqual(aggregateComposition(rows, true), { motifRecall: 0.6 });
  assert.deepEqual(aggregateComposition([{ motifRecall: null }]), { motifRecall: null });
  assert.deepEqual(aggregateComposition([]), {});
  assert.deepEqual(compositionRegressions({ minimal: { motifRecall: null } }, { minimal: { motifRecall: 1 } }), []);
  assert.deepEqual(compositionRegressions({ minimal: { motifRecall: 0.4 } }, { minimal: { motifRecall: null } }), []);
  assert.equal(compositionRegressions({ minimal: { motifRecall: 0.4 } }, { minimal: { motifRecall: 1 } }).length, 1);
  assert.throws(() => compositionRegressions({ minimal: measured }, {}), /no composition baseline/);
  console.log('composition applicability passed: no-hook recall, measured-only aggregation and regression checks');
}

// P1 duration: 3-4 minutes at the generated tempo (slow ballads may reach ~4:15, the 128-bar cap keeps the fastest near 3:00).
{
  const out = [];
  for (const style of loopStyles()) for (const seed of SEEDS) {
    const full = buildSong(style, seed), sketch = buildSong(style, seed, 'sketch'), t = secs(full), k = secs(sketch);
    assert(t >= 175 && t <= 255, `${style}/${seed} full song runs ${t.toFixed(0)}s`);
    assert(k >= LENGTHS.sketch.lo && k <= 120, `${style}/${seed} sketch runs ${k.toFixed(0)}s`);
    assert(full.chain.length <= MAX_SONG_BARS && sketch.chain.length < full.chain.length / 2, `${style}/${seed} sketch is a sketch`);
    out.push(t);
  }
  out.sort((a, b) => a - b);
  console.log(`long-form duration passed: full songs ${out[0].toFixed(0)}-${out.at(-1).toFixed(0)}s, median ${out[out.length >> 1].toFixed(0)}s`);
  // Planning is tempo-aware: the same idiom gets more bars at a faster tempo, never past the cap.
  const r = () => 0;
  assert(formChain(planSections('pop', 150, 'song', r)).length > formChain(planSections('pop', 90, 'song', r)).length);
  for (const bpm of [60, 90, 120, 150, 180]) for (const idiom of ['pop', 'rap', 'house']) {
    const S = planSections(idiom, bpm, 'song', r);
    assert(formSeconds(S, bpm) <= LENGTHS.song.hi || S.reduce((a, x) => a + x[1], 0) <= 84, `${idiom} at ${bpm} only grows while it stays under 4 minutes`);
  }
}

// P2 section roles: songs keep verse/chorus/bridge with an intro and outro; the last chorus is the longest.
{
  let inst = 0, n = 0;
  for (const style of SECTION_STYLES) for (const seed of SEEDS) {
    const { sections: S } = songPlan(style, seed), k = S.map((x) => x[0]), count = (c) => k.filter((x) => x === c).length;
    assert.equal(k[0], 'i', `${style} opens on an intro`); assert.equal(k.at(-1), 'o', `${style} ends on an outro`);
    assert(count('v') >= 2 && count('c') >= 3 && count('b') === 1, `${style}/${seed} form ${k.join(' ')}`);
    const choruses = S.filter((x) => x[0] === 'c').map((x) => x[1]);
    assert(choruses.at(-1) === Math.max(...choruses), `${style} saves its longest chorus for last`);
    assert(k.lastIndexOf('b') < k.lastIndexOf('c'), `${style} bridge leads back to a final chorus`);
    // The instrumental is earned time: only a slow song already near 3:30 without it may skip it.
    const bpm = (STYLES[style].bpm[0] + STYLES[style].bpm[1]) / 2;
    assert(count('x') || formSeconds(S, bpm) >= 200, `${style}/${seed} has room for an instrumental`);
    inst += count('x') ? 1 : 0; n++;
    const sketch = songPlan(style, seed, 'sketch').sections.map((x) => x[0]);
    assert(sketch.includes('v') && sketch.includes('c') && !sketch.includes('b'), `${style} sketch is verse and chorus only`);
  }
  assert(inst / n >= 0.75, `most songs earn an instrumental (${inst}/${n})`);
  // Club forms keep their own architecture: intro, breakdown, at least two drops, out.
  for (const style of loopStyles().filter((x) => !SONG_STYLES.has(x) && x !== 'ambient')) {
    const c = songPlan(style, 101).chain, drops = c.match(/G+/g) || [];
    assert(c.startsWith('AAAA') && c.endsWith('A') && c.includes('E') && drops.length >= 2, `${style} club form ${c}`);
  }
  console.log(`long-form section roles passed (${inst}/${n} songs with an instrumental)`);
}

{
  const style = 'deephouse', stepDur = 0.125;
  for (const seed of [11, 42, 77, 1234, 2024]) for (const length of ['song', 'sketch']) {
    const s = buildSong(style, seed, length), sp = spans(songPlan(style, seed, length, s.bpm).sections);
    const [intro, pre, verse, fill, , , chorus, turnaround] = s.patterns;
    assert.notDeepEqual(chorus.prog, intro.prog);
    assert.notDeepEqual(chorus.prog, verse.prog);
    assert.deepEqual(chorus.prog, turnaround.prog);
    assert.deepEqual(patternAt(fill, sp[0].bars - 1).prog, intro.prog, 'the intro fill establishes the tonic');
    const levels = [];
    const seq = new Sequencer({ playbackStyle: style, stepDur, sectionGain: (...args) => levels.push(args), breakOpen() {}, breakSweep() {} }, s);
    const bars = Array.from(s.chain, (_, bar) => {
      seq.advanceBar(bar * 16, bar * 16 * stepDur);
      return levels.at(-1);
    });
    const choruses = sp.filter(({ k }) => k === 'c');
    const firstLevel = bars[choruses[0].at][1];
    assert(firstLevel - bars[0][1] >= 4, 'the intro leaves space for the chorus');
    if (length === 'song') assert(bars[choruses.at(-1).at][1] - firstLevel >= 1, 'save the biggest chorus for last');
    for (const [i, { k, at }] of sp.entries()) {
      if (k === 'v') assert(firstLevel - bars[at][1] >= 2.5, 'verses stay below the first chorus');
      if (k !== 'c') continue;
      const build = sp[i - 1];
      assert(build.k === 'p' && build.bars === 4 || build.k === 'b' && at === choruses.at(-1).at);
      const pickup = bars.slice(at - 4, at);
      assert(pickup.every(([, db, ramp], j) => ramp && (!j || db > pickup[j - 1][1])));
      assert(bars[at][1] - pickup.at(-1)[1] >= 1, 'the build leaves a jump into the chorus');
      const hits = (bar) => patternAt(pre, bar).steps.perc.filter(Boolean).length;
      if (build.k === 'p') assert(hits(build.at) < hits(at - 1), 'the build opens up its percussion');
    }
    const build = choruses[0].at - 1, [from, to] = [bars[build][2][0], bars[build][1]];
    seq.startAt(build * 16 + 8, 1000);
    const [time, db, [gain, duration]] = levels.at(-1);
    assert.equal(time, 1000);
    assert.equal(db, to);
    assert.equal(duration, 8 * stepDur);
    assert(Math.abs(10 ** (gain / 20) - (10 ** (from / 20) + 10 ** (to / 20)) / 2) < 1e-9);
  }
  console.log('Deep House chorus builds, harmony, energy and seek passed');
}

// P3 repetition with development: choruses keep the hook and chords, verse 2 and the last chorus add material,
// the instrumental hands the lead line to the riff, and the rendered last chorus is the densest.
{
  for (const style of SECTION_STYLES) for (const seed of SEEDS.slice(0, 3)) {
    const s = buildSong(style, seed), { sections } = songPlan(style, seed, 'song', s.bpm), sp = spans(sections);
    const v = sp.filter((x) => x.k === 'v'), c = sp.filter((x) => x.k === 'c'), x = sp.find((y) => y.k === 'x');
    assert.notEqual(sig(s, v[1].at + v[1].bars - 2), sig(s, v[0].at + v[0].bars - 2), `${style}/${seed} verse 2 develops verse 1`);
    if (style === 'drill') {
      const theme = (pos) => {
        const { hook, prog, hm, steps: { kick, ...parts } } = patternAt(s.patterns[6], pos);
        return { hook, prog, hm, parts };
      };
      assert.deepEqual(theme(c[1].at), theme(c[0].at), `${style}/${seed} only the entrance kick can vary`);
      assert.equal(sig(s, c[1].at + 1), sig(s, c[0].at + 1), `${style}/${seed} the choruses return to the same groove`);
    } else assert.equal(sig(s, c[1].at), sig(s, c[0].at), `${style}/${seed} the second chorus is the same chorus`);
    assert.notEqual(sig(s, c.at(-1).at), sig(s, c[0].at), `${style}/${seed} the last chorus is bigger`);
    if (x) assert.equal(s.patterns[6].at.find((t) => t.b[0] === x.at)?.hook?.h ?? 1, 1, `${style} instrumental plays the riff`);
    if (x) assert(s.patterns[7].at?.some((t) => t.b[0] === x.at), `${style} the instrumental's last bar (H) stays instrumental`);
    if (seed !== SEEDS[0]) continue;
    const { log } = playSong(s), first = hitsPerBar(log, c[0].at, 7), last = hitsPerBar(log, c.at(-1).at, c.at(-1).bars - 1);
    assert(last > first, `${style} last chorus ${last.toFixed(1)} hits/bar > first ${first.toFixed(1)}`);
    assert(hitsPerBar(log, v[1].at, v[1].bars - 1) > hitsPerBar(log, v[0].at, v[0].bars - 1), `${style} verse 2 is fuller than verse 1`);
  }
  // A described song develops its repeats the same way.
  const r = realize({ style: 'pop', prompt: 'a pop song' }, 7);
  assert(r.patterns[6].at?.length, 'a described song develops its last chorus');
  // ...but only with the instruments each of its sections asked for.
  for (const p of r.patterns) for (const t of p.at || []) for (const id of Object.keys(t.steps || {}))
    assert(p.steps[id].some((v) => v && (typeof v !== 'object' || v.on)), `a described song keeps ${id} out of a section that excluded it`);
  // An AI plan that ignores a "demo" request is cut to the sketch form, keeping its chords.
  const long = { style: 'pop', bpm: 120, sections: ['intro', 'verse', 'drop', 'verse', 'drop', 'breakdown', 'drop', 'outro'].map((role) => ({ role, bars: 16, energy: 0.7, chords: ['i', 'VI', 'III', 'VII'] })) };
  const demo = validateSpec(long, { prompt: 'a short pop demo' }), dBars = demo.sections.reduce((a, x) => a + x.bars, 0);
  assert((dBars * 240) / demo.bpm <= 120 && demo.sections.some((x) => x.chords?.length), `a demo prompt gets a sketch (${dBars} bars)`);
  const slow = validateSpec({ ...long, style: 'folk', bpm: 60 }, { prompt: 'a folk demo' }), sBars = slow.sections.reduce((a, x) => a + x.bars, 0);
  assert((sBars * 240) / slow.bpm <= 120, `a slow demo is sized at its own tempo (${sBars} bars at ${slow.bpm})`);
  for (const seed of [1, 2, 3, 4]) {
    const off = localSpec('hyperpop at 80 bpm', { seed }), oBars = off.sections.reduce((a, x) => a + x.bars, 0);
    assert((oBars * 240) / off.bpm >= 175, `an out-of-range tempo is clamped before the form is sized (${oBars} bars at ${off.bpm})`);
  }
  assert.equal(validateSpec(long, { prompt: 'a pop song' }).sections.length, 8, 'a full prompt keeps its plan');
  // Locked tracks are never developed.
  const keep = ['kick', 'ch', 'oh', 'ride', 'perc', 'clap', 'snare'];
  for (const style of SECTION_STYLES) {
    const s = buildSong(style, 7), pats = s.patterns.map((p) => ({ ...p, at: undefined }));
    developSong(pats, songPlan(style, 7, 'song', s.bpm).sections, { keep });
    for (const p of pats) for (const t of p.at || []) assert(!keep.some((id) => t.steps?.[id] || t.len?.[id]), `${style} develops a locked track`);
  }
  console.log('long-form development passed');
}

// Long club forms keep what makes them work: ambient's motif stays the thread of its longer drift, and D&B's
// third drop lifts above the groove before it (scorecard medians over the fixed seeds).
{
  const c = runComposition(['ambient', 'dnb']);
  assert(c.ambient.motifRecall >= 0.68, `ambient recalls its motif through the long form (${c.ambient.motifRecall})`);
  assert(c.dnb.chorusLift > 0, `D&B drops sit above the groove (chorusLift ${c.dnb.chorusLift})`);
  for (const seed of SEEDS) {
    const a = buildSong('ambient', seed), d = buildSong('dnb', seed);
    assert(secs(a) >= 195, `ambient/${seed} still drifts for 3:15+ (${secs(a).toFixed(0)}s)`);
    assert(secs(d) >= 180, `dnb/${seed} keeps its 3:00+ form (${secs(d).toFixed(0)}s)`);
    const G = d.patterns[6], last = d.chain.lastIndexOf('G');
    assert(G.at?.some((t) => t.hook?.up && t.b[0] <= last && last <= t.b[1]) && !G.at.some((t) => t.hook?.up && t.b[0] < 96), `dnb/${seed} lifts only its final drop`);
  }
  const re = sanitize(JSON.parse(JSON.stringify(buildSong('dnb', 7))));
  assert(re.patterns[6].at?.some((t) => t.hook?.up), 'the final-drop lift survives a save and reload');
  const d = buildSong('dnb', 7), pats = d.patterns.map((p) => ({ ...p, at: undefined }));
  developFinalDrop(pats, d.chain, { keep: ['stab'] });
  assert(!pats.some((p) => p.at), 'a locked lead keeps its final drop as written');
  console.log('long-form club forms passed');
}

// P4 no loop padding: no stretch of the song is an identical copy of the stretch before it (unless it is one held
// groove bar), and no single bar repeats unchanged for more than 16 bars.
{
  for (const style of loopStyles().filter((style) => !isJazz(style))) for (const seed of SEEDS) for (const length of ['song', 'sketch']) {
    const s = buildSong(style, seed, length), n = s.chain.length, g = Array.from({ length: n }, (_, i) => sig(s, i));
    let run = 1;
    for (let i = 1; i < n; i++) { run = g[i] === g[i - 1] ? run + 1 : 1; assert(run <= 16, `${style}/${seed} ${length}: bar ${i} repeats ${run}x`); }
    if (!SONG_STYLES.has(style)) continue;
    for (const w of [4, 8, 12, 16, 24, 32]) for (let i = 0; i + 2 * w <= n; i++) {
      const a = g.slice(i, i + w), b = g.slice(i + w, i + 2 * w);
      if (new Set(a).size > 1) assert.notDeepEqual(a, b, `${style}/${seed} ${length}: bars ${i + 1}-${i + 2 * w} loop a ${w}-bar block`);
    }
  }
  console.log('long-form no-padding passed');
}

// P8 the chill (emotion.peak-last): a song with a feeling ends on a peak device from that feeling which no earlier
// chorus or drop plays, heard in the engine's events; the device survives a save; without a feeling nothing is written.
{
  const written = (s) => (s.patterns.some((p) => p.lift) ? 'lift' : s.patterns.flatMap((p) => p.at || []).find((t) => t.peak)?.peak);
  // Jazz (head–solos–head) develops its head out at runtime in jazzStep and writes no peak takes.
  for (const style of loopStyles().filter((x) => !isJazz(x))) for (const seed of SEEDS.slice(0, 3)) {
    const s = buildSong(style, seed), d = peakDevices(s);
    assert(s.feel && d.fresh.length, `${style}/${seed} (${s.feel}) final chorus has a device no earlier chorus has: ${JSON.stringify(d)}`);
    const w = written(s);
    assert(w === 'lift' || FEELS[s.feel].peak.includes(w), `${style}/${seed} plays ${w}, one of ${s.feel}'s devices`);
    if (w !== 'lift') {
      const run = finalPeak(s.chain), t = s.patterns.flatMap((p) => p.at || []).filter((x) => x.peak);
      assert(t.every((x) => x.b[0] >= run.from && x.b[1] <= run.to), `${style}/${seed} the ${w} plays only in the final run`);
      assert(d.fresh.includes(w), `${style}/${seed} the written ${w} is heard: ${JSON.stringify(d)}`);
    }
  }
  const s = buildSong('pop', 101), re = sanitize(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(peakDevices(re), peakDevices(s), 'the peak device survives a save and reload');
  // The neural singer sings the suspension's resolution too, and an offline render loads the entering violins.
  const seen = { suspension: 0, entry: 0 };
  for (const seed of SEEDS) {
    const x = buildSong('pop', seed), w = x.patterns.flatMap((p) => p.at || []).find((t) => t.peak)?.peak, o = sungNotes(x);
    if (w === 'suspension') {
      seen.suspension++;
      assert(o.some((n, i) => i && o[i - 1].slot === n.slot && o[i - 1].at + o[i - 1].dur === n.at && [1, 2].includes(o[i - 1].midi - n.midi)), `pop/${seed} sings the suspension resolving down a step`);
    }
    if (w === 'entry') { seen.entry++; assert(liveSets(x).includes('str'), `pop/${seed} loads the violins its final chorus enters on`); }
  }
  assert(seen.suspension && seen.entry, `pop seeds cover both sung devices: ${JSON.stringify(seen)}`);
  // No feeling (old saves, the repertoire, the classical scores, which carry their own arc): the arrangement is what it was.
  const old = buildSong('peak', 101);
  for (const p of old.patterns) if (p.at) p.at = p.at.filter((t) => !t.peak);
  const before = JSON.stringify(old.patterns);
  assert.equal(writePeak(old.patterns, old.chain, null, 101), null, 'no feeling, no device');
  assert.equal(writePeak(old.patterns.map((p) => ({ ...p, score: {} })), old.chain, FEELS.tender.peak, 101), null, 'a score keeps its own arc');
  assert.equal(JSON.stringify(old.patterns), before, 'and the arrangement is untouched');
  console.log('long-form chill passed');
}

// Jazz develops its players at runtime rather than writing pop-section takes into pattern.at.
{
  for (const style of [...SONG_STYLES].filter(isJazz)) for (const seed of SEEDS) for (const length of ['song', 'sketch']) {
    const s = buildSong(style, seed, length), { chain, sections } = songPlan(style, seed, length, s.bpm);
    const head = length === 'sketch' ? 8 : 16;
    assert.equal(sections, null);
    assert.equal(s.chain, chain);
    const { log } = playSong(s);
    const phrase = (bar) => log.filter((x) => x.k === 'hook' && x.step >= bar * 16 && x.step < (bar + 8) * 16)
      .map((x) => [x.step - bar * 16, ...x.a.slice(1, 4)]);
    if (style === 'bossa') {
      assert.match(chain, length === 'sketch' ? /^G{8}E{8}H{8}B{8}$/ : /^A{8}G{16}E{16}H{16}C{16}F{16}(C{16})?H{16}B{8}$/);
      const theme = (slot) => phrase(chain.indexOf(slot)).map(([step, , note]) => [step, note]);
      assert(theme('G').length && theme('H').length, 'Bossa plays the head and its reprise');
      assert.deepEqual(theme('H').filter(([step]) => step < 16), theme('G').filter(([step]) => step < 16), 'the reprise recalls the opening motif');
      assert.notDeepEqual(theme('H'), theme('G'), 'the rest of the reprise develops the motif');
      assert.notDeepEqual(theme('E'), theme('G'), 'the bridge introduces a different theme');
      if (chain.includes('C')) assert.notDeepEqual(phrase(chain.indexOf('C')), phrase(chain.indexOf('C') + 8), 'the solo has two different phrases');
    } else {
      assert.equal(chain, 'G'.repeat(head) + 'C'.repeat(chain.length - 2 * head) + 'H'.repeat(head));
      assert(phrase(0).length && phrase(chain.length - head).length, `${style}/${seed} both heads play`);
      assert.notDeepEqual(phrase(head), phrase(0), `${style}/${seed} solos develop the head`);
      assert.notDeepEqual(phrase(head), phrase(head + 8), `${style}/${seed} solos develop across phrases`);
    }
    for (let bar = 0; bar < chain.length - 1; bar++) {
      const events = log.filter((x) => Math.floor(x.step / 16) === bar);
      assert(events.some((x) => x.k === 'acid'), `${style}/${seed} bass continues at bar ${bar}`);
      const slot = chain[bar], local = bar - chain.indexOf(slot);
      const drumRest = style === 'bossa' && ((slot === 'A' || slot === 'F') && local < 4 || slot === 'B' && local >= 6);
      assert.equal(events.some((x) => x.k === 'trigger' && ['kick', 'snare', 'ride', 'ch'].includes(x.a[0])), !drumRest, `${style}/${seed} drum arrangement at bar ${bar}`);
    }
  }
  console.log('long-form jazz passed: full/sketch forms, returning motifs, runtime phrase development and bass/drum arrangement');
}

{
  // Editable (Club) playback plans drum hits through Engine.planHit and may replan them; the dropout bar stays empty either way.
  const DRUMS = ['kick', 'clap', 'snare', 'ch', 'oh', 'ride', 'perc', 'vox'];
  const run = (style, seed, editable) => {
    const s = JSON.parse(JSON.stringify(freshSong(style, seed))), rec = new Recorder(s), plans = [], at = [];
    s.solos = {};
    rec.planHit = function (time, track, pattern, plan) {
      const n = plan();
      plans.push({ time, plan });
      if (n) this[n.method](...n.args);
      return n;
    };
    const seq = new Sequencer(rec, s);
    for (let abs = 0, t = 0; abs < s.chain.length * 16; abs++) { at.push(t); seq.tick(abs, t, undefined, editable); t += rec.stepDur; }
    return { s, rec, plans, at };
  };
  let checked = 0;
  for (const [style, seed] of [['minimal', 42], ['deephouse', 11], ['jerseyclub', 42]]) {
    const off = run(style, seed, false), ed = run(style, seed, true);
    const bar = off.s.patterns.flatMap((p) => (p.at || []).filter((v) => v.peak === 'dropout').map((v) => v.b[0]))[0];
    assert(bar > 0, `${style}/${seed} has a dropout bar`);
    const inBar = (r, b, t) => t >= r.at[b * 16] - 1e-6 && t < (r.at[(b + 1) * 16] ?? Infinity) - 1e-6;
    const hits = (r, b) => DRUMS.map((id) => (r.rec.notes[id] || []).filter((n) => inBar(r, b, n.t)).length);
    assert.deepEqual(hits(ed, bar), hits(off, bar), `${style}/${seed} editable dropout bar ${bar} plays the offline drums`);
    assert.deepEqual(hits(ed, bar), DRUMS.map(() => 0), `${style}/${seed} dropout bar ${bar} has no drums`);
    assert.deepEqual(hits(ed, bar + 1), hits(off, bar + 1), `${style}/${seed} editable return bar matches offline`);
    assert(hits(ed, bar + 1).some(Boolean), `${style}/${seed} the drums return after the dropout`);
    assert.equal(ed.plans.filter((p) => inBar(ed, bar, p.time) && p.plan()).length, 0, `${style}/${seed} a replan adds no drum to the dropout bar`);
    checked++;
  }
  console.log(`long-form dropout parity passed: editable and offline drums match in ${checked} dropout and return bars`);
}

// Seeded Deep House forms stay on the phrase grid: only a 4-bar pre-chorus pickup starts off an 8-bar boundary.
{
  let checked = 0;
  for (let seed = 1; seed <= 300; seed++) {
    let bar = 0;
    for (const [kind, bars] of songPlan('deephouse', seed, 'song').sections) {
      assert.ok(kind === 'p' ? bars === 4 && (bar + 4) % 8 === 0 : bar % 8 === 0, `deephouse/${seed} ${kind} starts at bar ${bar}, off the 8-bar grid`);
      bar += bars;
    }
    checked++;
  }
  console.log(`long-form phrase grid passed: ${checked} Deep House forms start every section on the 8-bar grid`);
}

// A long breakdown's riser keeps sounding for its whole span instead of running out with the 2 s noise buffer.
{
  const { OfflineAudioContext, installGlobals } = await import('./offline-audio.mjs');
  const { Engine, RISER } = await import('../js/engine.js');
  installGlobals?.();
  const rate = 24000, dur = 9 * 16 * (60 / 121 / 4), ctx = new OfflineAudioContext(2, Math.ceil((dur + 0.5) * rate), rate);
  const e = new Engine(ctx, freshSong('deephouse', 7021), { realtime: false });
  e.out.disconnect();
  e.sweep(0.1, dur, 0.75, RISER, process.env.RISER_LOOP !== '0').g.connect(ctx.destination);
  const L = (await ctx.startRendering()).getChannelData(0), bar = Math.round(16 * (60 / 121 / 4) * rate);
  const db = (b) => { let s = 0; const a = Math.round(0.1 * rate) + b * bar; for (let i = a; i < a + bar; i++) s += L[i] ** 2; return 10 * Math.log10(s / bar + 1e-30); };
  const bars = Array.from({ length: 9 }, (_, b) => db(b));
  assert.ok(bars[8] > -60, `riser's last bar is silent (${bars[8].toFixed(1)} dBFS)`);
  assert.ok(bars[8] > bars[1] + 6, `riser rises into the chorus (${bars.map((x) => x.toFixed(1)).join(' ')})`);
  console.log(`long-form breakdown riser passed: ${bars.map((x) => x.toFixed(1)).join(' ')} dBFS per bar`);
}

// The Sequencer schedules that riser on a generated long breakdown: it starts mid-breakdown, loops and ends on the chorus.
{
  let fired = 0, long = 0;
  for (const seed of [6010, 7021, 2, 77777]) {
    const s = buildSong('deephouse', seed), log = [];
    const runs = s.chain.match(/[EF]+D/g) || [];
    if (!runs.some((r) => r.length >= 16)) continue;
    long++;
    let abs = 0;
    const e = new Proxy({ stepDur: 0.125, harm: null, playbackStyle: 'deephouse' }, { get: (o, k) => (k in o ? o[k] : (...a) => { if (k === 'sweep') log.push({ a, bar: abs >> 4 }); }), set: (o, k, v) => ((o[k] = v), true) });
    const seq = new Sequencer(e, s);
    for (; abs < s.chain.length * 16; abs++) seq.tick(abs, abs * 0.125);
    const chorus = s.chain.indexOf('EEEEEEEFFFFFFFFD') + 16;
    const riser = log.find((x) => x.a[4] === true);
    assert.ok(riser, `deephouse/${seed} long breakdown schedules no riser`);
    assert.equal(Math.round((riser.a[0] + riser.a[1]) / 2), chorus, `deephouse/${seed} riser ends on the chorus downbeat`);
    fired++;
  }
  assert.ok(long >= 2 && fired === long, `riser fired on ${fired} of ${long} long breakdowns`);
  console.log(`long-form breakdown riser scheduling passed: ${fired} long breakdowns schedule a riser into the chorus`);
}

// A reopened project keeps the long breakdown's hat crescendo velocities.
{
  const s = freshSong('deephouse', 7021), hats = (song) => song.patterns[5].at.flatMap((a) => a.steps?.ch || []).filter((v) => v > 0 && v < 1);
  assert.ok(hats(s).length > 0, 'deephouse/7021 has no hat crescendo');
  assert.deepEqual(hats(sanitize(JSON.parse(JSON.stringify(s)))), hats(s), 'sanitize flattens the hat crescendo');
  console.log('long-form hat crescendo survives sanitize');
}

// Round-robin takes and drift follow the bar and step: extra hats in one bar leave every later bar's cymbals alone.
{
  const { Engine, hitKey } = await import('../js/engine.js');
  const play = (extra) => {
    const log = [], e = Object.create(Engine.prototype);
    Object.assign(e, { state: { params: { ch: { tone: 3600 }, oh: { decay: 0.4 } }, master: { kit: 2 }, artist: { style: 'deephouse' } }, playingPattern: null,
      liveHit: (kit, name, id, t, gain, rate) => log.push({ bar: e.step >> 4, hit: `${e.step}:${name}:${rate.toFixed(6)}` }) });
    for (let step = 0; step < 64; step++) {
      e.step = step;
      if (step % 4 === 2 || (extra && step >> 4 === 1 && step % 2 === 0)) e.sampledHit({}, 'ch', step * 0.125, 0.8);
      if (step % 8 === 6) e.sampledHit({}, 'oh', step * 0.125, 0.9);
      if (step % 4 === 0) e.sampledHit({}, 'ride', step * 0.125, 0.7);
    }
    return log;
  };
  const later = (log) => log.filter((x) => x.bar >= 2).map((x) => x.hit);
  assert.deepEqual(later(play(true)), later(play(false)), 'extra hats in bar 1 change later cymbal takes or drift');
  assert.ok(new Set(play(false).filter((x) => x.hit.includes('hh_')).map((x) => x.hit.split(':')[1])).size > 1, 'hats never round-robin');
  const { Sequencer, thueMorse } = await import('../js/engine.js');
  assert.deepEqual([0, 2, 4, 6, 8, 10, 12, 14].map((i) => 1 - thueMorse(i)), [1, 0, 0, 1, 0, 1, 1, 0], 'shaker levels follow the step, never three alike');
  // Through the real sequencer: a Club refill (rewind mid-bar) and a restart on every step of a bar land on a straight
  // render's triggers, takes, drift and keys (Deep House, Breaks, Jazz-Funk).
  const { freshSong } = await import('../js/state.js');
  const { countHit, parseChain } = await import('../js/engine.js');
  const run = (song, style, passes) => {
    const out = new Map();
    let abs = 0;
    const o = { stepDur: 0.125, harm: null, playbackStyle: style, state: song, playingPattern: null };
    const e = new Proxy(o, {
      get: (t, k) => (k in t ? t[k] : (...a) => {
        if (k === 'liveHit') out.get(abs).push(`${a[1]}:${a[5].toFixed(6)}`);
        if (k !== 'trigger') return;
        o.curHit = countHit(e, a[0], a[2]);
        out.get(abs).push(`${a[0]}@${a[1].toFixed(4)}:${(+a[2]).toFixed(4)}`);
        if (['kick', 'snare', 'ch', 'oh', 'ride'].includes(a[0])) Engine.prototype.sampledHit.call(e, {}, a[0], a[1], a[2], 3.5);
        else out.get(abs).push(`${a[0]}:${hitKey(e, a[0] === 'perc' ? 'shaker' : a[0]).n}`);
        o.curHit = null;
      }),
      set: (t, k, v) => ((t[k] = v), true)
    });
    passes(new Sequencer(e, song), (seq, from, to, each) => { for (abs = from; abs < to; abs++) { out.set(abs, []); seq.tick(abs, abs * 0.125); each?.(seq, abs); } });
    return out;
  };
  const after = (m, from) => [...m].filter(([at]) => at >= from).map(([at, hits]) => `${at} ${hits.join(' ')}`);
  for (const [style, seed, bar] of [['deephouse', 72851, 13], ['breaks', 7, 9], ['jazzfunk', 3, 6]]) {
    const song = freshSong(style, seed), end = 16 * (bar + 3);
    const straight = run(song, style, (seq, tick) => tick(seq, 0, end));
    assert.ok(after(straight, 0).join('').includes('kick'), `${style} plays kicks`);
    const back = 16 * bar - 10;
    const refill = run(song, style, (seq, tick) => { tick(seq, 0, 16 * bar + 9); seq.rewind(back, back * 0.125); tick(seq, back, end); });
    assert.deepEqual(after(refill, back), after(straight, back), `${style}: a Club refill changes later hits`);
    for (let i = 0; i < 16; i++) {
      const at = 16 * bar + i;
      const restart = run(song, style, (seq, tick) => { seq.startAt(at, at * 0.125); tick(seq, at, end); });
      assert.deepEqual(after(restart, at), after(straight, at), `${style}: a restart on step ${i} differs from straight playback`);
    }
  }
  // At a section transition (the bar before a drop and the drop's first bar), a restart or a Club refill on every step
  // lands on straight playback: dropNext and the previous section come from the chain, not from the bar before.
  for (const [style, seed] of [['deephouse', 72851], ['breaks', 7], ['ukg', 5]]) {
    const song = freshSong(style, seed);
    let q = -1;
    run(song, style, (seq) => {
      seq.startAt(0, 0);
      const chain = seq.chainArr;
      for (let i = 4; i < chain.length - 1 && q < 0; i++) if (seq.dropFlags(i, chain)[1]) q = i;
    });
    assert.ok(q > 0, `${style} has a drop`);
    const end = 16 * (q + 3), straight = run(song, style, (seq, tick) => tick(seq, 0, end));
    for (let i = 0; i < 32; i++) {
      const at = 16 * q + i;
      const restart = run(song, style, (seq, tick) => { seq.startAt(at, at * 0.125); tick(seq, at, end); });
      assert.deepEqual(after(restart, at), after(straight, at), `${style}: a restart on step ${i} of transition bar ${q} differs from straight playback`);
      const refill = run(song, style, (seq, tick) => { tick(seq, 0, at + 6); seq.rewind(at, at * 0.125); tick(seq, at, end); });
      assert.deepEqual(after(refill, at), after(straight, at), `${style}: a Club refill on step ${i} of transition bar ${q} differs from straight playback`);
    }
    // A clip rendered from inside a phrase (renderBars' startBar) replays the phrase's earlier hits too.
    for (const at of [16 * q, 16 * (q + 1)]) {
      const clip = run(song, style, (seq, tick) => {
        const chain = parseChain(song.chain);
        seq.chainPos = at / 16; seq.cur = chain[(at / 16 - 1) % chain.length]; seq.e.hitCount = seq.barHits(at);
        tick(seq, at, end);
      });
      assert.deepEqual(after(clip, at), after(straight, at), `${style}: a clip from bar ${at / 16} differs from straight playback`);
    }
  }
  // A fresh start on every step of a pre-drop bar (Breaks seed 7 bar 63, UKG seed 5 bar 91) lands on straight playback,
  // pre-drop silence included.
  for (const [style, seed, q] of [['breaks', 7, 63], ['ukg', 5, 91]]) {
    const song = freshSong(style, seed), end = 16 * (q + 2), straight = run(song, style, (seq, tick) => tick(seq, 0, end));
    for (let i = 0; i < 16; i++) {
      const at = 16 * q + i, restart = run(song, style, (seq, tick) => { seq.startAt(at, at * 0.125); tick(seq, at, end); });
      assert.deepEqual(after(restart, at), after(straight, at), `${style}: a restart on step ${i} of pre-drop bar ${q} differs from straight playback`);
    }
  }
  // An extra closed hat in Deep House bar 41 leaves bar 42 on, takes included, exactly as it was.
  {
    const song = freshSong('deephouse', 72851), end = 16 * 48, straight = run(song, 'deephouse', (seq, tick) => tick(seq, 0, end));
    const edited = run(song, 'deephouse', (seq, tick) => tick(seq, 0, end, (q, at) => { if (at === 16 * 41 + 3) q.e.trigger('ch', at * 0.125, 0.7); }));
    assert.notDeepEqual(after(edited, 16 * 41), after(straight, 16 * 41), 'the extra hat in bar 41 never plays');
    assert.deepEqual(after(edited, 16 * 42), after(straight, 16 * 42), 'an extra hat in bar 41 changes later bars');
    // A four-take layer (the hard kick) is bar-local too; a two-take layer (the middle kick, a snare pair) reaches only to its
    // phrase's end, so an edit in bar 41 leaves bar 48 on identical on every layer.
    const hard = run(song, 'deephouse', (seq, tick) => tick(seq, 0, end, (q, at) => { if (at === 16 * 41 + 7) q.e.trigger('kick', at * 0.125, 0.95); }));
    assert.deepEqual(after(hard, 16 * 42), after(straight, 16 * 42), 'an extra hard kick in bar 41 changes later bars');
    const end2 = 16 * 56, straight2 = run(song, 'deephouse', (seq, tick) => tick(seq, 0, end2));
    const two = run(song, 'deephouse', (seq, tick) => tick(seq, 0, end2, (q, at) => {
      if (at === 16 * 41 + 7) { q.e.trigger('kick', at * 0.125, 0.7); q.e.trigger('snare', at * 0.125, 0.8); q.e.trigger('ch', at * 0.125, 0.7); }
    }));
    assert.deepEqual(after(two, 16 * 48), after(straight2, 16 * 48), 'an edit in bar 41 reaches past its phrase');
  }
  // Without a chain, the whole-bar forecast that four-take layers and open hats pick from follows a queued pattern switch.
  {
    const song = { ...freshSong('ukg', 5), chainOn: false }, seen = [];
    const to = song.patterns.findIndex((p, i) => i !== song.current && JSON.stringify(p) !== JSON.stringify(song.patterns[song.current]));
    run(song, 'ukg', (seq, tick) => tick(seq, 0, 48, (q, at) => {
      if (at === 31) q.queued = to;
      if (at === 47) seen.push(Object.fromEntries(Object.entries(q.e.hitCount.v).map(([k, v]) => [k, v.length])), Object.fromEntries(Object.entries(q.e.barTotal.v).map(([k, v]) => [k, v.length])));
    }));
    assert.ok(to >= 0, 'UKG has a second pattern');
    assert.deepEqual(seen[1], seen[0], 'the bar forecast misses a queued pattern switch');
    // A mid-bar start on a newly selected pattern (MIDI Continue) forecasts that pattern, not the one playing before.
    const counts = (h) => Object.fromEntries(Object.entries(h.v).map(([k, v]) => [k, v.length]));
    const bar2 = (i) => { let c; run({ ...song, current: i }, 'ukg', (seq, tick) => tick(seq, 0, 48, (q, at) => { if (at === 47) c = counts(q.e.hitCount); })); return JSON.stringify(c); };
    const other = song.patterns.findIndex((p, i) => i !== song.current && bar2(i) !== bar2(song.current));
    assert.ok(other >= 0, 'UKG has a pattern with different hit counts');
    for (const at of [36, 41]) {
      const got = [];
      run({ ...song, current: other }, 'ukg', (seq, tick) => {
        seq.cur = song.current; seq.startAt(at, at * 0.125);
        tick(seq, at, 48, (q, s2) => { if (s2 === 47) got.push(counts(q.e.hitCount), counts(q.e.barTotal)); });
      });
      assert.deepEqual(got[1], got[0], `a mid-bar start on step ${at} forecasts the pattern playing before`);
    }
  }
  // An extra open or half-open hat in UKG bar 41 or 77 leaves the next bar on identical.
  {
    const song = freshSong('ukg', 5), end = 16 * 80, straight = run(song, 'ukg', (seq, tick) => tick(seq, 0, end));
    for (const bar of [41, 77]) for (const v of [0.9, 0.5]) {
      const edited = run(song, 'ukg', (seq, tick) => tick(seq, 0, end, (q, at) => { if (at === 16 * bar + 5) q.e.trigger('oh', at * 0.125, v); }));
      assert.deepEqual(after(edited, 16 * (bar + 1)), after(straight, 16 * (bar + 1)), `an extra ${v > 0.7 ? 'open' : 'half-open'} hat in UKG bar ${bar} changes later bars`);
    }
  }
  // Adjacent kicks in a bar never share a take, however the row is spaced (R&B seed 42 played kick_v3_2 on steps 0, 3
  // and 10 when takes followed the step).
  {
    const rnb = freshSong('rnb', 42), hits = [];
    let bar = 0;
    const o = { stepDur: 0.125, harm: null, playbackStyle: 'rnb', state: rnb, playingPattern: null };
    const e = new Proxy(o, {
      get: (t, k) => (k in t ? t[k] : (...a) => {
        if (k === 'liveHit' && a[1].startsWith('kick')) hits.push([bar, a[1]]);
        if (k === 'trigger') { o.curHit = countHit(e, a[0], a[2]); if (a[0] === 'kick') Engine.prototype.sampledHit.call(e, {}, 'kick', a[1], a[2], 1); o.curHit = null; }
      }),
      set: (t, k, v) => ((t[k] = v), true)
    });
    const seq = new Sequencer(e, rnb);
    for (let abs = 0; abs < 16 * 32; abs++) { bar = abs >> 4; seq.tick(abs, abs * 0.125); }
    const layer = (n) => n.replace(/_\d+$/, ''), kinds = {};
    for (const [, n] of hits) (kinds[layer(n)] ||= new Set()).add(n);
    const last = {};
    let pairs = 0, repeats = 0;
    for (const [b, n] of hits) {
      if (kinds[layer(n)].size < 2) continue;
      if (last[layer(n)]?.[0] === b) { pairs++; repeats += last[layer(n)][1] === n; }
      last[layer(n)] = [b, n];
    }
    assert.deepEqual(hits.filter(([b]) => b === 0).slice(0, 3).map(([, n]) => n).filter((n, i, a) => i && n === a[i - 1]), [], 'bar 0 kicks repeat a take');
    assert.ok(pairs > 30, 'R&B plays kicks on one layer within a bar');
    assert.ok(hits.every(([b, n], i) => !i || hits[i - 1][0] !== b || hits[i - 1][1] !== n), 'adjacent kicks in one bar repeat a take');
  }
  console.log('long-form round-robin passed: a bar edit, a Club refill and a mid-bar restart leave later takes, drift and shaker levels alone');
}
