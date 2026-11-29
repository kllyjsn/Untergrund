import assert from 'node:assert/strict';
import { withChrome } from './chrome.mjs';

// Music's queued-attack repro, isolated from pre-existing FX tails: a real kick
// scheduled after Pause must never start. The legacy negative control proves
// that this render can detect the attack; this is not a silent-input assertion.
async function renderQueued(style, seed, legacy) {
  const { Engine, Sequencer } = await import('/js/engine.js');
  const { defaultState, generate, applyOverrides, arrangement } = await import('/js/state.js');
  const { loadSets, liveSets } = await import('/js/livekit.js');
  const state = defaultState(), g = generate(style, seed);
  applyOverrides(state, g); state.patterns = arrangement(g.pattern, seed);
  state.artist = { style, seed }; state.chainOn = false; state.current = 0;
  state.solos.kick = true;
  state.patterns[0].steps.kick = Array.from({ length: 16 }, (_, i) => +(i === 0));
  await loadSets(liveSets(state));
  const rate = 48000, ctx = new OfflineAudioContext(2, rate, rate);
  const engine = new Engine(ctx, state, { realtime: false, trackQueuedNotes: true });
  await engine.outputReady;
  const seq = new Sequencer(engine, state);
  seq.startAt(0, .25); seq.tick(0, .25);
  // Like handoffIn: queue an incoming mix change too. Rollback must cancel the
  // automation, not merely assign the old AudioParam.value underneath it.
  engine.at = .35; state.master.volume = .1; engine.applyAll(); engine.at = 0;
  state.master.volume = .6;
  const queued = engine.queuedNotes.length;
  const suspension = ctx.suspend(.2), rendering = ctx.startRendering();
  await suspension;
  if (legacy) {
    const notes = engine.queuedNotes;
    engine.queuedNotes = null; engine.panic(); engine.queuedNotes = notes;
  } else { engine.panic(); engine.applyAll({ cancelScheduled: true }); }
  const remaining = engine.queuedNotes.length;
  await ctx.resume();
  const audio = await rendering;
  let peak = 0;
  for (let ch = 0; ch < audio.numberOfChannels; ch++) {
    const data = audio.getChannelData(ch);
    for (let i = .24 * rate; i < .65 * rate; i++) peak = Math.max(peak, Math.abs(data[i]));
  }
  return { queued, remaining, level: engine.master.gain.value, peakDb: 20 * Math.log10(Math.max(peak, 1e-12)) };
}
const pcm = await withChrome(async (run) => {
  const results = [];
  for (const [style, seed] of [['acid', 42], ['deephouse', 127]]) {
    const legacy = await run(`(${renderQueued.toString()})(${JSON.stringify(style)},${seed},true)`);
    const paused = await run(`(${renderQueued.toString()})(${JSON.stringify(style)},${seed},false)`);
    assert(legacy.queued > 0 && paused.queued > 0, style + ': actual scheduled sources registered');
    assert(legacy.peakDb > -60, style + ': negative control contains the late attack');
    assert.equal(paused.remaining, 0, style + ': Pause discards the scheduled source registry');
    assert(Math.abs(legacy.level - .1) < 1e-6, style + ': control really applies the scheduled incoming automation');
    assert(Math.abs(paused.level - .6) < 1e-6, style + ': rollback cancels the incoming mix automation');
    assert(paused.peakDb < legacy.peakDb - 35, style + ': no post-Pause kick attack');
    results.push({ style, legacyDb: legacy.peakDb, pausedDb: paused.peakDb });
  }
  return results;
});
if (pcm) console.log('Pause queued-attack PCM PASS', JSON.stringify(pcm));
else console.log('Pause queued-attack PCM SKIP: Chrome is unavailable');
