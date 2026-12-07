// js/audio-quality.js on synthetic signals with known answers (the measurements scripts/audio-benchmark.mjs gates on).
import assert from 'node:assert/strict';
import { analyzeMix, analyzeStems, ending, stereo, spectrum, loudnessRange, kHops, shaper, crest, limiter } from '../js/audio-quality.js';
import { analyzePerceptual, PERCEPTUAL_METRICS } from '../js/perceptual-audio.js';
import { clipCurve, satCurve, peakGuardCurve } from '../js/dsp.js';
import { baselineOf, compare, report } from '../scripts/audio-benchmark.mjs';
import { withChrome } from './chrome.mjs';
import { stringStopSections } from '../js/hiphop.js';

// --shard k/n (CI, scripts/test-audio.mjs): the Chrome blocks below go round-robin to the shards, in file order; the
// synthetic checks run on every shard. Without it every block runs.
const [shardK, shardN] = (process.argv[process.argv.indexOf('--shard') + 1] || '1/1').split('/').map(Number);
let unit = 0;
const mine = () => unit++ % shardN === shardK - 1;
const chrome = (fn, o) => (mine() ? withChrome(fn, o) : undefined);
if (mine()) await import('./render-determinism.mjs');

const fallbackGuard = peakGuardCurve();
assert.equal(fallbackGuard[5120], 0.5, 'fallback guard preserves the linear range');
assert.ok(Math.abs(fallbackGuard.at(-1) - 10 ** (-2.6 / 20)) < 1e-7, 'fallback guard caps the shaped samples at −2.6 dBFS before reconstruction');
console.log('Jazz-Funk fallback guard preserves quiet samples and adds 0.4 dB of sample-ceiling headroom');

const finalPeakGuard = await chrome((run) => run(`(async () => {
  const { Engine } = await import('/js/engine.js');
  const { song } = await import('/test/audio-quality-page.js');
  const { dbtp, samplePeakDb } = await import('/js/loudness.js');
  const fs = 48000, len = fs / 2;
  async function render(style, level) {
    const ctx = new OfflineAudioContext(2, len, fs), e = new Engine(ctx, song(style, 42), { realtime: false });
    await e.outputReady;
    if (!e.finalPeakLimiter) throw Error('Final peak meter worklet did not load');
    const source = ctx.createBufferSource(), buffer = ctx.createBuffer(2, len, fs);
    for (let c = 0; c < 2; c++) {
      const ch = buffer.getChannelData(c);
      for (let i = 1000; i < 10000; i++) ch[i] = 0.2 * Math.sin(i * 2 * Math.PI * 500 / fs + c);
      for (let i = 13000; i < 20000; i++) ch[i] = 0.89 * Math.sin(i * Math.PI / 2 + Math.PI / 4) * Math.min(1, (i-13000)/500, (20000-i)/500) / (c+1);
    }
    e.outputGain.gain.value = level;
    source.buffer = buffer; source.connect(e.outputGain); source.start();
    const out = await ctx.startRendering();
    return [0, 1].map(c => [out.getChannelData(c), buffer.getChannelData(c)]);
  }
  const dry = await render('trap', 1);
  if (dry.some(([out, input]) => out.some((v, i) => v !== input[i]))) throw Error('Final limiter changed non-Jazz-Funk PCM');
  const boosted = await render('jazzfunk', 10 ** (1/20)), ch = boosted.map(([out]) => out);
  const raw = dry.map(([, input]) => input.map(v => v * 10 ** (1/20)));
  if (samplePeakDb(raw) >= -1.3 || dbtp(raw) < -0.2) throw Error('Fixture must have an intersample-only over');
  const peak = dbtp(ch);
  if (peak > -1.05 || peak < -2) throw Error('Post-gain intersample limiting: ' + peak);
  const quiet = (a) => a.subarray(4000, 9000).reduce((s, x) => s + x*x, 0);
  const gain = 10 * Math.log10(quiet(ch[0]) / quiet(raw[0]));
  if (Math.abs(gain) > 0.03) throw Error('Final limiter changed quiet gain: ' + gain);
  return true;
})()`));
if (finalPeakGuard) console.log('Jazz-Funk final limiter: transparent quiet gain, intersample peak after boost, and exact Trap bypass passed');

const hardHookEntry = await chrome(run => run(`(async () => {
  const { song, render } = await import('/test/audio-quality-page.js');
  const { router, stemList } = await import('/js/stems.js');
  const state = song('hardtechno', 42), ids = stemList(state), starts = new Set();
  const r = router(ids), n = 1440;
  const onEngine = e => {
    r.onEngine(e);
    const hook = e.hook;
    e.hook = (t, ...args) => {
      starts.add(Math.round(t * 48000));
      return hook.call(e, t, ...args);
    };
  };
  let b;
  try {
    b = await render(state, 32, 40, { channels: ids.length * 2, tail: 0.5, onContext: r.onContext, onEngine });
  } finally { r.restore(); }
  const channels = Array.from({length: b.numberOfChannels}, (_, i) => b.getChannelData(i));
  const h = ids.indexOf('hook') * 2;
  const attackPower = (start, hann, includeBacking = true) => {
    const power = [0, 0];
    for (let c = 0; c < 2; c++) {
      const lead = channels[h + c], other = channels.filter((_, k) => k % 2 === c && k !== h + c);
      const window = Array.from({length: n}, (_, i) => hann ? 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (n - 1)) : 1);
      const samples = [window.map((w, i) => w * lead[start + i])];
      if (includeBacking) samples.push(window.map((w, i) => w * other.reduce((sum, ch) => sum + ch[start + i], 0)));
      for (let k = 60; k <= 150; k++) for (let stem = 0; stem < samples.length; stem++) {
        let re = 0, im = 0;
        for (let i = 0; i < n; i++) {
          const phase = 2 * Math.PI * k * i / n, x = samples[stem][i];
          re += x * Math.cos(phase);
          im += x * Math.sin(phase);
        }
        power[stem] += re * re + im * im;
      }
    }
    return power;
  };
  return [...starts].map(start => {
    const [rectLead, rectBacking] = attackPower(start, false);
    const [entry, hannBacking] = attackPower(start, true);
    const [bridge] = attackPower(start + 1728, true, false);
    const [body] = attackPower(start + 3840, true, false);
    return { rect: 10 * Math.log10(rectLead / rectBacking), hann: 10 * Math.log10(entry / hannBacking),
      entry: 10 * Math.log10(entry / body), bridge: 10 * Math.log10(bridge / entry) };
  });
})()`));
if (hardHookEntry) {
  assert.equal(hardHookEntry.length, 6);
  assert(hardHookEntry.every(({ rect, hann }) => rect > -25 && hann > 0),
    'Hard Techno hook must lead in Hann and improve on the buried rectangular attack: ' + JSON.stringify(hardHookEntry));
  assert(hardHookEntry.every(({ entry, bridge }) => entry < 1 && bridge > -1),
    'Hard Techno hook must feed into the body without an oversized strike or dip: ' + JSON.stringify(hardHookEntry));
  console.log('Hard Techno: six audible Hann entries without a detached strike');
}

const midiPeakLatency = await chrome(run => run(`(async () => {
  const { Engine } = await import('/js/engine.js');
  const { song } = await import('/test/audio-quality-page.js');
  const fs = 48000, ctx = new OfflineAudioContext(2, 4096, fs);
  for (const [style, room] of [['trap', false], ['boombap', true]]) {
    const dry = new OfflineAudioContext(2, 4096, fs);
    const e = new Engine(dry, song(style, 42), { destination: room ? dry.destination : null });
    await e.outputReady;
    if (!e.finalPeakLimiter || e.finalPeakLatency !== 0) throw Error(style + ' must use zero-lookahead bypass');
    const source = dry.createBufferSource(), start = 512;
    source.buffer = dry.createBuffer(1, 1024, fs);
    source.buffer.getChannelData(0)[0] = 0.5;
    e.outputGain.gain.value = 1;
    source.connect(e.outputGain);
    source.start(start / fs);
    const pcm = (await dry.startRendering()).getChannelData(0);
    if (pcm.indexOf(0.5) !== start) throw Error(style + ' audio is late');
  }
  const e = new Engine(ctx, song('jazzfunk', 42));
  if (e.finalPeakLatency !== 0) throw Error('Delay reported before the worklet loads');
  await e.outputReady;
  Object.defineProperties(ctx, { baseLatency: { value: 0.01 }, outputLatency: { value: 0.01 } });
  const graphDelay = 152 / fs;
  if (Math.abs(e.syncLatency - (0.02 + graphDelay)) > 1e-9 ||
      Math.abs(e.audibleTime(1) - (0.98 - graphDelay)) > 1e-9)
    throw Error('Sync latency omitted the actual lookahead');
  const input = new EventTarget(), sent = [], aligned = [];
  input.name = 'External clock';
  const output = { name: 'Clock output', send: (bytes, time) => sent.push([bytes[0], time]) };
  Object.defineProperty(navigator, 'requestMIDIAccess', { value: async () => ({
    inputs: new Map([[0, input]]), outputs: new Map([[0, output]]),
  }) });
  Object.defineProperty(navigator.permissions, 'query', { value: async () => ({ state: 'granted' }) });
  localStorage.setItem('untergrund.midi', '1');
  localStorage.setItem('untergrund.midi.clock', JSON.stringify({ follow: input.name, out: output.name }));
  const { initMidi, midiClockStart, midiClockStep } = await import('/js/midi-studio.js');
  initMidi({ latency: () => e.syncLatency, graphLatency: () => e.finalPeakLatency, play() {}, align: (_, at) => aligned.push(at) });
  await new Promise(r => setTimeout(r, 0));
  Date.now = () => 8000;
  Object.defineProperty(performance, 'now', { value: () => 1000 });
  ctx.getOutputTimestamp = () => ({ contextTime: 1, performanceTime: 2000 });
  if (Math.abs(e.audibleTime(1.1) - (1 - graphDelay)) > 1e-9)
    throw Error('Output timestamp omitted the actual lookahead');
  midiClockStart(ctx, 0, 2);
  midiClockStep(ctx, 0, 2, 0.125);
  for (const byte of [0xfa, 0xf8]) {
    const event = new Event('midimessage');
    Object.defineProperties(event, { data: { value: [byte] }, timeStamp: { value: 2000 } });
    input.dispatchEvent(event);
  }
  const source = ctx.createBufferSource(), start = 512;
  source.buffer = ctx.createBuffer(1, 1024, fs);
  source.buffer.getChannelData(0)[0] = 0.5;
  e.outputGain.gain.value = 1;
  source.connect(e.outputGain);
  source.start(start / fs);
  const pcm = (await ctx.startRendering()).getChannelData(0);
  const frames = pcm.indexOf(0.5) - start, ms = 1000 * frames / fs;
  if (frames !== 152) throw Error('Expected live Jazz-Funk lookahead of 152 frames, got ' + frames);
  if (sent[0]?.[0] !== 0xfa || sent[1]?.[0] !== 0xf8 ||
      Math.abs(sent[0][1] - (2999 + ms)) > 1e-9 || Math.abs(sent[1][1] - (3000 + ms)) > 1e-9)
    throw Error('MIDI Start and Tick precede live audio: ' + JSON.stringify({ frames, sent }));
  if (aligned.length !== 1 || Math.abs(aligned[0] - (9000 - 20 - ms)) > 1e-9)
    throw Error('MIDI clock follow omitted the live lookahead');
  return true;
})()`));
if (midiPeakLatency) console.log('Live Trap and Room Boom Bap add zero delay; MIDI and sync account for Jazz-Funk lookahead only');

const fixedRoomLatency = await chrome(run => run(`(async () => {
  const { Engine } = await import('/js/engine.js');
  const { song } = await import('/test/audio-quality-page.js');
  const ctx = new OfflineAudioContext(2, 4096, 48000), state = song('jazzfunk', 42);
  const options = { destination: ctx.destination, fixedPeakLatency: true };
  const add = ctx.audioWorklet.addModule.bind(ctx.audioWorklet);
  let release;
  const gate = new Promise(r => { release = r; });
  ctx.audioWorklet.addModule = url => gate.then(() => add(url));
  const warming = new Engine(ctx, state);
  const cold = new Engine(ctx, state, options);
  if (cold.finalPeakLatency !== 0) throw Error('A cold deck must schedule against the fallback');
  release();
  await warming.outputReady;
  if (!warming.finalPeakLimiter || cold.finalPeakLimiter || cold.finalPeakLatency !== 0)
    throw Error('Pending worklet must not change the latency of a queued deck');
  const warm = new Engine(ctx, state, options);
  if (!warm.finalPeakLimiter || warm.finalPeakLatency !== 152 / 48000)
    throw Error('A fresh deck must expose the ready worklet delay before scheduling');
  return true;
})()`));
if (fixedRoomLatency) console.log('Queued Room decks fix their latency before the first downbeat is scheduled');

const roomLimiterRetired = await chrome(run => run(`(async () => {
  const { Engine } = await import('/js/engine.js');
  const { song } = await import('/test/audio-quality-page.js');
  const fs = 48000, ctx = new OfflineAudioContext(2, fs / 3, fs), sources = [];
  const create = ctx.createConstantSource.bind(ctx);
  ctx.createConstantSource = () => {
    const node = create();
    sources.push(node);
    return node;
  };
  const options = { destination: ctx.destination, trackQueuedNotes: true };
  let e = new Engine(ctx, song('trap', 42), options);
  const retired = [];
  for (const [at, style] of [[0.08, 'jazzfunk'], [0.16, 'trap']]) {
    await e.outputReady;
    const limiter = e.finalPeakLimiter, source = sources.find(s => s.offset === e.peakEnable);
    if (!limiter || !source) throw Error('Room peak stage missing');
    const ended = new Promise(resolve => source.addEventListener('ended', resolve, { once: true }));
    const messages = [], post = limiter.port.postMessage.bind(limiter.port);
    limiter.port.postMessage = data => { messages.push(data); post(data); };
    retired.push({ e, ended, messages });
    e.fadeRoomTail(at);
    e = new Engine(ctx, song(style, 42), options);
  }
  await e.outputReady;
  await ctx.startRendering();
  await Promise.race([
    Promise.all(retired.map(r => r.ended)),
    new Promise((_, reject) => setTimeout(() => reject(Error('Room limiter source never ended')), 1000)),
  ]);
  if (retired.some(r => r.e.finalPeakLimiter || !r.messages.includes('retire')) || !e.finalPeakLimiter)
    throw Error('Room did not retire exactly the outgoing limiter nodes');
  return true;
})()`));
if (roomLimiterRetired) console.log('Room handoffs retire both outgoing peak limiter nodes and control sources');

const mixedLimiterAligned = await chrome(run => run(`(async () => {
  const { Engine } = await import('/js/engine.js');
  const { song } = await import('/test/audio-quality-page.js');
  const fs = 48000, len = fs / 2, delay = Math.ceil(fs * 0.003) + 8;
  const ctx = new OfflineAudioContext(2, len, fs), state = song('jazzfunk', 42);
  const funk = state.patterns.find(p => p.jazz?.style === 'jazzfunk'), other = song('trap', 42).patterns[0];
  state.patterns = [other, funk];
  state.current = 0;
  const e = new Engine(ctx, state, { realtime: false });
  await e.outputReady;
  if (!e.finalPeakLimiter) throw Error('Mixed peak stage missing');
  for (const [pattern, at] of [[funk, 0.1], [other, 0.25]]) {
    e.playingPattern = pattern;
    e.applyOutputTrim(false, at);
  }
  const source = ctx.createBufferSource(), pcm = source.buffer = ctx.createBuffer(1, len, fs);
  const input = pcm.getChannelData(0);
  for (let i = 0; i < len; i++) input[i] = 0.2 * Math.cos(i * Math.PI / delay);
  source.connect(e.finalPeakLimiter);
  source.start();
  const out = (await ctx.startRendering()).getChannelData(0);
  if (out.subarray(delay).some((v, i) => v !== input[i]))
    throw Error('Dry and limited paths do not emit the same sample on a quiet transition');
  return true;
})()`));
if (mixedLimiterAligned) console.log('Jazz-Funk entry and exit preserve a sustained tone at unity gain');

const liveHandoffFixedTaps = await chrome(run => run(`(async () => {
  const { Engine, Sequencer, parseChain } = await import('/js/engine.js');
  const { finalPeakLookaheadFrames } = await import('/js/peak-limiter.js');
  const { song } = await import('/test/audio-quality-page.js');
  const fs = 48000, len = fs / 4, delay = finalPeakLookaheadFrames(fs);
  const ctx = new OfflineAudioContext(2, len, fs), state = song('trap', 42);
  const e = new Engine(ctx, state), source = ctx.createBufferSource();
  await e.outputReady;
  e.outputGain.disconnect(e.finalPeakLimiter);
  const seq = new Sequencer(e, state);
  seq.tick(0, 0.01);
  const enter = 3840, exit = 7680;
  for (const [style, frame] of [['jazzfunk', enter], ['trap', exit]]) {
    Object.assign(state, song(style, 42));
    state.current = parseChain(state.chain)[0] ?? state.current;
    Object.assign(seq, { origin: style === 'jazzfunk' ? 16 : 32, chainPos: 0, cur: state.current, queued: null });
    e.handoffIn(frame / fs);
    seq.tick(seq.origin, frame / fs);
  }
  source.buffer = ctx.createBuffer(1, len, fs);
  const input = source.buffer.getChannelData(0);
  for (let i = 0; i < len; i++) input[i] = 0.2 * Math.sin(i * 2 * Math.PI * 1000 / fs);
  source.connect(e.finalPeakLimiter);
  source.start();
  const out = (await ctx.startRendering()).getChannelData(0);
  for (let i = delay; i < len; i++) {
    const blend = Math.max(0, Math.min(1, (i - enter + 1) / delay, 1 - (i - exit + 1) / delay));
    const angle = blend * Math.PI / 2;
    const expect = input[i] * Math.cos(angle) + input[i - delay] * Math.sin(angle);
    if (Math.abs(out[i] - expect) > 1e-7)
      throw Error('Live handoff does not blend fixed-rate taps at frame ' + i + ': ' + out[i] + ' vs ' + expect);
  }
  return true;
})()`));
if (liveHandoffFixedTaps) console.log('Live Jazz-Funk handoffs use an equal-power crossfade of fixed-rate taps');

for (const args of [[48000, 0, 4220], [48000, 4220, 1790], [8000, 1790, 4220], [NaN, 1790, 4220], [Infinity, 1790, 4220], [48000, 1790, 4220, 0], [48000, 1790, 4220, -16], [48000, 1790, 4220, NaN]]) {
  assert.throws(() => stringStopSections(...args), RangeError);
}
const stringsStop = await chrome((run) => run(`(async () => {
  const { HIPHOP, stringStopSections } = await import('/js/hiphop.js');
  const { Engine } = await import('/js/engine.js');
  const { defaultState, STYLES } = await import('/js/state.js');
  const { withStableAudioSums } = await import('/test/stable-audio-sums.js');
  const edges = HIPHOP.gfunk.strStop;
  for (const fs of [22050, 44100, 48000, 96000, 192000]) {
    const ctx = new OfflineAudioContext(1, fs, fs), frequencies = Float32Array.from({ length: 7981 }, (_, i) => i + 20);
    const gain = new Float64Array(frequencies.length), phase = new Float32Array(frequencies.length), magnitude = new Float32Array(frequencies.length);
    const sections = stringStopSections(fs, ...edges);
    for (const [b, a] of sections) {
      ctx.createIIRFilter(b, a).getFrequencyResponse(frequencies, magnitude, phase);
      gain.forEach((v, i) => { gain[i] = v + 20 * Math.log10(magnitude[i]); });
    }
    for (let hz = 800; hz <= 1700; hz++) if (gain[hz - 20] < -1.5 || gain[hz - 20] > 0.001) throw Error('Strings body response at ' + fs);
    if ([...gain].some(v => !Number.isFinite(v) || v > 0.001 || v < -16.001)) throw Error('Strings stop-band boost, excessive depth or invalid response');
    if (Math.min(...gain.slice(1980, 3981)) > -15.9) throw Error('Strings stop band did not reach its depth cap');
    const old = new Float64Array(frequencies.length);
    for (const [frequency, Q, db] of [[2200, 1, -6], [3000, .6, -12]]) {
      const bell = ctx.createBiquadFilter(); bell.type = 'peaking'; bell.frequency.value = frequency; bell.Q.value = Q; bell.gain.value = db;
      bell.getFrequencyResponse(frequencies, magnitude, phase);
      old.forEach((v, i) => { old[i] = v + 20 * Math.log10(magnitude[i]); });
    }
    for (let hz = 5000; hz <= 8000; hz++) if (gain[hz - 20] < old[hz - 20] - .001) throw Error('Strings air response at ' + fs);
    const source = ctx.createBufferSource(); source.buffer = ctx.createBuffer(1, fs, fs); source.buffer.getChannelData(0)[0] = 1;
    let node = source;
    for (const [b, a] of sections) node = node.connect(ctx.createIIRFilter(b, a));
    node.connect(ctx.destination); source.start();
    if ([...(await ctx.startRendering()).getChannelData(0)].some(v => !Number.isFinite(v))) throw Error('Unstable strings impulse at ' + fs);
  }
  const ctx = new OfflineAudioContext(1, 1024, 48000), state = defaultState(), engine = new Engine(ctx, state, { realtime: false });
  let fx;
  engine.playBuf = (...args) => { fx = args[6]; };
  for (const style of Object.keys(STYLES)) for (const kind of ['str', 'piano', null]) {
    state.artist = { style };
    engine.recordedNote([[60, {}]], .05, .8, 60, .5, ctx.destination, 0, kind);
    if (Boolean(fx.stop) !== (style === 'gfunk' && kind === 'str')) throw Error('Strings stop-band scope: ' + style + '/' + kind);
  }
  async function pcm(stop, silent = false) {
    return withStableAudioSums(async () => {
      const ctx = new OfflineAudioContext(1, 8192, 48000), e = new Engine(ctx, defaultState(), { realtime: false }); e.out.disconnect();
      const buffer = ctx.createBuffer(1, 8192, 48000);
      if (!silent) buffer.getChannelData(0)[0] = .25;
      e.playBuf(buffer, 0, 1, ctx.destination, 1, 0, { stop });
      return [...(await ctx.startRendering()).getChannelData(0)];
    });
  }
  const plain = await pcm(), empty = await pcm(null), filtered = await pcm(edges), silent = await pcm(edges, true);
  if (plain.some((v, i) => v !== empty[i])) throw Error('Empty stop band changed PCM');
  if (!filtered.some((v, i) => Math.abs(v - plain[i]) > 1e-4)) throw Error('Strings stop band did not process PCM');
  if (silent.some(v => v !== 0)) throw Error('Strings stop band changed silence');
  return true;
})()`));
if (stringsStop) console.log('G-Funk strings stop band: 16 dB cap without boosts, body/air at 22.05–192 kHz, finite impulses, genre/instrument scope, empty and silent PCM passed');

const velvetWhistle = await chrome((run) => run(`(async () => {
  const { Engine, paletteColor } = await import('/js/engine.js');
  const { song } = await import('/test/audio-quality-page.js');
  const s = song('deephouse', 42), ctx = new OfflineAudioContext(2, 48000, 48000);
  const engine = new Engine(ctx, s, { realtime: false }), out = ctx.createGain(), filters = [];
  const filter = engine.filter;
  engine.filter = function (...args) { const f = filter.apply(this, args); filters.push(f); return f; };
  engine.paletteChord(0, 0.5, [], 60, s.params.stab, out, paletteColor(s));
  const empty = filters.length === 0;
  const input = engine.paletteWhistleOut(out), cached = input === engine.paletteWhistleOut(out);
  const frequencies = new Float32Array([1000, 2000, 2600, 2640, 2750, 2800, 2965, 3000, 4000, 6000]);
  const db = new Float32Array(frequencies.length);
  for (const f of filters) {
    const mag = new Float32Array(frequencies.length), phase = new Float32Array(frequencies.length);
    f.getFrequencyResponse(frequencies, mag, phase);
    mag.forEach((x, i) => db[i] += 20 * Math.log10(x));
  }
  engine.replay808Style = 'dnb';
  const foreign = engine.paletteWhistleOut(out) === out;
  s.artist.style = 'dnb'; engine.replay808Style = 'deephouse';
  const replay = engine.paletteWhistleOut(out) === input;
  return { empty, cached, foreign, replay, db: Array.from(db) };
})()`));
if (velvetWhistle) {
  assert(velvetWhistle.empty && velvetWhistle.cached, 'empty chords allocate nothing; notes share the whistle filter');
  assert(velvetWhistle.foreign && velvetWhistle.replay, 'whistle suppression follows playback style, not listener style');
  assert(velvetWhistle.db.slice(2, 8).every(db => db < -30), 'the detuned whistle band is suppressed by at least 30 dB');
  assert([0, 1, 8, 9].every(i => velvetWhistle.db[i] > -2), 'body and upper air stay within 2 dB');
  console.log('Velvet whistle: >30 dB rejection at 2.6–3 kHz; body and air within 2 dB; cached and playback-scoped');
}

const deepHouseBuild = await chrome((run) => run(`(async () => {
  const { Engine, Sequencer } = await import('/js/engine.js');
  const { song } = await import('/test/audio-quality-page.js');
  const s = song('deephouse', 42);
  s.bpm = 120;
  const rate = 48000, bar = 2, buildBars = 4, from = s.chain.indexOf('BBBB');
  const ctx = new OfflineAudioContext(1, 10 * rate, rate);
  const engine = new Engine(ctx, s, { realtime: false });
  const seq = new Sequencer(engine, s);
  const source = ctx.createConstantSource();
  engine.out.disconnect();
  engine.secGain.disconnect();
  source.connect(engine.secGain).connect(ctx.destination);
  source.start();
  seq.startAt(from * 16, 0);
  for (let i = 0; i <= buildBars; i++) seq.advanceBar((from + i) * 16, i * bar);
  const samples = (await ctx.startRendering()).getChannelData(0);
  return Array.from({ length: buildBars }, (_, i) => {
    const at = i * bar;
    return samples[(at + 1.75) * rate] - samples[(at + 0.25) * rate];
  });
})()`));
if (deepHouseBuild) {
  assert(deepHouseBuild.every((rise) => rise > 0.02), `Deep House build gain rises within every bar: ${deepHouseBuild}`);
}

const chordsFill = await chrome((run) => run(`(async () => {
  const { Engine } = await import('/js/engine.js');
  const { defaultState } = await import('/js/state.js');
  const rate = 48000, fillAt = 0.5, first = fillAt * rate;
  class Legacy extends Engine {
    wireOrganFill() {}
  }
  const routes = {
    fill: e => e.lick(fillAt, 0.6, 0),
    'organ chord': e => e.synthOrgan(fillAt, 0.6, [0, 4, 7], 50, e.state.params.stab, e.ch.stab.input),
    'mono sample through band EQ': (e, take) => e.playBuf(take, fillAt, 0.7, e.bodyFor(e.ch.stab.band, [390, 1, 2]), 1, 0.3),
    'mono piano with stereo tape keys': (e, take) => {
      e.playBuf(take, fillAt, 0.7, e.ch.stab.band, 1, 0.3);
      e.hook(fillAt - 0.1, 0.7, 3, 0.35, 'tapekeys');
    },
    'mono harp': (e, take) => e.harpHook([[84, take]], fillAt, 0.6, 72, 0.4),
  };
  async function render(EngineType, withStereoVoice, play) {
    const ctx = new OfflineAudioContext(2, rate, rate);
    const s = defaultState();
    s.artist = { style: 'deephouse', seed: 12 };
    s.key = 3;
    Object.assign(s.params.stab, { voice: 3, octave: 1, chord: 0, pan: 0 });
    const engine = new EngineType(ctx, s, { realtime: false });
    const { input, out, pan } = engine.ch.stab;
    engine.out.disconnect();
    (out || pan).connect(ctx.destination);
    engine.smoothChords(-2, 0.25);
    engine.at = 0.35;
    engine.setParam('stab', 'pan', 0.31);
    engine.setParam('stab', 'level', 0.7);
    if (withStereoVoice) {
      const voice = ctx.createBufferSource();
      voice.buffer = ctx.createBuffer(2, rate, rate);
      // The stereo note has gone silent by the fill, but its source is still connected.
      voice.buffer.getChannelData(0).fill(0.1, 0, rate / 8);
      voice.buffer.getChannelData(1).fill(-0.1, 0, rate / 8);
      voice.connect(input);
      voice.start();
    }
    const take = ctx.createBuffer(1, rate, rate), pcm = take.getChannelData(0);
    for (let i = 0; i < pcm.length; i++) pcm[i] = 0.2 * Math.sin(i * 0.05);
    play(engine, take);
    return ctx.startRendering();
  }
  const rows = [];
  for (const [route, play] of Object.entries(routes)) {
    for (const ghost of [false, true]) {
      const before = await render(Legacy, route !== 'fill' && ghost, play);
      const after = await render(Engine, ghost, play);
      for (const channel of [0, 1]) {
        const a = before.getChannelData(channel), b = after.getChannelData(channel);
        let energy = 0, error = 0;
        for (let i = first; i < a.length; i++) {
          energy += a[i] ** 2;
          error += (a[i] - b[i]) ** 2;
        }
        rows.push({ route, ghost, channel, rms: Math.sqrt(energy / (a.length - first)), relativeResidual: Math.sqrt(error / energy) });
      }
    }
  }
  return rows;
})()`));
if (chordsFill) {
  for (const row of chordsFill) {
    assert(row.rms > 0.001, 'CHORDS voice is audible in each channel');
    assert(row.relativeResidual < 1e-5, `CHORDS voice no longer matches its legacy level: ${JSON.stringify(row)}`);
  }
  console.log('CHORDS organ fill preserves its solo level with or without a stereo predecessor; the shared path is unchanged');
}


const phonkWidth = await chrome((run) => run(`(async () => {
  const { Engine } = await import('/js/engine.js');
  const { defaultState } = await import('/js/state.js');
  const ctx = new OfflineAudioContext(2, 2048, 48000);
  const engine = new Engine(ctx, defaultState(), { realtime: false });
  engine.out.disconnect();
  const source = ctx.createBufferSource();
  source.buffer = ctx.createBuffer(1, 2048, 48000);
  source.buffer.getChannelData(0)[0] = 0.25;
  source.connect(engine.phonkMusicIn(ctx.destination));
  source.start();
  const audio = await ctx.startRendering(), L = audio.getChannelData(0), R = audio.getChannelData(1);
  let foldError = 0, sidePeak = 0;
  for (let i = 0; i < L.length; i++) {
    foldError = Math.max(foldError, Math.abs((L[i] + R[i]) / 2 - (i === 0 ? 0.25 : 0)));
    sidePeak = Math.max(sidePeak, Math.abs((L[i] - R[i]) / 2));
  }
  return { foldError, sidePeak };
})()`));
if (phonkWidth) {
  assert(phonkWidth.sidePeak > 0.1 && phonkWidth.foldError < 1e-7, 'Phonk reflection adds width but cancels in mono');
  console.log('Phonk reflection adds stereo width without changing the dry mono fold-down');
}

// Include the approach to a breakdown and the return to the drop: a late
// cancel-and-hold/ramp changes the filter *before* the breakdown's downbeat.
const exportNull = await chrome((run) => run(`(async () => {
  const { withStableAudioSums } = await import('/test/stable-audio-sums.js');
  const original = AudioNode.prototype.connect;
  try { await withStableAudioSums(() => { throw Error('expected'); }); }
  catch (e) { if (e.message !== 'expected') throw e; }
  if (AudioNode.prototype.connect !== original) throw Error('Failed to restore connect after error');
  for (const values of [[], [1e8, -1e8, 1]]) {
    const samples = [];
    for (let i = 0; i < 10; i++) samples.push(await withStableAudioSums(async () => {
      const ctx = new OfflineAudioContext(1, 128, 48000);
      for (const value of values) {
        const source = ctx.createConstantSource(); source.offset.value = value;
        source.connect(ctx.destination); source.connect(ctx.destination); source.start();
      }
      const removed = ctx.createConstantSource(); removed.offset.value = 123;
      removed.connect(ctx.destination); removed.disconnect(ctx.destination); removed.start();
      return (await ctx.startRendering()).getChannelData(0)[0];
    }));
    if (samples.some(v => v !== 0)) throw Error('Unstable binary sums or disconnect: ' + samples);
  }
  if (AudioNode.prototype.connect !== original) throw Error('Failed to restore connect after render');
  return withStableAudioSums(async () => {
  const { song } = await import('/test/audio-quality-page.js');
  const { renderBars } = await import('/js/render.js');
  const s = song('hardtechno', 42);
  s.chain = 'CCCEEFFGGGGGGGGG';
  const opts = { startBar: 1 };
  const full = await renderBars(s, 8, { ...opts, onScheduled() {} });
  const proto = OfflineAudioContext.prototype, suspend = proto.suspend;
  let suspends = 0, batched;
  proto.suspend = function (at) { suspends++; return suspend.call(this, at); };
  try { batched = await renderBars(s, 8, opts); }
  finally { proto.suspend = suspend; }
  if (full.length !== batched.length || full.numberOfChannels !== batched.numberOfChannels) throw Error('Render shape changed');
  let peak = 0, rms = 0;
  for (let c = 0; c < full.numberOfChannels; c++) {
    const a = full.getChannelData(c), b = batched.getChannelData(c);
    const window = full.sampleRate / 10;
    for (let i = 0; i < a.length; i += window) {
      const end = Math.min(a.length, i + window);
      let energy = 0;
      for (let k = i; k < end; k++) {
        const error = a[k] - b[k];
        peak = Math.max(peak, Math.abs(error));
        energy += error ** 2;
      }
      rms = Math.max(rms, Math.sqrt(energy / (end - i)));
    }
  }
  return { peak, rms, suspends };
  });
})()`));
if (exportNull) {
  assert(exportNull.suspends > 0, 'Hard Techno export scheduled hits in batches');
  // Bound the residual per 100 ms as well as at the worst sample, not just song RMS.
  assert(exportNull.peak < 0.001 && exportNull.rms < 0.0002, `Hard Techno export render null: ${JSON.stringify(exportNull)}`);
}

{
  const result = {
    style: 'minimal', seed: 42,
    mix: {
      peak: { truePeakDb: -2, clipRuns: 0, dcDb: -80 }, loudness: { integrated: -10 }, limiter: { strainShare: 0 },
      spectrum: { tilt: -4, mudBumpDb: 0, harshBumpDb: 0, shares: { sub: 0.3 } },
      stereo: { monoLossLu: 0, correlationP5: 1, lowSideDb: -40, correlation: 0.5 }, balance: { rmsDb: 4 },
    },
    stems: { missing: [], stems: ['ch', 'snare', 'stab'].map((id) => ({ id, notes: 4, relLu: -10, buriedShare: 0, hits: { spreadDb: 1, rangeDb: 2, attackDb: 3 } })) },
  };
  const run = () => report('fast', [42], [result], null, {});
  const rep = run();
  for (const id of ['genreBalance', 'drumSpread', 'hatSpread', 'bandSpread', 'snareAttack', 'meanCorrelation']) {
    assert.equal(rep.styles.minimal.metrics[id].level, 'INFO', id);
    assert.deepEqual(rep.global[id].levels, { INFO: 1, PASS: 0, WARN: 0, FAIL: 0 }, `${id} is not counted as a pass`);
  }
  assert.equal(rep.styles.minimal.metrics.windowLufs.level, 'PASS', 'drift-only checks remain gated');
  assert.equal(rep.styles.minimal.metrics.clipRuns.level, 'PASS', 'fail-only checks remain gated');
  assert.equal(rep.verdict, 'PASS');
  assert.deepEqual(rep.styles.minimal.reasons, []);
  assert.equal(rep.counts.PASS, 1, 'style verdict counts are unchanged');
  result.mix.balance = null;
  const missing = run();
  assert.equal(missing.styles.minimal.metrics.genreBalance, undefined);
  assert.equal(missing.global.genreBalance, undefined);
  assert.deepEqual(report('fast', [], [], null, {}).global, {});
  result.mix.peak.truePeakDb = -0.5;
  assert.equal(run().verdict, 'WARN');
  result.stems.kickBass = { collisionP90Db: -20 };
  const base = JSON.parse(baselineOf(run()));
  const kickBassLevel = (value) => {
    result.stems.kickBass.collisionP90Db = value;
    return report('fast', [42], [result], base, {}).styles.minimal.metrics.kickBass.level;
  };
  assert.equal(kickBassLevel(-200), 'PASS', 'offbeat bass does not collide with the kick');
  assert.equal(kickBassLevel(-8), 'FAIL', 'an increase in kick masking still fails drift');
  result.stems.kickBass.collisionP90Db = 20;
  for (const style of ['swing', 'modal', 'bossa']) {
    const metrics = report('fast', [42], [{ ...result, style }], null, {}).styles[style].metrics;
    assert.equal(metrics.kickBass, undefined);
    assert.equal(metrics.acousticKickBass.level, 'INFO', `${style} does not demand a kick louder than upright`);
    assert.equal(metrics.acousticKickBass.worst, 20, 'the measurement remains visible');
    const missingBass = { ...result, style, stems: { ...result.stems, missing: ['acid'] } };
    assert.equal(report('fast', [42], [missingBass], null, {}).styles[style].metrics.missingParts.level, 'FAIL', `${style} still gates missing bass`);
  }
  assert.equal(run().styles.minimal.metrics.kickBass.level, 'FAIL', 'electronic grooves retain the absolute guardrail');
  assert.equal(report('fast', [42], [{ ...result, style: 'jazzfunk' }], null, {}).styles.jazzfunk.metrics.kickBass.level, 'FAIL', 'jazz-funk retains the kick/bass guardrail');
  result.mix.peak.clipRuns = 1;
  assert.equal(run().verdict, 'FAIL');
  console.log('audio benchmark applicability passed: INFO counts, missing measurements and unchanged PASS/WARN/FAIL verdicts');
}

const fs = 48000, sec = (s) => Math.round(s * fs);
const tone = (f, s, a = 0.5, ph = 0) => Float32Array.from({ length: sec(s) }, (_, i) => a * Math.sin(2 * Math.PI * f * i / fs + ph));
let seed = 7;
const noise = (s, a = 0.3) => Float32Array.from({ length: sec(s) }, () => { seed = (seed * 16807) % 2147483647; return a * (seed / 1073741823.5 - 1); });
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b} (±${tol})`);

// Peaks and clipping
const sine = tone(997, 2, 0.5), clipped = sine.map((v) => Math.max(-0.3, Math.min(0.3, v)) / 0.3);
const m = analyzeMix(sine, sine, fs);
near(m.peak.truePeakDb, -6.02, 0.05, 'sine true peak');
assert.equal(m.peak.clipRuns, 0);
assert(analyzeMix(clipped, clipped, fs).peak.clipRuns > 100, 'hard-clipped square counts clipped runs');

// Stereo: identical channels fold to mono losslessly; inverted channels cancel; decorrelated noise loses ~3 dB
near(stereo(sine, sine, fs).monoLossLu, 0, 0.01, 'mono-identical');
assert(stereo(sine, sine.map((v) => -v), fs).correlationP5 < -0.99, 'inverted correlation');
assert.equal(stereo(sine, sine.map((v) => -v), fs).monoLossLu, -99, 'inverted cancels in mono');
near(stereo(noise(4), noise(4), fs).monoLossLu, -3, 0.3, 'decorrelated noise loses 3 dB in mono');
const wideBass = stereo(tone(50, 2), tone(50, 2, 0.5, Math.PI / 2), fs), monoBass = stereo(tone(50, 2), tone(50, 2), fs);
assert(wideBass.lowSideDb > -5 && monoBass.lowSideDb < -60, `side under 120 Hz: ${wideBass.lowSideDb} / ${monoBass.lowSideDb}`);

// Spectrum: tilt orders bright above dark; a 300 Hz bump reads as low-mid build-up, a 3 kHz one as harshness
const mix = (...xs) => xs[0].map((_, i) => xs.reduce((a, x) => a + x[i], 0));
const white = noise(4), brown = new Float32Array(white.length);
for (let i = 1, y = 0; i < white.length; i++) brown[i] = y = y * 0.999 + white[i] * 0.05;
const bright = spectrum(white, white, fs), dark = spectrum(brown, brown, fs);
assert(bright.tilt > 2 && dark.tilt < -2, `tilt: white noise ${bright.tilt} (~+3), brown noise ${dark.tilt} (~-3)`);
const base = mix(tone(100, 3, 0.4), tone(1000, 3, 0.15));
const muddy = spectrum(...[0, 1].map(() => mix(base, tone(300, 3, 0.6))), fs), harsh = spectrum(...[0, 1].map(() => mix(base, tone(3000, 3, 0.4))), fs), clean = spectrum(base, base, fs);
assert(muddy.mudBumpDb > 3 && clean.mudBumpDb < -10, `mud ${muddy.mudBumpDb} vs ${clean.mudBumpDb}`);
assert(harsh.harshBumpDb > 3 && clean.harshBumpDb < -10, `harsh ${harsh.harshBumpDb} vs ${clean.harshBumpDb}`);

// Loudness range: steady tone ~0 LU, alternating 10 dB sections ~10 LU
near(loudnessRange(kHops([tone(1000, 20)], fs)), 0, 0.2, 'LRA steady');
const steps = Float32Array.from({ length: sec(40) }, (_, i) => (Math.floor(i / sec(10)) % 2 ? 0.5 : 0.158) * Math.sin(2 * Math.PI * 1000 * i / fs));
near(loudnessRange(kHops([steps], fs)), 10, 1, 'LRA two levels');

// Endings: exponential decay vs hard cut vs a drone that never stops vs silence after the end
const decay = (rate) => Float32Array.from({ length: sec(8) }, (_, i) => 0.5 * Math.exp(-i / fs * rate) * Math.sin(2 * Math.PI * 220 * i / fs));
const nice = ending([decay(4), decay(4)], fs, 0, -10, 8);
near(nice.t40, 40 / (20 * Math.log10(Math.E) * 4), 0.15, 'decay time to -40 dB');
assert(nice.cliffDb < 3, `smooth decay cliff ${nice.cliffDb}`);
const cut = decay(0.5); cut.fill(0, sec(1));
assert(ending([cut, cut], fs, 0, -10).cliffDb > 60, 'hard cut is a cliff');
const slow = ending([decay(0.3), decay(0.3)], fs, 0, -10);
assert(!slow.t40Measured && slow.t40 > 12 && slow.t40 < 20, `slow decay extrapolated: ${slow.t40}`);
assert.equal(ending([tone(220, 8), tone(220, 8)], fs, 0, -10).t40, 999, 'drone never decays');
near(ending([decay(4), decay(4)], fs, 0, -10, 6).deadAirSec, 6 - nice.t40, 0.05, 'dead air after the ring-out');

// Silence inside the song: a 3 s dropout
const gap = tone(440, 10); gap.fill(0, sec(4), sec(7));
near(analyzeMix(gap, gap, fs, { finalHit: 9.5 }).silence.maxGapSec, 3, 0.4, 'dropout length');

// Stems: a silent part that has notes is missing; a quiet part under a loud one at the same pitch is masked
const loud = { id: 'stab', left: tone(500, 2, 0.5), right: tone(500, 2, 0.5), notes: 8 };
const hidden = { id: 'hook', left: tone(520, 2, 0.01), right: tone(520, 2, 0.01), notes: 8 };
const clear = { id: 'hook', left: tone(4000, 2, 0.05), right: tone(4000, 2, 0.05), notes: 8 };
const gone = { id: 'vox', left: new Float32Array(sec(2)), right: new Float32Array(sec(2)), notes: 4 };
const st = analyzeStems([loud, hidden, gone], fs);
assert.deepEqual(st.missing, ['vox']);
assert(st.stems.find((s) => s.id === 'hook').buriedShare > 0.9, 'masked hook');
assert(analyzeStems([loud, clear], fs).stems.find((s) => s.id === 'hook').buriedShare < 0.1, 'unmasked hook');

// Kick/bass: bass sitting on every kick collides; bass ducked out of the kick's 60 ms does not
const kicks = [0.25, 0.75, 1.25, 1.75], kick = new Float32Array(sec(2));
for (const t of kicks) for (let i = 0; i < sec(0.15); i++) kick[sec(t) + i] = 0.8 * Math.exp(-i / fs * 20) * Math.sin(2 * Math.PI * 55 * i / fs);
const bass = tone(45, 2, 0.6), ducked = bass.map((v, i) => (kicks.some((t) => i >= sec(t) && i < sec(t + 0.08)) ? 0 : v));
const kb = (b) => analyzeStems([{ id: 'kick', left: kick, right: kick, notes: 4 }, { id: 'acid', left: b, right: b, notes: 4 }], fs, { kicks }).kickBass.collisionP90Db;
assert(kb(bass) > -3 && kb(ducked) < kb(bass) - 8, `kick/bass collision ${kb(bass)} vs ducked ${kb(ducked)}`);

// Over-limiting: the master clipper curve leaves a signal under its knee alone, soft-clips a peak just over it and
// hard-clips one past full scale; the bus saturator compresses a hot peak; crest falls when peaks are flattened;
// limiter gain reduction is absolute once its make-up gain is known.
const clipC = clipCurve(), under = shaper([tone(997, 1, 0.8), tone(997, 1, 0.8)], fs, { curve: clipC });
near(under.shaveMaxDb, 0, 0.01, 'clipper under the knee'); assert.equal(under.hardShare, 0);
const soft = shaper([tone(997, 1, 0.95), tone(997, 1, 0.95)], fs, { curve: clipC });
assert(soft.share1Db === 0 && soft.shaveMaxDb > 0.05 && soft.hardShare === 0, `soft clip ${JSON.stringify(soft)}`);
const hard = shaper([tone(997, 1, 0.5), tone(997, 1, 0.5)], fs, { curve: clipC, gain: 3 });
assert(hard.hardShare > 0.95 && hard.share3Db > 0.95, `hard clip ${JSON.stringify(hard)}`);
near(hard.shaveMaxDb, 20 * Math.log10(1.5 / clipC[clipC.length - 1]), 0.05, 'hard clip depth');
const satHot = shaper([tone(997, 1, 0.2), tone(997, 1, 0.2)], fs, { curve: satCurve(0.8) }), satCold = shaper([tone(997, 1, 0.002), tone(997, 1, 0.002)], fs, { curve: satCurve(0.8) });
assert(satHot.shaveP99Db > 1 && satCold.shaveP99Db < 0.05, `saturator ${satHot.shaveP99Db} / ${satCold.shaveP99Db}`);
const beats = noise(2, 0.05); for (let k = 0; k < 8; k++) beats[sec(k * 0.25)] = 0.9;
const flat = beats.map((v) => Math.max(-0.1, Math.min(0.1, v))), bt = [0, 0.5, 1, 1.5, 2];
assert(crest(beats, beats, fs, bt).p10Db > crest(flat, flat, fs, bt).p10Db + 10, 'clipping lowers crest');
const lin = tone(997, 1, 0.5), half = lin.map((v) => v * 0.5 * 1.5);
near(limiter([lin, lin, half, half], fs, -Infinity, null, 20 * Math.log10(1.5)).grMean, -6.02, 0.05, 'absolute gain reduction');
near(limiter([lin, lin, half, half], fs).grMean, 0, 0.01, 'relative gain reduction without make-up');

const perceptual = (x, options) => analyzePerceptual(x, x, fs, options);
const dry = tone(250, 4, 0.25), brightTone = tone(3000, 4, 0.35);
const brightAttacks = dry.map((v, i) => v + (i % sec(0.4) < sec(0.045) ? brightTone[i] : 0));
const burstScores = perceptual(brightAttacks);
assert(burstScores.harshTransients > perceptual(mix(dry, brightTone)).harshTransients + 20, 'bright attacks outrank steady brightness');
assert(burstScores.lackOfSmoothness > perceptual(dry).lackOfSmoothness, 'repeated irregular energy changes raise the lack-of-smoothness proxy');
assert.deepEqual(perceptual(brightAttacks.map((v) => 0.1 * v)), burstScores, 'audible scores are gain-relative');
assert.deepEqual(analyzePerceptual(brightAttacks, brightAttacks.map((v) => -v), fs), burstScores, 'stereo energy is phase-safe');

const after = tone(850, 4, 0.55), abrupt = dry.map((v, i) => i < sec(2) ? v : after[i]);
const eased = dry.map((v, i) => {
  const blend = Math.max(0, Math.min(1, i / fs - 1.5));
  return (1 - blend) * v + blend * after[i];
});
const jump = perceptual(abrupt, { boundaries: [0, 2, 4] }), fade = perceptual(eased, { boundaries: [2] });
assert.equal(jump.sectionBoundaries, 1);
assert(jump.sectionJolt > fade.sectionJolt + 25, 'the supplied arrangement boundary distinguishes the abrupt cut from the fade');
assert.equal(perceptual(abrupt).sectionJolt, null, 'no arrangement boundary is not a clean score');

const harmonics = mix(...[1, 2, 3, 4, 5, 6].map((h) => tone(440 * h, 4, 0.1)));
assert(perceptual(brightTone).toyLikeTimbre > perceptual(harmonics).toyLikeTimbre + 30, 'narrow upper-mid resonance outranks a wider harmonic spectrum');
assert.equal(perceptual(brightTone, { instrument: false }).toyLikeTimbre, null);
for (const pcm of [tone(800, 0.04), tone(800, 2, 1e-6), new Float32Array(sec(2))]) {
  for (const id of Object.keys(PERCEPTUAL_METRICS)) assert.equal(perceptual(pcm)[id], null, id);
}

console.log('audio quality metrics: synthetic checks passed');

const vowelAutomation = await chrome(run => run(`(async () => {
  const { song } = await import('/test/audio-quality-page.js');
  const { renderBars } = await import('/js/render.js');
  const { VowelDuck } = await import('/js/vowel-duck.js');
  const schedule = VowelDuck.prototype.schedule, watched = new WeakSet(), calls = new Map();
  const methods = ['setValueAtTime', 'linearRampToValueAtTime', 'cancelScheduledValues'];
  const original = Object.fromEntries(methods.map(k => [k, AudioParam.prototype[k]]));
  let writes = 0, started = false;
  try {
    for (const k of methods) AudioParam.prototype[k] = function (...args) {
      if (watched.has(this)) writes++;
      return original[k].apply(this, args);
    };
    VowelDuck.prototype.schedule = function (...args) {
      if (started) throw Error('Vowel automation was deferred until after rendering started');
      for (const f of this.filters) watched.add(f.gain);
      calls.set(this, (calls.get(this) || 0) + 1);
      return schedule.apply(this, args);
    };
    await renderBars(song('ukg', 1), 64, { tail: 0, onContext(ctx) {
      ctx.startRendering = async () => {
        started = true;
        if (!calls.size || [...calls.values()].some(n => n !== 1)) throw Error('Expected one merged timeline per organ bus: ' + [...calls.values()]);
        return ctx.createBuffer(2, 128, 48000);
      };
    }});
    if (writes >= 10000) throw Error('Excessive vowel automation writes: ' + writes);
    return { buses: calls.size, schedules: [...calls.values()], writes };
  } finally {
    VowelDuck.prototype.schedule = schedule;
    for (const k of methods) AudioParam.prototype[k] = original[k];
  }
})()`));
if (vowelAutomation) console.log('UKG 64-bar offline vowel automation: ' + JSON.stringify(vowelAutomation));

const drill = await chrome(async (run) => {
  const paletteControls = await run(`(async () => {
    const { song } = await import('/test/audio-quality-page.js');
    const { Engine } = await import('/js/engine.js');
    const results = [];
    for (const style of ['dnb', 'euphoric', 'deephouse']) {
      async function render(control, value, bass = false) {
        const s = song(style, 42); s.params.stab.voice = 1;
        if (control) s.params[bass ? 'acid' : 'stab'][control] = value;
        const ctx = new OfflineAudioContext(1, 48000, 48000), e = new Engine(ctx, s, { realtime: false });
        e.out.disconnect();
        e.ch[bass ? 'acid' : 'stab'].input = ctx.destination;
        if (bass) e.acidVoice(0.02, { n: 0, a: false }, false, false, e.stepDur);
        else e.stab(0.02, 0.7);
        return (await ctx.startRendering()).getChannelData(0);
      }
      const chord = await render();
      const changes = [['env', 0.95, false], ['detune', 37, false], ['tine', 0, false]];
      if (style !== 'dnb') changes.push(['drive', 0, true], ['drive', 0.8, true]);
      for (const [control, value, bass] of changes) {
        const before = bass ? await render(null, null, true) : chord, after = await render(control, value, bass);
        let energy = 0, error = 0;
        for (let i = 0; i < before.length; i++) { energy += before[i] ** 2; error += (after[i] - before[i]) ** 2; }
        results.push({ style, control, value, relativeRms: Math.sqrt(error / energy), finite: after.every(Number.isFinite) });
      }
    }
    return results;
  })()`);
  for (const row of paletteControls) assert(row.finite && row.relativeRms > 0.01, `Palette control changes native PCM: ${JSON.stringify(row)}`);
  console.log('palette controls: KEYS ENV/DETUNE/TINE and pocket-bass DRIVE change native PCM');
  const wake = await run(`(async () => {
    const { defaultState } = await import('/js/state.js');
    const { Engine } = await import('/js/engine.js');
    async function render(style, rate, stale, recoveryDelay, deviceLead) {
      const ctx = new OfflineAudioContext(1, rate, rate), state = defaultState();
      state.artist = { style };
      Object.assign(state.master, { revLevel: 0, dlyLevel: 0, room: 0 });
      Object.assign(state.params.kick, { decay: 0.1, rumble: 0, rev: 0, dly: 0 });
      const e = new Engine(ctx, state, { realtime: false, trackQueuedNotes: true });
      const at = 128 * 70 / rate;
      if (stale) {
        e.kick(at - (deviceLead ? 0.032 : 0.0125), 0.9);
        e.kick(at + 0.22, 0.9);
      }
      const suspended = ctx.suspend(at);
      const rendered = ctx.startRendering();
      await suspended;
      const now = ctx.currentTime;
      e.discardQueuedNotes(now, now + recoveryDelay, now - deviceLead);
      e.kick(now + recoveryDelay, 0.9);
      await ctx.resume();
      const pcm = (await rendered).getChannelData(0);
      const rms = (from, to) => {
        let energy = 0;
        const start = Math.round((now + from) * rate), end = Math.round((now + to) * rate);
        for (let i = start; i < end; i++) energy += pcm[i] ** 2;
        return Math.sqrt(energy / (end - start));
      };
      return {stale: rms(deviceLead ? 0.002 : 0, recoveryDelay === 0.005 ? 0.024 : recoveryDelay),
        corrected: rms(recoveryDelay + 0.02, recoveryDelay + 0.06), queued: rms(0.32, 0.37)};
    }
    async function closeRamp() {
      const rate = 48000, ctx = new OfflineAudioContext(1, rate, rate);
      const e = new Engine(ctx, defaultState(), { realtime: false, trackQueuedNotes: true });
      const frame = 128 * 70, at = frame / rate;
      const probe = ctx.createConstantSource();
      probe.connect(e.wakeGain ?? e.out);
      probe.start();
      e.startSource(ctx.createOscillator(), at - 0.01);
      const suspended = ctx.suspend(at), rendered = ctx.startRendering();
      await suspended;
      e.discardQueuedNotes(ctx.currentTime, at + 0.185, ctx.currentTime);
      await ctx.resume();
      const pcm = (await rendered).getChannelData(0);
      const count = rate * 0.002;
      const close = pcm.subarray(frame - 1, frame + count + 2);
      return {before:close[0], first:close[1], middle:close[count / 2 + 1], end:close[count + 1],
        maxJump:close.slice(1).reduce((max, x, i) => Math.max(max, Math.abs(x - close[i])), 0)};
    }
    const results = [];
    for (const [style, rate] of [['minimal', 44100], ['hardtechno', 48000]]) for (const [delay, deviceLead] of [[0.005, 0], [0.185, 0], [0.185, 0.055]]) {
      const recovered = await render(style, rate, true, delay, deviceLead), clean = await render(style, rate, false, delay, deviceLead);
      results.push({label: style + ' +' + delay + 's with device lead ' + deviceLead + 's', recovered, clean});
    }
    return {results, close:await closeRamp()};
  })()`);
  for (const {label, recovered, clean} of wake.results) {
    near(recovered.stale, clean.stale, 0.005, `${label}: wake must not output the buffered stale kick`);
    near(recovered.queued, clean.queued, 1e-4, `${label}: wake must cancel the future stale kick`);
    assert(clean.corrected > 0.02, `${label}: the corrected kick is audible`);
    near(recovered.corrected / clean.corrected, 1, 0.05, `${label}: the corrected kick survives even at the earliest recovery deadline`);
  }
  const {before, first, middle, end, maxJump} = wake.close;
  assert(before > 0.5, 'The wake fade probe is audible before resync');
  near(first / before, 1, 0.015, 'The wake gate does not jump at resync');
  near(middle / before, 0.5, 0.015, 'The wake gate fades linearly to silence');
  near(end / before, 0, 0.015, 'The wake gate is closed after 2 ms');
  assert(maxJump / before < 0.015, 'No sample in the wake fade jumps beyond the ramp slope');
  console.log('Native Club wake gate: linear 2 ms close without a gain step');
  console.log('Native Club wake: buffered and queued stale kicks silent, corrected kick intact');
  const switches = await run(`(async () => {
    const { freshSong } = await import('/js/state.js');
    const { Engine, MASTER_TONE } = await import('/js/engine.js');
    const results = [];
    for (const [from, to, stop, handoff] of [['hardtechno', 'minimal', true], ['hardtechno', 'minimal', false], ['hardtechno', 'pop', true], ['hardtechno', null, true], ['minimal', 'minimal', false], ['hardtechno', 'minimal', false, true]]) {
      const ctx = new OfflineAudioContext(2, 96000, 48000), state = freshSong(from, 42);
      state.artist = { style: from, seed: 42 };
      const e = new Engine(ctx, state, { realtime: false });
      e.tonalSweep = () => {};
      if (from === 'hardtechno') e.hardSection(0.05, 5, 0, 4, 5);
      const paused = ctx.suspend(0.8), rendering = ctx.startRendering();
      await paused;
      if (stop) e.panic();
      e.state = freshSong(to || 'minimal', 42);
      if (to) e.state.artist = { style: to, seed: 42 }; else delete e.state.artist;
      if (handoff) e.handoffIn(1.2); else e.applyAll();
      await ctx.resume();
      await rendering;
      results.push({ from, to, stop, handoff: !!handoff, gain: e.tonePres.gain.value, expected: MASTER_TONE[to]?.[2] || 0, unused: (e.hardTechno ? e.toneShelf : e.tonePeak).gain.value });
    }
    return results;
  })()`);
  for (const result of switches) {
    near(result.gain, result.expected, 1e-5, `genre-switch presence ${JSON.stringify(result)}`);
    near(result.unused, 0, 1e-5, `genre-switch: the unused presence filter sits at 0 dB ${JSON.stringify(result)}`);
  }
  console.log('audio quality: native mid-bar genre switches clear Hard Techno presence ramps (6 cases)');
  // Generate Next into or out of Hard Techno: the shelf and the bell trade gains on the downbeat's sample, and a Pause
  // rollback before it leaves the outgoing song's filter in place.
  const presSwap = await run(`(async () => {
    const { freshSong } = await import('/js/state.js');
    const { Engine, MASTER_TONE } = await import('/js/engine.js');
    const fs = 48000, at = 1.2, mk = (style) => Object.assign(freshSong(style, 42), { artist: { style, seed: 42 } }), out = [];
    for (const [from, to, pause] of [['hardtechno', 'deephouse', false], ['deephouse', 'hardtechno', false], ['hardtechno', 'deephouse', true], ['deephouse', 'hardtechno', true]]) {
      const ctx = new OfflineAudioContext(2, 2 * fs, fs), e = new Engine(ctx, mk(from), { realtime: false }), old = e.state, reads = {};
      e.tonalSweep = () => {};
      ctx.suspend(0.5).then(() => { e.state = mk(to); e.handoffIn(at); ctx.resume(); });
      if (pause) ctx.suspend(0.8).then(() => { e.state = old; e.applyAll({ cancelScheduled: true }); ctx.resume(); });
      for (const [k, t] of [['before', at - 128 / fs], ['after', 1.4]]) {
        ctx.suspend(t).then(() => { reads[k] = { shelf: e.toneShelf.gain.value, peak: e.tonePeak.gain.value }; ctx.resume(); });
      }
      await ctx.startRendering();
      const pres = (style) => MASTER_TONE[style]?.[2] || 0, gains = (style) => style === 'hardtechno' ? { shelf: 0, peak: pres(style) } : { shelf: pres(style), peak: 0 };
      out.push({ from, to, pause, reads, before: gains(from), after: gains(pause ? from : to) });
    }
    return out;
  })()`);
  for (const r of presSwap) for (const k of ['before', 'after']) for (const f of ['shelf', 'peak']) {
    near(r.reads[k][f], r[k][f], 1e-3, `presence swap ${r.from} -> ${r.to}${r.pause ? ' (paused)' : ''}: ${f} ${k} the downbeat ${JSON.stringify(r)}`);
  }
  console.log('audio quality: Generate Next swaps the presence shelf and bell on the downbeat, a Pause before it keeps the old one');
  const joinErrors = await run(`(async () => {
    const { song } = await import('/test/audio-quality-page.js');
    const { Engine, Sequencer } = await import('/js/engine.js');
    const s = song('drill', 7), bar = s.chain.indexOf('CDG') + 1, rate = 48000, sd = (48 * 128) / rate;
    async function gainCurve(step) {
      const ctx = new OfflineAudioContext(1, (19 - step) * sd * rate, rate);
      const secGain = ctx.createGain(), source = ctx.createConstantSource();
      source.connect(secGain).connect(ctx.destination);
      source.start();
      const seq = new Sequencer({ secGain, stepDur: sd, sectionGain: Engine.prototype.sectionGain, breakOpen() {} }, s);
      seq.startAt(bar * 16 + step, sd);
      if (step === 0) seq.advanceBar(bar * 16, sd);
      seq.advanceBar((bar + 1) * 16, (17 - step) * sd);
      return (await ctx.startRendering()).getChannelData(0);
    }
    const full = await gainCurve(0), errors = [];
    for (const step of [2, 10, 14, 15]) {
      const joined = await gainCurve(step);
      let max = 0;
      for (let i = sd * rate; i < joined.length; i++) max = Math.max(max, Math.abs(joined[i] - full[i + step * sd * rate]));
      errors.push(max);
    }
    return errors;
  })()`);
  for (const [i, error] of joinErrors.entries()) near(error, 0, 1e-5, `Drill fill join ${i} matches uninterrupted native gain`);
  const slides = await run(`(async () => {
    const { defaultState } = await import('/js/state.js');
    const { Engine } = await import('/js/engine.js');
    const fs = 48000, t = 0.2, sd = 0.1;
    async function dry(style, target, includeOctave, replayStyle, kickAt) {
      const ctx = new OfflineAudioContext(1, fs / 2, fs), state = defaultState();
      state.artist = { style };
      const e = new Engine(ctx, state, { realtime: false });
      e.replay808Style = replayStyle;
      if (e.hardTechno !== (style === 'hardtechno')) throw new Error('808 replay style must not switch the master processing');
      e.out.disconnect();
      e.ch.acid.input.connect(ctx.destination);
      e.eight08(t - sd, { n: 0, a: true }, sd, true, false);
      const prev = e.mono;
      if (!includeOctave) prev.octave.disconnect();
      e.eight08(t, { n: 5, a: true, ...target }, sd, false, true, kickAt);
      if (e.mono !== prev) throw new Error('808 slide must keep the same oscillators and envelope');
      return (await ctx.startRendering()).getChannelData(0);
    }
    const compare = (a, b, start, end) => {
      let sq = 0;
      for (let i = Math.round(start * fs); i < Math.round(end * fs); i++) sq += (a[i] - b[i]) ** 2;
      return Math.sqrt(sq / ((end - start) * fs));
    };
    const trap = await dry('trap', null, true), drill = await dry('drill', null, true);
    const trapSub = await dry('trap', null, false), drillSub = await dry('drill', null, false);
    const trapRepeat = await dry('trap', { n: 0 }, true), drillRepeat = await dry('drill', { n: 0 }, true);
    const drillReplay = await dry('trap', null, true, 'drill'), trapReplay = await dry('drill', null, true, 'trap');
    const afterKick = await dry('drill', null, true, undefined, t - 0.003);
    const replayAfterKick = await dry('trap', null, true, 'drill', t - 0.003);
    await dry('trap', null, true, 'hardtechno');
    return {
      before: compare(trap, drill, 0, t),
      slide: compare(trap, drill, t, t + sd),
      settled: compare(trap, drill, 0.39, 0.45),
      sub: compare(trapSub, drillSub, 0, 0.5),
      repeat: compare(trapRepeat, drillRepeat, 0, 0.5),
      drillReplay: compare(drill, drillReplay, 0, 0.5),
      trapReplay: compare(trap, trapReplay, 0, 0.5),
      kickReplay: compare(afterKick, replayAfterKick, 0, 0.5),
      kickSub: compare(drillSub, await dry('drill', null, false, undefined, t - 0.003), 0, 0.5),
      trapKick: compare(trap, await dry('trap', null, true, undefined, t - 0.003), 0, 0.5),
      distantKick: compare(drill, await dry('drill', null, true, undefined, t - 0.06), 0, 0.5),
      beforeKickFlick: compare(drill, afterKick, 0, t),
      kickFlick: compare(drill, afterKick, t + 0.042, t + sd),
    };
  })()`);
  assert(slides.slide > 0.008, `Drill accent must change the octave during a slide: ${JSON.stringify(slides)}`);
  for (const key of ['before', 'sub', 'repeat', 'drillReplay', 'trapReplay']) near(slides[key], 0, 1e-6, `Drill 808 ${key} stays unchanged`);
  for (const key of ['kickReplay', 'kickSub', 'trapKick', 'distantKick', 'beforeKickFlick']) near(slides[key], 0, 1e-6, `Drill 808 ${key} stays unchanged`);
  assert(slides.kickFlick > 0.008, `The kick should move the octave flick, not the 808 note: ${JSON.stringify(slides)}`);
  assert(slides.settled < slides.slide * 0.035, `Drill octave should converge to the original slide: ${JSON.stringify(slides)}`);
  const harpPeak = await run(`(async () => {
    const { song, render } = await import('/test/audio-quality-page.js');
    const { router } = await import('/js/stems.js');
    const r = router(['hook']);
    try {
      const audio = await render(song('drill', 3), 62, 66, { tail: 0.5, onContext: r.onContext, onEngine: r.onEngine });
      let peak = 0;
      for (let ch = 0; ch < 2; ch++) for (const x of audio.getChannelData(ch)) peak = Math.max(peak, Math.abs(x));
      return 20 * Math.log10(peak);
    } finally { r.restore(); }
  })()`);
  assert(harpPeak > -6 && harpPeak <= -1, `Drill's upper harp accents leave 1 dB of stem headroom (peak ${harpPeak.toFixed(2)} dBFS)`);
  return run("import('/test/audio-quality-page.js').then(m => m.measure('drill', 1234))");
});
if (drill) {
  const collision = drill.stems.kickBass;
  assert(collision && collision.collisionP90Db < 0, `kick/808 overlap uses rendered kicks: ${JSON.stringify(collision)}`);
  const kick = drill.stems.stems.find((s) => s.id === 'kick');
  assert(Number.isFinite(drill.perceptual.harshTransients) && Number.isFinite(kick.perceptual.lackOfSmoothness));
  assert.equal(kick.perceptual.toyLikeTimbre, null);

  const normal = report('fast', [1234], [drill], null, {});
  const changed = { ...drill, seed: 42, perceptual: { ...drill.perceptual, harshTransients: 100 } };
  const more = report('fast', [42, 1234], [drill, changed], null, {});
  assert.deepEqual(more.styles.drill.perceptual.mix.harshTransients, { n: 2, p50: 100, worst: 100, worstSeed: 42 });
  assert.equal(more.styles.drill.perceptual.parts.kick.toyLikeTimbre.n, 0);
  assert.equal(normal.styles.drill.seeds[1234].stems.find((s) => s.id === 'kick').perceptual.lackOfSmoothness, kick.perceptual.lackOfSmoothness);
  const extreme = report('fast', [1234], [{ ...changed, seed: 1234 }], null, {});
  assert(!normal.perceptual.gating && !('harshTransients' in normal.checks));
  assert.equal(extreme.verdict, normal.verdict);
  assert.deepEqual(extreme.reasons, normal.reasons);
  assert.equal(baselineOf(extreme), baselineOf(normal));
  assert(compare(normal, extreme).ok, 'advisory changes are not repeat-check failures');
  console.log('audio quality metrics: render and non-gating report checks passed');
} else if (drill === null) {
  console.log('audio quality metrics: kick window test skipped (Chrome unavailable)');
}

// A piano riff outside Deep House renders exactly as on main dff67e5, before the Deep House riff carve (#490): no cymbal or
// chord dip is inserted and only claps and hats lift its attacks. Regenerate the hash only for an intended UKG sound change.
const riffOutsideDeepHouse = await chrome((run) => run(`(async () => {
  const q = await import('/test/audio-quality-page.js');
  const { withStableAudioSums } = await import('/test/stable-audio-sums.js');
  const s = q.song('ukg', 5);
  for (const p of s.patterns) if (p.hook) p.hook.v = 'deepkeys';
  let engine, notes = 0;
  const onEngine = (e) => { engine = e; const hook = e.hook; e.hook = (...a) => { notes++; return hook.apply(e, a); }; };
  const buf = await withStableAudioSums(() => q.render(s, 32, 36, { tail: 0.5, onEngine }));
  const pcm = new Float32Array(buf.length * 2); pcm.set(buf.getChannelData(0)); pcm.set(buf.getChannelData(1), buf.length);
  const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', pcm.buffer))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return { sha, notes, carved: Object.values(engine.ch).some((c) => c.riffCarve) || !!engine.chordCarves };
})()`));
if (riffOutsideDeepHouse) {
  assert.ok(riffOutsideDeepHouse.notes > 0, 'UKG riff plays in the window');
  assert.equal(riffOutsideDeepHouse.carved, false, 'no riff carve outside Deep House');
  assert.equal(riffOutsideDeepHouse.sha, '097ec11ed0f7a61b05b61de4cff24140e999c6a54820be25b2fab311c4f1a845', 'UKG with a deepkeys riff renders bit-identical to main');
  console.log('riff carve: UKG with a deepkeys riff renders bit-identical to main');
}

// Deep House plays its riff, Stop lands while a queued onset's cymbal dip is still pending, the set switches to UKG with a
// deepkeys riff and Play starts 20 ms later: the whole UKG section (over 8 s) matches main dff67e5, so no carve or its
// release survives Stop or the style switch.
const stopThenSwitch = await chrome((run) => run(`import('/test/stop-switch-page.js').then((m) => m.stopSwitch())`));
if (stopThenSwitch) {
  assert.ok(stopThenSwitch.queued > 0 && stopThenSwitch.ukgNotes > 0 && stopThenSwitch.seconds > 8);
  assert.equal(stopThenSwitch.carved, false, 'riff carves stay in the graph after Stop and a switch to UKG');
  assert.equal(stopThenSwitch.sha, '1b0153bdcae7414b4dd283fcaad891e980f2935614d0019b4055ce3420acde65', 'UKG after Stop on a Deep House riff differs from main');
  console.log('riff carve: UKG straight after a stopped Deep House riff renders bit-identical to main');
}

// Generate Next lands UKG with a deepkeys riff on a downbeat after a Deep House riff, through Sequencer.advanceBar with the
// scheduler 0.1 s ahead: the cymbal carves leave the graph at the switch, the UKG section (over 8 s) matches a render where
// Deep House never inserted one, and the release leaves Deep House's audio before the downbeat untouched.
// Generate Next: the outgoing song plays to its last sample unchanged while the incoming song's settings wait for the downbeat.
const handoffs = await chrome((run) => run(`import('/test/handoff-lookahead-page.js').then(async (m) => ({
  'Deep House -> UKG': await m.handoff({ a: 'deephouse', aSeed: 11, aFrom: 80, b: 'ukg', bSeed: 9359 }),
  'UKG -> Deep House': await m.handoff({ a: 'ukg', aSeed: 9359, aFrom: 40, b: 'deephouse', bSeed: 11 }),
  'Breaks -> UKG': await m.handoff({ a: 'breaks', aSeed: 1234, aFrom: 40, b: 'ukg', bSeed: 9359 }) }))`));
if (handoffs) {
  for (const [pair, r] of Object.entries(handoffs)) {
    console.log(`Generate Next ${pair}: worst 10 ms block before the downbeat ${r.worst} dBr against continuous playback`);
    assert(r.worst <= -60, `Generate Next ${pair} changes the outgoing song before the downbeat: ${r.blocks.join(' ')}`);
  }
}

// A drop out of a closed break: breakOpen runs one scheduler lead early, and the break's filter sweep still plays out to
// the downbeat at every lead (visible tab, Club Room, hidden tab), with or without cancelAndHoldAtTime (Firefox).
const drops = await chrome((run) => run(`import('/test/handoff-lookahead-page.js').then(async (m) => {
  const o = { a: 'deephouse', aSeed: 11, aFrom: 72, bars: 8, after: 1 }, out = { leads: await m.leadDiff(o) };
  for (const lead of [0.12, 0.42, 1.5]) for (const fallback of [false, true]) out[lead + (fallback ? ' fallback' : '')] = await m.dropSweep({ ...o, lead, fallback });
  return out; })`));
if (drops) {
  for (const lead of [0.12, 0.42, 1.5]) {
    const hold = drops[lead], fb = drops[lead + ' fallback'], [r] = hold.reads;
    assert.ok(r && r.target === 18000, `Deep House seed 11 opens its bar-80 break at the drop (lead ${lead} s)`);
    assert.ok(r.before < r.at && r.at < r.after && Math.abs(r.at / r.target - 1) < 0.01, `the break sweep jumps before the drop at a ${lead} s lead: ${JSON.stringify(r)}`);
    assert.deepEqual(fb.reads, hold.reads, `without cancelAndHoldAtTime the sweep lands elsewhere at a ${lead} s lead`);
    assert.equal(fb.sha, hold.sha, `without cancelAndHoldAtTime the audio before the drop differs at a ${lead} s lead`);
  }
  for (const [lead, d] of Object.entries(drops.leads)) assert(d.worst === null || d.worst <= -90, `the last 2 s before the drop differ at a ${lead} s lead: ${d.blocks.join(' ')}`);
  console.log(`break sweep: reaches ${drops[0.12].reads[0].at.toFixed(0)} Hz on the drop at every lead; leads 0.42/1.5 s vs 0.12 s ${drops.leads[0.42].worst}/${drops.leads[1.5].worst} dBr`);
  const ht = await withChrome((run) => run(`import('/test/handoff-lookahead-page.js').then(async (m) => ({ native: await m.hardBreakOpen(false), fallback: await m.hardBreakOpen(true) }))`));
  for (const [path, r] of Object.entries(ht)) assert.equal(r.err, null, `${path}: opening a Hard Techno break after the switch threw`);
  assert.deepEqual(ht.fallback.reads, ht.native.reads, 'without cancelAndHoldAtTime the Hard Techno break opens differently');
  assert(ht.native.reads[2.5] >= ht.native.reads[2.49] && ht.native.reads[2.52] > ht.native.reads[2.5], `the Hard Techno break jumps when it opens: ${JSON.stringify(ht.native.reads)}`);
  console.log(`hard techno break after a switch: opens from ${ht.native.reads[2.5].toFixed(0)} Hz, same without cancelAndHoldAtTime`);
}

// Sources the engine builds on first use start at the note that built them, and every note's nodes are built BUILD_AHEAD
// before it plays, so continuous playback does not depend on the scheduler lead: Trance's and Acid's bass banks at the
// 0.42 and 1.5 s leads match 0.12 s to -90 dBr, with or without cancelAndHoldAtTime.
const lazy = await chrome((run) => run(`import('/test/handoff-lookahead-page.js').then(async (m) => {
  const w = { trance: { a: 'trance', aSeed: 11, aFrom: 8, bars: 8 }, acid: { a: 'acid', aSeed: 11, aFrom: 16, bars: 8 } }, leads = {};
  for (const [k, o] of Object.entries(w)) for (const noHold of [false, true]) leads[k + (noHold ? ', no hold' : '')] = await m.leadMatch({ ...o, noHold });
  return { leads, starts: await m.lazyStarts() };
})`));
if (lazy) {
  for (const [k, r] of Object.entries(lazy.leads)) for (const [lead, worst] of Object.entries(r)) {
    assert(worst === null || worst <= -90, `${k}: continuous playback at a ${lead} s lead differs from 0.12 s by ${worst} dBr`);
  }
  const { t, got } = lazy.starts;
  for (const k of ['harmonicBass', 'wideHarmonicBass', 'pulseBass', 'subLayer', 'tremolo', 'chorus', 'technoHook']) {
    assert.ok(got[k]?.length && got[k].every((w) => w === t), `${k}: a source built on first use starts at ${got[k]}, not at its note (${t} s)`);
  }
  console.log(`lazy sources: start at their note; Trance/Acid at 0.42/1.5 s vs 0.12 s ${Object.values(lazy.leads).map((r) => `${r[0.42]}/${r[1.5]}`).join(', ')} dBr`);
}

// Automation a later bar cuts short, at a point set by the scheduler lead: section swells sized from the outgoing bar's last
// step outlast a feel-tempo bar, and a native hold on Hard Techno's arrangement filter mid-ramp. Neither may depend on the
// lead. Nor may when a note's nodes are built: they join BUILD_AHEAD before it plays, with the voice's state read when it
// was scheduled, the kit's across a handoff included. Hard Techno, R&B, Pop, Deep House's breakOpen window (bars 72-81,
// the drop at 15.66 s cancels an arrAuto ramp) and Hard Techno and Deep House into Breaks hold -90 dBr at 0.42 and 1.5 s
// against 0.12 s, with or without cancelAndHoldAtTime.
// One Chrome per window, so a shard takes windows rather than the whole block.
const cutWindows = { hardtechno: { a: 'hardtechno', aSeed: 11, aFrom: 32, bars: 8 }, rnb: { a: 'rnb', aSeed: 11, aFrom: 8, bars: 8 },
  pop: { a: 'pop', aSeed: 11, aFrom: 8, bars: 8 }, deephouse: { a: 'deephouse', aSeed: 11, aFrom: 72, bars: 10 },
  'hardtechno to breaks': { a: 'hardtechno', aSeed: 11, aFrom: 32, b: 'breaks', bSeed: 1234 },
  'deephouse to breaks': { a: 'deephouse', aSeed: 11, aFrom: 72, b: 'breaks', bSeed: 1234 } }, cuts = {};
for (const [k, o] of Object.entries(cutWindows)) {
  const r = await chrome((run) => run(`import('/test/handoff-lookahead-page.js').then(async (m) => ({
    '': await m.leadMatch({ ...${JSON.stringify(o)}, noHold: false }), ', no hold': await m.leadMatch({ ...${JSON.stringify(o)}, noHold: true }) }))`));
  if (r) for (const [s, v] of Object.entries(r)) cuts[k + s] = v;
}
if (Object.keys(cuts).length) {
  for (const [k, r] of Object.entries(cuts)) for (const [lead, worst] of Object.entries(r)) {
    assert(worst === null || worst <= -90, `${k}: playback at a ${lead} s lead differs from 0.12 s by ${worst} dBr`);
  }
  console.log(`cut automation: leads 0.42/1.5 s vs 0.12 s ${Object.entries(cuts).map(([k, r]) => `${k} ${r[0.42]}/${r[1.5]}`).join(', ')} dBr`);
}

// Ticks forced 1 s apart build every note at its tick (the gap is over BUILD_AHEAD), and none waits on a late tick: the
// sources that start, the recorded piano's included, and their start times match a 15 ms visible-tab run and building at
// schedule time, and no queued note is built after it was due. Per window: builds queued ahead / built at their tick.
const forcedWindows = { pop: { a: 'pop', aSeed: 11, aFrom: 8, bars: 8 }, deephouse: { a: 'deephouse', aSeed: 11, aFrom: 72, bars: 10 },
  trance: { a: 'trance', aSeed: 11, aFrom: 8, bars: 8 }, acid: { a: 'acid', aSeed: 11, aFrom: 16, bars: 8 } }, forced = {};
for (const [k, o] of Object.entries(forcedWindows)) {
  const r = await chrome((run) => run(`import('/test/handoff-lookahead-page.js').then((m) => m.forcedTicks(${JSON.stringify(o)}))`));
  if (r) forced[k] = r;
}
if (Object.keys(forced).length) {
  for (const [k, r] of Object.entries(forced)) {
    for (const [run, v] of Object.entries(r)) assert.ok(v.same && v.sources > 0, `${k}, ${run} ticks: ${v.sources} sources (${v.piano} recorded) differ from schedule-time builds (${r.schedule.sources}, ${r.schedule.piano})`);
    assert.equal(r.forced.builds.ahead, 0, `${k}: ticks 1 s apart queued ${r.forced.builds.ahead} builds`);
    for (const run of ['visible', 'forced']) assert.equal(r[run].builds.late, 0, `${k}, ${run} ticks: ${r[run].builds.late} builds came after their note`);
  }
  console.log(`build queue: forced 1 s ticks lose no note; ${Object.entries(forced).map(([k, r]) => `${k} ${r.schedule.sources} sources (${r.schedule.piano} recorded), visible ${r.visible.builds.ahead}/${r.visible.builds.atOnce}, forced ${r.forced.builds.ahead}/${r.forced.builds.atOnce}`).join(', ')}`);
}

// Generate Next into Hard Techno: the first tick's section gain, bell and channel levels ride the 4 ms downbeat fade
// (no frame carries over a tenth of a change, nothing strays outside it, and the fade settles without a late snap), and a
// Pause before the downbeat keeps the outgoing song's values, with or without cancelAndHoldAtTime. Leaving Hard Techno,
// by Generate Next or by Stop then Play, gives the section gain back and starts the next visit from a fresh record.
const tick = await chrome((run) => run(`import('/test/first-tick-page.js').then(async (m) => {
  const B = { a: 'breaks', aSeed: 1234, aFrom: 16 }, HT = [2, 'hardtechno', 11];
  const into = (a, aSeed, aFrom, more = {}) => ({ a, aSeed, aFrom, switches: [HT], ...more });
  const out = (more = {}) => ({ ...B, switches: [HT, [4, 'breaks', 1234]], ...more });
  const res = {
    breaks: await m.firstTick(into('breaks', 1234, 16)), deephouse: await m.firstTick(into('deephouse', 11, 72)),
    staleTrim: await m.firstTick(into('breaks', 1234, 16, { staleTrim: 'country' })),
    paused: await m.firstTick(into('breaks', 1234, 16, { pause: 0.1 })), pausedNoHold: await m.firstTick(into('breaks', 1234, 16, { pause: 0.1, noHold: true })),
    again: await m.firstTick({ ...B, switches: [HT, [4, 'breaks', 1234], [6, 'hardtechno', 11]] }),
    out: await m.firstTick(out()), outPaused: await m.firstTick(out({ pause: 0.1 })), outPausedNoHold: await m.firstTick(out({ pause: 0.1, noHold: true })),
    stopPlay: await m.firstTick({ ...B, switches: [HT, [4, 'breaks', 1234, true]] }),
    stopAgain: await m.firstTick({ ...B, switches: [HT, [4, 'breaks', 1234, true], [6, 'hardtechno', 11]] }),
    outNoHold: await m.firstTick(out({ noHold: true })), againNoHold: await m.firstTick({ ...B, switches: [HT, [4, 'breaks', 1234], [6, 'hardtechno', 11]], noHold: true }),
    rampIn: await m.firstTick(into('breaks', 1234, 16, { ramp: 0.5 })), rampInNoHold: await m.firstTick(into('breaks', 1234, 16, { ramp: 0.5, noHold: true })),
    rampOut: await m.firstTick(out({ ramp: 1.5 })) };
  // Pause while leaving Hard Techno: in a break (bar 40), in a profiled section (bar 20), and a frame before the downbeat.
  const HB = { a: 'hardtechno', aSeed: 11, aFrom: 32, switches: [[8, 'breaks', 1234]] }, HS = { ...HB, aFrom: 16, switches: [[4, 'breaks', 1234]] };
  const leave = {};
  for (const [k, o, pause] of [['break', HB, 0.1], ['section', HS, 0.1], ['edge', HB, 0.001]]) {
    const ref = k === 'edge' ? leave.break.ref : await m.firstTick(o);
    leave[k] = { ref, paused: await m.firstTick({ ...o, pause }), pausedNoHold: await m.firstTick({ ...o, pause, noHold: true }) };
  }
  return { ...res, leave };
})`));
if (tick) {
  for (const k of ['breaks', 'deephouse', 'staleTrim', 'again', 'out', 'stopAgain', 'outNoHold', 'againNoHold', 'rampIn', 'rampInNoHold']) for (const [n, v] of Object.entries(tick[k])) {
    assert(v.stepShare <= 0.1, `${k}: ${n} takes ${v.stepShare} of its change in one frame ${JSON.stringify(v)}`);
    assert(v.stray <= 1e-4, `${k}: ${n} strays ${v.stray} outside its fade ${JSON.stringify(v)}`);
    // From 24 ms on, no frame snaps more than 5e-5 of the change (an anchor at 8 tau snaps 3.4e-4; the bar ramp steps 1.3e-5). Chrome re-evaluates a
    // target at each 128-frame render quantum, a step of up to about half what is left of it (1.2e-3 of the change at 24 ms), so those frames get 2e-3.
    assert(v.lateStep <= 5e-5 * v.change + 1e-7 && v.lateQ <= 2e-3 * v.change + 1e-7, `${k}: ${n} snaps late in its fade ${JSON.stringify(v)}`);
  }
  // The fade's anchor, read from the automation calls: at least 16 tau after the downbeat, and its frame steps under 1e-5 of
  // the change, on a render-quantum boundary or not.
  for (const k of ['breaks', 'deephouse', 'staleTrim', 'again', 'stopAgain']) for (const [n, v] of Object.entries(tick[k])) if (v.change > 1e-4) {
    assert(v.anchorMs != null && v.anchorMs >= 16 * 4 - 0.03, `${k}: ${n} anchors its fade at ${v.anchorMs} ms`);
    assert(v.anchorShare < 1e-5, `${k}: ${n} steps ${v.anchorShare} of its change on the anchor frame ${JSON.stringify(v)}`);
  }
  for (const k of ['paused', 'pausedNoHold', 'outPaused', 'outPausedNoHold']) for (const [n, v] of Object.entries(tick[k])) assert(v.moved <= 1e-6, `${k}: ${n} moves ${v.moved} after the downbeat ${JSON.stringify(v)}`);
  for (const k of ['again', 'stopAgain', 'againNoHold']) for (const [n, v] of Object.entries(tick[k])) assert(Math.abs(v.after - tick.breaks[n].after) <= 1e-3, `${k}: a second switch into Hard Techno lands ${n} at ${v.after}, a fresh one at ${tick.breaks[n].after}`);
  // An outgoing fade running into the downbeat plays out: the switch's writes on the downbeat do not cut it short.
  for (const k of ['rampIn', 'rampInNoHold', 'rampOut']) for (const n of ['secGain', 'kick']) assert(tick[k][n].preStep <= 1e-4, `${k}: the outgoing ${n} jumps ${tick[k][n].preStep} before the downbeat`);
  for (const k of ['rampIn', 'rampInNoHold']) for (const [n, v] of [['secGain', 0.5], ['kick', 0.275]]) assert(Math.abs(tick[k][n].before - v) <= 2e-3, `${k}: the outgoing ${n} fade reaches ${tick[k][n].before} on the downbeat, not ${v}`);
  // The outgoing Hard Techno values play their own fade through a Pause and end where the run without one does.
  for (const [k, r] of Object.entries(tick.leave)) for (const run of ['paused', 'pausedNoHold']) for (const [n, v] of Object.entries(r[run])) {
    assert(v.preStep <= r.ref[n].preStep * 1.01 + 1e-6, `pause leaving Hard Techno (${k}, ${run}): ${n} jumps ${v.preStep} before the downbeat`);
    assert(Math.abs(v.before - r.ref[n].before) <= 1e-4, `pause leaving Hard Techno (${k}, ${run}): ${n} ends at ${v.before}, not ${r.ref[n].before}`);
  }
  for (const k of ['out', 'stopPlay', 'outNoHold']) assert(Math.abs(tick[k].secGain.after - 1) <= 1e-3, `${k}: Breaks after Hard Techno plays at section gain ${tick[k].secGain.after}`);
  console.log('hard techno first tick: fades on the downbeat, a Pause keeps the outgoing values, a second visit lands like a fresh one, leaving gives the section gain back');
}

const barSwitch = await chrome((run) => run(`import('/test/stop-switch-page.js').then(async (m) => ({
  carve: await m.barSwitch(), bare: await m.barSwitch({ bare: true }),
  full: await m.barSwitch({ quiet: false }), kept: await m.barSwitch({ quiet: false, keep: true }) }))`));
if (barSwitch) {
  const { carve, bare, full, kept } = barSwitch;
  assert.ok(carve.carvedAtSwitch && carve.ukgNotes > 0 && carve.seconds > 8, 'Deep House inserts its carves and UKG plays its riff');
  assert.equal(carve.carved, false, 'riff carves stay in the graph after a bar-boundary switch to UKG');
  assert.equal(carve.after, bare.after, 'UKG after a bar-boundary switch differs from a Deep House set that never carved');
  // Pinned after the handoff moved Deep House's echo re-time from the queued switch to the downbeat.
  assert.equal(carve.after, '0c98f78af93b0a78bcdbcf9674cb488ed573f7fc2d06c6098b25b016557e26b9', 'UKG after a bar-boundary switch differs from its pinned render');
  assert.equal(full.before, kept.before, 'the carve release changes Deep House before the downbeat');
  console.log('riff carve: a bar-boundary switch to UKG removes the carves and leaves both sides of the downbeat intact');
}

// Generate Next out of a Deep House riff at every scheduler lead, with and without cancelAndHoldAtTime: the outgoing bar keeps
// its carve dips exactly as with no release, nothing on a carve acts before the downbeat, and the filters are gone a bar later.
const carveLeads = await chrome((run) => run(`import('/test/stop-switch-page.js').then(async (m) => {
  const o = { quiet: false, dhFrom: 78, dhBars: 2, ukgSeconds: 2.5 }, r = {};
  for (const lead of [0.12, 0.42, 1.5]) for (const noHold of [false, true]) {
    r[lead + (noHold ? ' s, no hold' : ' s')] = { full: await m.barSwitch({ ...o, lead, noHold }), kept: await m.barSwitch({ ...o, lead, noHold, keep: true }) };
  }
  return { r, pause: await m.barSwitch({ ...o, lead: 0.42, pause: 0.1 }), pauseNoHold: await m.barSwitch({ ...o, lead: 0.42, pause: 0.1, noHold: true }),
    stop: await m.barSwitch({ ...o, lead: 0.42, stop: 0.1 }),
    stay: await m.barSwitch({ ...o, lead: 0.42, stay: true }), stale: await m.barSwitch({ ...o, lead: 0.42, stay: true, stale: 1 }) };
})`));
if (carveLeads) {
  for (const [k, { full, kept }] of Object.entries(carveLeads.r)) {
    assert.ok(full.carvedAtSwitch && full.carves > 0, `${k}: Deep House carries riff carves into the switch`);
    assert.equal(full.before, kept.before, `${k}: the carve release changes Deep House before the downbeat`);
    assert.equal(full.early, 0, `${k}: ${full.early} carve writes act before the downbeat`);
    assert.ok(!full.carved && !full.swapLeft, `${k}: the riff carves are still in the graph a bar after the downbeat`);
  }
  for (const k of ['pause', 'pauseNoHold']) {
    const p = carveLeads[k];
    assert.ok(p.carved && !p.swapLeft && p.early === 0, `${k}: a Pause before the downbeat drops the restored Deep House carves`);
    assert.ok(p.zeroed, `${k}: the Pause's panic leaves the carves' queued dips running`);
  }
  const s = carveLeads.stop;
  assert.ok(s.zeroed && s.carved && !s.swapLeft, 'Stop before the downbeat does not flatten the carves at once');
  const { stay, stale } = carveLeads;
  assert.ok(stale.carved && !stale.swapLeft && stale.before === stay.before && stale.after === stay.after, 'Deep House riffing on after a pending carve release loses its dips');
  console.log('riff carve: at every lead the outgoing bar keeps its dips, the carves go flat on the downbeat, a Pause keeps them, Stop flattens them at once');
}

