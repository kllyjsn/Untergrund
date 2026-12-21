// Live-kit preloading: which recordings a song needs, and the per-song lock that keeps a part on one sound.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { liveSet, liveSets, setsReady, loadSets, loadBand, BAND, STAB_BAND, LIVE_FILES, LIVE_KIT } from '../js/livekit.js';
import { Engine, Sequencer, stabPitches } from '../js/engine.js';
import { rhodesVoicing, rhodesFunkVoicing, rhodesLineOctave, rhodesPhraseOctave, rhodesLoFiVoicing, rhodesLoFiPhrase, rhodesRnBVoicing, RHODES_STYLES } from '../js/rhodes.js';
import { Recorder, capture } from '../js/midi.js';
import { KIT_BACKBEAT, HAND_KIT, MARIMBA_STAB, CHORDS } from '../js/params.js';
import { defaultState, generate, STYLES, arrangement, applyOverrides, applySongPlan, freshSong } from '../js/state.js';
import { hookSnap } from '../js/harmony.js';
import { createPlayer } from '../js/player.js';
import { timelineSets, prepareTimeline } from '../js/live-sets.js';
import { scoreReady } from '../js/score-audio.js';
import { OfflineAudioContext as FakeContext, AudioBuffer } from './offline-audio.mjs';
import { VOWEL_BAND, VOWEL_TUNE, VOWEL_STYLES, VOWEL_HOOK_EQ, vowelPitch, vowelVoxNote, vowelLoop, vowelSustain, vowelHookDuration, playVowel } from '../js/vowels.js';
import { setFromArrayBuffer, useSynthVox } from '../js/sampler.js';
import { setVoice, clearVoice } from '../js/voice.js';

const st = (kit, voice) => ({ master: { kit }, params: { stab: { voice } } });
for (const hook of ['fiddle', 'twang']) {
  const song = { ...freshSong('country', 42), artist: { style: 'country' } };
  for (const p of song.patterns) { p.hook.v = 'harmon'; p.roots.hook = hook; }
  const sets = liveSets(song);
  assert(sets.includes(hook === 'fiddle' ? 'fiddle' : 'gtr'), 'the overriding lead remains preloaded');
  assert(!sets.some((n) => n.startsWith('jhm') || n === 'tpt'), 'ignored Harmon and its legacy fallback do not preload');
  song.artist.style = 'pop';
  assert(!liveSets(song).some((n) => n.startsWith('jhm')), 'saved roots also override a different project style');
  song.patterns.forEach((p) => { p.roots = null; });
  assert(liveSets(song).includes('jhm1'), 'without forced roots the saved Harmon still loads');
}
for (const style of ['boombap', 'lofihiphop']) {
  const song = { ...freshSong(style, 42), artist: { style } };
  for (const p of song.patterns) { p.hook.v = 'harmon'; p.roots = { style, chord: 'upright' }; }
  assert(liveSets(song).includes('jhm1'), 'an upright chord does not override the Harmon hook');
}
{
  const bossa = freshSong('bossa', 11);
  bossa.params.stab.voice = 18;
  for (const p of bossa.patterns) if (p.hook) p.hook.v = 'airflute';
  const banks = liveSets(bossa);
  assert(!banks.some((n) => n.startsWith('jep')), 'nylon Bossa must not wait on an unused electric piano');
  assert(banks.includes('jfl') && !banks.includes('jflb'), 'Bossa flute preloads its sustain performance, not unused expressive takes');
  assert(!banks.includes('fl') && !banks.includes('flb'), 'a fully loaded recorded Bossa flute does not require legacy fallback banks');
}
const main = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
const playSource = main.slice(main.indexOf('function play(opts = {})'), main.indexOf('\nfunction endTuning'));
for (const opts of [{ startsAt: 12345 }, { stepWall: 12345 }, { delay: .1 }]) {
  const calls = [];
  const play = runInNewContext(`${playSource}\nplay`, {
    playing: false, needsTuning: () => ({ load() { calls.push('load'); return new Promise(() => {}); } }),
    start: (got) => { assert.equal(got, opts); calls.push('start'); },
  });
  play(opts);
  assert.deepEqual(calls, ['load', 'start'], 'clock-synced playback loads in the background without waiting or changing the origin');
}
assert.deepEqual(liveSets(st(0, 1)), []);
assert.deepEqual(liveSets(st(1, 1)), ['kit']);
assert.deepEqual(liveSets(st(2, 8)), ['kit', 'gtr', 'gtrsoft']);
assert.deepEqual(liveSets(st(KIT_BACKBEAT, 1)), ['snare']);
assert.deepEqual(liveSets(st(1, 7)), ['kit', 'piano', 'pianosoft']);
assert.deepEqual(liveSets(st(0, 10)), ['str']);
assert.deepEqual(liveSets(st(1.2, 9.4)), ['kit', 'horn']);
assert.deepEqual(liveSets({}), []);
assert.deepEqual(liveSets({ params: { stab: { voice: 1 } }, artist: { style: 'hypnotic' } }, 'rnb'), ['rhodes'], 'replay style preloads Rhodes independently of the listener genre');
assert.deepEqual(liveSets({ params: { stab: { voice: 1 } }, artist: { style: 'rnb' } }, 'trap'), [], 'listener genre does not add Rhodes to other replay styles');
{
  const main = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
  const source = main.slice(main.indexOf('function timelineHooks('), main.indexOf('\nfunction replayToRoom('));
  const state = defaultState(), requested = [];
  state.artist = { style: 'rock' };
  const hooks = new Function('state', 'STYLES', 'sanitize', 'clone', 'loadSets', 'liveSets', 'replaceState', 'build', 'persist',
    `let style, guest, engine, seq, songOrigin; const playing = false; ${source}; return timelineHooks(false);`)(
    state, STYLES, (s) => s, structuredClone, (sets) => { requested.push(sets); return Promise.resolve(); }, liveSets, () => {}, () => {}, () => {});
  hooks.load(structuredClone(state), 'ukg');
  hooks.apply(structuredClone(state), 'dnb');
  hooks.load(structuredClone(state), 'rock');
  assert.deepEqual(requested.map((sets) => sets.filter((name) => name.startsWith('vox_'))),
    [Object.keys(VOWEL_BAND), Object.keys(VOWEL_BAND), []], 'saved-set load and apply preload the replay genre, not the local artist');
  const tuningSource = main.slice(main.indexOf('function needsTuning('), main.indexOf('\nfunction play(opts'));
  const needed = new Function('state', 'engine', 'pat', 'liveSets', 'setsReady', 'loadSets',
    `${tuningSource}; return needsTuning('ukg');`)(state, null, () => ({}), liveSets, () => false,
    (sets) => { requested.push(sets); return Promise.resolve(); });
  await needed.load();
  assert.deepEqual(requested.at(-1).filter((name) => name.startsWith('vox_')), Object.keys(VOWEL_BAND), 'replay waits for its vowel preload before locking instruments');
}
for (const style of Object.keys(STYLES)) {
  const state = { ...generate(style, 8), artist: { style } };
  assert.deepEqual(liveSets(state).filter((n) => n.startsWith('vox_')), VOWEL_STYLES.includes(style) ? Object.keys(VOWEL_BAND) : [], `${style} vowel preload is target-only`);
  assert.deepEqual(liveSets(generate(style, 8), style).filter((n) => n.startsWith('vox_')), liveSets(state).filter((n) => n.startsWith('vox_')), 'style-picker preloading includes the same vowels');
}
for (let midi = 0; midi <= 127; midi++) {
  assert(Math.abs(vowelPitch(midi) - 53) <= 6);
  assert((vowelPitch(midi) - midi) % 12 === 0);
  assert.equal(vowelPitch(midi, 52.9999), vowelPitch(midi), 'fractional tuning does not flip the folded octave at a tritone');
}
for (const style of VOWEL_STYLES) {
  const state = defaultState(), hash = (n, k) => { const x = Math.sin(n * 127.1 + k * 311.7) * 43758.5453; return x - Math.floor(x); };
  let changed = false;
  for (let step = 0; step < 128; step++) {
    state.params.vox.scatter = 0;
    const plain = vowelVoxNote(state, style, step, 0.125);
    state.params.vox.scatter = 1;
    const scattered = vowelVoxNote(state, style, step, 0.125);
    assert.equal(scattered.midi, plain.midi);
    assert.equal(scattered.duration, plain.duration);
    if (Math.floor(hash(step, 2) * 2)) {
      assert.notEqual(scattered.name, plain.name, 'scatter chooses the next recorded vowel');
      changed = true;
    } else assert.equal(scattered.name, plain.name);
    state.params.vox.scatter = 0.5;
    assert.deepEqual(vowelVoxNote(state, style, step, 0.125), hash(step, 1) < 0.5 ? scattered : plain, 'scatter uses the synth path probability and slice hash');
    assert.deepEqual(vowelVoxNote(state, style, step, 0.125), vowelVoxNote(state, style, step, 0.125), 'scatter is repeatable');
  }
  assert(changed, `${style} scatter changes the recorded vowel`);
}
assert.deepEqual(liveSets({ artist: { style: 'pop' }, pattern: { hook: { v: 'reed' } } }), ['asax', 'asaxb'], 'pop reed is the recorded alto');
assert.deepEqual(liveSets({ artist: { style: 'boombap' }, pattern: { hook: { v: 'reed' } } }), ['tsax', 'tsaxb'], 'boom bap reed is the recorded tenor');
assert.deepEqual(liveSets({ artist: { style: 'country' }, pattern: { hook: { v: 'reed' } } }), [], 'other reed styles stay synthesized');

assert.deepEqual(rhodesVoicing([]), []);
assert.deepEqual(rhodesFunkVoicing([]), []);
assert.deepEqual(rhodesFunkVoicing([NaN]), []);
assert.deepEqual(rhodesFunkVoicing([Infinity]), []);
assert.deepEqual(rhodesFunkVoicing([57, 63, 74]), [57, 62, 63], 'fold only the high funk voice, not the written bass');
assert.deepEqual(rhodesFunkVoicing([51, 58, 65]), [51, 58, 65], 'retain an already-fitting funk chord');
assert.deepEqual(rhodesFunkVoicing([48, 60, 72, 84]), [48, 60], 'remove octave-folded duplicates');
assert.deepEqual(rhodesFunkVoicing([28, 35, 39]), [], 'omit a funk chord below the playable range');
assert.deepEqual(rhodesRnBVoicing([]), []);
assert.equal(rhodesRnBVoicing([NaN]), null);
assert.deepEqual(rhodesRnBVoicing([40, 44, 47]), [52, 56, 59], 'restore three low chord tones by octave');
assert.deepEqual(rhodesRnBVoicing([60, 64, 67, 67]), [60, 64, 67], 'drop exact duplicates only');
assert.deepEqual(rhodesRnBVoicing([67, 71, 74, 78]), [55, 59, 62, 66], 'transpose the whole chord by the fewest octaves');
assert.deepEqual(rhodesRnBVoicing([71, 75, 78, 82]), [54, 58, 59], 'restore a low chord tone when pruning leaves fewer than three voices');
assert.deepEqual(rhodesRnBVoicing([48, 52, 60]), [52, 60, 64], 'use an octave doubling when a raised low voice duplicates an upper voice');
assert.equal(rhodesRnBVoicing([60, 64]), null, 'fall back only when octave repair cannot retain three voices');
assert.deepEqual(rhodesLoFiVoicing([40, 44, 47]), [52, 56, 59]);
assert.equal(rhodesLoFiVoicing([60, 64, 67, 71]), null, 'Lo-Fi uses FM rather than lowering a high chord');
assert.deepEqual(rhodesLoFiPhrase([48, 52, 55]), { shift: 12, fm: false });
assert.deepEqual(rhodesLoFiPhrase([60, 67, 72]), { shift: 0, fm: true });
assert.deepEqual(rhodesLoFiPhrase([34, 40, 46]), { shift: 24, fm: true });
assert.equal(rhodesLoFiPhrase([]), null);
assert.equal(rhodesLoFiPhrase([NaN]), null);
assert.equal(rhodesPhraseOctave([34, 41]), 24);
assert.equal(rhodesPhraseOctave([59, 69]), 24, 'move the whole phrase to the high island when the low island cannot fit');
assert.equal(rhodesPhraseOctave([60, 64]), 0);
assert.equal(rhodesPhraseOctave([]), null);
assert.equal(rhodesPhraseOctave([NaN]), null);
assert.equal(rhodesPhraseOctave([48, 96]), null, 'omit an unplayable phrase rather than fold its individual notes');
assert.deepEqual(rhodesVoicing([60, 64, 67, 72]), [48, 52, 55, 60], 'drop a gap-top voicing together');
assert.deepEqual(rhodesVoicing([60, 64, 76, 84]), [40, 52, 60], 'transpose the whole chord and drop the low root');
assert.deepEqual(rhodesVoicing([60, 61, 64]), [60, 61, 64], 'preserve original intervals, including seconds');
assert.deepEqual(rhodesVoicing([40, 44, 47, 52, 52, 64]), [47, 52, 64], 'drop low roots/doublings and exact duplicates only');
assert.deepEqual(rhodesVoicing([28, 35, 39]), [], 'omit chords entirely below E2');
const rhodesTune = JSON.parse(await readFile(new URL('../samples/rhodes-analysis.json', import.meta.url), 'utf8')).tune;
{
  const before = Recorder.prototype.trigger, hook = Recorder.prototype.hook, lick = Recorder.prototype.lick;
  const ranges = {};
  let row, linePitch, linePart, phraseShifts, fmNotes, lineEvents, rnbRecorded, rnbFM;
  Recorder.prototype.rhodesKeys = function (_t, _v, iv, root, p) {
    const requested = iv.map((n) => root + n);
    const played = p.rhodesLine || p.rhodesFM ? requested : this.playbackStyle === 'jazzfunk' ? rhodesFunkVoicing(requested) : this.playbackStyle === 'lofihiphop' ? rhodesLoFiVoicing(requested) : this.playbackStyle === 'rnb' ? rhodesRnBVoicing(requested) : rhodesVoicing(requested);
    const part = p.rhodesLine ? row.lines : row.chords;
    if (p.rhodesLine && this.playbackStyle === 'lofihiphop') {
      lineEvents++;
      assert(played.every((n) => n >= 48), 'Lo-Fi melody never enters the bass register');
      const phrase = `${Math.floor(this.step / 16)}:${linePart}`, shift = requested[0] - linePitch;
      if (phraseShifts.has(phrase)) assert.equal(shift, phraseShifts.get(phrase), 'one octave choice per Lo-Fi line phrase');
      phraseShifts.set(phrase, shift);
    }
    if (p.rhodesFM) { fmNotes[p.rhodesLine ? 'lines' : 'chords'].push(...played); return true; }
    part.before.push(...(linePitch == null ? requested : [linePitch])); part.after.push(...played);
    assert.equal(new Set(played).size, played.length);
    assert(played.every((n) => n <= 68 || n >= 82), `${this.playbackStyle}: unsafe Rhodes pitch ${played}`);
    assert(played.every((n) => n >= 28 && n <= 104), `Rhodes endpoint stretch: ${played}`);
    if (!p.rhodesLine) {
      assert(played.every((n) => n >= 40 && n <= 68));
      assert(played.filter((n) => n < 48).length <= 1);
      const shift = this.playbackStyle === 'lofihiphop' ? -12 * Math.max(0, Math.ceil((48 - Math.min(...requested)) / 12))
        : 12 * Math.max(0, Math.ceil((Math.max(...requested) - 68) / 12));
      if (this.playbackStyle === 'lofihiphop') assert(played.every((n) => n >= 48));
      if (this.playbackStyle === 'rnb') {
        assert(played.length >= 3 && played.every((n) => n >= 52));
        assert(played.every((n) => requested.some((m) => (m - n) % 12 === 0)), 'R&B repair retains chord tones');
        assert(requested.map((n) => n - shift).filter((n) => n >= 52).every((n) => played.includes(n)), 'retain upper voices after whole-chord transposition');
      } else if (this.playbackStyle === 'jazzfunk') {
        assert(played.every((n) => requested.some((m) => m >= n && (m - n) % 12 === 0)), 'funk folds high voices by octave only');
        assert(requested.filter((n) => n >= 48 && n <= 68).every((n) => played.includes(n)), 'funk keeps its written low and inner voices');
      } else assert(played.every((n) => requested.includes(n + shift)), 'one octave shift shared by every chord voice');
    }
    return true;
  };
  Recorder.prototype.keys = function (t, v, iv, root, p, out) {
    if (p.rhodesFM || (!p.rhodesLine && ((this.playbackStyle === 'lofihiphop' && rhodesLoFiVoicing(iv.map((n) => root + n)) === null)
      || (this.playbackStyle === 'rnb' && rhodesRnBVoicing(iv.map((n) => root + n)) === null)))) {
      return this.rhodesKeys(t, v, iv, root, { ...p, rhodesFM: true }, out);
    }
    return Engine.prototype.keys.call(this, t, v, iv, root, p, out);
  };
  Recorder.prototype.trigger = function (id, t, v) {
    if (id === 'stab' && (this.playbackStyle === 'jazzfunk' || Math.round(this.state.params.stab.voice) === 1)) {
      const { iv, root } = stabPitches(this);
      if (this.playbackStyle === 'rnb') {
        if (rhodesRnBVoicing(iv.map((n) => root + n)) === null) rnbFM++;
        else rnbRecorded++;
      }
      return this.keys(t, v, iv, root, this.state.params.stab, {});
    }
    return before.call(this, id, t, v);
  };
  Recorder.prototype.hook = function (...args) {
    if (args[4] === 'tapekeys') {
      if (this.playbackStyle === 'lofihiphop' && Object.hasOwn(args[9] || {}, 'rhodesOctave')) assert.notEqual(args[9].rhodesOctave, null, `unplayable Lo-Fi phrase at ${this.step}`);
      this.ch = { stab: { input: {} } };
      const k = this.state.key > 6 ? this.state.key - 12 : this.state.key;
      linePitch = 60 + k + (args[5] || 0) * 12 + hookSnap(args[2], this.harm, this.state.params.stab, args[6], args[8]);
      linePart = `hook:${!!args[9]?.counter}:${!!args[9]?.harm}`;
      try { return Engine.prototype.hook.apply(this, args); } finally { linePitch = null; }
    }
    return hook.apply(this, args);
  };
  Recorder.prototype.lick = function (...args) {
    const p = this.state.params.stab;
    if (Math.round(p.voice) > 1) return lick.apply(this, args);
    this.ch = { stab: { input: {} } };
    const iv = CHORDS[this.harm ? this.harm.c : Math.round(p.chord)].iv, k = args[2];
    linePitch = 60 + this.state.key + Math.round(p.octave) * 12 + this.harmRoot() + iv[k % iv.length] + 12 * Math.floor(k / iv.length);
    linePart = 'lick';
    const count = lineEvents;
    try {
      const result = Engine.prototype.lick.apply(this, args);
      if (this.playbackStyle === 'lofihiphop') assert(lineEvents > count, 'every Lo-Fi lick plays recorded keys or an FM fallback');
      return result;
    } finally { linePitch = null; }
  };
  try {
    for (const style of RHODES_STYLES) {
      row = { chords: { before: [], after: [] }, lines: { before: [], after: [] } };
      fmNotes = { chords: [], lines: [] }; lineEvents = 0;
      rnbRecorded = 0; rnbFM = 0;
      for (let seed = 1; seed <= 40; seed++) {
        phraseShifts = new Map();
        const s = defaultState(), g = generate(style, seed);
        applyOverrides(s, g, true);
        s.patterns = arrangement(g.pattern, seed, g.bpm >= 115); s.artist = { style, seed }; s.key = g.key; s.bpm = g.bpm;
        s.chainOn = true; applySongPlan(s, style, seed);
        capture(s, 32);
      }
      if (style === 'rnb') assert(rnbRecorded / (rnbRecorded + rnbFM) >= .8, 'at least 80% of R&B comp triggers use recorded Rhodes');
      ranges[style] = Object.fromEntries(Object.entries(row).map(([kind, part]) => {
        const tunedStretch = Math.max(0, ...part.after.map((n) => Math.min(...BAND.rhodes.map((c) => Math.abs(n - c - rhodesTune[c] / 100)))));
        assert(tunedStretch <= 4, `${style}: excessive corrected playback-rate stretch`);
        return [kind, { before: part.before.length ? [Math.min(...part.before), Math.max(...part.before)] : null,
          after: part.after.length ? [Math.min(...part.after), Math.max(...part.after)] : null,
          tunedStretch: +tunedStretch.toFixed(4), notes: part.after.length }];
      }));
      ranges[style].fm = Object.fromEntries(Object.entries(fmNotes).map(([kind, notes]) => [kind, { notes: notes.length, range: notes.length ? [Math.min(...notes), Math.max(...notes)] : null }]));
    }
    row = { chords: { before: [], after: [] }, lines: { before: [], after: [] } };
    fmNotes = { chords: [], lines: [] }; lineEvents = 0;
    phraseShifts = new Map();
    const poly = defaultState(), g = generate('lofihiphop', 1);
    applyOverrides(poly, g, true); poly.artist = { style: 'lofihiphop', seed: 2 };
    poly.master.vary = 1; poly.chainOn = false; poly.current = 0;
    poly.patterns = Array.from({ length: 8 }, () => {
      const p = structuredClone(g.pattern);
      p.hook = null; p.hm = 0; p.len.stab = 13; p.steps.stab = Array(13).fill(1);
      p.steps.stab[(7 * 16 + 12) % 13] = 0;
      return p;
    });
    capture(poly, 8);
    assert(lineEvents > 0, 'a playable lick survives the 13-step chord-row gate');
  } finally {
    Recorder.prototype.trigger = before; Recorder.prototype.hook = hook; Recorder.prototype.lick = lick;
    delete Recorder.prototype.keys; delete Recorder.prototype.rhodesKeys;
  }
  console.log('Rhodes seeds 1–40, full generated arrangements:', JSON.stringify(ranges));
}

// Every generated song: live-kit genres always need the kit, and the chord instrument matches its stab voice.
for (const id of Object.keys(STYLES)) {
  if (STYLES[id].family === 'CLASSICAL') continue;
  for (let seed = 1; seed <= 12; seed++) {
    const g = generate(id, seed), sets = liveSets(g), band = STAB_BAND[Math.round(g.params.stab.voice)];
    assert.equal(liveSets({ ...g, artist: { style: id } }).includes('rhodes'), id === 'jazzfunk' || ['neosoul', 'rnb', 'lofihiphop', 'deephouse'].includes(id)
      && (id === 'deephouse' || Math.round(g.params.stab.voice) <= 1 || g.pattern.hook?.v === 'tapekeys'), `${id}/${seed} recorded Rhodes`);
    if (['neosoul', 'boombap', 'breaks'].includes(id)) assert.ok(sets.includes('kit'), `${id}/${seed} needs the live kit`);
    assert.equal(sets.includes('snare'), ['drill', 'dnb'].includes(id), `${id}/${seed} snare-only sample set`);
    assert.equal(sets.includes('harp'), g.pattern.hook?.v === 'harpplk', `${id}/${seed} recorded harp hook`);
    assert.equal(sets.includes('ob'), g.pattern.hook?.v === 'oboe', `${id}/${seed} recorded oboe hook`);
    assert.equal(sets.includes('fl'), g.pattern.hook?.v === 'airflute' && !g.pattern.jazz, `${id}/${seed} legacy flute hook`);
    assert.equal(sets.includes(band), !!band, `${id}/${seed} stab band`);
    assert.equal(sets.includes('pianosoft'), band === 'piano', `${id}/${seed} soft piano layer`);
    assert.equal(sets.includes('gtrsoft'), band === 'gtr' || id === 'country', `${id}/${seed} soft guitar layer and Country fallback`);
    // Country's Telecaster lead and harmonica load whatever plays the chords.
    assert.equal(sets.includes('tele') && sets.includes('hca'), id === 'country', `${id}/${seed} country lead`);
  }
}

// Load the guitar for real (from disk, with a stub decoder) to exercise the lock.
const files = new Set();
const { promise: oboeAltReady, resolve: releaseOboeAlt } = Promise.withResolvers();
globalThis.fetch = async (url) => {
  const u = new URL(url);
  u.search = '';
  const file = u.pathname.split('/').pop();
  files.add(file);
  if (file.startsWith('obb_')) await oboeAltReady;
  const b = await readFile(u);
  return { ok: true, arrayBuffer: async () => b.buffer };
};
globalThis.OfflineAudioContext = class { decodeAudioData(b) { return Promise.resolve({ length: b.byteLength }); } };

const rec = (lock, name) => Engine.prototype.rec.call({ recLock: lock }, name);
{
  const local = { recLock: new Map() };
  for (const name of ['jhm1', 'jhm3']) assert.equal(Engine.prototype.rec.call(local, name), null);
  await loadSets(['jhm1', 'jhm3']);
  for (const name of ['jhm1', 'jhm3']) assert.ok(Engine.prototype.rec.call(local, name), 'a selected Harmon bank retries its cold miss after decoding during local playback');
}
{
  const local = { recLock: new Map() }, room = { recLock: new Map(), roomRecordings: true };
  assert.equal(Engine.prototype.rec.call(local, 'timproll'), null);
  assert.equal(Engine.prototype.rec.call(room, 'timproll'), null);
  await loadBand('timproll');
  assert.equal(Engine.prototype.rec.call(local, 'timproll'), null, 'ordinary playback retains its initial fallback');
  assert.ok(Engine.prototype.rec.call(room, 'timproll'), 'a live listener adopts the decoded bank without restarting the clock');
}
const feeds = (source, dest) => source === dest || dest.inputs.some((input) => feeds(source, input));
{
  const state = { ...defaultState(), ...generate('jazzfunk', 1) }, ctx = new FakeContext(2, 48000, 48000);
  const e = { state, ctx, playbackStyle: 'jazzfunk', playingPattern: state.pattern,
    outputGain: ctx.createGain(), peakDry: ctx.createGain(), peakWet: ctx.createGain(), limTrim: ctx.createGain(), rec: () => { throw new Error('master gain must not inspect recordings'); },
    setTo: (param, value) => { param.value = value; } };
  const expected = .78 * 10 ** (-.15 / 20);
  for (const ready of [undefined, false, true]) for (const fm of [false, true]) {
    e.recLock = ready == null ? new Map() : new Map([['rhodes', ready]]);
    state.params.stab.rhodesFM = fm;
    Engine.prototype.applyOutputTrim.call(e, true);
    assert(Math.abs(e.outputGain.gain.value - expected) < 1e-12, 'Jazz-Funk makeup is identical for recorded, FM and unloaded routes');
    Engine.prototype.applyOutputTrim.call(e, false, 2);
    assert.deepEqual(e.outputGain.gain.events.at(-1), { k: 's', t: 2, v: expected }, 'scheduled trims retain the route-independent gain');
  }
}
{
  const s = generate('lofihiphop', 1), state = { ...defaultState(), ...s, patterns: [s.pattern], artist: { style: 'lofihiphop' } };
  const ctx = new FakeContext(2, 48000, 48000), hits = [], envelopes = [];
  const e = { state, ctx, step: 0, playbackStyle: 'lofihiphop', rec: () => null, gain: Engine.prototype.gain,
    startSource: Engine.prototype.startSource, filter: Engine.prototype.filter,
    playBuf: (...a) => { const g = ctx.createGain(); hits.push(a); envelopes.push(g.gain); return { g, stop: a[1] + Math.min(a[5] + .4, a[0].duration / a[4] + .01) }; } };
  assert.equal(Engine.prototype.rhodesKeys.call(e, 1, .5, [0], 60, state.params.stab, ctx.destination), false, 'cold set falls through, never recurses');
  await loadBand('rhodes');
  for (const [i, [center]] of liveSet('rhodes').entries()) {
    const midi = BAND.rhodes[i];
    assert.equal(center, midi + rhodesTune[midi] / 100, 'every shipped sample loads with its measured tuning');
  }
  e.rec = () => BAND.rhodes.map((n) => [n, { duration: 9 }]);
  const chord = (v, style = 'lofihiphop') => {
    e.playbackStyle = style; hits.length = 0; envelopes.length = 0;
    Engine.prototype.rhodesKeys.call(e, 1, v, [0, 4, 7], 60, state.params.stab, ctx.destination);
    return [...hits];
  };
  const soft = chord(.3), hard = chord(.9);
  assert.equal(hard.length, 3);
  assert(hard.every((a) => a[1] >= 1.002 && a[1] <= 1.008), 'all hammers within 2–8 ms, not strummed');
  assert(hard[0][6].lp > soft[0][6].lp && hard[0][6].shelves[0][1] > soft[0][6].shelves[0][1], 'velocity changes tone');
  assert.equal(hard[0][6].release, .03, 'damper decays 40 dB in 138 ms');
  assert(hard.every((a) => a[5] > 1), 'natural held sustain, not a guitar chop');
  assert.notEqual(hard[0][3], ctx.destination, 'suitcase stereo motion');
  const funkHits = chord(.8, 'jazzfunk'), funkOut = funkHits[0][3];
  assert.equal(funkOut.type, 'lowshelf');
  assert.equal(funkOut.frequency.value, 300); assert.equal(funkOut.gain.value, -15);
  const lowBody = ctx.destination.inputs.at(-1), bark = lowBody.inputs[0], mid = bark.inputs[0], funkBody = mid.inputs[0];
  assert.equal(funkBody.type, 'peaking'); assert.equal(funkBody.frequency.value, 250);
  assert.equal(funkBody.Q.value, 1.5); assert.equal(funkBody.gain.value, -8);
  for (const [filter, hz, q, db] of [[mid, 400, 2.2, -16], [bark, 800, .8, -8], [lowBody, 250, 5, 6]]) {
    assert.equal(filter.type, 'peaking'); assert.equal(filter.frequency.value, hz);
    assert.equal(filter.Q.value, q); assert.equal(filter.gain.value, db);
  }
  assert(funkHits.every((a) => a[6].release === .012 && a[5] === Math.max(.08, state.params.stab.decay * .5) * 2 ** ((state.params.stab.env - .12) * 3)), 'funk comp halves its hold and uses a 12 ms damper');
  assert(Math.abs(funkHits[0][2] - .8 * 1.2 * 10 ** (15 / 20) / Math.sqrt(3)) < 1e-12, 'funk source compensation remains on the comp voice');
  for (const [i, hit] of funkHits.entries()) {
    const [, at, level, , , hold, fx] = hit;
    assert.equal(fx.fade, .01); assert.equal(fx.attackGain, .6);
    assert.deepEqual(envelopes[i].events, [
      { k: 'l', t: at + .01, v: level * .6 },
      { k: 'l', t: at + Math.max(.01, hold * .25), v: level * .6 },
      { k: 'l', t: at + hold * .5, v: level },
      { k: 'l', t: at + hold, v: level * .8 },
      { k: 'g', t: at + hold, v: 0, tc: .012 },
    ], 'comp body taper leaves its hold and damper unchanged');
  }
  assert(feeds(funkOut, ctx.destination), 'Jazz-Funk comp has a dry low shelf, not a bus effect');
  e.playbackStyle = 'jazzfunk'; hits.length = 0;
  assert.equal(Engine.prototype.rhodesKeys.call(e, 1, .8, [], 60, state.params.stab, ctx.destination), true);
  assert.equal(Engine.prototype.rhodesKeys.call(e, 1, .8, [NaN], 60, state.params.stab, ctx.destination), true);
  assert.equal(hits.length, 0, 'empty and invalid funk chords schedule no fragments');
  Engine.prototype.rhodesKeys.call(e, 1, .8, [0], 60, { ...state.params.stab, rhodesLine: true }, ctx.destination);
  assert.equal(hits[0][6].release, .03, 'funk single lines retain their damper');
  assert.equal(hits[0][6].fade, .001); assert.equal(hits[0][6].attackGain, undefined);
  assert.equal(hits[0][3], ctx.destination, 'funk single lines bypass comp EQ');
  e.playbackStyle = 'rnb'; hits.length = 0;
  assert.equal(Engine.prototype.rhodesKeys.call(e, 1, .8, [0, 4], 60, state.params.stab, ctx.destination), false, 'fall through only when octave repair cannot make three voices');
  assert.equal(hits.length, 0, 'FM fallback schedules no recorded fragments');
  e.playbackStyle = 'jazzfunk';
  const longHits = [], playBuf = e.playBuf;
  e.playBuf = (...args) => { const hit = Engine.prototype.playBuf.apply(e, args); longHits.push({ ...hit, at: args[1], level: args[2] }); return hit; };
  Engine.prototype.rhodesKeys.call(e, 1, .8, [0], 60, { ...state.params.stab, rhodesHold: .4, env: .12 }, ctx.destination);
  const { g, at, level } = longHits[0];
  assert.deepEqual(g.gain.events.map(event => event.k), ['s', 'l', 'l', 'l', 'l', 'g'], 'long comp has no gain step after the attack');
  for (const offset of [.01, .06, .1]) assert(Math.abs(g.gain.at(at + offset) / level - .6) < 1e-12, 'comp stays at its attack level through the first quarter');
  assert(Math.abs(g.gain.at(at + .2) / level - 1) < 1e-12, 'comp swells continuously to full level');
  assert(Math.abs(g.gain.at(at + .4) / level - .8) < 1e-12, 'comp tapers before its damper');
  for (const duration of [.24, .08, .05]) {
    longHits.length = 0;
    e.rec = () => [[60, { duration }]];
    Engine.prototype.rhodesKeys.call(e, 1, .8, [0], 64, { ...state.params.stab, rhodesHold: .4, env: .12 }, ctx.destination);
    const hit = longHits[0], naturalEnd = hit.at + duration / hit.s.playbackRate.value;
    assert(hit.s.playbackRate.value > 1, 'short recording is pitched up');
    assert(hit.g.gain.at(naturalEnd) / hit.level <= .01 + 1e-12, 'comp is at least 40 dB down before the recording runs out');
    assert(hit.g.gain.at(hit.stop) / hit.level <= .01 + 1e-12, 'comp is damped before its scheduled source stop');
    assert(hit.g.gain.events.every(event => event.t < hit.stop), 'no envelope event extends past source stop');
    assert(hit.g.gain.events.filter(event => event.k === 's').every(event => event.t === hit.at), 'short comp has no post-attack gain steps');
  }
  e.rec = () => BAND.rhodes.map((n) => [n, { duration: 9 }]);
  e.playBuf = playBuf;
  assert.equal(chord(.8, 'rnb').length, 3, 'a fitting R&B chord retains three recorded voices');
  const rnbShelf = ctx.destination.inputs.at(-1);
  for (const shelf of [rnbShelf, rnbShelf.inputs[0]]) {
    assert.equal(shelf.type, 'lowshelf');
    assert.equal(shelf.frequency.value, 400); assert.equal(shelf.gain.value, -24);
  }
  assert(!chord(.8, 'neosoul')[0][6].shelves.some(([hz]) => hz === 255), 'Neo Soul retains its default tone');
  const controlParams = { ...state.params.stab, voice: 1, env: 0.12, detune: 8, tine: 0.18 };
  const controlled = (patch) => {
    e.playbackStyle = 'lofihiphop'; hits.length = 0;
    Engine.prototype.rhodesKeys.call(e, 1, .8, [0, 4, 7], 60, { ...controlParams, ...patch }, ctx.destination);
    return hits.map((hit) => [hit[4], hit[5], hit[6]]);
  };
  const neutral = controlled({});
  assert(controlled({ env: .8 })[0][1] > neutral[0][1], 'ENV lengthens the recorded hold');
  assert.notEqual(controlled({ detune: 35 })[0][0], neutral[0][0], 'DETUNE offsets sample pitch');
  assert(controlled({ tine: .9 })[0][2].lp > neutral[0][2].lp, 'TINE brightens the recorded attack');
  for (const [v, notes, root] of [[0, [0], 60], [NaN, [0], 60], [.8, [], 60], [.8, [Infinity], 60], [.8, [0], NaN]]) {
    hits.length = 0;
    assert.equal(Engine.prototype.rhodesKeys.call(e, 1, v, notes, root, state.params.stab, ctx.destination), true);
    assert.equal(hits.length, 0, 'empty or invalid notes never schedule sources');
  }
  assert(Number.isInteger(rhodesLineOctave(state) / 12));
  for (const style of ['minimal', 'boombap', 'gfunk', 'trap']) {
    let called = false;
    const context = { ...e, playbackStyle: style, state: { ...state, artist: { style } },
      rhodesKeys: () => { called = true; }, filter: () => { throw new Error('FM reached'); } };
    assert.throws(() => Engine.prototype.keys.call(context, 1, .8, [0], 60, state.params.stab, ctx.destination), /FM reached/);
    assert.equal(called, false, `${style} never enters the recorded route`);
  }
  files.clear();
}
{
  const audioBuffer = globalThis.AudioBuffer;
  globalThis.AudioBuffer = AudioBuffer;
  const ctx = new FakeContext(1, 96000, 48000), state = defaultState();
  state.artist = { style: 'ukg', seed: 8 };
  const hits = [], fallback = [], out = {}, hookOut = {};
  const e = { state, ctx, playbackStyle: 'ukg', stepDur: 0.125, step: 0, recLock: new Map(),
    rec: Engine.prototype.rec, harmRoot: () => 0, ch: { vox: { input: out }, stab: { input: {} } }, hookBus: hookOut,
    playBuf: (...args) => { hits.push(args); }, voxChop: () => fallback.push('synth'),
    sungVox: () => fallback.push('sung'), funkVox: () => fallback.push('funk') };
  Engine.prototype.vox.call(e, 1, 0.7, 0);
  assert.equal(fallback.length, 1, 'missing vowel falls back to synth');
  const decoder = globalThis.OfflineAudioContext;
  globalThis.OfflineAudioContext = class { decodeAudioData() { return Promise.resolve(new AudioBuffer(1, 22050, 44100)); } };
  await loadSets(Object.keys(VOWEL_BAND));
  globalThis.OfflineAudioContext = decoder;
  Engine.prototype.vox.call(e, 2, 0.7, 0);
  assert.equal(hits.length, 0, 'late vowel does not replace locked synth mid-song');
  for (const style of VOWEL_STYLES) {
    state.artist.style = e.playbackStyle = style;
    e.recLock = new Map();
    state.params.vox.length = 8;
    for (const step of [0, 64]) {
      const note = vowelVoxNote(state, style, step, e.stepDur);
      const recorder = new Recorder(state);
      recorder.vox(3, 0.7, step);
      Engine.prototype.vox.call(e, 3, 0.7, step);
      const [buffer, , , bus, rate, duration, fx] = hits.at(-1);
      const [center, sample] = liveSet(note.name)[0];
      assert.equal(buffer, ['deephouse', 'euphoric', 'dnb'].includes(style) ? vowelSustain(sample, ctx) : sample); assert.equal(bus, out);
      assert.equal(center, 53 + VOWEL_TUNE[note.name][53] / 100);
      assert(Math.abs(12 * Math.log2(rate)) <= 6.001);
      assert.equal(recorder.notes.vox[0].m, note.midi, 'MIDI follows folded recorded pitch');
      assert(Math.abs(center + 12 * Math.log2(rate) - note.midi) < 1e-8, 'playback and MIDI retain the same octave');
      assert.equal(fx.loop, ['deephouse', 'euphoric', 'dnb'].includes(style));
      assert.deepEqual(fx.peaks, [], 'hook EQ never affects the VOX lane');
      if (fx.loop) assert(duration > 0.4, `${style} sustains`);
      else assert(duration <= 0.14, `${style} chops`);
    }
    for (const voice of ['vocal', 'chop']) {
      Engine.prototype.hook.call(e, 4, 0.6, 0, 1, voice);
      assert.equal(hits.at(-1)[3], hookOut, `${style}/${voice} routes through the hook stem`);
      assert.deepEqual(hits.at(-1)[6].peaks, VOWEL_HOOK_EQ[style] || [], `${style}/${voice} only uses its recorded hook EQ`);
      if (['ukg', 'jerseyclub', 'bailefunk'].includes(style)) assert(hits.at(-1)[5] <= 0.14);
      else {
        assert.equal(hits.at(-1)[5], 1, `${style} hook retains its sustained duration`);
        assert.equal(vowelHookDuration(style, 0.2), 0.2, 'sustained hooks are not stretched to the VOX minimum');
        assert.equal(vowelHookDuration(style, 3), 3, 'sustained hooks are not truncated to the VOX maximum');
      }
      const hookRecorder = new Recorder(state);
      hookRecorder.hook(4, 0.6, 0, 1, voice);
      assert.equal(hookRecorder.notes.hook[0].dur, hits.at(-1)[5], 'MIDI and audio retain the same hook duration');
      assert.equal(hookRecorder.notes.hook[0].m, vowelPitch(60 + (state.key > 6 ? state.key - 12 : state.key)), `${style}/${voice} still exports the folded vowel pitch`);
    }
  }
  {
    const saved = defaultState();
    saved.artist = { style: 'ukg' }; saved.key = 0;
    const pattern = saved.patterns[0], actual = [];
    const audio = Object.assign(Object.create(Engine.prototype), {
      state: saved, ctx, playingPattern: pattern, harm: null,
      ch: { stab: { input: hookOut } }, hookBus: hookOut,
      rec: () => [[60, {}]], bodyFor: (out) => out, slapFor: (out) => out, teleFor: (out) => out,
      recordedNote: (_set, t, _v, m, dur, _out, _tone, kind) => actual.push({ t, m, dur, kind }),
    });
    for (const role of ['fiddle', 'twang']) for (const voice of ['vocal', 'chop']) {
      pattern.roots = { style: 'country', hook: role };
      actual.length = 0;
      const midi = new Recorder(saved); midi.playingPattern = pattern;
      assert.equal(audio.playbackStyle, 'country');
      assert.equal(midi.playbackStyle, audio.playbackStyle);
      audio.hook(3, 0.6, 0, 0.5, voice, 1);
      midi.hook(3, 0.6, 0, 0.5, voice, 1);
      const track = role === 'fiddle' ? 'fiddle' : 'hook';
      assert.equal(actual.length, 1);
      // The twang lead plays on the Telecaster, an octave under the written line, a hair behind the beat.
      assert.equal(actual[0].kind, role === 'twang' ? 'tele' : role);
      assert.equal(actual[0].m, role === 'twang' ? 60 : 72, 'saved Country keeps its recorded register, not the UKG vowel octave');
      const notes = (list) => list.map(({ t, m, dur }) => ({ t: Math.round(t * 20) / 20, m, dur }));
      assert.deepEqual(notes(midi.notes[track]), notes(actual), `UKG replay of Country ${role}/${voice} exports the audio notes`);
      if (role === 'fiddle') assert.equal(midi.notes.hook, undefined);
      else assert.equal(midi.hookVoice, 'twang');
    }
    // The harmonica answer folds up above the harp's low C, with no Telecaster double-stop.
    pattern.roots = { style: 'country', hook: 'twang' };
    actual.length = 0;
    const harpMidi = new Recorder(saved); harpMidi.playingPattern = pattern;
    audio.hook(3, 0.6, 0, 0.5, 'vocal', 1, true, 1, false, { harp: 1 });
    harpMidi.hook(3, 0.6, 0, 0.5, 'vocal', 1, true, 1, false, { harp: 1 });
    assert.deepEqual(actual.map(({ kind, m }) => [kind, m]), [['hca', 60]], 'the harmonica sounds an octave under the line, above its low C');
    const round = (list) => list.map(({ t, m, dur }) => ({ t: Math.round(t * 20) / 20, m, dur }));
    assert.deepEqual(round(harpMidi.notes.hook), round(actual), 'the harmonica exports the notes it plays');
  }
  const take = new AudioBuffer(1, 24000, 48000);
  take.getChannelData(0).forEach((_, i, a) => { a[i] = Math.sin(i * 2 * Math.PI * 174.614 / 48000); });
  const [loopStart, loopEnd] = vowelLoop(take);
  assert(loopStart > 0 && loopEnd > loopStart && loopEnd < take.duration);
  for (const point of [loopStart, loopEnd]) {
    const i = Math.round(point * take.sampleRate), data = take.getChannelData(0);
    assert(data[i] <= 0 && data[i + 1] > 0, 'sustain loops at rising zero crossings');
  }
  let source;
  const player = { ctx, rec: () => [[53, take]], playBuf: (...args) => {
    const played = Engine.prototype.playBuf.call({ ctx, gain: Engine.prototype.gain, filter: Engine.prototype.filter, startSource: Engine.prototype.startSource }, ...args);
    source = played.s;
    return played;
  } };
  playVowel(player, 0.1, 0.6, 60, 1, 'vox_ahh', ctx.destination, 4000, true);
  assert(source.loop && source.loopStart === 0 && source.loopEnd === vowelSustain(take, ctx).duration, 'real buffer source sustains the processed periodic vowel');
  assert.equal(playVowel({ rec: () => [] }, 0, 1, 53, 1, 'vox_ahh', out), false, 'empty sets fall back');
  for (const kind of ['file', 'mic']) {
    globalThis.OfflineAudioContext = class { decodeAudioData() { return Promise.resolve(take); } };
    await setFromArrayBuffer(new ArrayBuffer(1), 'OWN VOICE', kind);
    globalThis.OfflineAudioContext = decoder;
    const count = hits.length;
    for (const style of VOWEL_STYLES) {
      e.playbackStyle = state.artist.style = style;
      Engine.prototype.vox.call(e, 5, 0.7, 1);
    }
    assert.equal(hits.length, count, `${kind} audio wins over recorded vowels`);
  }
  useSynthVox();
  let ownChop = false;
  setVoice({ buffer: take, data: take.getChannelData(0), sampleRate: 48000, chops: [{ start: 0, end: 0.2, midi: 53 }] }, 'OWN CHOP', false);
  e.chopNote = () => { ownChop = true; };
  Engine.prototype.hook.call(e, 6, 0.7, 0, 1, 'chop');
  assert(ownChop, 'user hook chops win before palette dispatch');
  clearVoice();
  globalThis.AudioBuffer = audioBuffer;
  const fetchFile = globalThis.fetch, warn = console.warn, warnings = [];
  try {
    globalThis.fetch = async () => ({ ok: false, status: 503 });
    console.warn = (...args) => warnings.push(args.join(' '));
    const failed = await import('../js/livekit.js?vowel-failure');
    assert.deepEqual(await failed.loadSets(Object.keys(VOWEL_BAND)), [null, null, null]);
    assert.equal(warnings.length, 3);
    assert(warnings.every((w) => w.includes('HTTP 503') && w.includes('using synth voice')));
  } finally { globalThis.fetch = fetchFile; console.warn = warn; }
  files.clear();
  console.log('recorded vowels: target-only preload, cents centers, VOX/hooks, user priority, MIDI and synth fallback passed');
}
{
  const initial = { params: { acid: { voice: 1 }, stab: { voice: 1 } }, artist: { style: 'hypnotic' } };
  const timeline = { style: 'gfunk', initial, events: [
    { t: 1000, ops: [[['params', 'stab', 'voice'], 3]] },
    { t: 2000, ops: [[['style'], 'trap'], [['patterns'], [{ hook: { v: 'reed' } }]]] },
  ] };
  const before = JSON.stringify(timeline);
  assert.deepEqual(timelineSets(timeline), ['abass', 'org', 'asax', 'asaxb'], 'replay style and all later voices preload, not the listener genre');
  assert.equal(JSON.stringify(timeline), before, 'collecting recordings does not mutate the replay');
  assert.deepEqual(timelineSets({}), []);
  assert.deepEqual(liveSets(initial, 'ukg'), Object.keys(VOWEL_BAND), 'UK Garage BASS stays synthesized while recorded vowels preload');
  const late = new Map();
  assert.equal(rec(late, 'abass'), null);
  await loadSets(timelineSets(timeline));
  assert.equal(rec(late, 'abass'), null, 'a failed cold start would stay on the synth even after decode');
  const ready = new Map();
  assert.ok(rec(ready, 'abass') && rec(ready, 'org'), 'preloading before replay locks both recordings in from their first use');
  files.clear();
}
{
  const spec = { piece: 'mozart-nachtmusik-1' };
  const initial = freshSong('repertoire', 3);
  initial.patterns[initial.current].score = spec;
  const timeline = { style: 'repertoire', initial, events: [] };
  const request = globalThis.fetch;
  const gate = Promise.withResolvers(), requestingScore = Promise.withResolvers();
  const piano = Promise.withResolvers(), requestingPiano = Promise.withResolvers();
  globalThis.fetch = async (url) => {
    const path = new URL(url).pathname;
    if (path.endsWith(`/${spec.piece}.json`)) {
      requestingScore.resolve();
      await gate.promise;
      return { ok: true, json: async () => JSON.parse(await readFile(url, 'utf8')) };
    }
    if (/\/pianoext(?:soft)?_/.test(path)) {
      requestingPiano.resolve();
      await piano.promise;
    }
    return request(url);
  };
  let prepared = false;
  const warm = prepareTimeline(timeline, Date.now() - 1000, { room: true }).then(() => { prepared = true; });
  try {
    await Promise.race([requestingScore.promise, warm]);
    assert.equal(prepared, false, 'an already-started Club replay still waits for its score and recorded players');
    assert.equal(scoreReady(spec), false);
    gate.resolve();
    await Promise.race([requestingPiano.promise, warm]);
    assert.ok(prepared, 'the string score must not wait on concert grand samples');
  } finally {
    gate.resolve();
    piano.resolve();
    await warm;
    globalThis.fetch = request;
  }
  assert.ok(scoreReady(spec), 'the Club replay is ready with the decoded score and orchestra');
  files.clear();
}
{
  const hands = {
    amapiano: ['shaker', 'conga'],
    afrobeats: ['conga', 'shaker', 'cowbell'],
    reggaeton: ['conga', 'timbale'],
    bailefunk: ['timbale', 'cuica'],
  };
  for (const [style, names] of Object.entries(hands)) {
    const g = generate(style, 1);
    assert.equal(g.params.perc.voice, HAND_KIT[style]);
    assert.deepEqual(liveSets(g).filter((n) => Object.values(hands).flat().includes(n)), names);
  }
  const amapiano = generate('amapiano', 1);
  assert.equal(amapiano.params.acid.voice, 4, 'keep the log drum');
  assert.equal(amapiano.pattern.hook.v, 'marimba');
  assert(liveSets(amapiano).includes('marimba'));
  const afro = Array.from({ length: 24 }, (_, i) => generate('afrobeats', i + 1)).find((g) => g.params.stab.voice === MARIMBA_STAB);
  assert(afro && liveSets(afro).includes('marimba'));

  const hits = [], fallbacks = [];
  const e = {
    state: amapiano, ch: { perc: { input: {} } }, playingPattern: amapiano.pattern, step: 0, recLock: new Map(),
    rec: Engine.prototype.rec, perc: Engine.prototype.perc, recordedHands: Engine.prototype.recordedHands,
    shaker: () => fallbacks.push('shaker'), playBuf: (...args) => hits.push(args),
  };
  e.perc(1, 0.7);
  await loadSets(Object.values(hands).flat().concat('marimba'));
  e.perc(2, 0.7);
  assert.deepEqual(fallbacks, ['shaker', 'shaker'], 'late decode does not replace the synth mid-song');
  assert.equal(hits.length, 0);

  for (const [style, names] of Object.entries(hands)) {
    e.state = generate(style, 1); e.playingPattern = e.state.pattern; e.recLock = new Map();
    const row = e.state.pattern.steps.perc;
    hits.length = 0;
    for (let i = 0; i < row.length; i++) if (row[i]) { e.step = i; e.perc(i + 1, 0.8); }
    assert.equal(hits.length, row.filter(Boolean).length, `${style} plays one recording per written hit`);
    for (const n of names) assert(hits.some(([buf]) => liveSet(n).includes(buf)), `${style} plays recorded ${n}`);
    const last = hits.at(-1);
    e.perc(100, 0.8);
    assert.equal(hits.at(-1)[0], last[0], 'the same grid position retains its take after a seek');
    assert.deepEqual(hits.at(-1).slice(2), last.slice(2), 'take and articulation do not depend on the playback clock');
  }
  const ctx = new FakeContext(1, 48000, 48000);
  const take = new AudioBuffer(1, 9600, 48000);
  const engine = { ctx, step: 3, rec: () => [take, take], gain: Engine.prototype.gain,
    startSource: Engine.prototype.startSource, filter: Engine.prototype.filter };
  const envelope = (decay) => {
    let env;
    engine.playBuf = (...args) => { env = Engine.prototype.playBuf.call(engine, ...args).g.gain; };
    Engine.prototype.recordedHands.call(engine, HAND_KIT.bailefunk, 0.1, 1, { tune: 220, decay }, ctx.destination);
    return env;
  };
  assert(envelope(0.18).at(0.23) > envelope(0.04).at(0.23) * 3, 'decay opens the body of a short cuíca recording');
  files.clear();
}
{
  const ctx = new FakeContext(2, 4096, 48000), state = defaultState(), out = ctx.createGain(), hits = [];
  state.key = 0;
  state.artist = { style: 'amapiano' };
  await loadSets(['marimba']);
  const e = {
    state, ctx, ch: { stab: { band: out } }, rec: Engine.prototype.rec,
    recordedNote: Engine.prototype.recordedNote, bodyFor: Engine.prototype.bodyFor,
    filter: Engine.prototype.filter, playBuf: (...args) => hits.push(args),
  };
  Engine.prototype.hook.call(e, 0.1, 0.7, 3, 0.3, 'marimba');
  const [take, , , eq, rate] = hits[0], f4 = liveSet('marimba').find(([m]) => m === 65);
  assert.equal(take, f4[1]);
  assert.equal(rate, 2 ** (-2 / 12), 'the EQ does not change the pitch or take');
  assert.equal(eq.type, 'peaking');
  assert.ok(eq.frequency.value > 2800 && eq.frequency.value < 3100 && eq.gain.value < -10);
  assert.ok(feeds(eq, out), 'the marimba hook notch feeds the band bus');
}
{
  const ctx = new FakeContext(2, 4096, 48000), state = defaultState(), hits = [];
  const stab = { input: ctx.createGain(), band: ctx.createGain() };
  const gtr = [[63, {}]], sax = [[63, {}]], wind = [];
  state.params.stab.voice = 8;
  state.key = 0;
  const e = {
    state, ctx, ch: { stab }, playbackStyle: 'reggaeton', rec: (name) => ({ gtr, asax: sax })[name],
    recordedNote: Engine.prototype.recordedNote, bodyFor: Engine.prototype.bodyFor, filter: Engine.prototype.filter,
    leadOver: () => {}, playBuf: (...args) => hits.push(args), windHook: (...args) => wind.push(args),
  };
  const hook = (voice = 'warm') => Engine.prototype.hook.call(e, 1, 0.7, 3, 0.3, voice);
  const checkEq = (out, source) => {
    for (const [f, q, db] of [
      [2643.88, 33.41, -12.32], [2792, 32, -21],
      [2958.34, 18.65, -18.9], [3085.16, 75.05, -20.79],
    ]) {
      assert.equal(out.inputs.length, 1);
      [out] = out.inputs;
      assert.deepEqual([out.type, out.frequency.value, out.Q.value, out.gain.value], ['peaking', f, q, db]);
    }
    assert.equal(out, source, 'notes enter the complete guitar hook EQ');
  };
  hook();
  hook();
  const eq = hits[0][3];
  assert.equal(hits[1][3], eq, 'the Reggaeton guitar hook reuses its EQ');
  checkEq(stab.band, eq);
  assert.equal(stab.input.inputs.length, 0, 'the guitar chain bypasses the synth strip');
  e.hookBus = ctx.createGain();
  hook();
  checkEq(e.hookBus, hits[2][3]);
  assert.ok(!feeds(hits[2][3], stab.band), 'the preview EQ only feeds the preview bus');
  hook('reed');
  assert.equal(hits.length, 3, 'the Reggaeton reed never plays recorded guitar');
  assert.equal(wind.length, 1);
  assert.equal(wind[0][0], sax);
  assert.equal(wind[0][5], 'altosax');
  e.hookBus = null;
  e.playbackStyle = 'afrobeats';
  hook();
  assert.equal(hits[3][3], stab.band, 'other genres keep the unfiltered guitar hook');
  const withoutRoute = ([buf, t, v, , rate, dur, fx]) => [buf, t, v, rate, dur, fx];
  assert.deepEqual(withoutRoute(hits[0]), withoutRoute(hits[3]), 'the EQ leaves the recorded note, pitch, level and timing unchanged');
}
{
  const ctx = new FakeContext(2, 4096, 48000), state = defaultState(), out = ctx.createGain();
  const hits = [], fallback = new Error('synth fallback');
  state.key = 0;
  state.params.stab.voice = 16;
  state.patterns[5].hook = { v: 'oboe' };
  state.patterns[6].hook = { v: 'airflute' };
  const e = {
    state, ctx, ch: { stab: { input: out } }, rec: Engine.prototype.rec, recLock: new Map(),
    windDuck: ctx.createGain(),
    windHook: Engine.prototype.windHook, bodyFor: Engine.prototype.bodyFor, filter: Engine.prototype.filter,
    soulBand: () => false,
    trimOut: (key, db, dest) => { if (key.startsWith('hook-reed:')) throw fallback; return dest; },
    playBuf: (...args) => hits.push(args),
  };
  e.windDuck.connect(out);
  const hit = (voice, at = 1, take = 0) => Engine.prototype.hook.call(e, at, 0.6, 12, 0.3, voice, 0, false, 1, false, { take });
  assert.deepEqual(liveSets(state), ['cello', 'ob', 'obb', 'fl', 'flb'], 'preload both takes with the wind hooks');
  assert.throws(() => hit('oboe'), (err) => err === fallback);
  await loadBand('ob');
  assert.throws(() => hit('oboe'), (err) => err === fallback, 'a late decode keeps the same synth for this song');
  assert.equal(hits.length, 0, 'a missing wind does not switch to the recorded chords');
  e.recLock = new Map();
  hit('oboe', 1, 1);
  releaseOboeAlt();
  await loadSets(liveSets(state));
  hit('oboe', 1, 1);
  assert.equal(hits[0][0], hits[1][0], 'a late alternate does not change the recorded color mid-song');
  hits.length = 0;
  e.recLock = new Map();
  hit('oboe'); hit('airflute');
  assert.equal(hits.length, 2);
  for (const [i, [, t, , dest, rate, gate, fx]] of hits.entries()) {
    assert.equal(t, 1);
    assert.equal(gate, 0.3 * 0.92);
    assert.ok(feeds(dest, out), 'wind EQ feeds the hook bus');
    assert.ok(Math.abs(12 * Math.log2(rate) - [2.03, 0.05][i]) < 0.001, 'choose and tune the nearest recorded pitch');
    assert.ok(fx.ringOut, 'fade before the sample runs out');
  }
  state.patterns[7].hook = { v: 'tpt' };
  assert(liveSets(state).includes('tpt'), 'trumpet hooks preload their recording independently of chords');
  await loadSets(['tpt']);
  e.recLock = new Map();
  const trumpetAt = hits.length;
  hit('tpt');
  const trumpet = hits[trumpetAt];
  assert.equal(trumpet[5], 0.3 * 0.92);
  assert(trumpet[2] < 0.5, 'trumpet gain is conservative');
  assert(trumpet[6].fade >= 0.025, 'breath attack fades in');
  assert.equal(trumpet[6].vib, 6, 'held trumpet gets light delayed vibrato');
  assert(trumpet[6].ringOut, 'natural sample endings fade safely');
  for (const [voice, semitones] of [['oboe', 2.02], ['airflute', -0.02]]) {
    const i = hits.length;
    e.step = 32; hit(voice);
    e.step = 64; hit(voice, 1, 1);
    hit(voice, 5, 1);
    const [first, repeat, resumed] = hits.slice(i);
    assert.notEqual(first[0], repeat[0], 'repeated notes can use a different recording');
    assert.ok(Math.abs(12 * Math.log2(repeat[4]) - semitones) < 0.001, 'the alternate is tuned to the same pitch');
    assert.equal(first[5], repeat[5], 'variation does not change the written gate');
    assert.equal(first[1], repeat[1], 'variation does not move the scheduled note');
    assert.notEqual(first[6].offset, repeat[6].offset, 'the repeated note uses a different attack');
    assert.notEqual(first[6].lp, repeat[6].lp, 'the repeated note has different breath tone');
    assert.equal(repeat[0], resumed[0], 'the same score position keeps its take after a seek');
    assert.deepEqual(repeat.slice(2), resumed.slice(2), 'the attack is independent of the playback clock');
  }
  const preview = ctx.createGain();
  e.hookBus = preview;
  hit('oboe');
  const dest = hits.at(-1)[3];
  assert.ok(feeds(dest, preview) && !feeds(dest, e.windDuck), 'the preview bus can silence already scheduled winds');
  files.clear();
}
{
  const state = defaultState(), fallback = new Error('synth fallback'), hits = [];
  const ctx = new FakeContext(2, 4096, 48000);
  state.key = 0;
  state.params.stab.voice = 6;
  state.patterns.at(-1).hook = { v: 'harpplk' };
  assert.deepEqual(liveSets(state), ['harp'], 'load a hook from any part of a saved song');
  const e = {
    state, recLock: new Map(), rec: Engine.prototype.rec, harpHook: Engine.prototype.harpHook,
    ctx, filter: Engine.prototype.filter, chordTone: Engine.prototype.chordTone,
    ch: { stab: { input: ctx.createGain() } }, soulBand: () => false,
    trimOut: (key, db, dest) => { if (key.startsWith('hook-softmallet:')) throw fallback; return dest; },
    playBuf: (...args) => hits.push(args), bells: () => {},
  };
  const hit = (voice = 'harpplk', note = 12, velocity = 0.5) => Engine.prototype.hook.call(e, 1, velocity, note, 0.3, voice);
  const lateHarp = e.recLock;
  Engine.prototype.stab.call(e, 0.5, 0.8, true);
  assert.equal(lateHarp.has('harp'), false, 'a backing chord does not choose the hook timbre');
  e.recLock = new Map();
  assert.throws(hit, (err) => err === fallback);
  await loadSets(liveSets(state));
  assert.deepEqual([...files].sort(), BAND.harp.map((n) => `harp_${n}.flac`).sort());
  assert.throws(hit, (err) => err === fallback, 'a late download does not change the hook during playback');
  assert.throws(() => hit('softmallet'), (err) => err === fallback, 'saved mallets do not switch to the harp');
  e.recLock = lateHarp;
  hit();
  assert.equal(hits.length, 1);
  const [, t, , dest, rate, dur, fx] = hits[0];
  assert.equal(t, 1);
  assert.ok(feeds(dest, e.ch.stab.input), 'the harp EQ feeds the chord strip');
  hit('harpplk', 30);
  assert.equal(hits[1][3], dest, 'successive notes reuse the same EQ');
  assert.ok(hits[1][2] < hits[0][2], 'the highest transposed notes get less make-up gain');
  assert.ok(hits[1][6].attackGain < 1 && fx.attackGain == null, 'trim the upper attack without dulling the lower plucks');
  hit('harpplk', 12, 0.8);
  hit('harpplk', 12, 1);
  assert.equal(hits[2][2], hits[3][2], 'very hard plucks do not overload the harp stem');
  assert.ok(Math.abs(12 * Math.log2(rate) - 0.11) < 0.001, 'choose the nearest recorded pitch, not the file label');
  assert.equal(dur, 0.3 * 0.92);
  assert.equal(fx.offset, 0.002, 'trim just the lead-in before the pluck');
  files.clear();
}
{
  const state = defaultState(), ctx = new FakeContext(2, 4096, 48000), out = ctx.createGain(), hits = [];
  state.params.stab.voice = 6;
  const e = {
    state, ctx, rec: Engine.prototype.rec, recLock: new Map([['harp', false]]),
    stab: Engine.prototype.stab, harpBacking: Engine.prototype.harpBacking, filter: Engine.prototype.filter, chordTone: Engine.prototype.chordTone,
    ch: { stab: { input: out } }, trimOut: (key, db, dest) => dest,
    soulBand: () => false, bells: (...args) => hits.push(args),
  };
  const hit = (underHarp) => Engine.prototype.trigger.call(e, 'stab', 1, 0.8, underHarp);
  hit(true);
  e.recLock = new Map();
  hit(false);
  hit(true);
  hit(true);
  for (const [, , , , p, dest] of hits.slice(0, 2)) {
    assert.equal(p, state.params.stab, 'fallback and unaccompanied bells keep their original ring');
    assert.equal(dest, out);
  }
  const [, , pitches, root, p, dest] = hits[2];
  assert.deepEqual([pitches, root], hits[1].slice(2, 4), 'the backing uses the same chord voicing');
  assert.ok(p.decay < state.params.stab.decay, 'the recorded harp gets a shorter bell tail');
  assert.equal(dest, hits[3][5], 'backing chords reuse the presence cut');
  assert.ok(feeds(dest, out), 'the shared bell EQ feeds the chord strip');
}
{
  const { pattern } = generate('drill', 8);
  const i = pattern.steps.stab.findIndex(Boolean);
  const hit = (pat) => Sequencer.prototype.gridHit.call({ s: { artist: { style: 'minimal' } } }, 'stab', pat,
    { abs: i, tt: 1, bar: 0, i16: i, rp: -1, n: 16, hum: 0 });
  assert.equal(hit(pattern).args[3], true, 'replayed harp arrangements do not depend on listener artist metadata');
  assert.equal(hit({ ...pattern, hook: { ...pattern.hook, v: 'softmallet' } }).args.length, 3, 'saved synth hooks keep their bell backing');
}
{
  const state = st(KIT_BACKBEAT, 1), seen = [];
  const part = {
    state, recLock: new Map(), rec: Engine.prototype.rec, sampledHit: Engine.prototype.sampledHit,
    liveHit: (samples, take, id, t, v, rate, _dur, touch) => { assert.ok(samples[take]); seen.push([id, take, t, v, rate, touch]); },
    snare: () => seen.push('synth snare'), kick: () => seen.push('synth kick'), hat: () => seen.push('synth hat'),
  };
  const hit = (id, t = 1) => Engine.prototype.trigger.call(part, id, t, 0.9);
  assert.equal(setsReady(liveSets(state)), false);
  hit('snare');
  await loadSets(liveSets(state));
  assert.deepEqual([...files].sort(), LIVE_KIT.snare.map((n) => `${n}.flac`).sort(), 'preload only the snare takes');
  assert.equal(setsReady(liveSets(state)), true);
  hit('snare');
  assert.deepEqual(seen.splice(0), ['synth snare', 'synth snare'], 'a cold song keeps its fallback');
  part.recLock = new Map();
  hit('kick'); hit('ch'); hit('oh');
  assert.deepEqual(seen.splice(0), ['synth kick', 'synth hat', 'synth hat']);
  for (let i = 0; i < 16; i++) { part.step = i * 16 + 8; hit('snare', i + 2); }
  assert.ok(seen.every(([id, , t, v], i) => id === 'snare' && t === i + 2 && v > 1), 'recorded backbeat keeps timing and lift');
  const takes = seen.map(([, take]) => take);
  assert.equal(new Set(takes).size, 4, 'hard strokes use four recordings');
  assert.ok(takes.filter((take, i) => take === takes[i - 1]).length <= 8, 'a stroke on a new bar repeats the last take about 1 time in 4');
  const rates = seen.map(([, , , , rate]) => rate);
  assert.ok(rates.every((rate) => Math.abs(rate - 1) <= 0.013));
  assert.ok(new Set(rates).size > new Set(takes).size, 'pitch varies even when a take repeats');
  const touches = seen.map(([, , , , , touch]) => touch);
  assert.ok(Math.min(...touches) < -0.32 && Math.max(...touches) > 0.32,
    'identical written accents still have lighter and heavier strikes');
  assert.ok(touches.slice(1).every((touch, i) => Math.abs(touch - touches[i]) <= 0.74),
    'intermediate bars bridge the strongest and softest strokes');
  const levels = seen.map(([, , , level]) => level);
  assert.ok(20 * Math.log10(Math.max(...levels) / Math.min(...levels)) > 0.5,
    'the strike changes playback level as well as tone');
  assert.ok(Math.max(...levels) < 0.85 * 2.5 * 0.9 ** 1.4,
    'shaped accents never boost the unshaped attack');
  seen.length = 0;
  for (let i = 0; i < 8; i++) { part.step = 512 + i * 16 + 4; hit('snare', 40 + i); part.step += 8; hit('snare', 40.5 + i); }
  const inBar = seen.map(([, take]) => take);
  assert.ok(inBar.every((take, i) => i % 2 === 0 || take !== inBar[i - 1]), 'strokes in the same bar and layer stay distinct');
  seen.length = 0;
  for (let t = 20; t < 28; t++) {
    hit('kick', t);
    hit('snare', t + 0.012);
  }
  const paired = seen.filter(([id]) => id === 'snare');
  assert.equal(paired.length, 8);
  assert.deepEqual([...new Set(paired.map(([, take]) => take))].sort(), ['snare_v33', 'snare_v34']);
  assert.ok(paired.every(([, , , , rate]) => Math.abs(rate - 1) <= 0.006), 'kick overlaps keep the original attack');
  assert.ok(paired.every(([, , , level, , touch]) => touch === undefined && level === 0.85 * 2.5 * 0.9 ** 1.4),
    'kick overlaps keep the original snare level and EQ');

  const soft = (kit) => {
    const strikes = [];
    const e = { state: st(kit, 1), liveHit: (_samples, take, _id, _t, _v, rate, _dur, touch) => {
      if (take === 'snare_v5' || take === 'snare_v6') assert.equal(touch, undefined, 'ghosts stay under the backbeat');
      strikes.push([take, rate]);
    } };
    for (const v of [0.67, 0.38, 0.7, 0.38]) Engine.prototype.sampledHit.call(e, {}, 'snare', 1, v);
    return strikes;
  };
  assert.deepEqual(soft(KIT_BACKBEAT), soft(1), 'softer strokes keep the regular kit takes and detune range');

  const shape = (kit, decay, touch) => Engine.prototype.liveFx.call({
    state: { master: { kit }, params: { snare: { tune: 211, snappy: 0.64, decay } } },
  }, 'snare', { duration: 0.8 }, touch);
  const backbeat = shape(KIT_BACKBEAT, 0.15), live = shape(1, 0.15);
  assert.ok(backbeat.dur + backbeat.fx.release * 4.6 < 0.3, 'default backbeat damps by 40 dB in 300 ms');
  assert.ok(backbeat.fx.peaks.some(([hz, , dB]) => hz === 630 && dB < 0));
  assert.ok(shape(KIT_BACKBEAT, 0.3).dur > backbeat.dur, 'the decay knob still opens the snare up');
  assert.ok(live.dur > backbeat.dur && !live.fx.release, 'the full live kit retains its longer tail');
  const light = shape(KIT_BACKBEAT, 0.15, -0.65), hard = shape(KIT_BACKBEAT, 0.15, 0.65);
  assert.equal(light.dur, hard.dur, 'strike variation leaves the damped tail intact');
  assert.ok(light.fx.peaks.at(-1)[2] < -2 && hard.fx.peaks.at(-1)[2] > 2,
    'lighter strokes are darker and harder strokes add crack');
  assert.deepEqual(shape(1, 0.15, 0.65), live, 'the full recorded kit is untouched');
  assert.equal(backbeat.fx.strokeBody, undefined, 'unshaped hits have no body envelope');
  const ctx = new FakeContext(2, 48000, 48000);
  const player = { ctx, gain: Engine.prototype.gain, startSource: Engine.prototype.startSource };
  const sample = new AudioBuffer(1, 12000, 48000);
  const envelope = ({ dur, fx }) => Engine.prototype.playBuf.call(
    player, sample, 1, 0.7, ctx.destination, 1, dur, { strokeBody: fx.strokeBody },
  ).g.gain;
  const quiet = envelope(light), full = envelope(hard), clipped = envelope(shape(KIT_BACKBEAT, 0.08, 0.65));
  assert.equal(full.at(1.04), quiet.at(1.04), 'the body envelope starts after the attack');
  assert.ok(full.at(1.072) > 0.7 && quiet.at(1.072) < 0.7, 'the body follows the strength of the strike');
  assert.equal(full.at(1.12), quiet.at(1.12), 'both strokes return to the same damping level');
  assert.equal(clipped.at(1.072), 0.7, 'short user-selected decays skip the body envelope');
}
const song = new Map();
assert.equal(setsReady(['gtr']), false);
assert.equal(rec(song, 'gtr'), null, 'not loaded yet: the stand-in plays');
await loadSets(['gtr']);
assert.equal(setsReady(['gtr']), true);
assert.equal(rec(song, 'gtr'), null, 'arrived mid-song: the part keeps its stand-in');
assert.ok(rec(new Map(), 'gtr'), 'the next song plays the recording');
assert.ok(rec(null, 'gtr'), 'outside a song (renders, auditions) the recording plays');
const later = new Map();
assert.ok(rec(later, 'gtr'));
assert.ok(rec(later, 'gtr'), 'a recording used from the first note stays');
assert.equal(rec(later, 'kit'), null);
await loadSets(['kit']);
assert.equal(rec(later, 'kit'), null, 'each set is locked on its own');
assert.ok(files.has('gtr_40.flac') && files.has(`${LIVE_FILES[0]}.flac`));
assert.deepEqual(await loadSets([]), []);
{
  const ctx = new FakeContext(2, 4096, 48000), state = defaultState(), hits = [];
  const stab = { input: ctx.createGain(), band: ctx.createGain() }, gtr = [[63, {}]];
  const e = {
    state, ctx, ch: { stab }, playbackStyle: 'reggaeton', rec: (name) => name === 'gtr' ? gtr : null,
    recordedNote: Engine.prototype.recordedNote, recorded: Engine.prototype.recorded,
    pedalFor: () => null, bodyFor: Engine.prototype.bodyFor, filter: Engine.prototype.filter,
    playBuf: (...args) => { hits.push(args); }, pluck: (...args) => hits.push(args),
  };
  const chord = () => {
    e.lastGrip = null; e.stroke = null;
    Engine.prototype.guitar.call(e, 1, 0.7, [0, 3, 7], 56, state.params.stab, stab.input);
  };
  chord();
  const voiced = hits.splice(0), cut = voiced[0][3];
  assert.ok(voiced.length > 1 && voiced.every((hit) => hit[3] === cut), 'all chord strings share one EQ');
  assert.equal(cut.type, 'peaking');
  assert.deepEqual([cut.frequency.value, cut.Q.value, cut.gain.value], [2960, 6, -12]);
  assert.deepEqual(stab.band.inputs, [cut], 'the chord bus only sees its own EQ');
  assert.equal(cut.inputs.length, 0, 'the chord EQ does not carry the hook cuts');
  e.playbackStyle = 'afrobeats';
  chord();
  const control = hits.splice(0);
  assert.ok(control.every((hit) => hit[3] === stab.band), 'guitar chords outside Reggaeton keep the original routing');
  const withoutRoute = ([buf, t, v, , rate, dur, fx]) => [buf, t, v, rate, dur, fx];
  assert.deepEqual(voiced.map(withoutRoute), control.map(withoutRoute), 'the cut preserves the recorded voicing, timing and gains');
  e.playbackStyle = 'reggaeton';
  e.rec = () => null;
  chord();
  assert.equal(hits[0][5], stab.input, 'the synth fallback stays unfiltered');
}
console.log('live-kit preload + per-song lock passed');

{
  globalThis.AudioBuffer = AudioBuffer;
  globalThis.window = { AudioContext: class extends FakeContext { constructor() { super(2, 4096, 48000); } } };
  const fetchFile = globalThis.fetch;
  let allowGuitar, allowJazz, finishWaiting;
  const guitarReady = new Promise((r) => { allowGuitar = r; });
  const jazzReady = new Promise((r) => { allowJazz = r; });
  globalThis.fetch = async (url) => {
    if (String(url).includes('/agtr')) await guitarReady;
    if (String(url).includes('/jazz')) await jazzReady;
    return fetchFile(url);
  };
  const realTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...args) => {
    if (ms !== 8000) return realTimeout(fn, ms, ...args);
    finishWaiting = fn;
    return 0;
  };
  const tick = Sequencer.prototype.tick, scheduled = [];
  let engine, starts = 0;
  Sequencer.prototype.tick = function () {
    engine = this.e;
    const names = engine.state.params.stab.voice === 12 ? ['agtr', 'agtrb'] : ['jazz', 'jazzb'];
    scheduled.push(names.map((name) => !!engine.rec(name)));
  };
  const player = createPlayer({ onStart: () => starts++ });
  const release = { ...defaultState(), fresh: 0 };
  release.params.stab.voice = 12;
  try {
    assert.equal(setsReady(['agtr']), false);
    player.play(release);
    assert.equal(player.playing, true, 'stop is available even while instruments are loading');
    assert.equal(player.loading, true);
    assert.deepEqual(scheduled, [], 'the first downbeat waits for the recordings rather than using a synth');
    player.stop();
    assert.equal(player.loading, false);
    player.play(release);
    allowGuitar();
    await loadSets(['agtr', 'agtrb']);
    await new Promise((r) => setImmediate(r));
    assert.deepEqual(scheduled, [[true, true]], 'only the latest play starts, with both guitar takes on the first step');
    assert.equal(player.loading, false);
    assert.equal(starts, 1);

    release.params.stab.voice = 13;
    player.play(release);
    assert.equal(player.loading, true);
    finishWaiting();
    assert.deepEqual(scheduled, [[true, true], [false, false]], 'slow downloads do not block playback forever');
    const fallbackEngine = engine;
    allowJazz();
    await loadSets(['jazz', 'jazzb']);
    await new Promise((r) => setImmediate(r));
    assert.equal(fallbackEngine.rec('jazz'), null, 'a late recording does not change the sound mid-song');
    assert.equal(starts, 2, 'late downloads do not restart playback');
    player.play(release);
    assert.deepEqual(scheduled.at(-1), [true, true], 'the next play uses the cached recordings');
  } finally {
    player.stop();
    allowGuitar();
    allowJazz();
    globalThis.setTimeout = realTimeout;
    Sequencer.prototype.tick = tick;
    globalThis.fetch = fetchFile;
  }
}
console.log('public player instrument readiness and fallback passed');
