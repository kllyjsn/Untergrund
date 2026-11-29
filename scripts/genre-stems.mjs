// Render aligned hook/backing excerpts for genre triage. Run from the repository root:
// node scripts/genre-stems.mjs OUT_DIR [style1,style2,...]
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { withChrome } from '../test/chrome.mjs';
import { STYLES } from '../js/state.js';

const [, , out, selected] = process.argv;
const styles = selected ? selected.split(',') : Object.keys(STYLES);
if (!out || styles.some((style) => !Object.hasOwn(STYLES, style))) throw new Error('Expected OUT_DIR and optional comma-separated STYLES keys');
await mkdir(out, { recursive: true });

async function renderExcerpt(style, seed) {
  const { song, plan, render } = await import('/test/audio-quality-page.js');
  const { router, stemList } = await import('/js/stems.js');
  const s = song(style, seed);
  if (s.patterns.some((p) => p.score)) return { reason: 'score has no routed hook stem' };
  const p = plan(s, 8), fixed = style === 'deephouse' ? { 2: 28, 11: 32, 42: 32 } : {};
  const from = fixed[seed] ?? p.peakBar, to = Math.min(p.bars, from + 8);
  const ids = stemList(s, p.bars), hook = ids.indexOf('hook');
  if (hook < 0) return { reason: 'no routed hook stem' };
  const frames = (t) => Math.round(t * 48000);
  const resonanceStart = frames(0.05), resonanceEnd = resonanceStart + frames(p.barTimes[to] - p.barTimes[from]);
  const r = router(ids), scheduled = new Set();
  const onEngine = (e) => {
    r.onEngine(e);
    const playHook = e.hook;
    e.hook = function (t, ...args) {
      scheduled.add(frames(t));
      return playHook.call(this, t, ...args);
    };
  };
  let buf;
  try {
    buf = await render(s, from, to, { channels: 2 * ids.length, tail: 0.5, onContext: r.onContext, onEngine });
  } finally {
    r.restore();
  }
  const starts = [...scheduled].sort((a, b) => a - b);
  const end = Math.min(buf.length, Math.max(resonanceEnd, (starts.at(-1) ?? 0) + frames(0.03)));
  const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const pcm = new Float32Array(end * 4);
  for (let i = 0, j = 0; i < end; i++, j += 4) {
    pcm[j] = ch[2 * hook][i];
    pcm[j + 1] = ch[2 * hook + 1][i];
    for (let k = 0; k < ids.length; k++) {
      if (k === hook) continue;
      pcm[j + 2] += ch[2 * k][i];
      pcm[j + 3] += ch[2 * k + 1][i];
    }
  }
  return { bars: [from, to], starts, resonanceStart, resonanceEnd, pcm: new Uint8Array(pcm.buffer).toBase64() };
}

let next = 0;
const jobs = styles.flatMap((style) => (style === 'deephouse' ? [2, 11, 42] : [11, 42, 1234]).map((seed) => [style, seed]));
const done = await withChrome(async (runs) => {
  await Promise.all(runs.map(async (run) => {
    while (next < jobs.length) {
      const [style, seed] = jobs[next++], { pcm, ...result } = await run(`(${renderExcerpt})(${JSON.stringify(style)}, ${seed})`);
      const path = join(out, `${style}-${seed}`);
      if (pcm) await writeFile(`${path}.f32`, Buffer.from(pcm, 'base64'));
      await writeFile(`${path}.json`, JSON.stringify({ style, seed, ...result }) + '\n');
      console.log(`${style}/${seed}: ${result.reason ?? `${result.starts.length} onsets`}`);
    }
  }));
  return true;
}, { pages: 3 });
if (!done) throw new Error('Chrome is required to render excerpts');
