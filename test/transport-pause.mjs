import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { withChrome } from './chrome.mjs';
import { defaultState, clone } from '../js/state.js';
import { parseChain } from '../js/engine.js';
import { resumeStep } from '../js/media-session.js';
import { createHistory } from '../js/undo.js';
import { trackTiming } from '../js/track-timing.js';
import { reanchor } from '../js/handoff.js';

// Music's queued-attack repro, isolated from pre-existing FX tails: a real kick
// scheduled after Pause must never start. The legacy negative control proves
// that this render can detect the attack; this is not a silent-input assertion.
async function renderQueued(style, seed, legacy) {
  const { Engine, Sequencer } = await import('/js/engine.js');
  const { defaultState, generate, applyOverrides, arrangement } = await import('/js/state.js');
  const { loadSets, liveSets } = await import('/js/livekit.js');
  const state = defaultState(), g = generate(style, seed);
  applyOverrides(state, g); state.patterns = arrangement(g.pattern, seed);
  state.artist = { style, seed }; state.chainOn = false; state.current = 0;
  state.solos.kick = true;
  state.patterns[0].steps.kick = Array.from({ length: 16 }, (_, i) => +(i === 0));
  await loadSets(liveSets(state));
  const rate = 48000, ctx = new OfflineAudioContext(2, rate, rate);
  const engine = new Engine(ctx, state, { realtime: false, trackQueuedNotes: true });
  await engine.outputReady;
  const seq = new Sequencer(engine, state);
  seq.startAt(0, .25); seq.tick(0, .25);
  // Like handoffIn: queue an incoming mix change too. Rollback must cancel the
  // automation, not merely assign the old AudioParam.value underneath it.
  engine.at = .35; state.master.volume = .1; engine.applyAll(); engine.at = 0;
  state.master.volume = .6;
  const strip = engine.ch.kick.strip[1].gain, oldStrip = strip.value;
  strip.setValueAtTime(oldStrip - 5, .35);
  const queued = engine.queuedNotes.length;
  const suspension = ctx.suspend(.2), rendering = ctx.startRendering();
  await suspension;
  if (legacy) {
    const notes = engine.queuedNotes;
    engine.queuedNotes = null; engine.panic(); engine.queuedNotes = notes;
  } else { engine.panic(); engine.applyAll({ cancelScheduled: true }); }
  const remaining = engine.queuedNotes.length;
  await ctx.resume();
  const audio = await rendering;
  let peak = 0;
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const data = audio.getChannelData(ch);
    for (let i = .24 * rate; i < .65 * rate; i++) peak = Math.max(peak, Math.abs(data[i]));
  }
  return { queued, remaining, level: engine.master.gain.value, oldStrip, strip: strip.value, peakDb: 20 * Math.log10(Math.max(peak, 1e-12)) };
}
// A band-to-club adoption also queues a JS reverb-buffer swap. Rolling back
// before that timer fires must retain the audible room and its channel EQ.
async function renderStripRollback(reverse, fired) {
  const { Engine } = await import('/js/engine.js');
  const { defaultState, generate, applyOverrides, arrangement } = await import('/js/state.js');
  const make = (style) => {
    const s = defaultState(), g = generate(style, 42);
    applyOverrides(s, g); s.patterns = arrangement(g.pattern, 42); s.artist = { style, seed: 42 };
    return s;
  };
  const old = make(reverse ? 'acid' : 'neosoul'), incoming = make(reverse ? 'neosoul' : 'acid');
  const ctx = new AudioContext();
  await ctx.resume();
  const engine = new Engine(ctx, old, { trackQueuedNotes: true });
  await engine.outputReady;
  const room = engine.roomConv.buffer, band = engine.bandConv.buffer;
  const gain = engine.ch.kick.strip[1].gain, oldGain = gain.value, oldMode = engine.stripMode;
  const originalSet = globalThis.setTimeout, originalClear = globalThis.clearTimeout;
  const timers = new Map(); let id = 1000000;
  globalThis.setTimeout = (fn) => { timers.set(++id, { fn, cancelled: false }); return id; };
  globalThis.clearTimeout = (key) => { if (timers.has(key)) timers.get(key).cancelled = true; else originalClear(key); };
  const boundary = ctx.currentTime + .25;
  try {
    engine.state = incoming; engine.playingPattern = incoming.patterns[0]; engine.at = boundary;
    engine.applyAll(); engine.at = 0;
    const incomingMode = engine.stripMode;
    if (fired) for (const timer of timers.values()) { timer.fired = true; timer.fn(); }
    const installedIncoming = engine.roomConv.buffer !== room && engine.bandConv.buffer !== band;
    engine.state = old; engine.playingPattern = old.patterns[0];
    engine.applyAll({ cancelScheduled: true });
    globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear;
    // Drain the controlled JS timers, including any rejected swap left alive.
    // The offline render above independently checks future AudioParam events.
    for (const timer of timers.values()) if (!timer.cancelled && !timer.fired) timer.fn();
    const samePcm = (a, b) => a.length === b.length && a.numberOfChannels === b.numberOfChannels
      && Array.from({ length: a.numberOfChannels }, (_, ch) => ch).every(ch => a.getChannelData(ch).every((v, i) => v === b.getChannelData(ch)[i]));
    return { oldMode, incomingMode, mode: engine.stripMode, queued: timers.size,
      cancelled: [...timers.values()].filter(t => t.cancelled).length,
      sameRoom: engine.roomConv.buffer === room, sameBand: engine.bandConv.buffer === band,
      installedIncoming, restoredRoom: samePcm(engine.roomConv.buffer, room), restoredBand: samePcm(engine.bandConv.buffer, band),
      oldGain, gain: gain.value };
  } finally {
    globalThis.setTimeout = originalSet; globalThis.clearTimeout = originalClear;
    await ctx.close();
  }
}
const pcm = await withChrome(async (run) => {
  const results = [];
  for (const [style, seed] of [['acid', 42], ['deephouse', 127]]) {
    const legacy = await run(`(${renderQueued.toString()})(${JSON.stringify(style)},${seed},true)`);
    const paused = await run(`(${renderQueued.toString()})(${JSON.stringify(style)},${seed},false)`);
    assert(legacy.queued > 0 && paused.queued > 0, style + ': actual scheduled sources registered');
    assert(legacy.peakDb > -60, style + ': negative control contains the late attack');
    assert.equal(paused.remaining, 0, style + ': Pause discards the scheduled source registry');
    assert(Math.abs(legacy.level - .1) < 1e-6, style + ': control really applies the scheduled incoming automation');
    assert(Math.abs(paused.level - .6) < 1e-6, style + ': rollback cancels the incoming mix automation');
    assert(Math.abs(legacy.strip - (legacy.oldStrip - 5)) < 1e-6, style + ': control applies the queued strip EQ');
    assert(Math.abs(paused.strip - paused.oldStrip) < 1e-6, style + ': rollback cancels queued strip EQ even when its mode is unchanged');
    assert(paused.peakDb < legacy.peakDb - 35, style + ': no post-Pause kick attack');
    results.push({ style, legacyDb: legacy.peakDb, pausedDb: paused.peakDb });
  }
  for (const reverse of [false, true]) for (const fired of [false, true]) {
    const r = await run(`(${renderStripRollback.toString()})(${reverse},${fired})`);
    assert.notEqual(!!r.oldMode, !!r.incomingMode, 'the fixture crosses band/club strip modes');
    assert.equal(r.queued, 1, 'handoff queues the reverb swap');
    assert.equal(r.cancelled, fired ? 0 : 1, 'rollback cancels the rejected reverb timer if it has not fired');
    assert.equal(r.installedIncoming, fired, 'the second case has actually installed the incoming reverb before rollback');
    if (!fired) assert(r.sameRoom && r.sameBand, 'the audible impulse responses and tails are retained');
    assert(r.restoredRoom && r.restoredBand, 'rollback restores the outgoing IR PCM even after the rejected swap fires');
    assert.equal(r.mode, r.oldMode);
    assert(Math.abs(r.gain - r.oldGain) < 1e-6, 'rollback restores the audible strip EQ: ' + JSON.stringify(r));
  }
  console.log('Pause band/club reverb rollback PASS');
  return results;
});
if (pcm) console.log('Pause queued-attack PCM PASS', JSON.stringify(pcm));
else console.log('Pause queued-attack PCM SKIP: Chrome is unavailable');

// Run the real adoption/rollback/Pause functions with a controlled clock. A
// nonzero transport origin and a tempo change distinguish the outgoing bar
// from the incoming bar1; advancing the Library cursor is reversible until heard.
const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
const extract = (name) => main.match(new RegExp(`function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}`))[0];
for (const undoable of [false, true]) for (const before of [true, false]) {
  const state = defaultState();
  Object.assign(state, { bpm: 120, artist: { title: 'Outgoing', style: 'acid', seed: 42 }, oldOnly: true });
  const incoming = clone(state);
  Object.assign(incoming, { bpm: 90, artist: { title: 'Incoming', style: 'deephouse', seed: 127 }, newOnly: true });
  delete incoming.oldOnly;
  const queue = { i: 3, pendingI: 4 }, clock = { timing: trackTiming(state) }, origin = { src: 'library', id: 'old' };
  const source = { trackId: 'old' }, playbackSources = new WeakMap([[state, source]]), calls = [], noop = () => {};
  const history = createHistory();
  history.push('before-edit', 'MUTATE'); history.push('redo-before', 'EDIT'); history.undo('outgoing');
  const historyEntry = history.peek();
  const engine = { stepDur: .125, syncLatency: .02, editableHits: [], recLock: new Map(), replay808Style: 'acid', replaySeed: 42,
    handoffIn() { this.stepDur = 15 / state.bpm; }, discardQueuedNotes: () => calls.push('discard'),
    applyAll: (opts) => { assert.equal(state.artist.title, 'Outgoing'); assert.equal(opts.cancelScheduled, true); calls.push('restore'); }, panic: noop };
  const env = {
    clone, parseChain, resumeStep, trackTiming, reanchor, state, engine, playbackSources, queue,
    ctx: { currentTime: 9.9 }, seq: { origin: 160 }, abs: 224, nextTime: 10,
    listeningClock: clock, songOrigin: origin, autoMajor: true, transportOrigin: 123, pendingListening: null,
    playing: true, paused: null, tuning: null, songOver: false, artistLive: null, roomResume: null, roomPlayback: false, roomEditor: false,
    trackingReplay: false, playbackStats: { end: noop }, listens: { end: noop, hold: noop }, listenPos: noop,
    history, touched: noop, knobGesture: { reset: noop }, snapshot: () => JSON.stringify(state), syncHistory: noop,
    uiQueue: [], lastPlayedPat: null, lastPlayedPos: null, ui: {}, clearTimeout: () => calls.push('clear-timer'),
    waitForListeningHandoff: noop, document: { body: { classList: { add: noop } } },
    build: () => calls.push('build'), persist: () => calls.push('persist'), renderHome: noop, syncNowPlaying: noop,
    play: (opts) => calls.push(opts),
  };
  env.handoff = { plan: { undo: undoable, next: incoming, origin: { src: 'library', id: 'new' }, finish: () => { queue.i = 4; delete queue.pendingI; } } };
  env.stop = () => { env.pendingListening = null; env.playing = false; engine.panic(); };
  runInNewContext(extract('pushUndo') + '\n' + extract('landSong') + '\n' + extract('rollbackListeningHandoff') + '\n' + extract('pause') + '\nglobalThis.api = {landSong,pause};', env);
  env.api.landSong(10)();
  assert.equal(state.artist.title, 'Incoming', 'the scheduler has adopted the waiting song');
  assert.equal(env.pendingListening.previous.artist.title, 'Outgoing', 'the audible identity has not yet switched');
  assert.equal(queue.i, 4);
  env.abs = 225; env.nextTime = 10 + engine.stepDur;
  env.ctx.currentTime = before ? 9.918 : 10.03;
  env.api.pause();
  assert.equal(state.artist.title, before ? 'Outgoing' : 'Incoming');
  assert.equal(env.paused.step, before ? 48 : 0, 'Pause captures the sounding song and bar, not the scheduler-selected next song');
  assert.equal(queue.i, before ? 3 : 4);
  assert.equal(env.pendingListening, null);
  if (before) {
    assert.equal(state.newOnly, undefined, 'rollback removes incoming-only state');
    assert.equal(state.oldOnly, true);
    assert.equal(env.songOrigin, origin);
    assert.equal(playbackSources.get(state), source);
    assert.equal(env.listeningClock, clock);
    assert.equal(env.transportOrigin, 123);
    assert(calls.indexOf('discard') < calls.indexOf('restore'), 'cancel attacks before restoring params');
    assert(calls.includes('persist'), 'the active saved project returns to the outgoing song');
  }
  env.paused.resume();
  const start = calls.find((value) => typeof value === 'object');
  assert.equal(start.step, before ? 48 : 0);
  if (before) { assert.equal(start.replay808Style, 'acid'); assert.equal(start.replaySeed, 42); }
  if (before || !undoable) {
    assert.equal(history.peek(), historyEntry, 'an inaudible switch leaves no no-op undo entry');
    assert(history.canRedo, 'rollback retains the preceding redo branch');
    assert.equal(history.undo(JSON.stringify(state)).snap, 'before-edit', 'the next Undo reaches the preceding edit');
  } else {
    assert.equal(history.depth, 2, 'an audible generated switch keeps its real undo entry');
    assert(!history.canRedo);
  }
}
console.log('Pause committed-handoff rollback PASS');
