import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createHistory, gesture, LIMIT } from '../js/undo.js';

{
  const source = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const snapshot = source.slice(source.indexOf('function snapshot('), source.indexOf('// Any edit makes'));
  const restore = source.slice(source.indexOf('function restore('), source.indexOf('const peekSnap'));
  const state = { chain: 'CCCC', chainEntries: [{ p: 2, sec: 0, id: 0 }, { p: 2, sec: 0, id: 1 }, { p: 2, sec: 1, id: 2 }, { p: 2, sec: 1, id: 3 }] };
  const noop = () => {};
  const helpers = source.slice(source.indexOf('const projectKey'), source.indexOf('function saveStudio'));
  const store = { setItem: noop };
  const api = runInNewContext(`let style = 'acid', family = 'TECHNO', songOrigin = {};
    ${helpers}\n${snapshot}\n${restore}\n
    ({ snapshot, restore, bind: (ref) => { songOrigin.library = bindLibrary(ref); }, ref: () => libraryRef(songOrigin.library) })`,
  { state, savedProject: null, localStorage: store, knobGesture: { reset: noop }, touched: noop, engine: null, build: noop, persist: noop, toast: noop });
  const before = api.snapshot(), h = createHistory();
  h.push(before);
  state.chain = 'CCCCC'; state.chainEntries.splice(1, 0, { p: 2, sec: 0, id: 4 });
  const resized = api.snapshot();
  api.restore(h.undo(resized), 'Undone');
  assert.equal(api.snapshot(), before, 'undo restores chain and section tags together');
  api.restore(h.redo(api.snapshot()), 'Redone');
  assert.equal(api.snapshot(), resized, 'redo restores the edited tags');
  delete state.chainEntries;
  const plain = api.snapshot();
  state.chainEntries = [{ p: 2, sec: 4 }];
  api.restore({ snap: plain }, 'Undone');
  assert(!('chainEntries' in state), 'restoring an untagged arrangement clears stale tags');
  state.chain = ''; state.chainEntries = [];
  const empty = api.snapshot();
  delete state.chainEntries;
  api.restore({ snap: empty }, 'Undone');
  assert.equal(JSON.stringify(state.chainEntries), '[]', 'empty tagged arrangements survive undo');
  api.bind({ id: 'song-one', owner: 'alice', updatedAt: 1 });
  state.bpm = 117; state.artist = { title: 'First' };
  const first = api.snapshot();
  api.bind({ id: 'song-two', owner: 'alice', updatedAt: 2 });
  state.bpm = 131; state.artist = { title: 'Second' };
  const second = api.snapshot();
  h.push(first, 'GENERATE');
  api.restore(h.undo(second), 'Undone');
  assert.equal(api.ref().id, 'song-one', 'undoing generation restores the first Library link');
  assert.equal(state.bpm, 117);
  assert.equal(state.artist.title, 'First');
  api.restore(h.redo(api.snapshot()), 'Redone');
  assert.equal(api.ref().id, 'song-two', 'redo restores the second Library link');
  assert.equal(state.bpm, 131);
  assert.equal(state.artist.title, 'Second');
}

{
  const source = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const listen = source.slice(source.indexOf('function listen(song'), source.indexOf('// Shelf plays'));
  const leave = source.slice(source.indexOf('function leaveGuest'), source.indexOf('function remixSong'));
  const noop = () => {};
  const restored = runInNewContext(`
    let state = { bpm: 120 }, style = 'acid', guest = null, autoMajor = false, played;
    let songOrigin = { src: 'crate', library: { id: 'own-song', owner: 'alice' } };
    function replaceState(state, outcome, ref) { played = { bpm: state.bpm, id: ref.id }; }
    ${listen}\n${leave}
    listen({ state: { bpm: 150 }, style: 'acid' });
    listen({ state: { bpm: 160 }, style: 'acid' });
    leaveGuest();
    JSON.stringify(played)
  `, { ensureAudio: noop, clone: structuredClone, sanitize: structuredClone, STYLES: { acid: {} },
    stop: noop, playbackSources: new WeakMap(), engine: null, build: noop, play: noop });
  assert.deepEqual(JSON.parse(restored), { bpm: 120, id: 'own-song' }, 'guest playback restores the original Library identity');
}

// Undo, then redo, walks back and forward through the same states with their labels.
{
  const h = createHistory();
  let state = 'A';
  const edit = (next, label) => { h.push(state, label); state = next; };
  edit('B', 'GENERATE pattern A');
  edit('C', 'MUTATE');
  assert.equal(h.depth, 2);
  let e = h.undo(state); state = e.snap;
  assert.deepEqual([state, e.label], ['B', 'MUTATE']);
  e = h.undo(state); state = e.snap;
  assert.deepEqual([state, e.label], ['A', 'GENERATE pattern A']);
  assert.equal(h.undo(state), null, 'nothing left to undo');
  assert(h.canRedo && !h.canUndo);
  e = h.redo(state); state = e.snap;
  assert.deepEqual([state, e.label], ['B', 'GENERATE pattern A']);
  e = h.redo(state); state = e.snap;
  assert.deepEqual([state, e.label], ['C', 'MUTATE']);
  assert.equal(h.redo(state), null, 'nothing left to redo');
  e = h.undo(state); state = e.snap;
  assert.equal(state, 'B', 'undo after redo');
}

// A new edit clears redo.
{
  const h = createHistory();
  h.push('A', 'one');
  h.undo('B');
  assert(h.canRedo);
  h.push('A', 'two');
  assert(!h.canRedo, 'redo cleared by a new edit');
  assert.equal(h.peek().label, 'two');
}

// A rejected, not-yet-audible handoff is not an edit. Its history checkpoint
// restores both a capped-out old entry and a redo branch, but never later edits.
{
  const h = createHistory(2);
  h.push('A', 'one'); h.push('B', 'two');
  const reject = h.push('C', 'handoff', true);
  assert.equal(typeof reject, 'function');
  assert(reject());
  assert.equal(h.undo('D').snap, 'B');
  assert.equal(h.undo('B').snap, 'A', 'rollback restores the entry trimmed by the temporary push');
  const redo = h.push('A', 'handoff', true);
  assert(!h.canRedo);
  assert(redo());
  assert.equal(h.redo('A').snap, 'B', 'rollback preserves the preceding redo branch');
  const stale = h.push('C', 'handoff', true);
  h.push('D', 'later edit');
  assert(!stale(), 'rollback cannot remove a later edit');
  assert.equal(h.peek().snap, 'D');
}

// Both stacks stay bounded; the oldest entries go first.
{
  const h = createHistory();
  for (let i = 0; i < LIMIT + 25; i++) h.push(i, `e${i}`);
  assert.equal(h.depth, LIMIT);
  let cur = 'now', n = 0, e, last;
  while ((e = h.undo(cur))) { last = e; cur = e.snap; n++; }
  assert.equal(n, LIMIT);
  assert.equal(last.snap, 25, 'oldest kept entry');
  let r = 0; while (h.redo(cur)) r++;
  assert.equal(r, LIMIT);
  const small = createHistory(3);
  for (let i = 0; i < 10; i++) small.push(i);
  assert.equal(small.depth, 3);
}

// amend rewrites the latest entry only.
{
  const h = createHistory();
  h.push('{"a":1}', 'NEW SET');
  h.amend((s) => JSON.stringify({ ...JSON.parse(s), ui: { style: 'acid' } }));
  assert.deepEqual(JSON.parse(h.undo('x').snap), { a: 1, ui: { style: 'acid' } });
  createHistory().amend(() => { throw new Error('not called on an empty history'); });
}

// One knob drag = one step; wheel/arrow bursts coalesce until idle; another knob starts a new step.
{
  let t = 0;
  const g = gesture(700, () => t);
  assert.equal(g.begin('kick.decay', true), true, 'drag starts a step');
  for (let px = 0; px < 120; px++) { t += 16; assert.equal(g.begin('kick.decay', true), false, 'no step per pixel'); }
  t += 5000; assert.equal(g.begin('kick.decay', true), false, 'a held drag never times out');
  g.end();
  t += 100; assert.equal(g.begin('kick.decay', true), true, 'a second drag right after release is its own step');
  g.end();
  t += 100; assert.equal(g.begin('kick.decay'), true, 'wheel after a drag is its own step');
  t += 100; assert.equal(g.begin('kick.decay'), false, 'wheel burst coalesces');
  t += 800; assert.equal(g.begin('kick.decay'), true, 'after a pause: new step');
  t += 100; assert.equal(g.begin('kick.decay'), false);
  t += 100; assert.equal(g.begin('kick.tune'), true, 'another knob: new step');
  g.reset(); assert.equal(g.begin('kick.tune'), true, 'reset (after undo) starts fresh');
}

console.log('undo ok');
