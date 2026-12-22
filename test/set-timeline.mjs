import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { generate, defaultState, clone, sanitize, STYLES } from '../js/state.js';
import { createTimelineRecorder, stateAt, trimTimeline, createReplayer, normalizeTimeline, diffOps, applyOps, stepAt, compactTimeline, liveView, MAX_TIMELINE_BYTES } from '../js/set-timeline.js';
import { startLiveSet, endLiveSet, liveSetRecording, playTimeline, stopTimeline, timelineSets } from '../js/live-sets.js';
import { liveSets } from '../js/livekit.js';

// Deterministic "DJ": a seeded run of knob turns, mutes, pattern switches, tempo and genre changes.
function rng(seed) { let x = seed >>> 0; return () => ((x = (x * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
{
  const main = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
  const replay = await readFile(new URL('../js/live-sets.js', import.meta.url), 'utf8');
  const source = replay.slice(replay.indexOf('export async function prepareTimeline('), replay.indexOf('\nexport function playTimeline(')).replace('export async', 'async');
  const room = main.slice(main.indexOf('async function joinRoomReplay('), main.indexOf('\nfunction joinRoomSet('));
  const timeline = { style: 'gfunk', initial: { bpm: 120, params: { acid: { voice: 1 }, stab: { voice: 1 } } },
    events: [{ t: 10000, ops: [[['params', 'stab', 'voice'], 3]] }], duration: 20000 };
  const setup = (load) => {
    let now = 0, next = 0;
    const timers = new Map(), calls = [];
    const env = {
      stateAt, liveSets, timelineSets, Date: { now: () => now },
      prepareRoomScore: () => null, preloadTimelineScores() {},
      loadSets: names => { calls.push(names); return load(names); },
      setTimeout: (fn, delay) => { timers.set(++next, { fn, delay }); return next; },
      clearTimeout: id => timers.delete(id),
    };
    runInNewContext(`${source}; this.prepare = prepareTimeline;`, env);
    return { env, calls, timers, advance: t => { now = t; } };
  };
  const pending = () => new Promise(() => {});
  const cold = setup(pending);
  let played;
  Object.assign(cold.env, { roomReplayLoad: null, replayToRoom: (t, startsAt) => { played = startsAt; }, toast() {}, trackEvent() {} });
  runInNewContext(`${room}; this.join = joinRoomReplay;`, cold.env);
  const joined = cold.env.join({ startsAt: 1000, replay: { timeline } });
  assert.deepEqual(cold.calls, [['abass']], 'only the opening recordings compete for the scheduled room start');
  const deadline = [...cold.timers.values()].find(t => t.delay === 800);
  assert.ok(deadline && played === undefined);
  cold.advance(800); deadline.fn();
  await joined;
  assert.equal(played, 1000, 'the room is armed before its original start even if opening decode never settles');
  [...cold.timers.values()].find(t => t.delay === 0).fn();
  assert.deepEqual(cold.calls[1], ['abass', 'org'], 'later organ voices continue loading in the background');
  const late = setup(pending);
  late.advance(2000);
  await late.env.prepare(timeline, 1000);
  assert.ok(![...late.timers.values()].some(t => t.delay > 0), 'an already-running room never waits for recordings');
  const { promise, resolve } = Promise.withResolvers();
  const jukebox = setup(() => promise);
  let ready = false;
  const prepared = jukebox.env.prepare(timeline).then(() => { ready = true; });
  await Promise.resolve();
  assert.equal(ready, false, 'a cold standalone replay waits for its opening SH-2');
  resolve();
  await prepared;
  assert.ok(ready && ![...jukebox.timers.values()].some(t => t.delay > 0), 'opening decode releases the jukebox without waiting for later edits');
  const empty = setup(() => Promise.resolve());
  await empty.env.prepare({ initial: {}, events: [] });
  assert.deepEqual(empty.calls, [[]]);
  const failed = setup(() => Promise.reject(new Error('unavailable samples')));
  await failed.env.prepare(timeline);
  [...failed.timers.values()].find(t => t.delay === 0).fn();
  await Promise.resolve();
  assert.ok(![...failed.timers.values()].some(t => t.delay > 0), 'failed downloads fall back without holding a start timer');
  const callbacks = {};
  let queued, began;
  const { promise: waiting, resolve: release } = Promise.withResolvers();
  const { promise: queuedReplay, resolve: queuedReady } = Promise.withResolvers();
  const env = {
    ensureAudio() {}, trackEvent() {}, leaveGuest() {}, toast() {}, openJukebox: o => Object.assign(callbacks, o),
    loadReplay: async () => timeline, prepareTimeline: t => { queued = t; queuedReady(); return waiting; },
    playTimeline: (t, startsAt) => { began = { t, startsAt }; }, timelineHooks: () => ({}), Date: { now: () => 5000 },
  };
  runInNewContext(main.slice(main.indexOf('function showJukebox('), main.indexOf('\nfunction installRoomSong(')) + '; showJukebox();', env);
  const playing = callbacks.playReplay({});
  await queuedReplay;
  assert.equal(queued, timeline);
  assert.equal(began, undefined, 'the actual jukebox callback cannot start and lock missing recordings before preparation');
  release(); await playing;
  assert.equal(began.t, timeline); assert.equal(began.startsAt, 5200);
  console.log('Replay preparation passed: cold jukebox waits, room deadline/late join stays on clock, future voices load in background, empty/error fallback');
}
function performSet(seed, minutes = 6) {
  const r = rng(seed), live = defaultState(), t0 = 1_700_000_000_000;
  let style = 'hypnotic';
  const rec = createTimelineRecorder({ state: live, style, startsAt: t0, dj: 'Night Listener', room: 'the-bunker', title: 'Test' });
  const truth = [];
  for (let t = 0; t <= minutes * 60e3; t += 500) {
    const k = r();
    if (k < 0.15) live.params.acid.cutoff = Math.round(r() * 1000) / 1000;
    else if (k < 0.2) live.mutes.ch = !live.mutes.ch;
    else if (k < 0.24) live.current = Math.floor(r() * live.patterns.length);
    else if (k < 0.25) live.bpm = 120 + Math.floor(r() * 20);
    else if (k < 0.27) live.patterns[live.current].steps.kick[Math.floor(r() * 16)] = r() < 0.5 ? 0 : 1;
    else if (k < 0.272) { style = r() < 0.5 ? 'acid' : 'hypnotic'; const g = generate(style, Math.floor(r() * 999)); live.master.drive = g.master.drive ?? live.master.drive; }
    rec.capture(live, style, t0 + t);
    if (t % 30000 === 0) truth.push({ t, view: liveView(live), style });
  }
  return { timeline: rec.finish(t0 + minutes * 60e3), truth };
}

// diff/apply round trip
const a = defaultState(), b = clone(a);
{
  const state = defaultState();
  state.chain = 'CCCC';
  state.chainEntries = [{ p: 2, sec: 0, id: 0 }, { p: 2, sec: 0, id: 1 }, { p: 2, sec: 1, id: 2 }, { p: 2, sec: 1, id: 3 }];
  const before = clone(state.chainEntries);
  const rec = createTimelineRecorder({ state, style: 'modal', startsAt: 0 });
  state.chainEntries.reverse();
  const moved = clone(state.chainEntries);
  rec.capture(state, 'modal', 1000);
  delete state.chainEntries;
  rec.capture(state, 'modal', 2000);
  const saved = normalizeTimeline(JSON.parse(JSON.stringify(rec.finish(15000))));
  assert.deepEqual(saved.initial.chainEntries, before, 'saved sets keep distinct same-letter sections');
  assert.deepEqual(stateAt(saved, 1500).state.chainEntries, moved, 'tag-only arrangement edits are replayed');
  assert(!('chainEntries' in stateAt(saved, 2500).state), 'removing tags is recorded');
  assert.deepEqual(trimTimeline(saved, 1200, 1800).initial.chainEntries, moved);
  const applied = [], replay = createReplayer(saved, { startsAt: 0, apply: s => applied.push(s.chainEntries) });
  replay.tick(0); replay.tick(1500); replay.tick(2500);
  assert.deepEqual(applied, [moved, undefined], 'incremental replay carries edits and deletion');
  const legacy = normalizeTimeline({ ...saved, initial: liveView(defaultState()), events: [] });
  assert(!('chainEntries' in legacy.initial), 'legacy sets remain untagged');
  const malformed = normalizeTimeline({ ...saved, initial: { ...saved.initial, chainEntries: [{ p: 7, sec: 0 }] }, events: [] });
  assert(!('chainEntries' in malformed.initial), 'invalid opening tags are sanitized');
}
b.params.kick.level = 0.3; b.mutes.clap = true; b.patterns[2].steps.ch[3] = 1; delete b.solos;
assert.deepEqual(applyOps(clone(a), diffOps(a, b)), b);
assert.equal(diffOps(a, clone(a)).length, 0);
{
  const state = defaultState(); state.artist = { style: 'trap', seed: 0 };
  const rec = createTimelineRecorder({ state, style: 'trap', startsAt: 0 });
  state.artist.seed = 1234; rec.capture(state, 'trap', 1000);
  delete state.artist.seed; rec.capture(state, 'trap', 2000);
  const saved = normalizeTimeline(rec.finish(15000));
  assert.equal(stateAt(saved, 0).state.seed, 0, 'zero is a recorded seed');
  assert.equal(stateAt(saved, 1500).state.seed, 1234, 'song changes record the new seed');
  assert.equal(stateAt(saved, 2500).state.seed, undefined, 'missing seed clears the replay override');
  assert.equal(stateAt(trimTimeline(saved, 1200, 1800), 0).state.seed, 1234, 'trimming keeps the seed at the cut');
  const applied = [];
  const rep = createReplayer(saved, { startsAt: 0, apply: s => applied.push(s.seed) });
  rep.tick(0); rep.tick(1500); rep.tick(2500);
  assert.deepEqual(applied, [1234, undefined]);
  const compacted = compactTimeline(saved, 1);
  assert.equal(stateAt(compacted, 2500).state.seed, undefined);
  const invalid = normalizeTimeline({ ...saved, initial: { ...saved.initial, seed: '8' }, events: [{ t: 100, ops: [
    [['seed'], null], [['seed'], '8'], [['seed', 'x'], 8], [['seed'], {}], [['seed'], 8],
  ] }] });
  assert.equal(invalid.initial.seed, undefined);
  assert.deepEqual(invalid.events[0].ops, [[['seed'], 8]]);
  assert.equal(stateAt(normalizeTimeline({ ...saved, initial: liveView(defaultState()), events: [] }), 0).state.seed, undefined, 'old timelines stay seedless');
  console.log('Timeline seeds passed: record/update/remove, normalize, trim, compact, replay and legacy/invalid values');
}
{
  const main = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
  const source = main.slice(main.indexOf('function timelineHooks('), main.indexOf('\nfunction replayToRoom('));
  const env = { state: { ...defaultState(), artist: { style: 'trap', seed: 211 } }, style: 'trap', STYLES, sanitize, clone,
    playing: false, engine: { applyAll() {} }, seq: {}, guest: null, build() {}, persist() {}, pat: () => ({}),
    liveSets: () => [], loadSets: async () => {} };
  let played, queued;
  env.replaceState = s => { env.state = s; };
  env.play = opts => { played = opts; };
  env.queueSong = plan => { queued = plan; };
  runInNewContext(`${source}; hooks = timelineHooks(false);`, env);
  env.hooks.load({ ...defaultState(), seed: 8 }, 'trap');
  env.hooks.play({});
  assert.equal(played.replaySeed, 8, 'timeline load forwards seed to replay start');
  assert.equal(env.state.artist.seed, 211, 'loading keeps listener artist metadata');
  env.hooks.apply({ seed: 0 }, 'trap');
  assert.equal(env.engine.replaySeed, 0, 'immediate timeline events forward zero seed');
  env.hooks.apply({}, 'trap');
  assert.equal(env.engine.replaySeed, undefined, 'legacy timeline clears the previous override');
  env.state.chain = 'CCCC';
  const tags = [{ p: 2, sec: 0 }, { p: 2, sec: 0 }, { p: 2, sec: 1 }, { p: 2, sec: 1 }];
  env.hooks.apply({ chain: 'CCCC', chainEntries: tags }, 'modal');
  assert.deepEqual(env.state.chainEntries, tags, 'player applies recorded section tags');
  env.hooks.apply({ chain: 'CCCC' }, 'modal');
  assert(!('chainEntries' in env.state), 'player clears tags when replay switches to an untagged identical-letter chain');
  env.playing = true;
  const next = clone(env.state); next.seed = 1234; next.chain = 'GGGG';
  next.patterns[0].steps.kick[0] = next.patterns[0].steps.kick[0] ? 0 : 1;
  env.hooks.apply(next, 'trap');
  assert.equal(queued.replaySeed, 1234, 'downbeat song handoffs carry the incoming recorded seed');
  console.log('Timeline loading forwards recorded seed through start, immediate changes and queued song handoffs without mutating listener metadata');
}

// recorder -> stateAt reproduces the live state at every checkpoint
const { timeline, truth } = performSet(7);
for (const { t, view, style } of truth) {
  const at = stateAt(timeline, t);
  assert.deepEqual(at.state, view, `state at ${t}`);
  assert.equal(at.style, style);
}
assert.equal(timeline.duration, 6 * 60e3);
assert(JSON.stringify(timeline).length < MAX_TIMELINE_BYTES, 'a 6-minute set stays tiny');

// determinism: same performance -> byte-identical timeline
assert.equal(JSON.stringify(performSet(7).timeline), JSON.stringify(timeline));

// replayer ends in the same state no matter how irregularly it ticks
for (const seed of [1, 2, 3]) {
  const r = rng(seed), startsAt = 5000;
  let applied = null, ended = 0;
  const rep = createReplayer(timeline, { startsAt, apply: (s) => { applied = s; }, onEnd: () => ended++ });
  for (let now = startsAt; !rep.done; now += 20 + Math.floor(r() * 900)) rep.tick(now);
  assert.equal(ended, 1);
  assert.deepEqual(rep.snapshot().state, stateAt(timeline, timeline.duration).state);
  assert.deepEqual(applied, stateAt(timeline, timeline.duration).state);
}
// a late joiner starts from stateAt and converges with an on-time listener
const mid = 200e3, late = createReplayer(timeline, { startsAt: 0 }), early = createReplayer(timeline, { startsAt: 0 });
late.tick(mid); assert.deepEqual(late.snapshot().state, stateAt(timeline, mid).state);
for (let now = 0; now <= 250e3; now += 333) early.tick(now);
late.tick(250e3);
assert.deepEqual(late.snapshot(), early.snapshot());

// trim: the cut starts at the right state and keeps relative timing
const cut = trimTimeline(timeline, 60e3, 180e3);
assert.equal(cut.duration, 120e3);
assert.deepEqual(cut.initial, stateAt(timeline, 60e3).state);
for (const t of [0, 30e3, 90e3, 120e3]) assert.deepEqual(stateAt(cut, t).state, stateAt(timeline, 60e3 + t).state);

// tempo integration: 120 BPM for 10 s (80 steps) then 150 BPM for 2 s (20 steps)
const tempo = { initial: { bpm: 120 }, events: [{ t: 10000, ops: [[['bpm'], 150]] }], duration: 20000 };
assert.equal(stepAt(tempo, 12000).steps, 100);

{
  const realNow = Date.now, startsAt = 50000;
  try {
    for (const [joinAt, expected] of [
      [startsAt - 300, { step: 0, stepWall: startsAt }],
      [startsAt + 12000, { step: 101, stepWall: startsAt + 12100 }],
    ]) {
      let wall = joinAt, played;
      Date.now = () => wall;
      playTimeline(tempo, startsAt, {
        load: () => { wall += 60; },
        play: (opts) => { played = opts; },
      });
      assert.deepEqual(played, expected, 'rendering the loaded state does not move the first replay step');
      stopTimeline();
    }
  } finally {
    Date.now = realNow;
    stopTimeline();
  }
}
assert.equal(stepAt(tempo, 12000).bpm, 150);

// A set records the playing song's genre, not the genre picker.
{
  const project = { ...defaultState(), artist: { style: 'drill' } };
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const realNow = Date.now, interval = globalThis.setInterval, clear = globalThis.clearInterval;
  const startsAt = 1000;
  let now = startsAt, picker = 'trap', tick;
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
    Date.now = () => now;
    globalThis.setInterval = (fn) => { tick = fn; return 1; };
    globalThis.clearInterval = () => {};
    startLiveSet({ getState: () => project, getStyle: () => picker, startsAt, isPlaying: () => true, isDJ: () => true });
    now += 500; picker = 'hardtechno'; tick();
    now += 500; project.artist.style = 'trap'; tick();
    const replay = endLiveSet({ offer: false });
    assert.equal(stateAt(replay, 0).style, 'drill');
    assert.equal(stateAt(replay, 500).style, 'drill');
    assert.equal(stateAt(replay, 1000).style, 'trap');
  } finally {
    endLiveSet({ offer: false });
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
    Date.now = realNow;
    globalThis.setInterval = interval;
    globalThis.clearInterval = clear;
  }
}

{
  const main = await readFile(new URL('../js/main.js', import.meta.url), 'utf8');
  const club = await readFile(new URL('../js/club.js', import.meta.url), 'utf8');
  const broadcast = main.slice(main.indexOf('function startRoomBroadcast('), main.indexOf('\nfunction showClub('));
  const goLive = club.slice(club.indexOf('  function broadcastSet('), club.indexOf('\n  const roomIsPublic'));
  const leaveRoom = club.slice(club.indexOf('  const leaveRoom ='), club.indexOf('\n  const close =', club.indexOf('  const leaveRoom =')));
  const showLobby = club.slice(club.indexOf('  function showLobby('), club.indexOf('\n  function pollLobby('));
  const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const realNow = Date.now, interval = globalThis.setInterval, clear = globalThis.clearInterval;
  const { promise, resolve } = Promise.withResolvers();
  let now = 0, start, tick;
  const state = { ...defaultState(), bpm: 120, artist: { style: 'symphony' } };
  state.patterns[state.current].score = { form: 'symphony', seed: 1, mode: 'M' };
  const env = {
    state, playing: false, roomScoreJoin: null, queuedRoomSwitch: null, roomReplayLoad: null, roomJoinTimer: 0,
    mediaRoute: null, ROOM_LEAD: .42, Date: { now: () => now }, prepareRoomScore: () => promise,
    clearTimeout() {}, setTimeout: (fn) => { start = fn; },
    play() { env.playing = true; }, getTransport: () => ({ playing: env.playing }), getState: () => state,
    getStyle: () => 'symphony', getReleaseId: () => '', nextSetStart: () => 1000, nowPlaying: () => ({ title: 'Score' }),
    room: { hostId: 'dj' }, avatar: { name: 'DJ' }, activeRoom: 'hall', clientId: () => 'dj',
    parkedBus: null, bus: { hostId: 'dj', clientId: 'dj', initiatedSets: new Set(), send(_, set) { this.currentSet = set; }, follow() {}, close() { this.closed = true; } },
    unlock() {}, roomIsPublic: () => true, clone, startLiveSet, endLiveSet, toast() {}, trackEvent() {},
    playbackStats: { end() {} }, schedule() {}, setRoomQuery() {}, render() {}, pollLobby() {}, onLeaveRoom() {},
  };
  try {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => null } });
    Date.now = () => now;
    globalThis.setInterval = (fn) => { tick = fn; return 1; };
    globalThis.clearInterval = () => { tick = null; };
    runInNewContext(`${broadcast}\n${goLive}\nbroadcastSet();`, env);
    start();
    now = 5000; tick?.();
    assert.equal(env.playing, false);
    resolve(); await promise;
    assert.equal(env.playing, true);
    now = 7500; state.params.stab.level = 0; tick?.();
    now = 25000; tick?.();
    const replay = endLiveSet({ offer: false });
    assert.ok(replay?.duration >= 15000, 'a cold DJ still records after the score exceeds the startup grace');
    assert.equal(replay.events[0].t, 6500, 'the edit stays at its broadcast score position');
    assert.equal(replay.duration, 24000, 'the replay reaches the original ending position');

    // The room can lose its set while the local transport is still playing.
    env.getTransport = () => ({ playing: env.playing, startsAt: now });
    runInNewContext(`${broadcast}\n${goLive}\n${leaveRoom}\n${showLobby}\nbroadcastSet(); this.leaveForLobby = showLobby;`, env);
    assert.ok(tick && liveSetRecording(), 'the DJ has an active recording interval');
    env.bus.currentSet = null;
    env.leaveForLobby();
    assert.equal(env.bus, null, 'leaving for the lobby clears the room');
    assert.equal(env.playing, true, 'leaving does not stop the local transport');
    const timerClearedOnLeave = tick === null;
    now += 3000;
    assert.doesNotThrow(() => tick?.(), 'advancing the interval after leaving must not read a null room');
    assert.equal(timerClearedOnLeave, true, 'leaving the room cancels the recording interval');
    assert.equal(liveSetRecording(), false, 'leaving the room finalizes the recording');
  } finally {
    endLiveSet({ offer: false });
    if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
    else delete globalThis.localStorage;
    Date.now = realNow;
    globalThis.setInterval = interval;
    globalThis.clearInterval = clear;
  }
}

// untrusted input: survives normalize unchanged, drops prototype pollution and foreign keys
const norm = normalizeTimeline(JSON.parse(JSON.stringify(timeline)));
const canon = (s) => liveView(sanitize(s));
for (const t of [0, 123456, timeline.duration]) assert.deepEqual(canon(stateAt(norm, t).state), canon(stateAt(timeline, t).state));
assert.equal(norm.events.length, timeline.events.length);
const evil = normalizeTimeline({ ...timeline, events: [{ t: 10, ops: [[['__proto__', 'x'], 1], [['artist', 'name'], 'x'], [['params', 'constructor'], 1], [['style'], 'not-a-style'], [['bpm'], 140]] }] });
assert.deepEqual(evil.events, [{ t: 10, ops: [[['bpm'], 140]] }]);
assert.equal(normalizeTimeline({ events: [] }), null);
assert.equal(({}).x, undefined);

// compaction keeps the end state and the budget
const big = compactTimeline(timeline, 20000);
assert(JSON.stringify(big).length <= 20000 || big.events.length === 1);
assert.deepEqual(stateAt(big, big.duration).state, stateAt(timeline, timeline.duration).state);

// jukebox: a live set saves as a timeline (no Blob), lists light, and replays by id — with the in-memory store (Redis off)
const { handleJukebox, memoryJukebox } = await import('../api/_lib/jukebox.js');
const { memoryStore } = await import('../api/_lib/crate.js');
const { normalizeSet } = await import('../api/_lib/rooms.js');
const jb = memoryJukebox(), crate = memoryStore();
const jcut = trimTimeline(timeline, 60000, 240000);
const saved = await handleJukebox('POST', { kind: 'set', title: 'Night shift', artist: 'DJ Test', room: 'basement', timeline: jcut }, { store: jb, crate, client: 'dj' });
assert.equal(saved.status, 201);
assert.equal(saved.json.item.replay, true); assert.equal(saved.json.item.room, 'basement'); assert.equal(saved.json.item.artist, 'DJ Test');
assert.equal(saved.json.item.duration, 180);
assert(!('timeline' in saved.json.item) && !('url' in saved.json.item));
const listed = await handleJukebox('GET', null, { store: jb, crate });
assert(!('timeline' in listed.json.items[0]), 'jukebox list stays light');
const fetched = await handleJukebox('GET', null, { store: jb, crate, id: saved.json.item.id });
assert.deepEqual(canon(stateAt(fetched.json.timeline, 90000).state), canon(stateAt(jcut, 90000).state));
assert.equal((await handleJukebox('GET', null, { store: jb, crate, id: '../x' })).status, 404);
assert.equal((await handleJukebox('POST', { kind: 'set', timeline: { events: [] } }, { store: jb, crate })).status, 400);

// rooms: "replay this set to the room" carries an id (or an inline local timeline) through set normalization
const roomSet = normalizeSet({ state: jcut.initial, startsAt: 5, replay: { id: saved.json.item.id, title: 'Night shift', dj: 'DJ Test' } });
assert.deepEqual(roomSet.replay, { id: saved.json.item.id, title: 'Night shift', dj: 'DJ Test' });
assert.equal(normalizeSet({ state: jcut.initial, replay: { timeline: jcut } }).replay.timeline.events.length, jcut.events.length);
assert.equal(normalizeSet({ state: jcut.initial, replay: { id: '../evil' } }).replay, undefined);
console.log('set-timeline passed');
