import assert from 'node:assert/strict';
import { createNowPlaying, resumeStep, songClock, ACTIONS, APP_ART } from '../js/media-session.js';
import { defaultState } from '../js/state.js';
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
  state.current = 3; state.artist.title = 'Another title';
  const unchanged = trackTiming(state);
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

console.log('media-session ok');
