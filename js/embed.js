// Compact iframe player for /embed.html?s=<code> or ?t=<id>. Plays the song live in the listener's browser.
import { Engine, Sequencer, parseChain } from './engine.js';
import { STYLES } from './state.js';
import { fetchReleaseTrack } from './account.js';
import { drawArtwork } from './artwork.js';
import { readShareParams, decodeSong, normalizeSong, songLink, embedCode, creditLine } from './share-code.js';
import { liveSets, loadSets } from './livekit.js';
import { createPlaybackAnalytics } from './playback-analytics.js';
import { compose } from './classical.js';
import { resumeStep } from './media-session.js';
import { trackTiming, trackSection, formatTime } from './track-timing.js';
import { track as trackEvent } from './analytics.js';

const $ = (id) => document.getElementById(id);
const track = (name, props = {}) => { try { window.untergrundTrack?.(name, props); } catch {} };
const params = readShareParams(location);
const analytics = createPlaybackAnalytics();
const pageLink = params ? songLink(location.origin, params) : location.origin;
$('open').href = pageLink;

let song = null, ctx = null, engine = null, seq = null, timer = 0, abs = 0, next = 0, playing = false, loading = false, media = null, run = 0;
let pausedStep = null, timing = null, clockAt = 0, clockFrom = 0, ended = false, lastBar = -1;

function paintControls() {
  const action = loading ? 'Loading instruments' : playing ? 'Pause' : pausedStep !== null ? 'Resume' : 'Play';
  document.body.classList.toggle('on', playing);
  $('play').disabled = !song || loading;
  $('play').setAttribute('aria-label', action);
  $('play').title = pausedStep !== null ? 'Resume from the start of this bar' : action;
  $('play').setAttribute('aria-busy', String(loading));
  $('stop').disabled = !playing && !loading && pausedStep === null;
  $('stop').textContent = loading ? 'CANCEL' : 'STOP';
  $('stop').setAttribute('aria-label', loading ? 'Cancel loading' : 'Stop');
  $('state').textContent = loading ? 'LOADING INSTRUMENTS' : playing ? 'NOW PLAYING' : pausedStep !== null ? 'PAUSED' : ended ? 'FINISHED' : 'READY TO PLAY';
}
function paintClock() {
  if (!timing) return;
  const duration = timing.finite ? timing.duration : null;
  const elapsed = pausedStep !== null ? timing.at(pausedStep) : playing
    ? clockFrom + Math.max(0, ctx.currentTime - clockAt - (engine.syncLatency || 0)) : ended ? duration || 0 : 0;
  const text = `${formatTime(duration ? Math.min(duration, elapsed) : elapsed)}${duration ? ` / ${formatTime(duration)}` : timing.waiting ? ' / —' : ' · LOOP'}`;
  if ($('time').textContent !== text) $('time').textContent = text;
  const step = pausedStep ?? (playing ? Math.max(0, abs - Math.max(0, next - ctx.currentTime + (engine.syncLatency || 0)) / engine.stepDur) : ended ? timing.steps - 1 : 0);
  const bar = Math.floor(step / timing.barLen);
  if (bar !== lastBar) { lastBar = bar; $('section').textContent = trackSection(song.state, step); }
  const progress = duration ? Math.min(1, elapsed / duration) : timing.steps ? (step % timing.steps) / timing.steps : 0;
  $('bar').style.width = `${progress * 100}%`;
}

function ensureAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  if (ctx) { if (ctx.state !== 'running') ctx.resume(); if (media?.paused) media.play().catch(() => {}); return; }
  ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'playback' });
  engine = new Engine(ctx, song.state, { trackQueuedNotes: true });
  if (/iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) {
    const route = ctx.createMediaStreamDestination();
    try { engine.out.disconnect(ctx.destination); } catch { engine.out.disconnect(); }
    engine.out.connect(route);
    media = Object.assign(document.createElement('audio'), { autoplay: true, srcObject: route.stream });
    media.setAttribute('playsinline', '');
    document.body.append(media);
    media.play().catch(() => {});
  }
  seq = new Sequencer(engine, song.state);
}

function schedule() {
  if (!playing) return;
  while (next < ctx.currentTime + 0.12) {
    seq.tick(abs, next); next += engine.stepDur; abs++;
    if (seq.finished) {
      const current = run; seq.finished = false; clearInterval(timer);
      setTimeout(() => playing && run === current && stop('complete'), Math.max(0, next - ctx.currentTime + 2.5) * 1000);
      break;
    }
  }
  paintClock();
}

async function play() {
  if (loading) return;
  const current = ++run, resume = pausedStep;
  loading = true;
  paintControls();
  try {
    ensureAudio();
    const st = song.state;
    await loadSets(liveSets(st)).catch(() => {});
    if (run !== current) return; // Stop/cancel must win over a late instrument download.
    const chain = st.chainOn ? parseChain(st.chain) : [];
    abs = 0; seq.cur = chain.length ? chain[0] : st.current; seq.chainPos = 0; seq.queued = null; seq.finished = false;
    next = ctx.currentTime + 0.08;
    if (resume !== null) { abs = resume; seq.startAt(abs, next); }
    const score = st.patterns[seq.cur]?.score ? compose(st.patterns[seq.cur].score) : null;
    const steps = score ? score.at.length : chain.length * 16;
    const expectedSeconds = (score ? score.tempo.reduce((a, b) => a + b, 0) : steps) * 15 / st.bpm;
    analytics.start({ surface: 'embed', ...(params.code ? { genre: song.style } : { trackId: params.id }) },
      { ctx, at: next, from: steps ? abs / steps : null, expectedSeconds,
        progress: () => steps ? (abs - Math.max(0, next - ctx.currentTime) / engine.stepDur) / steps : null });
    timing = trackTiming(st, { loopBars: 8 });
    clockAt = next; clockFrom = timing.at(abs); pausedStep = null; ended = false; lastBar = -1;
    playing = true; timer = setInterval(schedule, 25); schedule();
    track('embed_play', { style: song.style });
  } catch { if (run === current) { stop(); $('state').textContent = 'COULD NOT START AUDIO'; } }
  finally { if (run === current) { loading = false; paintControls(); } }
}

function stop(outcome) {
  analytics.end(outcome);
  run++; loading = false; pausedStep = null; ended = outcome === 'complete';
  playing = false; clearInterval(timer); engine?.panic();
  paintControls(); paintClock();
}

function pause() {
  if (!playing) return;
  const step = resumeStep({ next: abs, ahead: next - ctx.currentTime + (engine.syncLatency || 0), stepSec: engine.stepDur, barLen: timing.barLen });
  stop(); pausedStep = step;
  paintControls(); paintClock();
}
$('play').onclick = () => (playing ? pause() : play());
$('stop').onclick = () => stop();
$('link').onclick = async (e) => {
  const button = e.currentTarget;
  try {
    await navigator.clipboard.writeText(pageLink);
    trackEvent('share_link_copied', { what: params.id ? 'public_track' : 'song' });
    button.textContent = 'COPIED';
    setTimeout(() => { button.textContent = 'COPY LINK'; }, 1500);
  } catch { prompt('Copy the link:', pageLink); }
};
$('copy').onclick = async () => {
  const code = embedCode(location.href, song?.title);
  try { await navigator.clipboard.writeText(code); $('copy').textContent = 'COPIED'; setTimeout(() => { $('copy').textContent = 'COPY EMBED'; }, 1500); }
  catch { prompt('Copy the embed code:', code); }
};

(async () => {
  try {
    song = params?.code ? await decodeSong(params.code)
      : params?.id ? normalizeSong(await fetchReleaseTrack(params.id))
      : null;
  } catch { song = null; }
  if (!song) { $('title').textContent = 'Song not found'; $('meta').textContent = 'Open UNTERGRUND to make your own.'; return; }
  $('link').disabled = false;
  document.title = `${song.title} · ${song.artist} · UNTERGRUND`;
  $('title').textContent = song.title;
  $('meta').textContent = [`${song.artist} · ${STYLES[song.style]?.name || ''} · ${song.state.bpm} BPM`, creditLine(song.remixOf)].filter(Boolean).join(' · ');
  $('meta').title = $('meta').textContent;
  $('title').title = song.title;
  $('art').append(drawArtwork(song.state, { title: song.title, style: STYLES[song.style]?.name, size: 240 }));
  if (params?.id && STYLES[song.style]?.family === 'CLASSICAL') $('open').href = songLink(location.origin, { ...params, release: false });
  timing = trackTiming(song.state, { loopBars: 8 });
  paintControls(); paintClock();
})();
