// Minimal standalone player for public pages: plays a stored song state through the real engine, once through its arrangement.
import { Engine, Sequencer, parseChain } from './engine.js';
import { sanitize, refreshSong } from './state.js';
import { liveSet, liveSets, loadSets, setsReady, withTakes } from './livekit.js';
import { createPlaybackAnalytics } from './playback-analytics.js';
import { resumeStep } from './media-session.js';
import { trackTiming } from './track-timing.js';

// The song as it plays: untouched GENERATE songs come back through today's generator (refreshSong).
export const songOf = (raw) => refreshSong(sanitize(raw));

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function songBars(state) {
  const chain = state.chainOn ? parseChain(state.chain) : [];
  return chain.length ? Math.min(chain.length, 128) : 8;
}

export function createPlayer({ onStart = () => {}, onBar = () => {}, onTime = () => {}, onEnd = () => {} } = {}) {
  const analytics = createPlaybackAnalytics();
  let ctx = null, engine = null, seq = null, state = null, timer = 0, playing = false, abs = 0, nextTime = 0, total = 0, media = null;
  let pending = null, tuningTimer = 0, playback = 0;
  let pausedStep = null, resumeLocks = null, release = '', timing = null, startedAt = 0, fromSeconds = 0;
  const duration = () => timing?.at(total * 16) || 0;
  const position = () => pausedStep !== null ? timing.at(pausedStep) : playing && !pending
    ? Math.min(duration(), fromSeconds + Math.max(0, ctx.currentTime - startedAt - (engine.syncLatency || 0))) : 0;
  const ensure = (s) => {
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
      engine = new Engine(ctx, s, { trackQueuedNotes: true });
      if (isIOS() && ctx.createMediaStreamDestination) {
        const route = ctx.createMediaStreamDestination();
        try { engine.out.disconnect(ctx.destination); } catch { engine.out.disconnect(); if (engine.analyser) engine.out.connect(engine.analyser); }
        engine.out.connect(route);
        media = Object.assign(document.createElement('audio'), { autoplay: true, srcObject: route.stream });
        media.setAttribute('playsinline', '');
        media.style.display = 'none';
        document.body.append(media);
      }
      seq = new Sequencer(engine, s);
    }
    if (ctx.state !== 'running') ctx.resume();
    media?.play().catch(() => {});
  };
  const tick = () => {
    if (!playing) return;
    onTime(position(), duration());
    while (nextTime < ctx.currentTime + 0.12) {
      if (abs >= total * 16) {
        if (ctx.currentTime > nextTime + 0.3) { stop('complete'); onEnd(); }
        return;
      }
      if (abs % 16 === 0) {
        const bar = abs / 16, at = nextTime, run = playback;
        setTimeout(() => playback === run && onBar(bar, total), Math.max(0, (at + (engine.syncLatency || 0) - ctx.currentTime) * 1000));
      }
      seq.tick(abs, nextTime);
      nextTime += engine.stepDur;
      abs++;
    }
  };
  function begin(step, sets, locked = null) {
    engine.state = state; seq.s = state; engine.applyAll();
    // Retain the exact instrument choices across a pause, even if a late download finished.
    engine.recLock = locked || new Map(sets.map((name) => [name, !!liveSet(name)]));
    const chain = state.chainOn ? parseChain(state.chain) : [];
    total = songBars(state); timing = trackTiming(state, { loopBars: 8 });
    abs = step;
    seq.cur = chain.length ? chain[0] : state.current;
    seq.queued = null; seq.chainPos = 0; seq.acidPrevSlide = false; seq.finished = false;
    nextTime = ctx.currentTime + 0.08;
    if (locked) seq.startAt(step, nextTime);
    startedAt = nextTime; fromSeconds = timing.at(step);
    const steps = total * 16;
    if (release) analytics.start({ surface: 'public', trackId: release }, { ctx, at: nextTime, from: step / steps,
      progress: () => (abs - Math.max(0, nextTime - ctx.currentTime) / engine.stepDur) / steps });
    timer = setInterval(tick, 25);
    tick();
    onStart(step / 16);
  }
  function play(raw, releaseId) {
    if (playing || pausedStep !== null) stop('skip');
    state = songOf(raw);
    release = releaseId;
    ensure(state);
    playing = true;
    const sets = withTakes(liveSets(state));
    const start = pending = () => {
      if (pending !== start) return;
      clearTimeout(tuningTimer); pending = null;
      begin(0, sets);
    };
    if (setsReady(sets)) start();
    else {
      tuningTimer = setTimeout(start, 8000);
      loadSets(sets).then(start, start);
    }
  }
  function stop(outcome) {
    analytics.end(outcome);
    playing = false;
    pausedStep = null; resumeLocks = null;
    playback++;
    clearTimeout(tuningTimer); pending = null;
    clearInterval(timer);
    engine?.panic();
  }
  function pause() {
    if (!playing) return;
    if (pending) { stop(); return; }
    const step = resumeStep({ next: abs, ahead: nextTime - ctx.currentTime + (engine.syncLatency || 0), stepSec: engine.stepDur, barLen: timing.barLen });
    const locked = engine.recLock;
    stop();
    pausedStep = step; resumeLocks = locked;
    onTime(position(), duration());
  }
  function resume() {
    if (pausedStep === null) return;
    const step = pausedStep, locked = resumeLocks;
    ensure(state);
    pausedStep = null; playing = true;
    begin(step, [], locked);
  }
  return { play, pause, resume, stop, get paused() { return pausedStep !== null; }, get position() { return position(); },
    get playing() { return playing; }, get loading() { return !!pending; }, get analyser() { return engine?.analyser; },
    duration: (raw) => { const s = songOf(raw); return trackTiming(s, { loopBars: 8 }).at(songBars(s) * 16); } };
}
