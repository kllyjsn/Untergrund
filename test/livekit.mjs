import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { VOWEL_BAND, VOWEL_TUNE, playVowel } from '../js/vowels.js';
import { VowelDuck, VowelKeys, UKG_VOWEL_DUCK, vowelWindows } from '../js/vowel-duck.js';
import { LIVE_FILES, BAND_FILES, KIT_EXTRA, HAND_FILES, BAND, TAKES, MUTE_LAYER, SOFT_LAYER, withTakes, liveSets, BAND_LAYER, playsAnalogBass } from '../js/livekit.js';
import { defaultState, freshSong, generate } from '../js/state.js';
import { Engine, Sequencer } from '../js/engine.js';
import { WIND_BANKS } from '../js/jazz-wind-data.js';
import { Recorder } from '../js/midi.js';
import { OfflineAudioContext, installGlobals } from './offline-audio.mjs';

const dir = new URL('../samples/live/', import.meta.url);
const license = readFileSync(new URL('LICENSE.md', dir), 'utf8');
const ALL = [...LIVE_FILES, ...BAND_FILES, ...KIT_EXTRA, ...HAND_FILES];
for (const f of ALL) assert.ok(existsSync(new URL(`${f}.flac`, dir)), `missing ${f}.flac`);
const files = readdirSync(dir).filter((f) => f !== 'LICENSE.md');
const staged909 = JSON.parse(readFileSync(new URL('../scripts/drum-machine-samples.json', import.meta.url), 'utf8'));
assert.deepEqual(staged909.map((r) => r.file).sort(), ['bd', 'sd', 'cp', 'ch', 'oh', 'ride', 'rs', 'lt', 'mt', 'ht'].map((v) => `tr909_${v}.flac`).sort());
for (const row of staged909) {
  assert.ok(!ALL.includes(row.file.replace(/\.flac$/, '')), 'S10 assets are not wired into playback');
  assert.ok(license.includes(`\`${row.file}\``), `${row.file} has a license entry`);
  assert.equal(createHash('sha256').update(readFileSync(new URL(row.file, dir))).digest('hex'), row.sha256, `${row.file} matches provenance`);
}
assert.deepEqual(files.sort(), [...ALL.map((f) => `${f}.flac`), ...staged909.map((r) => r.file)].sort(), 'every bundled sample is listed for playback or staged in S10 provenance');
const prefixes = new Set(files.map((f) => f.split('_')[0]));
for (const p of prefixes) assert.ok(license.includes(`\`${p}_`), `${p}_* files have a license entry`);
assert.ok(license.includes('CC0 1.0 Universal'));
const manifest = JSON.parse(readFileSync(new URL('../scripts/vocal-samples.json', import.meta.url)));
const provenance = JSON.parse(readFileSync(new URL('../samples/vocal-provenance.json', import.meta.url)));
assert.deepEqual(manifest.map((v) => v.id), [763909, 763911, 763893]);
for (const entry of manifest) {
  const name = `vox_${entry.vowel}`, file = `${name}_${entry.midi}.flac`;
  assert.deepEqual(BAND[name], VOWEL_BAND[name]);
  assert(license.includes(`\`${file}\``) && license.includes(entry.source_url));
  assert.equal(entry.license, 'https://creativecommons.org/publicdomain/zero/1.0/');
  assert.equal(entry.download_url, `https://freesound.org/apiv2/sounds/${entry.id}/download/`);
  assert.match(entry.source_sha256, /^[a-f0-9]{64}$/);
  const report = provenance.find((p) => p.file === file);
  assert.equal(report.source_sha256, entry.source_sha256);
  assert.equal(report.sha256, createHash('sha256').update(readFileSync(new URL(file, dir))).digest('hex'));
  assert(Math.abs(report.after.cents) < 5);
  assert(Math.abs(VOWEL_TUNE[name][entry.midi] - report.after.cents) < 0.001);
  assert(Math.max(Math.abs(report.stability.min_cents), Math.abs(report.stability.max_cents)) < 5);
  assert(report.before.fundamental_over_suboctave_db > 6 && report.before.partial_levels[2] > report.before.partial_levels[0] * 0.05);
}
assert.ok(!/^\| `[^|]*\.wav`/m.test(license), 'license manifest lists the bundled .flac names');
// A take alternates note-for-note with the recording it doubles (js/engine.js recordedNote picks by index).
for (const [k, alt] of Object.entries(TAKES)) assert.deepEqual(BAND[alt], BAND[k], `${alt} covers the notes of ${k}`);
for (const [k, mute] of Object.entries(MUTE_LAYER)) assert.deepEqual(BAND[mute], BAND[k], `${mute} covers the notes of ${k}`);
// An offline render waits for every take, so an exported song has the same round robins and mutes as playback.
assert.deepEqual(withTakes(['gtr', SOFT_LAYER.gtr]).sort(), ['gtr', 'gtrb', 'gtrmute', 'gtrmuteb', 'gtrsoft', 'gtrsoftb']);
assert.deepEqual(withTakes(['agtr']).sort(), ['agtr', 'agtrb']);
// UK Garage's ORGAN chords and REESE bass load the recorded tonewheel organ and SH-2; another style's stay synth.
const ukg = { ...generate('ukg', 1), artist: { style: 'ukg' } };
assert.equal(Math.round(ukg.params.stab.voice), 3); assert.equal(Math.round(ukg.params.acid.voice), 3);
assert.ok(liveSets(ukg).includes('org') && liveSets(ukg).includes('abass'), 'UK Garage loads org + abass');
const organSeeds = [];
const bassVoices = new Set();
for (let sd = 1; sd <= 50; sd++) {
  const gf = { ...generate('gfunk', sd), artist: { style: 'gfunk' } };
  assert.ok([1, 7].includes(Math.round(gf.params.acid.voice)) && liveSets(gf).includes('abass'), `G-Funk seed ${sd} plays its synth bass on the SH-2`);
  assert.equal(liveSets(gf).includes('org'), Math.round(gf.params.stab.voice) === 3, `G-Funk seed ${sd} loads the organ only for its organ chords`);
  bassVoices.add(Math.round(gf.params.acid.voice));
  if (Math.round(gf.params.stab.voice) === 3) organSeeds.push(sd);
}
assert.deepEqual([...bassVoices].sort(), [1, 7]);
assert.ok(organSeeds.length > 0, 'generated G-Funk includes recorded organ chords');
for (const voice of [1, 7]) assert.ok(playsAnalogBass('gfunk', voice));
assert.ok(playsAnalogBass('ukg', 3));
for (const [style, voice] of [['ukg', 1], ['rock', 1], ['trap', 7], ['gfunk', 3], [undefined, 1], ['gfunk', undefined]]) assert.ok(!playsAnalogBass(style, voice));
for (const [style, voice, expected] of [['gfunk', 1, 'recorded'], ['gfunk', 7, 'recorded'], ['ukg', 3, 'recorded'], ['ukg', 1, 'synth'], ['rock', 1, 'synth']]) {
  const engine = {
    state: { artist: { style }, params: { acid: { voice } } }, playbackStyle: style,
    acidNodes: { vca: { gain: { setTargetAtTime() {}, cancelScheduledValues() {} } } }, gatedBasses: new Map(),
    rec: () => true, analogBass: () => 'recorded', bass: () => 'synth',
  };
  assert.equal(Engine.prototype.acidVoice.call(engine, 0, {}, false, false, 0.1), expected, `${style} voice ${voice} dispatch`);
}
for (const recorded of [true, false]) {
  const ctx = new OfflineAudioContext(1, 48000, 48000), input = ctx.createGain(), amp = ctx.createGain(), vca = ctx.createGain();
  amp.gain.setValueAtTime(1, 0.5); vca.gain.setValueAtTime(1, 0.5);
  let pickup;
  const engine = {
    ctx, state: { artist: { style: 'gfunk' }, params: { acid: { voice: 7 } } }, playbackStyle: 'gfunk',
    ch: { acid: { input } }, acidNodes: { vca }, gatedBasses: new Map([[7, { amp }]]),
    gain: Engine.prototype.gain, acidVoice: Engine.prototype.acidVoice, rec: () => recorded,
    analogBass: () => { pickup = engine.ch.acid.input; return 'recorded'; },
    pulseBass: () => { pickup = engine.ch.acid.input; return 'synth'; },
  };
  assert.equal(Engine.prototype.acid.call(engine, 0.1, { until: 0.2, targetAt: 0.3 }, false, false, 0.1), recorded ? 'recorded' : 'synth');
  assert.equal(engine.ch.acid.input, input, 'the pickup restores the main bass destination');
  assert.equal(pickup.gain.at(0.3), recorded ? 0 : 1, 'only a shared synth bank needs its pickup gate reopened');
  if (recorded) {
    assert.ok(amp.gain.at(0.6) < 1e-6 && vca.gain.at(0.6) < 1e-6, 'recorded routing cancels stale same-voice bank and synth VCA automation');
    engine.analogBass = () => { throw new Error('test playback failure'); };
    assert.throws(() => Engine.prototype.acid.call(engine, 0.7, { until: 0.8, targetAt: 0.9 }, false, false, 0.1), /test playback failure/);
    assert.equal(engine.ch.acid.input, input, 'a failed pickup also restores the destination');
  }
}
{
  const ctx = new OfflineAudioContext(1, 48000, 48000);
  const bassLevel = ({ voice = 3, level = 0.5, mutes = {}, solos = {} } = {}) => {
    let volume;
    const engine = {
      state: { params: { acid: { voice: 1, cutoff: 500, decay: 0.5, envmod: 0 }, stab: { voice, level } }, mutes, solos },
      playbackStyle: 'gfunk', ch: { acid: { input: ctx.destination } },
      rec: () => [[36, {}]], bassMidi: () => 36, monoNote: (t, f) => f, analogBassOut() { return this.ch.acid.input; },
      playBuf: (buf, t, v) => { volume = v; return { g: ctx.createGain() }; },
    };
    Engine.prototype.analogBass.call(engine, 0, {}, 0.1, false, false);
    return volume;
  };
  const normal = bassLevel({ voice: 1 }), ensemble = bassLevel();
  assert.ok(ensemble > 0 && ensemble < normal, 'an audible organ ensemble keeps its separately calibrated bass level');
  assert.equal(bassLevel({ mutes: { stab: true } }), normal, 'muted organ selection does not attenuate the bass');
  assert.equal(bassLevel({ solos: { acid: true } }), normal, 'a bass solo excludes the organ-ensemble trim');
  assert.equal(bassLevel({ level: 0 }), normal, 'a zero-level organ does not attenuate the bass');
  assert.equal(bassLevel({ solos: { acid: true, stab: true } }), ensemble, 'an audible soloed organ keeps the ensemble balance');
}
{
  const ctx = new OfflineAudioContext(1, 48000, 48000), sd = 60 / 92 / 4;
  const note = ({ style = 'gfunk', organ = false, hold = false, approach = false, voice = 1 } = {}) => {
    let call;
    const engine = {
      state: { params: { acid: { voice, cutoff: 485, decay: 0.2, envmod: 0.36 }, stab: { voice: organ ? 3 : 1 } } },
      playbackStyle: style, ch: { acid: { input: ctx.destination } },
      rec: () => [[36, {}]], bassMidi: () => 36, monoNote: (t, f) => f, analogBassOut() { return this.ch.acid.input; },
      playBuf: (buf, t, level, out, rate, len, fx) => {
        const g = ctx.createGain(); g.gain.value = level;
        g.gain.setValueAtTime(level, t + len);
        g.gain.setTargetAtTime(0, t + len, fx.release);
        call = { level, len, fx, amp: g.gain }; return { g };
      },
    };
    Engine.prototype.analogBass.call(engine, 0, { ap: approach }, sd, hold, false);
    return call;
  };
  for (const voice of [1, 7]) {
    const n = note({ voice });
    assert.equal(n.fx.hpQ, -3.01);
    assert.equal(n.fx.hpStages, 4);
    assert.equal(n.fx.hp, 35);
    assert.ok(Math.abs(n.level - 0.8 * 4.4 * (voice === 1 ? 3.35 : 3.4)) < 1e-12, 'G-Funk keeps its calibrated SH-2 gain');
    assert.ok(Math.abs(n.len - sd * 1.3) < 1e-12);
    assert.ok(n.amp.at(0.1) < n.amp.at(0.015), 'the recorded bass decays during its body instead of holding full gain');
    assert.ok(n.amp.at(n.len + 0.15) < n.level * 0.01, 'release clears space before the next kick');
    assert.ok(n.amp.events.every(e => e.k !== 's' || e.v === 0), 'a stale playBuf hold cannot reopen the release');
    assert.equal(note({ voice, hold: true }).len, sd * 2, 'held and slide-connected steps keep their body');
    assert.equal(note({ voice, approach: true }).len, sd * 0.9, 'approach notes clear the downbeat');
  }
  const organ = note({ organ: true }), uk = note({ style: 'ukg', voice: 3 });
  assert.ok(Math.abs(organ.level - 0.8 * 4.4 * 1.27) < 1e-12, 'the organ ensemble keeps its calibrated bass gain');
  assert.equal(uk.level, 0.8 * 4.4, 'UKG recorded bass keeps its gain');
  assert.ok(organ.len < note().len && organ.fx.release < note().fx.release, 'the held organ ensemble leaves a shorter bass pocket');
  assert.equal(uk.len, sd * 2.2); assert.equal(uk.fx.release, 0.04);
  assert.equal(uk.fx.hp, undefined); assert.equal(uk.amp.at(0.1), uk.level, 'UKG keeps its existing recorded hold');
  for (const hpQ of [undefined, -3.01]) {
    const filters = [], engine = {
      ctx, gain: v => { const g = ctx.createGain(); g.gain.value = v; return g; },
      filter: (type, f, q) => { const n = Engine.prototype.filter.call({ ctx }, type, f, q); filters.push(n); return n; },
      startSource: (s, t, off) => s.start(t, off),
    };
    Engine.prototype.playBuf.call(engine, ctx.createBuffer(1, 48000, 48000), 0, 1, ctx.destination, 1, 0.2, { hp: 35, hpStages: 4, hpQ });
    assert.equal(filters.length, 4);
    assert.ok(filters.every(f => f.Q.value === (hpQ ?? 0.7)), 'each stage receives the selected Q without changing other recorded voices');
  }
  console.log('G-Funk SH-2 gain: both voices and organ ensemble retain calibrated levels; UKG unchanged');
  console.log('G-Funk SH-2: flat HP stages, decaying body, kick-clearing release, held/approach notes and unchanged UKG passed');
}
for (const style of ['gfunk', 'ukg', 'rock', undefined]) {
  const engine = { playbackStyle: style, recorded: (kind, fallback) => [kind, fallback], synthOrgan: () => 'synth' };
  assert.deepEqual(Engine.prototype.organ.call(engine), ['gfunk', 'ukg'].includes(style) ? ['org', 'synthOrgan'] : 'synth');
}
for (const style of ['gfunk', 'ukg', 'rock', undefined]) {
  for (const kind of ['org', 'str']) for (const hm of [undefined, 0, 1, 2]) for (const hook of [undefined, { v: 'vocal', s: [] }, { v: 'reed', s: [1] }, { v: 'vocal', s: [1] }, { v: 'chop', s: [1] }, { v: 'vocal', m: { n: [[0, 1, 0]] } }, { v: 'vocal', h: 1, s: [1] }]) {
    let fx, keyed = false;
    const engine = {
      playbackStyle: style, state: {}, playingPattern: { hook, hm }, ch: { stab: { input: {}, band: {} } },
      rec: () => null,
      ukgOrganOut: (out) => { keyed = true; return out; },
      playBuf: (...args) => { fx = args.at(-1); },
    };
    Engine.prototype.recordedNote.call(engine, [[60, {}]], 0, 1, 60, 0.5, {}, 0, kind);
    assert.equal(fx.hp, kind === 'org' && style === 'gfunk' ? 110 : 0, 'only G-Funk recorded organ loses its kick-band lows');
    assert.equal(fx.hpQ, -3.01, 'organ low-cut is non-resonant');
    const cut = style === 'ukg' && kind === 'org' && hm && ['vocal', 'chop'].includes(hook?.v) && (hook.s?.length || hook.m?.n?.length);
    assert.deepEqual(fx.shelves, [[3000, 0]], 'organ notes have no static hook-region shelves');
    assert.equal(keyed, !!cut, 'only eligible UKG organ notes enter the vowel-keyed bus');
  }
}
{
  const nodes = [], out = {};
  const engine = { filter: (type, frequency) => {
    const events = [], node = { type, frequency, events, connect: (dest) => dest,
      gain: { cancelScheduledValues: (t) => events.push(['cancel', t]), setValueAtTime: (v, t) => events.push(['set', v, t]), linearRampToValueAtTime: (v, t) => events.push(['ramp', v, t]) } };
    nodes.push(node); return node;
  } };
  const bus = new VowelDuck(engine, out);
  assert.equal(bus.input, nodes[0]);
  bus.schedule([], 0);
  assert(nodes.every((n) => n.type === 'highshelf' && n.frequency === 1600 && JSON.stringify(n.events) === JSON.stringify([['cancel', 0], ['set', 0, 0]])), 'vowel-silent organ remains flat');
  nodes.forEach((n) => { n.events.length = 0; });
  bus.schedule([[1, 1.3]], 0);
  const { depth, attack, release } = UKG_VOWEL_DUCK;
  assert(nodes.every((n) => JSON.stringify(n.events) === JSON.stringify([['cancel', 0], ['set', 0, 0], ['set', 0, 1], ['ramp', depth, 1 + attack], ['set', depth, Math.min(1.296, 1.3 - release)], ['ramp', 0, 1.3]])), 'all four shelves cut only across the sounding overlap, with smooth edges');
  nodes.forEach((n) => { n.events.length = 0; });
  bus.schedule([[1, 1.3]], 1.1);
  assert.deepEqual(nodes[0].events[1], ['set', depth, 1.1], 'organ starting during a vowel inherits the active cut');
  nodes.forEach((n) => { n.events.length = 0; });
  bus.schedule([[1, 1.315, 1.21]], 1.2625);
  assert(Math.abs(nodes[0].events[1][1] - depth / 2) < 1e-10, 'the organ recovers smoothly through the quiet vowel release');
  assert.deepEqual(vowelWindows([[1, 1.3], [3, 3.2]], 1.2, 1.5, 0), [[1, 1.5, 1.496], [3, 3.2, 3.196]], 'overlapping releases form one window without reopening the cut');
  assert.deepEqual(vowelWindows([[1, 1.3]], 2, 2.3, 1.5), [[2, 2.3, 2.296]], 'past notes are discarded');
  let span;
  const callback = (...args) => { span = args; }, sample = { duration: 2 };
  assert.equal(playVowel({ rec: () => null }, 1, 1, 53, .14, 'vox_eh', out, 5000, false, [], callback), false);
  assert.equal(span, undefined, 'missing vowel recording cannot key the organ');
  const source = { stop() {} };
  playVowel({ rec: () => [[53, sample]], playBuf: () => ({ s: source }) }, 1, 1, 53, .14, 'vox_eh', out, 5000, false, [], callback);
  assert.deepEqual(span, [1, .14, .035, source], 'key timing and ownership come from the actual recorded vowel source');
  span = undefined;
  assert.throws(() => playVowel({ rec: () => [[53, sample]], playBuf() { throw Error('source failed'); } }, 1, 1, 53, .14, 'vox_eh', out, 5000, false, [], callback), /source failed/);
  assert.equal(span, undefined, 'failed playback cannot leave a key window');
  for (const style of ['ukg', 'gfunk']) for (const hm of [0, 1]) for (const voice of ['vocal', 'chop', 'reed']) {
    const e = { state: {}, playbackStyle: style, playingPattern: { hm, hook: { v: voice, s: [1] } }, ctx: { currentTime: 0 } };
    Engine.prototype.keyUkgVowel.call(e, 1, .14, .035);
    assert.equal(!!e.ukgVowelKeys?.notes.length, style === 'ukg' && !!hm && voice !== 'reed', 'recorded VOX and hook keys obey the same eligible-hook gates');
  }
  let key;
  Engine.prototype.vox.call({ state: { ...ukg, key: 0 }, playbackStyle: 'ukg', stepDur: .1, harmRoot: () => 0,
    ch: { vox: { input: out } }, rec: () => [[53, sample]], playBuf: () => ({ s: source }),
    keyUkgVowel: (...args) => { key = args; } }, 1, 1, 0);
  assert.equal(key[3], source, 'VOX forwards the scheduled source');
  assert.equal(key[4], 'vox', 'VOX key ownership remains separate from the independent hook');
}
{
  const ctx = { currentTime: 0 }, s = { params: { vox: { level: 1 } }, mutes: {}, solos: {} };
  const e = { ctx, state: s, realtime: true, editableHits: [], queuedNotes: [], ducks: [],
    pruneEditableHits: Engine.prototype.pruneEditableHits, vocalStop() {} };
  const keys = e.ukgVowelKeys = new VowelKeys(e), calls = [];
  keys.attach({ schedule: windows => calls.push(structuredClone(windows)) });
  const source = () => ({ stop() {} });
  const a = source(), b = source();
  keys.add(1, .2, .02, a, 'vox');
  keys.add(1.1, .2, .02, b, 'vox');
  a.stop(0);
  assert.deepEqual(keys.windows, [[1.1, 1.1 + .2 + .02 * 5, 1.34]], 'cancelling one overlapping source preserves the other');
  e.queuedNotes.push({ src: b, t: 1.1 });
  e.editableHits.push({ time: 1.1, track: 'vox', pattern: 0, plan: () => null, note: { key: 'hit', time: 1.1 }, sources: e.queuedNotes.slice(), ducks: [] });
  Engine.prototype.reviseHits.call(e, 'vox', 0);
  assert.deepEqual(keys.windows, [], 'deleting a queued editable VOX hit removes its key');
  assert.equal(e.queuedNotes.length, 0);
  const c = source();
  keys.add(2, .2, .02, c, 'vox');
  installGlobals();
  const offline = new Engine(new OfflineAudioContext(2, 48000, 48000), defaultState(), { realtime: false, trackQueuedNotes: true });
  offline.queuedNotes.push({ src: c, t: 2 });
  offline.discardQueuedNotes(0);
  assert.deepEqual(keys.windows, [], 'wake discard removes the stopped source key');
  offline.discardQueuedNotes(0);
  assert.deepEqual(keys.windows, [], 'discard with no queued sources remains empty');
  const broken = { stop() { throw Error('stop failed'); } };
  keys.add(3, .2, .02, broken, 'vox');
  assert.throws(() => broken.stop(), /stop failed/);
  assert.equal(keys.windows.length, 1, 'failed stop does not cancel an otherwise live source');
  for (const silent of ['level', 'mute', 'solo']) {
    s.params.vox.level = silent === 'level' ? 0 : 1;
    s.mutes.vox = silent === 'mute'; s.solos.kick = silent === 'solo';
    keys.audibility();
    keys.add(4, .2, .02, source(), 'vox');
    assert.deepEqual(keys.windows, [], `${silent}-silenced VOX cannot key, including queued notes`);
    keys.add(5, .2, .02, source(), 'hook');
    assert.deepEqual(keys.windows, [[5, 5.3, 5.24]], 'hook keying is independent of VOCALS silence');
    keys.notes = [];
    s.params.vox.level = 1; s.mutes.vox = false; s.solos.kick = false;
    keys.audibility();
  }
  keys.add(6, .2, .02, source(), 'vox');
  s.params.vox.level = 0;
  Engine.prototype.applyParam.call({ ...e, ch: { vox: { level: { gain: {} } } }, chordParam() {} }, 'vox', 'level');
  assert.deepEqual(keys.windows, [], 'level edits remove an already-queued VOX key before playback');
  s.params.vox.level = 1; keys.audibility();
  assert.deepEqual(keys.windows, [[6, 6.3, 6.24]], 'raising VOCALS restores a still-queued audible source');
  const count = calls.length;
  keys.add(6.01, .1, .01, source(), 'vox');
  keys.audibility(); keys.flush();
  assert.equal(calls.length, count, 'realtime does not rewrite an unchanged merged window set');
  ctx.currentTime = 7; keys.update();
  assert.deepEqual(keys.notes, [], 'expired sources are pruned');
  assert.deepEqual(keys.windows, []);
}
{
  const e = { ctx: { currentTime: 0 }, state: { params: { vox: { level: 1 } } }, realtime: true };
  const keys = new VowelKeys(e), source = { stop() {} };
  keys.add(1, .2, .02, source, 'vox');
  e.state.params.vox.level = 0;
  keys.audibility(2);
  keys.add(3, .2, .02, { stop() {} }, 'vox');
  assert.deepEqual(keys.windows, [[1, 1.3, 1.24]], 'a future level change leaves earlier queued keys intact');
  e.ctx.currentTime = 2;
  keys.audibility(); keys.update();
  assert.deepEqual(keys.windows, [], 'future silence excludes keys beyond its scheduled boundary');
}
console.log('Recorded organ low-cut: 110 Hz non-resonant HPF isolated to G-Funk organ');
for (const flag of ['mute', 'solo']) {
  const e = { ctx: { currentTime: 0 }, realtime: true, state: { params: { vox: { level: 1 } }, mutes: {}, solos: {} }, editableHits: [] };
  const keys = e.ukgVowelKeys = new VowelKeys(e), live = { stop() {} }, queued = { stop() {} };
  keys.add(1, 1, .02, live, 'vox');
  keys.add(3, 1, .02, queued, 'vox');
  e.ctx.currentTime = 1.5;
  if (flag === 'mute') e.state.mutes.vox = true;
  else e.state.solos.kick = true;
  Engine.prototype.reviseHits.call(e);
  assert.deepEqual(keys.windows, [[1, 2.1, 2.04]], `${flag} mid-vowel preserves the sounding source's natural window but drops queued keys`);
  e.ctx.currentTime = 1.9; keys.update();
  assert.deepEqual(keys.windows, [[1, 2.1, 2.04]], `${flag} cannot lose the live key when audibility history is pruned`);
  keys.add(4, 1, .02, { stop() {} }, 'vox');
  assert.deepEqual(keys.windows, [[1, 2.1, 2.04]], `new hits while ${flag}-silenced cannot key`);
  live.stop(2);
  assert.equal(keys.windows[0][1], 2, 'source stop still caps a preserved sounding window');
  e.ctx.currentTime = 2.2; keys.update();
  assert.deepEqual(keys.windows, [], `${flag} does not leave a stale key after the actual vowel ends`);
}
for (const mode of ['normal', 'scheduled', 'immediate', 'jam']) {
  const ctx = new OfflineAudioContext(1, 48000, 48000), level = ctx.createGain();
  const e = { ctx, realtime: true, state: { params: { vox: { level: 1 } } }, ch: { vox: { level } },
    chordParam: (p, apply) => apply(p), setTo: Engine.prototype.setTo, jamParams: new Set() };
  const keys = e.ukgVowelKeys = new VowelKeys(e);
  keys.add(1, 1, .02, { stop() {} }, 'vox');
  keys.add(3, 1, .02, { stop() {} }, 'vox');
  ctx.currentTime = 1.5;
  if (mode === 'scheduled') e.at = 1.6;
  if (mode === 'jam') e.jamAt = 1.6;
  e.state.params.vox.level = 0;
  Engine.prototype.applyParam.call(e, 'vox', 'level', mode === 'immediate');
  const at = e.jamAt ?? (e.at || ctx.currentTime), tau = mode === 'normal' ? .015 : mode === 'scheduled' ? .004 : 0;
  assert.equal(keys.windows[0]?.[1] ?? ctx.currentTime, at + 5 * tau, `${mode} level zero retains live keys through the actual channel fade`);
  assert(!keys.windows.some(w => w[0] >= 3), 'level zero still suppresses queued sources');
  if (tau) {
    assert(Math.abs(level.gain.at(at + 5 * tau) - Math.exp(-5)) < 1e-10, 'key cutoff matches five constants of setTo channel smoothing');
    ctx.currentTime = at + tau; keys.update();
    assert.equal(keys.windows[0][1], at + 5 * tau, 'the key persists across subsequent scheduling/pruning while the channel fades');
  }
  ctx.currentTime = at + 5 * tau + .02; keys.update();
  assert.deepEqual(keys.windows, [], 'no key remains once the channel fade has finished');
}
console.log('VOX mid-vowel mute/solo natural tails and level-zero channel-fade key lifetimes passed');
{
  const e = { ctx: { currentTime: 0 }, realtime: true, state: { params: { vox: { level: 1 } }, mutes: {} } };
  const keys = new VowelKeys(e);
  e.state.mutes.vox = true; keys.audibility(1.5);
  keys.add(1, 1, .02, { stop() {} }, 'vox');
  assert.deepEqual(keys.windows, [[1, 2.1, 2.04]], 'a source queued after scheduling a future mute still rings through that mute');
  e.ctx.currentTime = 1.6; e.state.params.vox.level = 0; keys.audibility(undefined, .075);
  assert.equal(keys.windows[0][1], 1.675, 'lowering level while already muted caps the still-ringing key at the channel fade end');
  e.ctx.currentTime = 1.7; keys.update();
  assert.deepEqual(keys.windows, [], 'a completed fade cannot resurrect a naturally ringing muted source');
}
{
  const e = { ctx: { currentTime: 0 }, state: {}, realtime: false }, keys = new VowelKeys(e);
  let first = 0, second = 0;
  keys.attach({ schedule() { first++; } });
  for (let i = 1; i <= 100; i++) keys.add(i, .2, .02, { stop() {} }, 'hook');
  assert.equal(first, 0, 'offline scheduling collects windows without writing automation');
  keys.flush(); keys.flush();
  assert.equal(first, 1, 'offline writes the merged timeline once');
  keys.attach({ schedule() { second++; } });
  keys.flush();
  assert.equal(first, 1, 'an unchanged timeline does not rewrite an initialized bus');
  assert.equal(second, 1, 'a new offline bus inherits the existing timeline');
}
console.log('UKG recorded organ presence: vocal/chop hook regions only; empty hooks, other voices and genres unchanged');

for (const repeatAt of [8, 16]) for (const [initial, next, expected] of [
  [150, 100, ['jts21', 'jts22']],
  [100, 150, ['jtv1', 'jts21']],
]) {
  const song = freshSong('modal', 7);
  Object.assign(song, { bpm: initial, chainOn: false, current: 6, swing: 0 });
  song.master.swing8 = false;
  const pat = song.patterns[6];
  pat.hook = { h: 1, v: 'tpt', o: 0, s: Array(32).fill(0), x: {} };
  pat.hook.s[0] = [4, 2, .6];
  pat.hook.s[repeatAt] = [4, 1, .6];
  const e = new Recorder(song), seq = new Sequencer(e, song), banks = [];
  e.rec = (bank) => WIND_BANKS[bank]?.map((m) => [m, bank]);
  e.trimOut = () => ({});
  e.bodyFor = (out) => out;
  e.playBuf = (bank) => banks.push(bank);
  e.hook = Engine.prototype.hook.bind(e);
  let t = .05;
  for (let step = 0; step <= repeatAt; step++) {
    if (step === 4) song.bpm = next;
    seq.tick(step, t);
    t += e.stepDur;
  }
  assert.deepEqual(banks, expected, `trumpet backs its next take with the played tempo (${initial}→${next} BPM, step ${repeatAt})`);
}
console.log('Recorded trumpet staccato round robin retains its played articulation across BPM edits');
assert.ok(!liveSets({ ...ukg, params: { ...ukg.params, acid: { ...ukg.params.acid, voice: 1 } } }).includes('abass'), 'UK Garage keeps its synth BASS voice');
const other = { ...ukg, artist: { style: 'reggaeton' } };
assert.ok(!liveSets(other).includes('org') && !liveSets(other).includes('abass'), 'other styles keep the synth organ and Reese');
assert.deepEqual(BAND_LAYER.rock.chorus.parts, ['org']);
{
  // A3's 13th (2.86 kHz) and 11th (2.42 kHz) harmonics, and 15th (3.32 kHz), ring on the acoustic's body resonance: the takes keep them near the other partials and end silent.
  const { execFileSync } = await import('node:child_process');
  const sr = 44100;
  const take = (name, f0) => {
    const pcm = execFileSync('ffmpeg', ['-loglevel', 'error', '-i', new URL(`${name}.flac`, dir).pathname, '-f', 'f32le', '-ac', '1', 'pipe:1'], { maxBuffer: 1 << 26 });
    const x = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.byteLength / 4);
    const xw = x.map((v, i) => v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / x.length)));
    const power = (hz) => {
      const w = 2 * Math.cos((2 * Math.PI * hz) / sr);
      let a = 0, b = 0;
      for (let i = 0; i < x.length; i++) { const c = xw[i] + w * a - b; b = a; a = c; }
      return a * a + b * b - w * a * b;
    };
    // Each partial's level is its true spectral peak within 1.5% of k * f0: a one-bin scan, then a 1/20-bin refinement around the best bin.
    const bin = sr / x.length;
    const scan = (from, to, step, best) => { for (let hz = from; hz <= to; hz += step) { const p = power(hz); if (p > best.p) Object.assign(best, { p, hz }); } return best; };
    const level = {};
    return { x, partial: (k) => level[k] ??= (() => { const c = k * f0, best = scan(c * 0.985, c * 1.015, bin, { p: 0, hz: c }); return 10 * Math.log10(scan(best.hz - bin, best.hz + bin, bin / 20, best).p); })() };
  };
  const fromNeighbours = (partial, k, near) => { const v = near.map(partial).sort((p, q) => p - q); return partial(k) - (v[1] + v[2]) / 2; };
  for (const name of ['agtr_57', 'agtrb_57']) {
    const { x, partial } = take(name, 220);
    const h = Array.from({ length: 10 }, (_, i) => partial(9 + i)).sort((p, q) => p - q);
    const over = partial(13) - (h[4] + h[5]) / 2;
    const over11 = fromNeighbours(partial, 11, [9, 10, 12, 14]), over15 = fromNeighbours(partial, 15, [12, 14, 16, 17]);
    assert(over < 4, `${name}: 13th harmonic ${over.toFixed(1)} dB over its neighbours`);
    assert(over11 < 4 && over11 > -8, `${name}: 11th harmonic ${over11.toFixed(1)} dB from its neighbours`);
    assert(over15 < 4 && over15 > -8, `${name}: 15th harmonic ${over15.toFixed(1)} dB from its neighbours`);
    const end = Math.max(...x.subarray(x.length - sr / 200).map(Math.abs));
    assert(end < 10 ** (-70 / 20), `${name}: ends at ${(20 * Math.log10(end)).toFixed(1)} dBFS, not silence`);
  }
  // F#4's 9th (3.34 kHz) on both acoustic takes and the E5 fiddle's 5th (3.33 kHz) ring the same way, and stay notched to their neighbours.
  for (const [name, f0, k, near] of [['agtr_66', 369.99, 9, [7, 8, 10, 11]], ['agtrb_66', 369.99, 9, [7, 8, 10, 11]], ['fiddle_76', 659.26, 5, [3, 4, 6, 7]]]) {
    const { x, partial } = take(name, f0), over = fromNeighbours(partial, k, near);
    assert(over < 4 && over > -8, `${name}: harmonic ${k} ${over.toFixed(1)} dB from its neighbours`);
    assert(x[x.length - 1] === 0, `${name}: ends at ${x[x.length - 1]}, not digital zero`);
  }
  // F#4's upper partials stay under the 10 dB screen: agtr_66's 10th (3.71 kHz) and agtrb_66's 11th (4.09 kHz, notched).
  for (const [name, k] of [['agtr_66', 10], ['agtrb_66', 11]]) {
    const over = fromNeighbours(take(name, 369.99).partial, k, [k - 2, k - 1, k + 1, k + 2]);
    assert(over < 10, `${name}: harmonic ${k} ${over.toFixed(1)} dB over its neighbours`);
  }
  // E♭4's 10th (3.13 kHz) and 13th (4.08 kHz) are notched to their neighbours; its 7th to 11th all stay near theirs, and the 9th (2.81 kHz) keeps its unnotched level.
  for (const [name, h9] of [['agtr_63', 24.773], ['agtrb_63', 27.287]]) {
    const { x, partial } = take(name, 311.13);
    for (let k = 7; k <= 11; k++) {
      const over = fromNeighbours(partial, k, [k - 2, k - 1, k + 1, k + 2]);
      assert(over < 4 && over > -8, `${name}: harmonic ${k} ${over.toFixed(1)} dB from its neighbours`);
    }
    assert(Math.abs(partial(9) - h9) <= 0.05, `${name}: 9th harmonic at ${partial(9).toFixed(2)} dB, not ${h9}`);
    const h13 = fromNeighbours(partial, 13, [11, 12, 14, 15]);
    assert(h13 < 6, `${name}: harmonic 13 ${h13.toFixed(1)} dB over its neighbours`);
    assert(x[x.length - 1] === 0, `${name}: ends at ${x[x.length - 1]}, not digital zero`);
  }
}
console.log('live kit samples + license manifest passed');
await import('./roots.mjs');
