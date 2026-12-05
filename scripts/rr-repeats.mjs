// Same-bar adjacent take repeats per style: play each song through the real Sequencer with a stub engine, send every
// kick and snare trigger through Engine.sampledHit (with the bar's hit count when the engine has countHit), and count
// adjacent hits of one voice in one bar that play the same sample file. Usage: node scripts/rr-repeats.mjs [root] [bars]
const root = new URL(process.argv[2] ? `file://${process.argv[2].replace(/\/?$/, '/')}` : '../', import.meta.url);
const bars = Number(process.argv[3] || 32), seeds = [1, 2, 3, 42];
const eng = await import(new URL('js/engine.js', root)), { freshSong } = await import(new URL('js/state.js', root));
const styles = ['rnb', 'boombap', 'neosoul', 'pop', 'rock', 'jazzfunk', 'breaks', 'deephouse', 'swing', 'ukg'];
for (const style of styles) {
  const n = { kick: [0, 0], snare: [0, 0] };
  for (const seed of seeds) {
    const song = freshSong(style, seed), last = {};
    let abs = 0;
    const o = { stepDur: 0.125, harm: null, playbackStyle: style, state: song, playingPattern: null, rr: 0, rrs: null, hitAt: null, hitCount: null, curHit: null };
    const e = new Proxy(o, { get: (t, k) => (k in t ? t[k] : (...a) => {
      if (k === 'liveHit') { const id = a[2], p = last[id]; if (p?.[0] === abs >> 4) { n[id][0]++; n[id][1] += p[1] === a[1]; } last[id] = [abs >> 4, a[1]]; }
      if (k !== 'trigger') return;
      o.curHit = eng.countHit ? eng.countHit(e, a[0]) : null;
      if (a[0] === 'kick' || a[0] === 'snare') eng.Engine.prototype.sampledHit.call(e, {}, a[0], a[1], a[2], 1);
      o.curHit = null;
    }), set: (t, k, v) => ((t[k] = v), true) });
    const seq = new eng.Sequencer(e, song);
    for (abs = 0; abs < 16 * bars; abs++) seq.tick(abs, abs * 0.125);
  }
  console.log(`${style}\tkick ${n.kick[1]}/${n.kick[0]}\tsnare ${n.snare[1]}/${n.snare[0]}`);
}
