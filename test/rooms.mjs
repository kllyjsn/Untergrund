import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { withChrome } from './chrome.mjs';
import { freshSong } from '../js/state.js';
import { PIECE } from '../js/repertoire.js';

const port = 8840 + Math.floor(Math.random() * 100);
const server = spawn(process.execPath, ['server.mjs'], {
  cwd: new URL('..', import.meta.url),
  env: { ...process.env, PORT: String(port) },
  stdio: ['ignore', 'pipe', 'inherit'],
});

const ready = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('room test server did not start')), 5000);
  server.stdout.on('data', (chunk) => {
    if (chunk.toString().includes('UNTERGRUND on')) {
      clearTimeout(timer);
      resolve();
    }
  });
});

const base = `http://localhost:${port}/api/rooms/test-room`;
const tokens = {};
const secrets = {
  host: createHash('sha256').update('host').digest('hex'),
  guest: createHash('sha256').update('guest').digest('hex'),
};
const post = async (body, room = base) => {
  const token = Object.hasOwn(body, 'token') ? body.token : (tokens[body.clientId] || '');
  const clientSecret = body.clientSecret || secrets[body.clientId] || createHash('sha256').update(body.clientId).digest('hex');
  const request = { ...body, token, clientSecret };
  const response = await fetch(`${room}/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  const json = await response.json();
  if (json.sessionToken) tokens[body.clientId] = json.sessionToken;
  return { status: response.status, json };
};

try {
  await ready;
  await post({ type: 'presence', clientId: 'host', user: { name: 'Host', shape: 'round', color: 'violet', gear: 'hood' } });
  await post({ type: 'presence', clientId: 'guest', user: { name: 'Guest', shape: 'visor', color: 'blue', gear: 'goggles' } });

  let result = await post({ type: 'presence', clientId: 'host', token: 'forged', clientSecret: secrets.guest, user: { name: 'Impostor' } });
  assert.equal(result.status, 401);

  result = await post({ id: 'queue', type: 'deck', clientId: 'guest', user: { name: 'Guest' }, payload: { action: 'join' } });
  assert.equal(result.status, 200);
  assert.deepEqual(result.json.queue, ['guest']);

  result = await post({ id: 'blocked', type: 'set', clientId: 'guest', user: { name: 'Guest' }, payload: { title: 'Blocked' } });
  assert.equal(result.status, 403);

  result = await post({ id: 'pass', type: 'deck', clientId: 'host', user: { name: 'Host' }, payload: { action: 'pass' } });
  assert.equal(result.json.hostId, 'guest');
  assert.deepEqual(result.json.queue, []);

  result = await post({
    id: 'set',
    type: 'set',
    clientId: 'guest',
    user: { name: 'Guest' },
    payload: {
      title: 'Night Signal',
      bpm: 999,
      state: { patterns: [], bpm: 999, chain: 'A!Z', params: { acid: { cutoff: 'invalid' } } },
      startsAt: Date.now() + 1000,
    },
  });
  assert.equal(result.status, 200);
  assert.equal(result.json.currentSet.title, 'Night Signal');
  assert.equal(result.json.currentSet.bpm, 240);
  assert.equal(result.json.currentSet.state.patterns.length, 8);
  assert.equal(result.json.currentSet.state.chain, 'A');
  assert.equal(result.json.currentSet.version, 1);

  result = await post({
    id: 'set-2', type: 'set', clientId: 'guest', user: { name: 'Guest' },
    payload: { title: 'Night Signal', state: { patterns: [], bpm: 138 }, startsAt: Date.now() + 1000 },
  });
  assert.equal(result.json.currentSet.version, 2);
  assert.equal(result.json.currentSet.by, 'guest');

  result = await post({ id: 'chat', type: 'chat', clientId: 'host', user: { name: '<Host>' }, payload: { text: '<b>Signal</b>' } });
  assert.equal(result.status, 200);
  assert.equal(result.json.events.at(-1).payload.text, '<b>Signal</b>');

  const snapshot = await (await fetch(`${base}?since=0`)).json();
  assert.equal(snapshot.members.length, 2);
  assert.equal(snapshot.hostId, 'guest');
  assert.equal(snapshot.currentSet.title, 'Night Signal');
  assert(snapshot.events.some((event) => event.type === 'deck'));
  assert(snapshot.events.some((event) => event.type === 'set'));

  console.log('room presence, DJ queue, host controls, chat and native set broadcast passed');

  const room = `http://localhost:${port}/api/rooms/classical-room`;
  const piece = PIECE['mozart-nachtmusik-1'];
  const score = { piece: piece.id };
  const state = { ...freshSong('repertoire', 3), bpm: piece.bpm, artist: { style: 'repertoire', seed: 3 } };
  for (const pattern of state.patterns) pattern.score = score;
  const waitFor = async (check, description) => {
    const deadline = Date.now() + 10000;
    while (!await check()) {
      assert(Date.now() < deadline, description);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const checked = await withChrome(async (run) => {
    await post({ type: 'presence', clientId: 'scorehost', user: { name: 'Score Host' } }, room);
    await run(`setTimeout(() => location.href = 'http://localhost:${port}/?room=classical-room', 0); true`);
    await waitFor(async () => (await (await fetch(room)).json()).members?.length === 2, 'browser joins the DJ in the room');
    await run(`(async () => {
      const { Engine } = await import('/js/engine.js');
      const orch = Engine.prototype.orch;
      window.scoreHits = [];
      Engine.prototype.orch = function(part, ...args) {
        const hit = orch.call(this, part, ...args);
        window.scoreHits.push({ part, recorded: !!hit });
        return hit;
      };
      const request = window.fetch;
      const bankGate = new Promise((resolve) => { window.releaseBanks = resolve; });
      window.fetch = async (...args) => {
        if (/\\/(?:str|cello|cb)_\\d+\\.flac/.test(String(args[0]))) {
          window.requestedBanks ??= Date.now();
          await bankGate;
        }
        return request(...args);
      };
    })()`);
    const startsAt = Date.now() + 800;
    const broadcast = await post({ type: 'set', clientId: 'scorehost', payload: { style: 'repertoire', state, startsAt, title: piece.title } }, room);
    assert.equal(broadcast.status, 200);
    assert.deepEqual(broadcast.json.currentSet.state.patterns[0].score, score);
    await waitFor(() => run(`(() => {
      const listen = [...document.querySelectorAll('.club-primary')].find((b) => b.textContent === 'LISTEN LIVE');
      if (listen && !window.clickedListen) { window.clickedListen = true; listen.click(); }
      return !!window.requestedBanks;
    })()`), 'the listener requests the recorded quartet and bass banks');
    await waitFor(() => run(`Date.now() > Math.max(${startsAt}, window.requestedBanks) + 250`), 'the broadcast starts while the banks are cold');
    assert.deepEqual(await run('window.scoreHits'), [], 'cold listener must not schedule silent orchestra notes before its recordings decode');
    assert.deepEqual(await run(`[...document.querySelectorAll('.club-ensemble .player, .club-ensemble .lead')]
      .map(e => [...e.classList].find(c => c.startsWith('plays-'))).sort()`),
    ['plays-cello', 'plays-contrabass', 'plays-viola', 'plays-violin', 'plays-violin']);
    await run('window.releaseBanks()');
    await waitFor(() => run('window.scoreHits.some(hit => hit.part === "cb" && hit.recorded)'), 'the Club listener plays a decoded contrabass recording');
    assert((await run('window.scoreHits')).every((hit) => hit.recorded), 'the listener uses recorded samples from the first dispatched note');
    return true;
  });
  if (checked) console.log('classical room: cold listener waited for recorded strings and bass, and the stage matched the score');
  else console.log('classical room browser check: no Chrome found, skipped');
} finally {
  server.kill('SIGTERM');
}
