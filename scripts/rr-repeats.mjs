// Adjacent take repeats per style, inside a bar and across a bar line: play each song through the real Sequencer with a stub engine, send every
// kick, snare, hat and ride trigger through Engine.sampledHit (with the bar's hit count when the engine has countHit), and count
// consecutive hits of one voice that play the same sample, skipping layers that only ever play one file in that song.
// "same" pairs sit in one bar; "cross" pairs are a bar's first hit after the previous bar's last. Usage: node scripts/rr-repeats.mjs [root] [bars]
const root = new URL(process.argv[2] ? `file://${process.argv[2].replace(/\/?$/, '/')}` : '../', import.meta.url);
const bars = Number(process.argv[3] || 32), seeds = [1, 2, 3, 42];
const eng = await import(new URL('js/engine.js', root)), { freshSong } = await import(new URL('js/state.js', root));
const styles = ['rnb', 'boombap', 'neosoul', 'pop', 'rock', 'jazzfunk', 'breaks', 'deephouse', 'swing', 'ukg'];
for (const style of styles) {
  const n = {};
  for (const seed of seeds) {
    const song = freshSong(style, seed), last = {}, hits = [], family = (name) => (name.startsWith('snare') ? 'snare' : name.replace(/_\d+$/, '')), takes = {};
    let abs = 0;
    const o = { stepDur: 0.125, harm: null, playbackStyle: style, state: song, playingPattern: null, rr: 0, rrs: null, hitAt: null, hitCount: null, curHit: null };
    const e = new Proxy(o, { get: (t, k) => (k in t ? t[k] : (...a) => {
      if (k === 'liveHit') hits.push([abs >> 4, a[2], a[1]]);
      if (k !== 'trigger') return;
      o.curHit = eng.countHit ? eng.countHit(e, a[0], a[2]) : null;
      if (['kick', 'snare', 'ch', 'oh', 'ride'].includes(a[0])) eng.Engine.prototype.sampledHit.call(e, {}, a[0], a[1], a[2], 1);
      o.curHit = null;
    }), set: (t, k, v) => ((t[k] = v), true) });
    const seq = new eng.Sequencer(e, song);
    for (abs = 0; abs < 16 * bars; abs++) seq.tick(abs, abs * 0.125);
    for (const [, , name] of hits) (takes[family(name)] ||= new Set()).add(name);
    for (const [bar, id, name] of hits) {
      if (takes[family(name)].size < 2) continue;
      const p = last[id];
      const c = (n[id] ||= [0, 0, 0, 0]);
      if (p?.[0] === bar) { c[0]++; c[1] += p[1] === name; } else if (p?.[0] === bar - 1) { c[2]++; c[3] += p[1] === name; }
      last[id] = [bar, name];
    }
  }
  const c = (id) => n[id] || [0, 0, 0, 0];
  console.log(`${style}\t${['kick', 'snare', 'ch', 'oh', 'ride'].map((id) => `${id} same ${c(id)[1]}/${c(id)[0]} cross ${c(id)[3]}/${c(id)[2]}`).join('\t')}`);
}
