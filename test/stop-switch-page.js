// Loaded inside headless Chrome by test/audio-quality.mjs: Deep House plays its riff, Stop lands just after an onset
// the scheduler already queued, the set switches to a UKG song with a deepkeys riff, and Play starts it 20 ms later.
// The Deep House half plays no cymbal, clap, snare or chord hits and its riff lifts off nothing, so it renders the same
// before and after the riff carves exist; any difference left in the UKG half is carve state carried across the switch.
import { Engine, Sequencer, parseChain } from '/js/engine.js';
import { liveSets, loadSets, withTakes, assertRootsReady } from '/js/livekit.js';
import { song } from '/test/audio-quality-page.js';
import { withStableAudioSums } from '/test/stable-audio-sums.js';

const START = 0.05, QUIET = ['clap', 'ch', 'oh', 'ride', 'perc', 'snare', 'stab'];
const place = (seq, s, bar) => { const c = s.chainOn ? parseChain(s.chain) : []; if (bar && c.length > 1) { seq.chainPos = bar; seq.cur = c[(bar - 1) % c.length]; } };

export async function stopSwitch({ dhSeed = 11, dhFrom = 80, dhSteps = 59, ukgSeed = 9359, ukgFrom = 32, ukgBars = 4, gap = 0.02 } = {}) {
  const dh = song('deephouse', dhSeed), uk = song('ukg', ukgSeed);
  for (const p of dh.patterns) for (const id of QUIET) if (p.steps?.[id]) p.steps[id] = p.steps[id].map(() => 0);
  for (const id of QUIET) if (dh.params?.[id]) dh.params[id].level = 0;
  for (const p of uk.patterns) if (p.hook) p.hook.v = 'deepkeys';
  for (const s of [dh, uk]) { const sets = withTakes(liveSets(s)); await loadSets(sets); assertRootsReady(sets); }
  const fs = 48000, sdU = 60 / uk.bpm / 4;
  return withStableAudioSums(async () => {
    const Ts = START + dhSteps * 60 / dh.bpm / 4 - 0.12, T0 = Ts + gap, len = Math.ceil((T0 + ukgBars * 16 * sdU + 1) * fs);
    const ctx = new OfflineAudioContext(2, len, fs), e = new Engine(ctx, dh, { realtime: false });
    await e.outputReady;
    let dhPhase = true, dhNotes = 0, ukgNotes = 0, queued = 0;
    const hook = e.hook;
    e.hook = function (...a) {
      if (dhPhase) { dhNotes++; if (a[0] > Ts) queued++; this.maskOnsets = []; } else ukgNotes++;
      return hook.apply(this, a);
    };
    let seq = new Sequencer(e, dh); place(seq, dh, dhFrom);
    let abs = dhFrom * 16, t = START;
    for (let i = 0; i < dhSteps; i++, abs++) { seq.tick(abs, t); t += e.stepDur; }
    e.flushUkgVowels();
    ctx.suspend(Math.floor(Ts * fs / 128) * 128 / fs).then(() => {
      dhPhase = false;
      e.panic();
      e.state = uk; e.applyAll();
      seq = new Sequencer(e, uk); seq.startAt(ukgFrom * 16, T0); place(seq, uk, ukgFrom);
      let a = ukgFrom * 16, tt = T0;
      const to = (ukgFrom + ukgBars) * 16, q = 128 / fs;
      const ahead = () => {
        for (const stop = Math.min(to, a + 32); a < stop; a++) { seq.tick(a, tt); tt += e.stepDur; }
        e.flushUkgVowels();
        if (a >= to) return;
        const at = Math.floor((tt - 0.5) / q) * q;
        if (at > ctx.currentTime + q) ctx.suspend(at).then(() => { ahead(); ctx.resume(); }); else ahead();
      };
      ahead(); ctx.resume();
    });
    const buf = await ctx.startRendering(), from = Math.floor(T0 * fs), n = buf.length - from;
    const pcm = new Float32Array(n * 2); pcm.set(buf.getChannelData(0).subarray(from)); pcm.set(buf.getChannelData(1).subarray(from), n);
    const sha = [...new Uint8Array(await crypto.subtle.digest('SHA-256', pcm.buffer))].map((b) => b.toString(16).padStart(2, '0')).join('');
    return { sha, seconds: n / fs, dhNotes, queued, ukgNotes, carved: ['oh', 'ride', 'perc'].some((id) => e.ch[id].riffCarve) };
  });
}

// Every hook in the song plays the piano riff, section variants included.
export const forceRiff = (s) => { for (const p of s.patterns) for (const h of [p.hook, ...(p.at || []).map((v) => v.hook)]) if (h) h.v = 'deepkeys'; return s; };

// Generate Next on a Deep House riff: the scheduler runs `lead` seconds ahead of the audio, and on the downbeat the queued UKG
// song lands the way main.js landSong does (state swapped in place, sequencer reset, handoffIn), so Sequencer.advanceBar
// sees the new style. `bare` keeps Deep House from ever inserting a riff carve, for the reference render; `keep` skips the
// carve release and `stay` never switches, to check what the release leaves before the downbeat. `noHold` drops
// cancelAndHoldAtTime (Firefox); `pause` / `stop` press Pause (the rollback, then panic) or Stop that many seconds before the
// downbeat. `stale` (with `stay`) releases the carves for that bar of the Deep House set, which carries on, as a chain bar back from another
// style does when advanceBar still reads the previous bar's style. Every automation call on a carve filter's gain after the switch is logged, with the audio time it was made at.
export async function barSwitch({ dhSeed = 11, dhFrom = 80, dhBars = 2, ukgSeed = 9359, ukgSeconds = 8.5, lead = 0.1, quiet = true, bare = false, stay = false, keep = false, noHold = false, pause = null, stop = null, stale = false } = {}) {
  const dh = song('deephouse', dhSeed), uk = forceRiff(song('ukg', ukgSeed));
  if (quiet) {
    for (const p of dh.patterns) for (const id of QUIET) if (p.steps?.[id]) p.steps[id] = p.steps[id].map(() => 0);
    for (const id of QUIET) if (dh.params?.[id]) dh.params[id].level = 0;
  }
  uk.chainOn = false; uk.current = Math.max(0, uk.patterns.findIndex((p) => p.hm && p.hook));
  for (const s of [dh, uk]) { const sets = withTakes(liveSets(s)); await loadSets(sets); assertRootsReady(sets); }
  const fs = 48000, sdD = 60 / dh.bpm / 4, sdU = 60 / uk.bpm / 4, steps = dhBars * 16;
  const P = AudioParam.prototype, hold = P.cancelAndHoldAtTime, calls = [], carves = new Set(), saved = {};
  let ctx = null, phase = 'switch';
  const log = (param, m, at, v) => { if (carves.has(param)) calls.push({ param, m, at, v, now: ctx.currentTime, phase }); };
  for (const [m, i] of [['setValueAtTime', 1], ['linearRampToValueAtTime', 1], ['exponentialRampToValueAtTime', 1], ['setTargetAtTime', 1], ['setValueCurveAtTime', 1], ['cancelScheduledValues', 0], ['cancelAndHoldAtTime', 0]]) {
    const f = P[m]; if (!f) continue; saved[m] = f;
    P[m] = function (...a) { log(this, m, +a[i], i ? a[0] : null); return f.apply(this, a); };
  }
  const value = Object.getOwnPropertyDescriptor(P, 'value');
  Object.defineProperty(P, 'value', { ...value, set(v) { log(this, 'value', null, v); value.set.call(this, v); } });
  if (noHold) P.cancelAndHoldAtTime = undefined;
  try { return await withStableAudioSums(async () => {
    const T0 = START + steps * sdD, len = Math.ceil((T0 + ukgSeconds + 0.5) * fs);
    ctx = new OfflineAudioContext(2, len, fs); const e = new Engine(ctx, dh, { realtime: false });
    await e.outputReady;
    if (keep) e.releaseRiffCarves = () => {};
    if (bare) { e.riffCarveFor = () => null; e.chordCarveFor = (out) => out; }
    let ukg = false, dhNotes = 0, ukgNotes = 0, carvedAtSwitch = false;
    const hook = e.hook;
    e.hook = function (...a) { if (ukg) ukgNotes++; else dhNotes++; return hook.apply(this, a); };
    const seq = new Sequencer(e, dh); place(seq, dh, dhFrom);
    if (stale !== false) {
      const advance = seq.advanceBar;
      seq.advanceBar = function (a, at, ...r) { advance.call(this, a, at, ...r); if (a === (dhFrom + stale) * 16) e.releaseRiffCarves(true, at); };
    }
    let abs = dhFrom * 16, t = START;
    const end = (dhFrom * 16 + steps) + Math.ceil(ukgSeconds / sdU), q = 128 / fs;
    const land = () => {
      carvedAtSwitch = ['oh', 'ride', 'perc'].some((id) => e.ch[id].riffCarve);
      for (const f of e.carveFilters?.() || []) carves.add(f.gain);
      saved.state = JSON.parse(JSON.stringify(dh));
      const next = JSON.parse(JSON.stringify(uk));
      for (const k of Object.keys(dh)) if (!(k in next)) delete dh[k];
      Object.assign(dh, next);
      Object.assign(seq, { origin: abs, chainPos: 0, cur: dh.current, queued: null, acidPrevSlide: false, dropNext: false });
      e.editableHits.length = 0;
      e.handoffIn(t);
      if (e.recLock) e.recLock = new Map();
      ukg = true;
    };
    let act = pause ?? stop, halted = false;
    const press = () => {
      phase = 'press';
      if (pause != null) { for (const k of Object.keys(dh)) delete dh[k]; Object.assign(dh, saved.state); e.applyAll({ cancelScheduled: true }); }
      e.panic();
      halted = true;
    };
    const step = () => {
      if (halted) return;
      for (; abs < end && t < ctx.currentTime + lead + 1e-9; abs++) {
        if (!ukg && !stay && abs === dhFrom * 16 + steps) land();
        seq.tick(abs, t); t += e.stepDur;
      }
      e.flushUkgVowels();
      if (abs >= end) return;
      const at = Math.ceil((t - lead) / q) * q;
      if (act != null && ukg && T0 - act <= at) {
        const when = Math.max(Math.ceil((T0 - act) / q) * q, Math.floor(ctx.currentTime / q + 1e-9) * q + q);
        act = null; ctx.suspend(when).then(() => { press(); ctx.resume(); }); return;
      }
      ctx.suspend(at).then(() => { step(); ctx.resume(); });
    };
    step();
    const buf = await ctx.startRendering(), cut = Math.floor(T0 * fs), n = buf.length - cut;
    const digest = async (a, b) => {
      const pcm = new Float32Array((b - a) * 2); pcm.set(buf.getChannelData(0).subarray(a, b)); pcm.set(buf.getChannelData(1).subarray(a, b), b - a);
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', pcm.buffer))].map((x) => x.toString(16).padStart(2, '0')).join('');
    };
    // Calls on a carve made before the downbeat that act before it: a write at the current time, or an event earlier than T0.
    const early = calls.filter((c) => c.phase === 'switch' && c.now < T0 && (c.at === null || c.at < T0 - 1e-9)).length;
    const zeroed = carves.size > 0 && [...carves].every((g) => calls.some((c) => c.param === g && c.phase === 'press' && c.m === 'value' && c.v === 0 && c.now < T0));
    return { before: await digest(0, cut), after: await digest(cut, buf.length), seconds: n / fs, dhNotes, ukgNotes, carvedAtSwitch,
      carved: ['oh', 'ride', 'perc'].some((id) => e.ch[id].riffCarve), early, carves: carves.size, zeroed, swapLeft: !!e.carveSwap };
  }); } finally {
    for (const [m, f] of Object.entries(saved)) if (m !== 'state') P[m] = f;
    P.cancelAndHoldAtTime = hold;
    Object.defineProperty(P, 'value', value);
  }
}
