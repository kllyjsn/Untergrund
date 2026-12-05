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
    return { sha, seconds: n / fs, dhNotes, queued, ukgNotes, carved: ['oh', 'ride', 'perc'].some((id) => e.ch[id].riffCarve) || !!e.chordCarves };
  });
}
