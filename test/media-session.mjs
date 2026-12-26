import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createNowPlaying, resumeStep, songClock, ACTIONS, APP_ART } from '../js/media-session.js';
import { defaultState, sanitize, refreshSong, STYLES } from '../js/state.js';
import { parseChain } from '../js/engine.js';
import { trackTiming, trackSection, formatTime } from '../js/track-timing.js';

// Listening time is musical data, not a percentage or a guessed metronome duration.
{
  const state = defaultState();
  Object.assign(state, { bpm: 120, chainOn: true, chain: 'AABB', ending: true, artist: { style: 'hypnotic', title: 'Night Index' } });
  const before = structuredClone(state), timing = trackTiming(state);
  assert.equal(timing.duration, 8, 'four 4/4 bars at 120 BPM take eight seconds');
  assert.equal(timing.at(16), 2);
  assert.equal(timing.finite, false, 'a short chain loops even when it retains its generated ending flag');
  assert.equal(timing.at(64 * 3 + 16), 26, 'a paused loop keeps all prior cycles, not just the current one');
  state.chain = 'A'.repeat(16);
  assert.equal(trackTiming(state).finite, true, 'sixteen ending bars really stop in the Sequencer');
  state.ending = false;
  assert.equal(trackTiming(state).finite, false, 'ending off is an open loop even for a full arrangement');
  state.ending = true; state.chain = 'AABB';
  assert.deepEqual(state, before, 'reading the clock does not edit music');
  const unchanged = trackTiming(state);
  state.current = 3; state.artist.title = 'Another title';
  assert.equal(trackTiming(state), unchanged, 'playhead and display identity do not reset the clock');
  state.chain = 'AABBCC';
  assert.equal(trackTiming(state).duration, 12, 'an arrangement edit invalidates its old duration');
  assert.equal(trackSection(state, 64), 'DROP', 'section names follow the audible position, not selected pattern');
  state.bpm = 60;
  assert.equal(trackTiming(state).duration, 24, 'tempo edits invalidate the cached duration');
  state.patterns[0].score = { form: 'nocturne', seed: 9, mode: 'm' };
  const score = trackTiming(state);
  assert.equal(score.finite, true, 'an ending score follows its own composed length, not the short chain');
  assert.equal(score.at(score.steps * 2), score.duration * 2, 'rubato cycles retain the full tempo map');
  assert.notEqual(score.duration, score.steps * 15 / state.bpm, 'a breathing score is not timed as a flat metronome');
  assert.equal(formatTime(59.99), '0:59', 'clock never displays impossible 0:60');
  assert.equal(formatTime(60), '1:00');
}

// Run the real public transport controller with a controlled audio clock and a
// non-rendering Engine. This is lifecycle coverage, not audible-ending proof.
// Native generated-track completion is verified separately in the browser.
{
  const source = readFileSync(new URL('../js/player.js', import.meta.url), 'utf8')
    .replace(/^import[^;]+;\s*/gm, '').replace(/^export /gm, '');
  function harness(ready = true) {
    let now = 0, unblock, ended = 0, engine;
    const intervals = new Set(), timeouts = new Set(), outcomes = [], starts = [], hits = [];
    class Context {
      state = 'running';
      get currentTime() { return now; }
    }
    class FakeEngine {
      constructor(ctx, state, options) {
        assert.equal(options.trackQueuedNotes, true, 'public Pause/Stop tracks already queued attacks');
        engine = this; this.state = state; this.stepDur = 15 / state.bpm; this.syncLatency = .05;
      }
      applyAll() {}
      panic() {}
    }
    class FakeSequencer {
      tick(step, at) { hits.push([step, at]); }
      startAt(step, at) { starts.push([step, at]); }
    }
    const scope = {
      window: { AudioContext: Context }, navigator: { userAgent: '', platform: 'Linux' },
      Engine: FakeEngine, Sequencer: FakeSequencer, parseChain, sanitize, refreshSong, resumeStep, trackTiming,
      liveSet: () => null, liveSets: () => [], withTakes: (sets) => sets, setsReady: () => ready,
      loadSets: () => new Promise((resolve) => { unblock = resolve; }),
      createPlaybackAnalytics: () => ({ start() {}, end: (outcome) => outcomes.push(outcome) }),
      setInterval: (fn) => { intervals.add(fn); return fn; }, clearInterval: (fn) => intervals.delete(fn),
      setTimeout: (fn, ms) => { const timer = { fn, at: now + ms / 1000 }; timeouts.add(timer); return timer; },
      clearTimeout: (timer) => timeouts.delete(timer),
    };
    runInNewContext(source + '\nglobalThis.subject = createPlayer;', scope);
    const player = scope.subject({ onEnd: () => ended++ });
    const advance = (to) => {
      while (now < to) {
        now = Math.min(to, now + .01);
        for (const fn of [...intervals]) fn();
        for (const timer of [...timeouts]) if (timer.at <= now) { timeouts.delete(timer); timer.fn(); }
      }
    };
    return { player, advance, outcomes, hits, starts, decode: () => unblock(), get ended() { return ended; }, get engine() { return engine; } };
  }
  const raw = defaultState();
  Object.assign(raw, { bpm: 120, fresh: 0, chainOn: true, chain: 'AB', ending: true });
  const h = harness();
  h.player.play(raw, 'fixture');
  assert.equal(h.player.duration(raw), 4);
  h.advance(4.36);
  assert.equal(h.player.playing, true, 'scheduling the final step does not prematurely finish playback');
  assert.equal(h.ended, 0);
  h.advance(4.41);
  assert.equal(h.player.playing, false, 'natural completion releases the playing state after its existing tail');
  assert.equal(h.ended, 1);
  assert.deepEqual(h.hits.map(([step]) => step), Array.from({ length: 32 }, (_, i) => i), 'the whole arrangement is scheduled exactly once');
  h.advance(9);
  assert.equal(h.ended, 1, 'a stopped timer cannot emit duplicate natural completion');
  assert.equal(h.outcomes.filter((o) => o === 'complete').length, 1);
  h.player.play(raw, 'fixture'); h.advance(9.5); h.player.stop(); h.advance(20);
  assert.equal(h.ended, 1, 'manual Stop is not a natural finish');
  assert.equal(h.player.position, 0);

  const resumed = harness();
  resumed.player.play(raw, 'fixture'); resumed.advance(2.5);
  const locks = resumed.engine.recLock;
  resumed.player.pause(); resumed.advance(10);
  assert.equal(resumed.ended, 0, 'pause cannot complete a track in the background');
  assert.equal(resumed.player.paused, true);
  resumed.player.resume();
  assert.equal(resumed.engine.recLock, locks, 'resume retains the actual instrument choice lock');
  assert.equal(resumed.starts[0][0], 16, 'resume starts at the sounding bar');
  resumed.advance(13);
  assert.equal(resumed.ended, 1, 'resuming into the final bar can naturally complete');
  assert.equal(resumed.player.paused, false);

  const loading = harness(false);
  loading.player.play(raw, 'fixture');
  assert.equal(loading.player.loading, true);
  loading.player.stop(); loading.decode();
  await Promise.resolve(); loading.advance(30);
  assert.equal(loading.player.playing, false, 'late decode cannot resurrect cancelled playback');
  assert.equal(loading.player.loading, false);
  assert.equal(loading.hits.length, 0);
  assert.equal(loading.ended, 0, 'cancelled preload is not a natural finish');
}

function fakeSession({ throwOn = [] } = {}) {
  const log = [], handlers = {};
  const session = {
    metadata: null, playbackState: 'none',
    setActionHandler(a, fn) { if (throwOn.includes(a)) throw new TypeError(`${a} unsupported`); handlers[a] = fn; log.push(['action', a, !!fn]); },
    setPositionState(p) { log.push(['position', p]); },
  };
  class Metadata { constructor(o) { Object.assign(this, o); log.push(['metadata', o.title]); } }
  return { session, Metadata, log, handlers };
}

// No API: every call is a harmless no-op.
{
  const np = createNowPlaying({ session: undefined, Metadata: undefined });
  assert.equal(np.supported, false);
  np.metadata({ title: 'x' }); np.state('playing'); np.actions({ play() {} }); np.position({ duration: 10 });
}

// Metadata falls back to the app icon, and identical updates don't touch the session.
{
  const f = fakeSession(), np = createNowPlaying(f);
  np.metadata({ title: 'Night Bus', artist: 'Ada', album: 'UNTERGRUND · TECHNO' });
  assert.equal(f.session.metadata.title, 'Night Bus');
  assert.equal(f.session.metadata.artist, 'Ada');
  assert.deepEqual(f.session.metadata.artwork, APP_ART);
  np.metadata({ title: 'Night Bus', artist: 'Ada', album: 'UNTERGRUND · TECHNO' });
  assert.equal(f.log.filter((l) => l[0] === 'metadata').length, 1, 'deduped');
  const art = [{ src: 'blob:x', sizes: '512x512', type: 'image/jpeg' }];
  np.metadata({ title: 'Night Bus', artist: 'Ada', album: 'UNTERGRUND · TECHNO', artwork: art });
  assert.deepEqual(f.session.metadata.artwork, art, 'cover replaces the icon once drawn');
  np.metadata({ title: '' });
  assert.equal(f.session.metadata, null, 'empty title clears the card');
}

// Playback state is set once per change.
{
  const f = fakeSession(), np = createNowPlaying(f);
  let writes = 0;
  Object.defineProperty(f.session, 'playbackState', { set() { writes++; }, get() { return ''; } });
  np.state('playing'); np.state('playing'); np.state('paused');
  assert.equal(writes, 2);
}

// Handlers: missing ones are cleared (button disabled), unchanged ones aren't rebound, unsupported ones don't throw.
{
  const f = fakeSession({ throwOn: ['previoustrack'] }), np = createNowPlaying(f);
  const play = () => 'play', next = () => 'next';
  np.actions({ play, nexttrack: next });
  assert.equal(f.handlers.play, play);
  assert.equal(f.handlers.nexttrack, next);
  assert.equal(f.handlers.pause, null);
  const n = f.log.length;
  np.actions({ play, nexttrack: next });
  assert.equal(f.log.length, n, 'no rebinding');
  np.actions({ play });
  assert.equal(f.handlers.nexttrack, null, 'a Club listener loses ⏭');
  assert.deepEqual(ACTIONS, ['play', 'pause', 'nexttrack', 'previoustrack']);
}

// Position: clamped, deduped, and cleared without a duration.
{
  const f = fakeSession(), np = createNowPlaying(f);
  np.position({ duration: 120, position: 130 });
  assert.deepEqual(f.log.at(-1), ['position', { duration: 120, position: 120, playbackRate: 1 }]);
  np.position({ duration: 120, position: 120 });
  assert.equal(f.log.filter((l) => l[0] === 'position').length, 1);
  np.position({});
  assert.deepEqual(f.log.at(-1), ['position', undefined]);
}

// Resume picks up at the start of the bar that was sounding, not the one already queued.
{
  const stepSec = 60 / 120 / 4; // 0.125 s
  assert.equal(resumeStep({ next: 16 * 5 + 3, ahead: 0.1, stepSec }), 80);
  assert.equal(resumeStep({ next: 16 * 5 + 1, ahead: 0.5, stepSec }), 64, '4 queued steps reach back into bar 4');
  assert.equal(resumeStep({ next: 16 * 9 + 4, origin: 16 * 3, ahead: 0, stepSec }), 96, 'counted from where the song started');
  assert.equal(resumeStep({ next: 3, ahead: 1.5, stepSec }), 0, 'never before bar 1');
  assert.equal(resumeStep({ next: 300, ahead: 0, stepSec, ended: true }), 0, 'a finished song starts over');
  // Background lookahead (1.5 s) still lands on the sounding bar.
  assert.equal(resumeStep({ next: 16 * 6 + 8, ahead: 1.5, stepSec }), 80);
  assert.equal(resumeStep({ next: 41, ahead: 0.1, stepSec, barLen: 12 }), 36, 'a waltz resumes on its actual three-beat bar');
  assert.equal(resumeStep({ next: 25, ahead: 0.25, stepSec, barLen: 12 }), 12, 'queued score notes do not advance the resumed bar');
}

// Song clock for the lock-screen progress bar.
{
  assert.deepEqual(songClock({ bars: 64, bpm: 120, step: 32 }), { duration: 128, position: 4 });
  assert.equal(songClock({ bars: 0, bpm: 120 }), null);
}

// The native iOS bridge receives the same state and can drive the existing remote actions.
{
  const messages = [], listeners = {};
  const native = { postMessage(message) { messages.push(message); } };
  const events = { addEventListener(name, fn) { listeners[name] = fn; } };
  const np = createNowPlaying({ session: undefined, Metadata: undefined, native, events });
  let plays = 0;
  np.metadata({ title: 'Night Bus', artist: 'Ada', album: 'UNTERGRUND · LIVE' });
  np.state('playing');
  np.actions({ play: () => { plays++; }, pause: () => {} });
  np.position({ duration: 120, position: 130 });
  assert.equal(np.supported, true);
  assert.deepEqual(messages, [
    { type: 'nowPlaying', title: 'Night Bus', artist: 'Ada', album: 'UNTERGRUND · LIVE' },
    { type: 'playback', state: 'playing' },
    { type: 'actions', actions: ['play', 'pause'] },
    { type: 'position', duration: 120, position: 120 },
  ]);
  listeners['untergrund:native-command']({ detail: { action: 'play' } });
  listeners['untergrund:native-command']({ detail: { action: 'bogus' } });
  assert.equal(plays, 1);
}

// The real home renderer must preserve the player/actions array through h()'s
// single flatten. In particular an explicit Daily Drop cannot hide Resume/Stop.
{
  class DomNode {
    children = []; style = {}; attrs = {};
    constructor(tag, text = '') { this.tag = tag; this.text = text; }
    append(...nodes) { this.children.push(...nodes); }
    setAttribute(key, value) { this.attrs[key] = value; }
    addEventListener() {}
    contains(node) { return this === node || this.children.some((child) => child.contains(node)); }
  }
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const render = main.match(/function buildGenerateHome\([^)]*\) \{[\s\S]*?\n\}/)[0];
  const h = readFileSync(new URL('../js/ui.js', import.meta.url), 'utf8').match(/export function h\([\s\S]*?\n\}/)[0].replace('export ', '');
  for (const fixture of [
    { playing: true, paused: null, title: 'Playing', cue: false, player: true, drop: false },
    { playing: false, paused: { step: 16 }, title: 'Generated instead', cue: true, player: true, drop: true },
    { playing: false, paused: null, title: 'Saved idle', cue: true, player: true, drop: true },
    { playing: false, paused: null, title: '', cue: true, player: false, drop: true },
    { playing: false, paused: null, title: '', cue: false, player: false, drop: false },
  ]) {
    const player = new DomNode('player'), stop = new DomNode('stop'), actions = new DomNode('next'), drop = new DomNode('drop');
    player.append(stop);
    const state = { artist: { title: fixture.title, style: 'hypnotic' } }, noop = () => {};
    const scope = {
      Node: DomNode, document: { createElement: (tag) => new DomNode(tag), createTextNode: (value) => new DomNode('text', String(value)) },
      state, ui: {}, playing: fixture.playing, paused: fixture.paused, dropCue: fixture.cue, studioOpen: false,
      STYLES: { hypnotic: STYLES.hypnotic }, family: 'TECHNO', style: 'hypnotic',
      favoriteGenres: [], selectFamily: noop, surprise: noop, styleCard: () => new DomNode('genre'),
      genreTempo: ({ bpm }) => `${bpm.join('–')} BPM`, familyRailSize: { disconnect: noop, observe: noop },
      tuning: null, handoff: null, pendingListening: null, generatedAt: 0, performance: { now: () => 1000 },
      songLength: 'full', feelAsked: () => null, generateNow: noop,
      audibleState: () => state, hasMade: () => !!fixture.title || fixture.playing, pat: () => ({}),
      localStorage: { setItem: noop }, madeShown: true, unlockAt: 0,
      humApi: {}, humButton: () => null, feelPicker: () => null, lengthPicker: () => null, toggleStudio: noop,
      buildNowPlaying: () => [player, actions], dropPeek: () => drop,
      cloudLibrary: { recent: () => [] }, followingRow: () => null, flagshipShelf: () => null,
      hue: () => 0, playFlagship: noop, renderHome: noop, liveStrip: () => null, describeBox: () => null,
    };
    runInNewContext(h + '\n' + render + '\nglobalThis.home = buildGenerateHome();', scope);
    assert.equal(scope.home.contains(player), fixture.player, `${fixture.title || 'first visit'}: player remains a DOM node`);
    assert.equal(scope.home.contains(stop), fixture.player, 'Stop is not stringified or hidden by an explicit cue');
    assert.equal(scope.home.contains(actions), fixture.player, 'Generate Next is not stringified');
    assert.equal(scope.home.contains(drop), fixture.drop, 'the explicit Drop is available without replacing the player');
  }
}

console.log('media-session ok');
