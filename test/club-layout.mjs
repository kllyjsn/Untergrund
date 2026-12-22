import assert from 'node:assert/strict';
import { clubActions, clubKey } from '../js/club.js';
import { withChrome } from './chrome.mjs';

const ids = ({ primary, secondary }) => [primary?.id || null, secondary.map((a) => a.id)];
const base = { isHost: false, live: false, canListen: false, queued: false, queueLength: 0 };

const playlist = { key: 0, scale: 'minor', patterns: [{}, { score: { piece: 'mozart-nachtmusik-1' } }, { score: { form: 'symphony', mode: 'M' } }] };
assert.equal(clubKey({ ...playlist, current: 1 }, 'C MINOR'), 'G MAJOR');
assert.equal(clubKey({ ...playlist, current: 2 }), 'C MAJOR');
assert.equal(clubKey({ ...playlist, current: 0 }), 'C MINOR');

assert.deepEqual(ids(clubActions({ ...base, isHost: true })), ['live', []], 'an idle deck offers GO LIVE');
assert.deepEqual(ids(clubActions({ ...base, isHost: true, live: true })), [null, ['rebroadcast']], 'a live DJ has no competing primary');
assert.deepEqual(ids(clubActions({ ...base, isHost: true, live: true, queueLength: 2 })), [null, ['pass', 'rebroadcast']], 'a live DJ with a queue can pass the deck');
assert.deepEqual(ids(clubActions({ ...base, isHost: true, live: true, canListen: true })), ['listen', []], 'a DJ whose deck is live elsewhere rejoins the audio first');
assert.deepEqual(ids(clubActions({ ...base, live: true, canListen: true })), ['listen', ['queue']], 'a new listener taps to listen; the queue is secondary');
assert.deepEqual(ids(clubActions({ ...base, live: true })), ['queue', []], 'a listening guest can join the DJ queue');
assert.deepEqual(ids(clubActions({ ...base, live: true, queued: true })), [null, ['unqueue']], 'leaving the queue is never primary');
assert.deepEqual(ids(clubActions(base)), ['queue', []], 'a guest in a quiet room can queue for the deck');

for (const isHost of [true, false]) for (const live of [true, false]) for (const canListen of [true, false]) for (const queued of [true, false]) for (const queueLength of [0, 1]) {
  const { primary, secondary } = clubActions({ isHost, live, canListen, queued, queueLength });
  assert(!secondary.some((a) => a.id === primary?.id), 'an action is either primary or secondary');
  assert(primary || secondary.length, 'there is always something to do');
}

const naming = await withChrome((run) => run(`(async () => {
  const { openClub } = await import('/js/club.js');
  const { defaultState } = await import('/js/state.js');
  const { offerSave } = await import('/js/live-sets.js');
  const state = defaultState();
  const realTimeout = window.setTimeout;
  const tick = () => new Promise((resolve) => realTimeout(resolve, 0));
  let poll, rooms = [], clock = Date.now();
  Date.now = () => clock;
  window.setTimeout = (fn, delay) => {
    if (delay === 6000) { poll = fn; return 0; }
    return realTimeout(fn, delay);
  };
  window.fetch = async (url) => {
    if (url === '/api/rooms') return Response.json({ enabled: true, rooms });
    if (url === '/api/room-config') return new Promise(() => {});
    return Response.json({});
  };
  const waitForPoll = async () => {
    for (let i = 0; i < 50 && !poll; i++) await tick();
    if (!poll) throw new Error('Club did not schedule a directory refresh');
  };
  const refresh = async () => {
    clock += 6000;
    const refreshDirectory = poll;
    poll = null;
    refreshDirectory();
    await waitForPoll();
  };
  const input = () => document.querySelector('.lobby-name');
  const open = () => document.querySelector('.lobby-create button');
  const pointer = (type) => new PointerEvent(type, { bubbles: true, isPrimary: true, pointerId: 1 });
  openClub({ unlockAudio: async () => true, getTransport: () => ({ playing: false }), getState: () => state, getStyle: () => 'acid' });
  await waitForPoll();
  document.querySelector('.lobby-link').click();
  input().value = 'my-new-room';
  input().blur();
  await refresh();
  const draft = input().value;

  const pressed = open();
  pressed.dispatchEvent(pointer('pointerdown'));
  pressed.focus();
  rooms = [{ id: 'live-room', title: 'Live Room' }];
  await refresh();
  const held = open() === pressed;
  pressed.dispatchEvent(pointer('pointerup'));
  pressed.click();
  const joined = new URL(location.href).searchParams.get('room');
  offerSave({ duration: 15000, events: [] });
  document.querySelector('.live-set-overlay').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const saveDismissed = !document.querySelector('.live-set-overlay');
  const roomStillOpen = !!document.querySelector('.club-overlay') && new URL(location.href).searchParams.get('room') === joined;
  document.querySelector('.club-close')?.click();
  return { draft, held, joined, saveDismissed, roomStillOpen };
})()`));
if (naming) {
  assert.equal(naming.draft, 'my-new-room', 'a directory refresh preserves the room draft even after blur');
  assert.equal(naming.held, true, 'a directory refresh during an OPEN press preserves the click target');
  assert.equal(naming.joined, 'my-new-room', 'OPEN enters the typed room after the refresh');
  assert.equal(naming.saveDismissed, true, 'Escape dismisses Save Your Set');
  assert.equal(naming.roomStillOpen, true, 'Escape does not leave the Club room underneath Save Your Set');
}
console.log('club layout passed');
