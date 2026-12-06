// Generate Next into Hard Techno: every value hardSection's first tick writes (section gain, the bell, each channel
// level) is recorded frame by frame across the downbeat, by mirroring its automation onto a gain fed with 1.0.
import { Engine, Sequencer, parseChain } from '/js/engine.js';
import { TRACK_IDS } from '/js/params.js';
import { liveSets, loadSets, withTakes, assertRootsReady } from '/js/livekit.js';
import { song } from '/test/audio-quality-page.js';
import { withStableAudioSums } from '/test/stable-audio-sums.js';

const START = 0.05, METHODS = ['setValueAtTime', 'linearRampToValueAtTime', 'exponentialRampToValueAtTime', 'setTargetAtTime', 'cancelScheduledValues', 'cancelAndHoldAtTime', 'setValueCurveAtTime'];
const place = (seq, s, bar) => { const c = s.chainOn ? parseChain(s.chain) : []; if (bar && c.length > 1) { seq.chainPos = bar; seq.cur = c[(bar - 1) % c.length]; } };

function mirror(ctx, params) {
  const m = ctx.createChannelMerger(2 + params.length), one = ctx.createConstantSource(), P = AudioParam.prototype, d = Object.getOwnPropertyDescriptor(P, 'value');
  one.start(0); m.connect(ctx.destination);
  params.forEach((prm, i) => {
    const g = ctx.createGain(); g.gain.value = prm.value; one.connect(g).connect(m, 0, 2 + i);
    for (const k of METHODS) if (P[k]) prm[k] = function (...a) { g.gain[k](...a); return P[k].apply(this, a); };
    Object.defineProperty(prm, 'value', { get() { return d.get.call(this); }, set(v) { d.set.call(g.gain, v); d.set.call(this, v); } });
  });
}

// switches: [[bar, style, seed], ...] relative to aFrom; pause: seconds before the last switch's downbeat.
async function render(o) {
  // noHold: the browser has no cancelAndHoldAtTime (Firefox).
  const P = AudioParam.prototype, hold = P.cancelAndHoldAtTime;
  if (o.noHold) delete P.cancelAndHoldAtTime;
  try { return await play(o); } finally { if (o.noHold) P.cancelAndHoldAtTime = hold; }
}

async function play({ a, aSeed, aFrom, switches, lead = 0.42, pause = null, after = 0.1, staleTrim = null }) {
  const songs = [song(a, aSeed), ...switches.map(([, s, n]) => song(s, n))];
  for (const s of songs) { const sets = withTakes(liveSets(s)); await loadSets(sets); assertRootsReady(sets); }
  const A = songs[0], fs = 48000, sd = 60 / A.bpm / 4, lastBar = switches.at(-1)[0];
  return withStableAudioSums(async () => {
    const T0 = START + lastBar * 16 * sd, names = ['secGain', 'bell', ...TRACK_IDS];
    const ctx = new OfflineAudioContext(2 + names.length, Math.ceil((T0 + after) * fs), fs);
    const e = new Engine(ctx, A, { realtime: false });
    await e.outputReady;
    mirror(ctx, [e.secGain.gain, e.tonePeak.gain, ...TRACK_IDS.map((id) => e.ch[id].level.gain)]);
    const seq = new Sequencer(e, A); place(seq, A, aFrom);
    let abs = aFrom * 16, t = START, stopped = false, old = null;
    const at = new Map(switches.map(([bar, , , stop], i) => [aFrom * 16 + bar * 16, [songs[i + 1], stop]])), end = aFrom * 16 + lastBar * 16 + 16, q = 128 / fs;
    let beat = T0;
    const lastAbs = aFrom * 16 + switches.at(-1)[0] * 16;
    const land = (B, stop) => {
      beat = t;
      if (stop) { e.panic(); e.playingPattern = null; }
      old = JSON.parse(JSON.stringify(e.state));
      const next = JSON.parse(JSON.stringify(B));
      for (const k of Object.keys(A)) if (!(k in next)) delete A[k];
      Object.assign(A, next);
      const chain = A.chainOn ? parseChain(A.chain) : [];
      A.current = chain.length ? chain[0] : A.current;
      Object.assign(seq, { origin: abs, chainPos: 0, cur: A.current, queued: null, acidPrevSlide: false, dropNext: false });
      e.editableHits.length = 0; if (stop) e.applyAll(); else e.handoffIn(t); if (e.recLock) e.recLock = new Map();
      if (staleTrim) e.trimApplied = staleTrim;
      if (pause != null && abs === lastAbs) ctx.suspend(Math.floor((t - pause) / q) * q).then(() => { stopped = true; e.state = old; e.applyAll({ cancelScheduled: true }); ctx.resume(); });
    };
    const step = () => {
      if (stopped) return;
      for (; abs < end && t < ctx.currentTime + lead + 1e-9; abs++) { if (at.has(abs)) land(...at.get(abs)); seq.tick(abs, t); t += e.stepDur; }
      if (abs < end) ctx.suspend(Math.ceil((t - lead) / q) * q).then(() => { step(); ctx.resume(); });
    };
    step();
    const buf = await ctx.startRendering(), cut = Math.round(beat * fs);
    return { cut, fs, values: Object.fromEntries(names.map((n, i) => [n, buf.getChannelData(2 + i)])) };
  });
}

// Per value, from 2 frames before the downbeat to 80 ms after: the change, the biggest single-frame step as a share of
// it, and how far the value strays outside the before/after range (a dip).
export async function firstTick(o) {
  const { cut, fs, values } = await render(o), w = Math.round(0.08 * fs), r = (v) => +v.toPrecision(4), out = {};
  for (const [n, x] of Object.entries(values)) {
    const v0 = x[cut - 2], v1 = x[cut + w], lo = Math.min(v0, v1), hi = Math.max(v0, v1);
    let step = 0, stray = 0, moved = 0;
    for (let j = cut - 2; j < cut + w; j++) {
      step = Math.max(step, Math.abs(x[j + 1] - x[j])); stray = Math.max(stray, lo - x[j + 1], x[j + 1] - hi); moved = Math.max(moved, Math.abs(x[j + 1] - v0));
    }
    const change = Math.abs(v1 - v0);
    let late = 0, lateAt = 0, lateQ = 0; for (let j = cut + Math.round(0.024 * fs); j < cut + w; j++) { const dd = Math.abs(x[j + 1] - x[j]); if ((j + 1) % 128 === 0) { if (dd > lateQ) lateQ = dd; continue; } if (dd > late) { late = dd; lateAt = j + 1 - cut; } }
    out[n] = { before: r(v0), after: r(v1), change: r(change), moved: r(moved), stepShare: change > 1e-4 ? r(step / change) : 0, stray: r(stray), lateStep: r(late), lateQ: r(lateQ), lateMs: r(lateAt / fs * 1000), local: r(Math.abs(x[cut + lateAt - 1] - x[cut + lateAt - 2])) };
  }
  return out;
}
