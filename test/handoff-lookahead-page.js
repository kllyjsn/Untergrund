// Generate Next: song B lands on a downbeat of song A while the scheduler runs one lookahead ahead of the audio, the way
// landSong does. Compares the outgoing song's last 300 ms against continuous playback of A.
import { Engine, Sequencer, parseChain } from '/js/engine.js';
import { liveSets, loadSets, withTakes, assertRootsReady } from '/js/livekit.js';
import { song } from '/test/audio-quality-page.js';
import { withStableAudioSums } from '/test/stable-audio-sums.js';

const START = 0.05;
const place = (seq, s, bar) => { const c = s.chainOn ? parseChain(s.chain) : []; if (bar && c.length > 1) { seq.chainPos = bar; seq.cur = c[(bar - 1) % c.length]; } };

async function render({ a, aSeed, aFrom, b, bSeed, bars = 2, lead = 0.1, stay = false, after = 0.1 }) {
  const A = song(a, aSeed), B = song(b, bSeed);
  for (const s of [A, B]) { const sets = withTakes(liveSets(s)); await loadSets(sets); assertRootsReady(sets); }
  const fs = 48000, steps = bars * 16, sd = 60 / A.bpm / 4;
  return withStableAudioSums(async () => {
    const T0 = START + steps * sd, ctx = new OfflineAudioContext(2, Math.ceil((T0 + after) * fs), fs);
    const e = new Engine(ctx, A, { realtime: false });
    await e.outputReady;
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
      for (; abs < end && t < ctx.currentTime + lead + 1e-9; abs++) { if (!stay && abs === sw) land(); seq.tick(abs, t); t += e.stepDur; }
      e.flushUkgVowels?.();
      if (abs < end) ctx.suspend(Math.ceil((t - lead) / q) * q).then(() => { step(); ctx.resume(); });
    };
    step();
    return { buf: await ctx.startRendering(), cut: Math.floor(T0 * fs), fs };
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
