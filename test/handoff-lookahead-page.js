// Generate Next: song B lands on a downbeat of song A while the scheduler runs one lookahead ahead of the audio, the way
// landSong does. Compares the outgoing song's last 300 ms against continuous playback of A.
import { Engine, Sequencer, parseChain, BUILD_AHEAD } from '/js/engine.js';
import { liveSets, loadSets, withTakes, assertRootsReady } from '/js/livekit.js';
import { song } from '/test/audio-quality-page.js';
import { withStableAudioSums } from '/test/stable-audio-sums.js';

const START = 0.05;
const place = (seq, s, bar) => { const c = s.chainOn ? parseChain(s.chain) : []; if (bar && c.length > 1) { seq.chainPos = bar; seq.cur = c[(bar - 1) % c.length]; } };

// buildAhead: the realtime build queue, with the worker's 15 ms tick grid (tick: its period) instead of one tick per step.
async function render({ a, aSeed, aFrom, b, bSeed, bars = 2, lead = 0.1, stay = false, after = 0.1, onEngine, buildAhead = false, tick = 0.015, builds, exact = false }) {
  const A = song(a, aSeed), B = song(b, bSeed);
  for (const s of [A, B]) { const sets = withTakes(liveSets(s)); await loadSets(sets); assertRootsReady(sets); }
  const fs = 48000, steps = bars * 16, sd = 60 / A.bpm / 4;
  return withStableAudioSums(async () => {
    const T0 = START + steps * sd, ctx = new OfflineAudioContext(2, Math.ceil((T0 + after) * fs), fs);
    const e = new Engine(ctx, A, { realtime: false, buildAhead });
    // A headless page reports itself hidden; the lead tests play the visible tab's path.
    if (buildAhead) e.hidden = () => false;
    await e.outputReady;
    onEngine?.(e, ctx);
    let k = 0;
    const seq = new Sequencer(e, A); place(seq, A, aFrom);
    let abs = aFrom * 16, t = START;
    const sw = abs + steps, end = sw + 16, q = 128 / fs;
    const land = () => {
      const next = JSON.parse(JSON.stringify(B));
      for (const k of Object.keys(A)) if (!(k in next)) delete A[k];
      Object.assign(A, next);
      const chain = A.chainOn ? parseChain(A.chain) : [];
      A.current = chain.length ? chain[0] : A.current;
      Object.assign(seq, { origin: abs, chainPos: 0, cur: A.current, queued: null, acidPrevSlide: false, dropNext: false });
      e.editableHits.length = 0; e.handoffIn(t); if (e.recLock) e.recLock = new Map();
    };
    const step = () => {
      e.buildDue?.();
      for (; abs < end && t < ctx.currentTime + lead + 1e-9; abs++) { if (!stay && abs === sw) land(); seq.tick(abs, t); t += e.stepDur; }
      e.flushUkgVowels?.();
      if (buildAhead) {
        if (abs < end || e.nextBuildAt() != null) {
          k = Math.max(k, Math.floor(ctx.currentTime / tick) + 1);
          let at = Math.ceil(k * tick / q) * q;
          const nb = e.nextBuildAt(), bq = nb == null ? Infinity : Math.max(Math.ceil(nb / q) * q, ctx.currentTime + q);
          if (exact && bq < at) at = bq; else k++;
          if (at < ctx.length / fs) ctx.suspend(at).then(() => { step(); ctx.resume(); });
        }
      }
      else if (abs < end) ctx.suspend(Math.ceil((t - lead) / q) * q).then(() => { step(); ctx.resume(); });
    };
    // A visible tab's worker has ticked before the first note: the first tick after Play builds at once (no gap to go by).
    if (buildAhead && tick <= BUILD_AHEAD) { e.buildDue(); k = 1; ctx.suspend(Math.ceil(tick / q) * q).then(() => { step(); ctx.resume(); }); }
    else step();
    const buf = await ctx.startRendering();
    if (builds) Object.assign(builds, e.builds);
    return { buf, cut: Math.floor(T0 * fs), fs };
  });
}

// dBr per 10 ms block over the last 300 ms before the downbeat; null where the two renders are bit-identical.
export async function handoff(o) {
  const { buf: S, cut, fs } = await render({ ...o, stay: true }), { buf: X } = await render(o), n = Math.round(0.01 * fs), blocks = [];
  for (let i = cut - 30 * n; i < cut; i += n) {
    let e = 0, d = 0;
    for (let c = 0; c < 2; c++) { const s = S.getChannelData(c), y = X.getChannelData(c); for (let j = i; j < i + n; j++) { e += s[j] * s[j]; d += (s[j] - y[j]) ** 2; } }
    blocks.push(d === 0 ? null : +(10 * Math.log10(d / Math.max(e, 1e-12))).toFixed(1));
  }
  return { worst: Math.max(...blocks.filter((v) => v !== null), -Infinity), blocks };
}

// A drop out of a closed break, played continuously at a given scheduler lead: the arrangement low-pass read one quantum
// before, at and after the downbeat breakOpen opens it, and the audio's SHA-256 up to that downbeat.
export async function dropSweep({ lead, fallback = false, ...o }) {
  const P = AudioParam.prototype, hold = P.cancelAndHoldAtTime, reads = [];
  if (fallback) delete P.cancelAndHoldAtTime;
  try {
    const { buf, cut, fs } = await render({ ...o, b: o.a, bSeed: o.aSeed, lead, stay: true, onEngine: (e, ctx) => {
      const open = e.breakOpen.bind(e), q = 128 / ctx.sampleRate, f = e.arrLP.frequency;
      e.breakOpen = (t, smooth) => {
        if (e.arrClosed && !e.hardTechno) {
          const r = { t, target: e.arrEvents?.at(-1)?.v };
          reads.push(r);
          const k = Math.round(t / q) * q;
          for (const [key, at] of [['before', k - q], ['at', k], ['after', k + q]]) {
            ctx.suspend(at).then(() => { r[key] = f.value; ctx.resume(); }).catch(() => {});
          }
        }
        return open(t, smooth);
      };
    } });
    const t = reads.length ? Math.round(reads[0].t * fs) : cut, bytes = new Float32Array(2 * t);
    for (let c = 0; c < 2; c++) bytes.set(buf.getChannelData(c).subarray(0, t), c * t);
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes.buffer))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { reads, sha };
  } finally { if (fallback) P.cancelAndHoldAtTime = hold; }
}

// The same continuous render at three scheduler leads: where each departs from the 0.12 s lead before the drop.
export async function leadDiff(o) {
  const fs = 48000, out = {}, bufs = {};
  for (const lead of [0.12, 0.42, 1.5]) {
    let drop = null;
    const { buf, cut } = await render({ ...o, b: o.a, bSeed: o.aSeed, lead, stay: true, buildAhead: true, onEngine: (e) => {
      const open = e.breakOpen.bind(e); e.breakOpen = (t, s) => { if (e.arrClosed && drop === null) drop = t; return open(t, s); };
    } });
    bufs[lead] = { buf, end: Math.round((drop ?? cut / fs) * fs) };
  }
  const ref = bufs[0.12], n = Math.round(0.05 * fs);
  for (const lead of [0.42, 1.5]) {
    const { buf } = bufs[lead], end = ref.end; let first = null; const blocks = [];
    for (let i = end - 40 * n; i < end; i += n) {
      let e = 0, d = 0;
      for (let c = 0; c < 2; c++) { const s = ref.buf.getChannelData(c), y = buf.getChannelData(c); for (let j = i; j < i + n; j++) { e += s[j] * s[j]; d += (s[j] - y[j]) ** 2; if (first === null && s[j] !== y[j]) first = j; } }
      blocks.push(d === 0 ? null : +(10 * Math.log10(d / Math.max(e, 1e-12))).toFixed(1));
    }
    out[lead] = { firstMs: first === null ? null : +((first - end) / fs * 1000).toFixed(1), worst: Math.max(...blocks.filter((v) => v !== null), -Infinity), blocks: blocks.slice(-12) };
  }
  return out;
}

// A Hard Techno break sweep opened after Generate Next has already switched the style: the open must not throw or jump.
export async function hardBreakOpen(fallback) {
  const hold = AudioParam.prototype.cancelAndHoldAtTime;
  if (fallback) delete AudioParam.prototype.cancelAndHoldAtTime;
  try {
    const fs = 48000, ctx = new OfflineAudioContext(2, 4 * fs, fs), e = new Engine(ctx, song('hardtechno', 11), { realtime: false });
    await e.outputReady;
    const f = e.arrLP.frequency, reads = {};
    e.breakSweep(0.5, 4, false);
    e.state.artist = { ...e.state.artist, style: 'deephouse' };
    let err = null;
    try { e.breakOpen(2.5, false); } catch (x) { err = String(x); }
    for (const at of [2.49, 2.5, 2.52]) ctx.suspend(Math.round(at * fs / 128) * 128 / fs).then(() => { reads[at] = f.value; ctx.resume(); });
    await ctx.startRendering();
    return { err, reads };
  } finally { if (fallback) AudioParam.prototype.cancelAndHoldAtTime = hold; }
}

// Continuous playback (or a handoff to `b`) at the 0.12, 0.42 and 1.5 s scheduler leads (`noHold` drops cancelAndHoldAtTime): the worst 10 ms block
// of each against 0.12 s over the whole window, skipping blocks quieter than -100 dBFS (the silence before the first note).
export async function leadMatch({ noHold = false, buildAhead = true, ...o }) {
  const P = AudioParam.prototype, hold = P.cancelAndHoldAtTime, fs = 48000, n = Math.round(0.01 * fs), bufs = {}, builds = {};
  if (noHold) P.cancelAndHoldAtTime = undefined;
  try { for (const lead of [0.12, 0.42, 1.5]) bufs[lead] = await render({ ...o, b: o.b ?? o.a, bSeed: o.bSeed ?? o.aSeed, lead, stay: o.b == null, buildAhead, builds: (builds[lead] = {}) }); }
  finally { P.cancelAndHoldAtTime = hold; }
  const { buf: ref, cut } = bufs[0.12], out = {};
  for (const lead of [0.42, 1.5]) {
    const { buf } = bufs[lead]; let worst = -Infinity;
    for (let i = 0; i + n <= cut; i += n) {
      let e = 0, d = 0;
      for (let c = 0; c < 2; c++) { const s = ref.getChannelData(c), y = buf.getChannelData(c); for (let j = i; j < i + n; j++) { e += s[j] * s[j]; d += (s[j] - y[j]) ** 2; } }
      if (d && e > 2 * n * 1e-10) worst = Math.max(worst, 10 * Math.log10(d / e));
    }
    out[lead] = worst === -Infinity ? null : +worst.toFixed(1);
  }
  if (o.report) out.builds = builds;
  return out;
}

// Every source the engine builds on first use starts at the time of the note that built it, a held note's included.
export async function lazyStarts() {
  const ctx = new OfflineAudioContext(2, 48000 * 2, 48000), e = new Engine(ctx, song('trance', 11), { realtime: false });
  await e.outputReady;
  const S = AudioScheduledSourceNode.prototype, start = S.start, got = {};
  let key = null;
  S.start = function (when = 0, ...r) { if (key) (got[key] ||= []).push(when); return start.call(this, when, ...r); };
  const t = 0.75, dest = e.ch.stab.input;
  try {
    for (const [k, f] of [
      ['harmonicBass', () => e.buildHarmonicBass(false, t)], ['wideHarmonicBass', () => e.buildHarmonicBass(true, t)],
      ['pulseBass', () => e.buildPulseBass(t)], ['subLayer', () => e.subLayer(t, 55, 0.2, 1, false)],
      ['tremolo', () => e.tremFor(dest, t, 0.3)], ['chorus', () => e.chorusFor(dest, t)], ['technoHook', () => e.technoHookOut('metalstrike', dest, t)],
    ]) { key = k; f(); key = null; }
  } finally { S.start = start; }
  return { t, got };
}

// Every source the window starts, with the scheduler ticking every 15 ms (a visible tab: notes built BUILD_AHEAD before
// they play), forced 1 s apart (every tick's gap is over BUILD_AHEAD, so each builds at its tick), and building at schedule
// time as before the queue. No note may be lost or move: the three runs start the same sources at the same times, the
// recorded piano's included, and no queued note is built after it was due.
export async function forcedTicks(o) {
  const A = AudioScheduledSourceNode.prototype, B = AudioBufferSourceNode.prototype, E = Engine.prototype;
  const orig = [[A, 'start', A.start], [B, 'start', B.start], [E, 'recordedNote', E.recordedNote]], runs = {};
  let got, piano;
  for (const [P, k, f] of orig) P[k] = k === 'start' ? function (when = 0, ...r) { got.push(+when.toFixed(9)); return f.call(this, when, ...r); } : function (...a) { piano.push(+a[1].toFixed(9)); return f.apply(this, a); };
  try {
    for (const [k, more] of [['visible', { buildAhead: true }], ['forced', { buildAhead: true, tick: 1 }], ['schedule', {}]]) {
      got = []; piano = []; const builds = {};
      // Up to the window's end: past it, a run's ticks stop with the render, so its last notes may not be scheduled.
      const { cut, fs } = await render({ ...o, b: o.a, bSeed: o.aSeed, stay: true, lead: 1.5, ...more, builds }), end = (x) => x < cut / fs;
      runs[k] = { starts: got.filter(end).sort((x, y) => x - y), piano: piano.filter(end).sort((x, y) => x - y), builds };
    }
  } finally { for (const [P, k, f] of orig) P[k] = f; }
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  return Object.fromEntries(Object.entries(runs).map(([k, r]) => [k, { sources: r.starts.length, piano: r.piano.length, builds: r.builds,
    same: same(r.starts, runs.schedule.starts) && same(r.piano, runs.schedule.piano) }]));
}
