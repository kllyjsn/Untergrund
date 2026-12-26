import { track as trackEvent, reportError, playStarted, playStopped, did, signal, onTrack, flushEvents, listenerContext } from './analytics.js';
import { createPlaybackAnalytics, RELEASE_ID } from './playback-analytics.js';
import { assign as assignExperiment } from './experiments.js';
import { createListens, songFingerprint, promptHash, promptText, generationSettings } from './listen.js';
import { TRACKS, TRACK_IDS, TRACK_BY_ID, MIX_PARAMS, MASTER_PARAMS, KEYS, SCALES, PATTERN_NAMES, STEPS, formatValue, VOICE_HIDDEN } from './params.js';
import { Engine, Sequencer, parseChain, setStudioStyle } from './engine.js';
import { setChain } from './chain.js';
import { editGridStep, gridSteps } from './scope.js';
import { defaultState, generate, mutate, arrangement, songChain, applySongPlan, songFeel, songScale, applyOverrides, clone, save, load, sanitize, STYLES, MAJOR_STYLES, emptyPattern, emptyAcidStep, fitLyrics, refreshSong } from './state.js';
import { renderBars, bufferToWav } from './render.js';
import { exportButtons } from './export-ui.js';
import { encodeWav, rng } from './dsp.js';
import { knob, numBox, h, controlHooks } from './ui.js';
import { createHistory, gesture } from './undo.js';
import { openPublish } from './publish.js';
import { createSetRecorder, openSetCutter, openSongPublish, openJukebox, jukeboxPreviewSeconds, fmtTime, loadReplay } from './sets.js';
import { loadArtistProfile, openArtistStudio } from './artist.js';
import { openClub, loadAvatar, avatarNode, hostingRoom } from './club.js';
import { liveNowRow, watchLiveRooms, liveDirectory, fetchLiveRooms } from './live-rooms.js';
import { playTimeline, stopTimeline, prepareTimeline } from './live-sets.js';
import { trackTitle, fetchTrack, countPlay } from './crate.js';
import { radioOn, setRadio, nextUp } from './radio.js';
import { FEELS, FEEL_IDS, isFeel } from './feel.js';
import { createMiniPlayer } from './mini-player.js';
import { openLibrary } from './library.js';
import { createCloudLibrary, newLibraryId } from './cloud-library.js';
import { dropCard, pushOffer, guardPushOffer } from './drop.js';
import { initPush, onPushChange, recordDropPlay, shouldOffer } from './push.js';
import { getSample, prepareSample, onSample, loadAudioFile, startRecording, useSynthVox, restoreSample } from './sampler.js';
import { roomTransportPosition, syncAudioClock, transportResync, slewTransport, roomTransportCorrection } from './room-sync.js';
import { createRoomMediaSync, roomMediaLead, roomMediaTime } from './room-media-sync.js';
import { concertPanel, concertBar } from './concert.js';
import { preloadScore, scoreReady, loadPiano, prepareRoomScore } from './score-audio.js';
import { liveSets, loadSets, setsReady } from './livekit.js';
import { closePractice } from './practice-ui.js';
import { initMidi, midiStrip, midiClockStart, midiClockStep, midiClockStop } from './midi-studio.js';
import { openHum, melodyPanel, humButton, placeHook, humSeed } from './hum-ui.js';
import { restoreVoice } from './voice.js';
import { compose } from './classical.js';
import { songShape } from './song-shape.js';
import { HIPHOP, HIPHOP_STYLES } from './hiphop.js';
import { PIECE, loadPiece } from './repertoire.js';
import { followingRow } from './feed.js';
import { flagshipShelf } from './flagship.js';
import { compareArrangements, describeBar, describeDraft, syncLyrics } from './describe-ui.js';
import { firstSession } from './first-session.js';
import { vocalStem } from './sing.js';
import { songState } from './song-spec.js';
import { fetchReleaseTrack, getAccount, onAccount } from './account.js';
import { openListenerAccount } from './listener-account.js';
import { openShare, openSharedLanding, countRemix, remixAttributionBanner, track } from './share.js';
import { readShareParams, decodeSong, normalizeSong, remixState } from './share-code.js';
import { dailyDrop, dropSong, isDropDate } from './daily.js';
import { songTimeline } from './timeline-ui.js';
import { handoffStep, reanchor, MIN_LEAD } from './handoff.js';
import { createNowPlaying, resumeStep } from './media-session.js';
import { createReactions } from './reactions-ui.js';
import { drawArtwork, artworkKey } from './artwork.js';
import { trackTiming, formatTime, GROOVE_STYLES, sectionName } from './track-timing.js';
import { applyPart } from './jam.js';

const savedProject = load(true);
let state = savedProject?.state?.fresh === 1 ? refreshSong(savedProject.state) : savedProject?.state || defaultState();
let ctx = null, engine = null, seq = null, timer = null, setRec = null, roomOutput = null;
const heldPads = new Map(), keyPads = new Set();
// A held pad releases wherever the finger lifts, even if the pad was re-rendered mid-hold
addEventListener('pointerup', (e) => { if (e.pointerType !== 'mouse' || !e.buttons) for (const k of [...heldPads.keys()]) if (!keyPads.has(k)) ui.perf?.[k]?.up(); });
addEventListener('blur', () => { for (const k of [...heldPads.keys()]) ui.perf?.[k]?.up(); });
let playing = false, abs = 0, nextTime = 0, lastPlayedPat = null;
let lastPlayedPos = null;
let selectedGridSection = null;
let transportOrigin = 0, roomJoinTimer = 0, clockOffset = null;
let roomAudioClock = null;
let roomLifecycleAt = -Infinity;
let vocalGridDirty = false;
let roomDrainUntil = null;
let roomPlayback = false;
let roomEditor = false;
let roomFirstNote = null;
let queuedRoomSwitch = null, roomReplayLoad = null;
let roomScoreJoin = null, activeRoomReplay = '';
// A song waiting for its downbeat: { step, from, plan, out } (see queueSong).
let handoff = null;
// The scheduler adopts the next state ahead of its audible downbeat. Keep its old
// identity on screen until that audio-clock instant, including during navigation.
let pendingListening = null, listeningClock = null, listeningOutcome = '', heardStep = 0;
const audibleState = () => pendingListening?.previous || state;
function markListeningClock(step, at) {
  const timing = trackTiming(state);
  listeningClock = { at: at + (engine?.syncLatency || 0), offset: timing.at(step), timing };
  heardStep = step;
}
function listeningTime() {
  const timing = playing || paused ? listeningClock?.timing || ui.npTiming : ui.npTiming || listeningClock?.timing;
  const live = artistLive || roomResume;
  const duration = live || !timing?.finite ? null : timing.duration;
  const elapsed = paused ? (timing?.at(paused.step) || 0) : playing && listeningClock
    ? listeningClock.offset + Math.max(0, ctx.currentTime - listeningClock.at) : listeningOutcome === 'complete' ? duration || 0 : 0;
  return { elapsed: duration ? Math.min(duration, elapsed) : elapsed, duration, mode: live ? 'LIVE' : timing?.waiting ? '—' : 'LOOP' };
}
function finishListeningHandoff(audible = true) {
  const p = pendingListening;
  if (!p || audible && ctx.currentTime < p.at) return;
  clearTimeout(p.timer);
  pendingListening = null;
  if (audible) markListeningClock(0, p.rawAt);
  if (audible && playing) beginListen(listenPos(0));
  if (audible) { renderHome(); miniAt = 0; }
  syncNowPlaying();
}
function rollbackListeningHandoff() {
  const p = pendingListening, now = ctx.currentTime;
  if (!p || now >= p.at) return null;
  // Scheduling has adopted the new song, but the listener is still hearing the
  // old one. Cancel its queued attacks before restoring the audible selection.
  engine.discardQueuedNotes(now);
  const old = p.previousTransport;
  const step = resumeStep({ next: old.abs, origin: old.origin, ahead: p.rawAt - now + (engine.syncLatency || 0),
    stepSec: old.stepSec, barLen: trackTiming(p.previous).barLen });
  clearTimeout(p.timer);
  pendingListening = null;
  for (const k of Object.keys(state)) if (!(k in p.previous)) delete state[k];
  Object.assign(state, p.previous);
  songOrigin = old.songOrigin; autoMajor = old.autoMajor; transportOrigin = old.transportOrigin;
  listeningClock = old.clock;
  playbackSources.delete(state);
  if (old.source) playbackSources.set(state, old.source);
  if (queue && queue === old.queue) queue.i = old.queueI;
  // handoffIn scheduled the incoming params on the downbeat. Revert those too,
  // not just the title/state; otherwise they would fire while the old song rests.
  engine.playingPattern = state.patterns[old.cur ?? state.current];
  engine.applyAll({ cancelScheduled: true });
  if (old.rollbackUndo?.()) syncHistory();
  return { step, replay808Style: old.replay808Style, replaySeed: old.replaySeed };
}
function waitForListeningHandoff(p) {
  if (pendingListening !== p) return;
  const wait = (p.at - ctx.currentTime) * 1000;
  if (wait > 0) p.timer = setTimeout(() => waitForListeningHandoff(p), Math.min(200, wait + 1));
  else finishListeningHandoff();
}
function cancelNextSong(expected = handoff) {
  if (!expected || handoff !== expected) return;
  if (queue) delete queue.pendingI;
  handoff = null;
  engine.handoffCancel();
  renderHome();
  miniAt = 0;
  toast('Next track cancelled. This track keeps playing.');
}
const uiQueue = [];
let selected = 'kick';
let family = localStorage.getItem('untergrund.family') || 'TECHNO';
// Reopen on the saved project's genre when it belongs to the remembered family, else that family's first genre.
let style = STYLES[state.artist?.style]?.family === family ? state.artist.style
  : Object.keys(STYLES).find((id) => STYLES[id].family === family) || 'hypnotic';
family = STYLES[style].family;
setStudioStyle(() => style);
let favoriteGenres = [], listenerDefault = null, listenerAccountID;
let generatedAt = -Infinity;
function showCrash(err) {
  if (document.querySelector('.crash')) return;
  console.error(err);
  document.body.append(h('div', { class: 'crash' }, h('b', {}, 'Something glitched.'), h('span', {}, 'Your project is saved.'), h('button', { class: 'btn accent', onclick: () => location.reload() }, 'RECOVER')));
}
window.addEventListener('error', (e) => showCrash(e.error || e.message));
let studioOpen = localStorage.getItem('untergrund.studio-open') === '1';
// GENERATE writes a full 3-4 minute song, or a sketch of the idea (longform.js).
let songLength = localStorage.getItem('untergrund.length') === 'sketch' ? 'sketch' : 'song';
// The feeling the listener asked for (a chip on Create); null lets each song's seed pick one that fits the genre.
let feelPick = isFeel(localStorage.getItem('untergrund.feel')) ? localStorage.getItem('untergrund.feel') : null;
let feelScroll = 0;
// Phone Studio shows one section at a time; steps show 8 at a time.
const STUDIO_TABS = [['song', 'SONG'], ['steps', 'STEPS'], ['sound', 'SOUND'], ['mix', 'MIX']];
let studioTab = STUDIO_TABS.some(([id]) => id === localStorage.getItem('untergrund.studio-tab')) ? localStorage.getItem('untergrund.studio-tab') : 'steps';
let stepPage = 0;
let madeShown = null, unlockAt = 0, dropOpen = false, dropCue = false;
let variation = 0.25;
let artistLive = null;
let clipboard = null;
const history = createHistory();
const knobGesture = gesture();
const ui = { rows: {}, playhead: -1 };

const app = document.getElementById('app');
const roomLights = h('div', { class: 'room-lights', 'aria-hidden': 'true' }, h('i', { class: 'l-key' }), h('i', { class: 'l-air' }), h('i', { class: 'l-floor' }));
document.body.prepend(roomLights);
const isText = (el) => el && (el.isContentEditable || el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA');

let saveTimer = 0;
// While someone else's song plays (shared link, jukebox) the listener's own project stays untouched in storage.
let guest = null;
// Listen signals (js/listen.js): songOrigin says how the song in `state` came to be; pendingPrompt is a Describe prompt about to become a song.
const listens = createListens({ emit: signal });
const playbackStats = createPlaybackAnalytics();
const playbackSources = new WeakMap();
let trackingReplay = false;
let roomStatsItem = null;
let songOrigin = { src: 'restored' }, pendingPrompt = null;
// The Library list being played through ({ items, i }); GENERATE ends it.
let queue = null;
const projectKey = ({ current, fresh, ...project }) => JSON.stringify(project);
const projectRefs = new Map();
const libraryRef = (ref) => ref && { id: ref.id, owner: ref.owner, updatedAt: ref.updatedAt };
function bindLibrary(ref, song = state) {
  if (!ref || typeof ref.id !== 'string') return;
  const binding = projectRefs.get(ref.id) || { ...ref };
  if (ref.owner) binding.owner = ref.owner;
  binding.updatedAt = Math.max(binding.updatedAt || 0, ref.updatedAt || 0);
  binding.key = projectKey(song);
  projectRefs.set(ref.id, binding);
  if (projectRefs.size > 100) projectRefs.delete(projectRefs.keys().next().value);
  return binding;
}
songOrigin.library = bindLibrary(savedProject?.libraryRef);
function saveStudio() {
  if (guest) return;
  const ref = libraryRef(songOrigin.library);
  save(ref ? { ...state, libraryRef: ref } : state);
}
function persist() {
  if (guest) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveStudio, 300);
  const project = songOrigin.library;
  if (!project) return;
  const key = projectKey(state);
  if (key === project.key) return;
  project.key = key;
  const edit = cloudLibrary.update(project.owner || '', project.id, { ...clone(state), fresh: 0 }, project.updatedAt);
  if (edit) { if (edit.kept && edit.owner) project.owner = edit.owner; project.updatedAt = edit.revision; saveStudio(); }
}

// ---------------- audio ----------------
// iOS can route Web Audio through the ringer channel even when the page has an
// active media session. Route the real master bus through an <audio> element so
// it uses the same media channel as music and video playback.
let mediaUnlock = null;
let mediaRoute = null;
const roomMediaSync = createRoomMediaSync();
let mediaIdle = 0;
// Hidden or locked, timers can be throttled to about once a second.
const BG_LEAD = 1.5;
// Room playback needs enough queued audio to ride out a busy main thread.
const ROOM_LEAD = 0.42;
// After stopping, let the media element go so the lock screen shows paused (and iOS can release the audio session).
function releaseMedia() {
  clearTimeout(mediaIdle);
  if (mediaUnlock) mediaIdle = setTimeout(() => { if (!playing && !tuning && !mediaUnlock.paused) mediaUnlock.pause(); }, 1500);
}
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (isIOS()) document.querySelector('meta[name=viewport]')?.setAttribute('content', 'width=device-width, initial-scale=1, maximum-scale=1, viewport-fit=cover');
function unlockMediaChannel() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  if (mediaUnlock?.paused) mediaUnlock.play().catch(() => {});
}

function ensureAudio() {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  clearTimeout(mediaIdle);
  if (ctx) {
    if (ctx.state !== 'running') ctx.resume()?.catch?.((err) => reportError(err, { kind: 'audio_resume' }));
    if (mediaUnlock?.paused) mediaUnlock.play().catch(() => {});
    return;
  }
  try {
    ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: matchMedia('(pointer: coarse)').matches ? 'playback' : 'balanced' });
  } catch (err) { reportError(err, { kind: 'audio_context' }); throw err; }
  roomOutput = ctx.createGain();
  if (isIOS() && ctx.createMediaStreamDestination) {
    mediaRoute = ctx.createMediaStreamDestination();
    roomOutput.connect(mediaRoute);
    mediaUnlock = document.createElement('audio');
    mediaUnlock.setAttribute('playsinline', '');
    mediaUnlock.setAttribute('x-webkit-airplay', 'deny');
    mediaUnlock.autoplay = true;
    mediaUnlock.srcObject = mediaRoute.stream;
    mediaUnlock.style.display = 'none';
    // iOS pauses the element for calls, Siri, other apps' audio or unplugged headphones: show paused, not silence.
    mediaUnlock.addEventListener('pause', () => { if (playing && mediaUnlock.paused) interrupt(); });
    // Its clock keeps ticking with the screen locked: a second heartbeat for the scheduler.
    mediaUnlock.addEventListener('timeupdate', () => { if (playing && document.hidden) schedule(BG_LEAD); });
    document.body.append(mediaUnlock);
    unlockMediaChannel();
  } else roomOutput.connect(ctx.destination);
  engine = new Engine(ctx, state, { vocal: vocalStem, trackQueuedNotes: true, destination:roomOutput, buildAhead: true });
  ctx.addEventListener?.('statechange', onAudioState);
  seq = new Sequencer(engine, state);
  const src = "let id=null;onmessage=e=>{if(e.data==='start'&&!id)id=setInterval(()=>postMessage(0),15);if(e.data==='stop'){clearInterval(id);id=null;}}";
  timer = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
  timer.onmessage = schedule;
  setRec = createSetRecorder(ctx, roomOutput);
}

// lead: how far ahead to queue audio (seconds); the worker tick passes its message event.
let songOver = false;
function schedule(lead) {
  if (!playing || (songOver && !queuedRoomSwitch)) return;
  engine.buildAtOnce = roomPlayback;
  engine.buildDue?.();
  const ahead = roomMediaSync.horizon(typeof lead === 'number' ? lead : document.hidden ? BG_LEAD : roomPlayback ? ROOM_LEAD : 0.12, roomPlayback, mediaRoute, roomPlayback && mediaRoute ? ctx.currentTime : 0);
  const now = ctx.currentTime;
  const firstEstimate = roomPlayback && (roomAudioClock === null || abs === 0) && !engine.vocalNow &&
    !engine.queuedNotes?.some(note => note.t >= now);
  if (roomEditor) engine.pruneEditableHits(now);
  const frozenOutputTime = roomAudioClock?.frozenOutputTime;
  const clock = syncAudioClock(clockOffset, Date.now() / 1000 - now,
    roomPlayback ? {at:performance.now() / 1000, contextTime:now, state:roomAudioClock, lifecycleAt:roomLifecycleAt} : null);
  clockOffset = clock.offset;
  roomAudioClock = clock.state ?? null;
  const outputLead = roomPlayback ? engine.finalPeakLatency ?? 0 : 0;
  const outputOffset = clockOffset + outputLead;
  const switchAt = queuedRoomSwitch && !queuedRoomSwitch.scoreLoading ? roomMediaTime(queuedRoomSwitch.startsAt / 1000 - clockOffset, roomPlayback, mediaRoute) : Infinity;
  if (songOver) {
    if (switchAt < now + ahead) switchRoomSet(switchAt);
    return;
  }
  let base = 60 / state.bpm / 4, landed = null;
  const target = roomMediaTime(transportOrigin / 1000 + abs * base - outputOffset, roomPlayback, mediaRoute);
  const playableFirst = firstEstimate && target < now && nextTime >= now;
  if (firstEstimate && !playableFirst && Math.abs(target - nextTime) > 0.000001) nextTime = target;
  if (roomPlayback && Math.abs(target - nextTime) > 0.000001) vocalGridDirty = true;
  if (clock.jumped) roomDrainUntil = null;
  const correction = roomPlayback && !clock.jumped && !playableFirst ? roomTransportCorrection(target, nextTime, now, base, roomDrainUntil, ahead) : null;
  if (correction?.drainUntil !== undefined) {
    if (roomDrainUntil === null) {
      engine.cancelVocalSlew?.();
      engine.roomSlewRate = 1;
      engine.roomSlewProfile = null;
    }
    roomDrainUntil = correction.drainUntil;
    if (switchAt <= roomDrainUntil + outputLead + 0.03 && switchAt < now + ahead) switchRoomSet(switchAt);
    return;
  }
  roomDrainUntil = null;
  const fix = playableFirst ? null : correction ?? transportResync(target, nextTime, now, base, clock.jumped, seq.origin - abs, roomPlayback);
  let firstTime = playableFirst ? nextTime : fix?.firstTime;
  if (fix) {
    const adoptedTime = fix.adopted ? Math.max(now + 0.005, firstTime ?? fix.nextTime) : null;
    if (fix.discard) {
      engine.discardQueuedNotes(now, roomPlayback ? firstTime ?? fix.nextTime : null, frozenOutputTime);
      engine.roomSlewRate = 1;
      engine.roomSlewProfile = null;
      uiQueue.length = 0;
      seq.acidPrevSlide = false;
      if (handoff) { engine.handoffCancel(); handoff.out = false; }
    }
    if (fix.skip < 0) {
      abs += fix.skip;
      seq.rewind(abs, now);
    }
    for (let i = 0; i < fix.skip; i++, abs++) {
      const gridTime = target + i * base, t = adoptedTime ?? (roomPlayback ? Math.max(now, gridTime) : now);
      if (roomPlayback && jamQueue.length && (abs - seq.origin) % 16 === 0)
        landJamParts((gridTime + roomMediaLead(roomPlayback, mediaRoute) + outputOffset) * 1000 + base * 500, t);
      artistTick(abs - seq.origin);
      seq.advanceBar(abs - seq.origin, t);
    }
    if (roomPlayback && fix.skip > 0 && jamQueue.length)
      landJamParts((fix.nextTime + roomMediaLead(roomPlayback, mediaRoute) + outputOffset) * 1000, adoptedTime ?? fix.nextTime);
    nextTime = fix.nextTime;
    if (fix.adopted) {
      midiClockStart(ctx, abs, adoptedTime);
    } else if (roomPlayback && fix.skip > 0) midiClockStart(ctx, abs, nextTime);
    const step = (abs - seq.origin) % 16;
    if (fix.discard && step)
      engine.vocal(firstTime ?? nextTime, seq.songBars ? (seq.chainPos - 1) % seq.songBars : -1, step, roomPlayback ? nextTime : undefined);
  }
  // Landing redraws the whole UI for the new song, so schedule further ahead first to ride out that frame.
  while (true) {
    const horizon = ctx.currentTime + (landed ? Math.max(ahead, 0.5) : ahead);
    if (!(Math.min(nextTime, switchAt) < horizon)) break;
    const gridTarget = roomMediaTime(transportOrigin / 1000 + abs * base - outputOffset, roomPlayback, mediaRoute);
    if (roomPlayback && !(playableFirst && firstTime !== undefined)) {
      if (engine.vocalNow?.correction || (Math.abs(gridTarget - nextTime) > 0.03 && (engine.roomSlewRate ?? 1) === 1)) {
        nextTime = slewTransport(gridTarget, nextTime, 0.05);
      } else {
        const duration = engine.stepDur;
        const slew = transportResync(gridTarget, nextTime, ctx.currentTime, duration, false, seq.origin - abs, engine.roomSlewRate ?? 1, true, engine.roomSlewProfile);
        if (slew?.slew) {
          const shifted = slewTransport(slew.nextTime, nextTime, 0.05);
          if (!engine.vocalNow)
            engine.slewVocal?.(shifted - nextTime, nextTime - duration, duration, slew.rate, slew.endRate);
          engine.roomSlewRate = slew.endRate;
          engine.roomSlewProfile = slew.profile;
          nextTime = shifted;
        }
      }
    }
    const t = roomPlayback ? Math.max(firstTime ?? nextTime, now + 0.005) : firstTime ?? nextTime;
    firstTime = undefined;
    // Leave a nearly coincident outgoing step to the incoming downbeat.
    if (t + outputLead >= switchAt - 0.03 && switchAt < horizon) {
      return switchRoomSet(switchAt);
    }
    if (handoff && !handoff.out && abs >= handoff.from) { engine.handoffOut(t, Math.max(t, nextTime + (handoff.step - abs) * engine.stepDur)); handoff.out = true; }
    // A stalled main thread can make the resync skip the planned downbeat; then the new song
    // starts on the first step that still sounds rather than holding the sweep for another bar.
    if (handoff && abs >= handoff.step) { landed = landSong(t); base = 60 / state.bpm / 4; }
    const skip = (abs - seq.origin) % 16 === 0 ? timeline.skip(seq.chainPos) : 0;
    if (skip) {
      abs += skip * 16; seq.chainPos += skip; transportOrigin -= skip * 16 * base * 1000;
      if (handoff?.step != null) { handoff.step += skip * 16; handoff.from += skip * 16; }
    }
    if (jamQueue.length && ((abs - seq.origin) % 16 === 0 || (fix?.adopted && fix.skip > 0) || (roomPlayback && mediaRoute && roomMediaSync.active(now)))) {
      const gridTime = roomPlayback && mediaRoute ? nextTime + roomMediaLead(roomPlayback, mediaRoute) : nextTime;
      landJamParts((gridTime + outputOffset) * 1000 + base * 500, t);
    }
    artistTick(abs - seq.origin);
    const crackleUntil = queuedRoomSwitch?.track ? switchAt - 0.15 : Infinity;
    const pat = seq.tick(abs, t, roomPlayback ? nextTime : undefined, roomEditor, roomPlayback, crackleUntil);
    const voice = engine.vocalNow, pos = seq.songBars ? (seq.chainPos - 1) % seq.songBars : -1;
    const vocalStep = engine.vocalStepDur;
    const phase = voice ? (pos * 16 + (abs - seq.origin) % 16) * vocalStep - voice.ms / 1000 : 0;
    const vocalNext = voice ? voice.origin + phase : nextTime;
    const vocalFrom = voice ? Math.max(vocalNext - vocalStep, voice.slewEnd ?? voice.at, ctx.currentTime + 0.005) : nextTime;
    const vocalGap = voice?.slewEnd == null ? 0 : Math.max(0, vocalFrom - voice.slewEnd);
    const vocalRubato = engine.vocalRubato;
    const gridSlewing = (engine.roomSlewRate ?? 1) !== 1;
    const vocalError = (vocalRubato && gridSlewing ? nextTime : gridTarget) - vocalNext - (1 - (voice?.slewRate ?? 1)) * vocalGap;
    if (roomPlayback && voice && vocalRubato && Math.abs(vocalError) > 0.000001) vocalGridDirty = true;
    const vocalSlewing = roomPlayback && voice && !voice.correction && !(vocalRubato && voice.gapCorrection) && voice.sd === vocalStep && pos >= 0 &&
      Math.abs(vocalError) <= (vocalRubato ? 0.03 : 0.05);
    if (vocalSlewing) {
      const end = vocalFrom + vocalStep;
      const slew = transportResync(end + vocalError, end, ctx.currentTime, vocalStep, false, -Infinity, voice.slewRate ?? 1, true, voice.slewProfile);
      if (slew?.slew) engine.slewVocal(slew.nextTime - end, vocalFrom, vocalStep, slew.rate, slew.endRate, slew.profile);
      if ((voice.slewRate ?? 1) === 1 && Math.abs(gridTarget - voice.origin - phase) < 1e-9 &&
          (engine.roomSlewRate ?? 1) === 1 && Math.abs(gridTarget - nextTime) < 1e-9) vocalGridDirty = false;
    }
    const canReanchor = !gridSlewing && (Math.abs(gridTarget - nextTime) < 0.002 || voice?.correction?.forceStep != null);
    if (roomPlayback && vocalGridDirty && !vocalSlewing && (canReanchor || (vocalRubato && voice?.sd === vocalStep && pos >= 0))) {
      if (!vocalRubato || canReanchor) engine.cancelVocalSlew?.();
      // The transport can advance the score grid by up to 1.5 ms per step.
      const gapSpan = vocalRubato ? steps => seq.gridSpan?.(abs, steps, bar => timeline.skip(bar)) - steps * 0.0015 : undefined;
      const aligned = engine.vocal(t, pos, (abs - seq.origin) % 16, nextTime, true, false, gapSpan);
      vocalGridDirty = aligned === false;
    }
    uiQueue.push({ abs: abs - seq.origin, t, pat, pos });
    // A score breathes (rubato): the transport clock follows the stretched step, not the metronome.
    const sd = engine.stepDur;
    midiClockStep(ctx, abs, t, sd);
    nextTime += sd;
    transportOrigin += (sd - base) * 1000;
    abs++;
    // A generated song has played its final bar: let it ring, then stop rather than loop back to the intro.
    if (seq.finished && !handoff) {
      songOver = true;
      setTimeout(() => {
        if (!playing || !songOver) return;
        const finishJukebox = jukeboxNow?.finish, radio = radioPlays();
        stop('complete');
        if (finishJukebox) finishJukebox();
        else if (radio) { trackEvent('radio', { kind: 'next' }); radioNext(); }
      }, Math.max(0, nextTime - ctx.currentTime + 2.5) * 1000);
      break;
    }
  }
  // The audio is queued; now redraw for the new song (it sounds ~0.1 s from now).
  if (mediaRoute && roomPlayback) roomMediaSync.queued(nextTime, engine.queuedNotes);
  landed?.();
}

// Jam: another player's part lands on the room downbeat it was sent for (wall-clock ms), the same bar for everyone.
// Old changes (catching up on join) or a stopped transport apply at once.
let jamQueue = [], jamRedraw = 0, jamReschedule = false;
function refreshJamPrime(wall = null) {
  if (!playing || !roomPlayback || !mediaRoute || !roomMediaSync.active(ctx.currentTime)) return;
  const safe = Math.max(ctx.currentTime + ROOM_LEAD, wall == null ? 0 : roomMediaTime(wall / 1000 - clockOffset - (engine.finalPeakLatency ?? 0), true, mediaRoute));
  const steps = Math.floor((nextTime - safe) / engine.stepDur + 1e-7);
  if (steps <= 0) return;
  nextTime -= steps * engine.stepDur;
  abs -= steps;
  roomDrainUntil = null;
  const retained = engine.queuedNotes.filter(note => note.t < nextTime - 1e-6);
  engine.discardQueuedNotes(nextTime - 1e-6);
  engine.queuedNotes.push(...retained);
  uiQueue.splice(0, uiQueue.length, ...uiQueue.filter(q => q.t < nextTime - 1e-6));
  seq.rewind(abs, nextTime);
  seq.acidPrevSlide = false;
  seq.finished = songOver = false;
  if (handoff) { engine.handoffCancel(); handoff.out = false; }
  roomMediaSync.refill();
  if (jamReschedule) return;
  jamReschedule = true;
  queueMicrotask(() => {
    jamReschedule = false;
    if (!playing || !roomPlayback || !mediaRoute) return;
    const step = (abs - seq.origin) % 16;
    if (step) engine.vocal(nextTime, seq.songBars ? (seq.chainPos - 1) % seq.songBars : -1, step, nextTime);
    schedule();
  });
}
function queueJamPart(part, layer, wall) {
  const pending = queuedRoomSwitch?.jamEdits;
  if (pending) {
    const index = pending.findIndex((q) => q.part === part);
    const edit = { part, layer, wall };
    if (index < 0) pending.push(edit);
    else pending[index] = edit;
    return;
  }
  jamQueue = jamQueue.filter((q) => q.part !== part);
  if (!playing || wall < Date.now() - 2000) return landJamPart(part, layer);
  jamQueue.push({ part, layer, wall });
  refreshJamPrime(wall);
}
function landJamParts(stepWallMs, t) {
  const due = jamQueue.filter((q) => q.wall <= stepWallMs);
  if (!due.length) return;
  jamQueue = jamQueue.filter((q) => q.wall > stepWallMs);
  for (const q of due) landJamPart(q.part, q.layer, t);
}
// t: the audio time the part first sounds; the Club flashes it then.
function landJamPart(part, layer, t = null) {
  const primed = playing && roomPlayback && mediaRoute && roomMediaSync.active(ctx.currentTime);
  // Only the values this edit changes reach the audio clock; a pan-only edit never rewrites level.
  const changed = {};
  for (const [id, values] of Object.entries(layer.params || {}))
    for (const [key, v] of Object.entries(values))
      if (JSON.stringify(v) !== JSON.stringify(state.params[id]?.[key])) (changed[id] ||= {})[key] = v;
  applyPart(state, part, layer);
  const wait = t == null ? 0 : Math.max(0, (t - ctx.currentTime) * 1000);
  setTimeout(() => window.dispatchEvent(new CustomEvent('untergrund:jam', { detail: { part } })), wait);
  if (t == null) refreshJamPrime();
  if (engine) {
    if (primed || t != null) engine.scheduleJamParams(changed, t ?? nextTime);
    else engine.applyAll();
  }
  cancelAnimationFrame(jamRedraw);
  jamRedraw = requestAnimationFrame(() => { build(); persist(); });
}

// GENERATE while a song plays: keep the clock running and switch on a coming downbeat.
// Pressing again replaces the waiting song; the switch moment and transition stay put.
// A song on recordings not yet downloaded waits (the old one keeps playing) until they're in, up to 8 s.
function queueSong(plan) {
  prepareSample(plan.replay808Style ? null : plan.next);
  engine?.prepareVocal(plan.next);
  if (!handoff) handoff = { since: performance.now() };
  const h = handoff;
  h.plan = plan;
  const tryArm = () => {
    if (handoff !== h || h.step != null || !playing) return;
    if (!setsReady(liveSets(h.plan.next, h.plan.replay808Style)) && performance.now() - h.since < 7990) return;
    // The sweep needs its own lead past the audio already queued, not just from now.
    const lead = nextTime - ctx.currentTime;
    const at = handoffStep({ abs, lead, stepSec: engine.stepDur, origin: seq.origin, minLead: Math.max(MIN_LEAD, lead + 0.4) });
    Object.assign(h, at, { due: performance.now() + at.at * 1000, total: at.at * 1000, out: false });
    renderHome();
  };
  loadSets(liveSets(plan.next, plan.replay808Style)).catch(() => {}).then(tryArm);
  setTimeout(tryArm, 8000 - (performance.now() - h.since));
  tryArm();
  const when = h.step == null ? 'seating the band' : 'on the bar';
  if (!plan.quiet) toast(plan.next.artist?.title ? `Up next: “${plan.next.artist.title}” · ${when}` : `Up next · ${when}`);
  renderHome();
}

// The waiting song takes over on this downbeat (time t): same transport, MIDI clock and
// room clock; the new song starts from its own bar 1 at its own tempo (snapped on the bar).
function landSong(t) {
  const { plan } = handoff;
  const previous = clone(state);
  const previousTransport = { abs, origin: seq.origin, cur: seq.cur, stepSec: engine.stepDur, clock: listeningClock,
    songOrigin, autoMajor, transportOrigin, source: playbackSources.get(state), queue, queueI: queue?.i,
    replay808Style: engine.replay808Style, replaySeed: engine.replaySeed };
  handoff = null;
  const fromBpm = state.bpm;
  if (!trackingReplay) playbackStats.end('skip');
  previousTransport.rollbackUndo = plan.undo ? pushUndo(plan.label || 'GENERATE', true) : null;
  listens.end(listenPos());
  playbackSources.delete(state);
  songOrigin = plan.origin || { src: 'crate' };
  autoMajor = plan.autoMajor ?? false;
  for (const k of Object.keys(state)) if (!(k in plan.next)) delete state[k];
  Object.assign(state, plan.next);
  engine.replay808Style = plan.replay808Style;
  engine.replaySeed = plan.replaySeed;
  transportOrigin = reanchor(transportOrigin, abs, fromBpm, state.bpm);
  const chain = state.chainOn ? parseChain(state.chain) : [];
  state.current = chain.length ? chain[0] : state.current;
  Object.assign(seq, { origin: abs, chainPos: 0, cur: state.current, queued: null, acidPrevSlide: false, dropNext: false });
  engine.editableHits.length = 0;
  engine.handoffIn(t);
  if (engine.recLock) engine.recLock = new Map();
  uiQueue.length = 0;
  lastPlayedPat = null;
  lastPlayedPos = null;
  const view = pendingListening = { previous, previousTransport, plan, rawAt: t, at: t + (engine.syncLatency || 0), timer: 0 };
  // Keep the existing save/persist callback atomic with scheduler adoption. Only
  // the listening identity and its start signal wait for the audible downbeat.
  return () => { plan.finish(true); waitForListeningHandoff(view); };
}

// A song on recorded instruments holds its first downbeat until they're decoded (up to 8 s); a score waits longer,
// since its orchestra has no synth stand-in. Recordings already here start at once, as do seeks and clock-synced starts.
let tuning = null;
function needsTuning(replay808Style = engine?.replay808Style) {
  const sc = pat()?.score;
  if (sc) return scoreReady(sc) ? null : { load: () => preloadScore(sc), wait: 30000, label: 'SEATING THE ORCHESTRA' };
  const names = liveSets(state, replay808Style);
  return setsReady(names) ? null : { load: () => loadSets(names), wait: 8000, label: 'SEATING THE BAND' };
}
function play(opts = {}) {
  const need = needsTuning(opts.replay808Style);
  if (playing || opts.delay != null || opts.startsAt != null || opts.stepWall != null) {
    need?.load().catch(() => {});
    return start(opts);
  }
  if (!need) return start(opts);
  ensureAudio(); stopPreview();
  clearTimeout(tuning?.timer);
  const t = tuning = { label: need.label, at: performance.now() };
  const go = () => { if (tuning !== t) return; endTuning(); start(opts); };
  t.timer = setTimeout(go, need.wait);
  (t.done = need.load().catch(() => {})).then(go);
  document.body.classList.add('tuning');
  renderHome();
  syncNowPlaying();
}
function endTuning() {
  clearTimeout(tuning?.timer);
  tuning = null;
  document.body.classList.remove('tuning');
}

function start({ step = 0, delay = 0.06, startsAt = null, stepWall = null, room = startsAt !== null || roomPlayback, editRoom = roomEditor, replayStats = null, replay808Style = engine?.replay808Style, replaySeed = engine?.replaySeed, switchAt = null } = {}) {
  const seeking = playing && switchAt === null;
  if (switchAt === null) cancelRoomPrime();
  else if (mediaRoute && roomPlayback) roomMediaSync.cancel(switchAt);
  clearPaused();
  roomResume = null;
  stopPreview();
  closePractice();
  ensureAudio();
  engine.replay808Style = replay808Style;
  engine.replaySeed = replaySeed;
  if (switchAt === null && replay808Style != null) engine.applyAll();
  engine.prepareVocal();
  engine.roomRecordings = room;
  engine.roomSlewRate = 1;
  engine.roomSlewProfile = null;
  engine.editableHits.length = 0;
  const wallNow = Date.now(), audioNow = ctx.currentTime;
  if (startsAt !== null) ({ step, delay } = roomTransportPosition(startsAt, state.bpm, wallNow));
  uiQueue.length = 0;
  lastPlayedPos = null;
  abs = Math.max(0, Math.floor(step));
  if (handoff) { handoff = null; engine.handoffCancel(); }
  const wait = stepWall === null ? Math.max(0.01, delay) : (stepWall - wallNow) / 1000;
  nextTime = switchAt ?? roomMediaTime(audioNow + wait - (room ? engine.finalPeakLatency ?? 0 : 0), room, mediaRoute);
  listeningOutcome = '';
  markListeningClock(abs, nextTime);
  seq.startAt(abs, Math.max(audioNow, nextTime));
  state.current = seq.cur;
  songOver = false;
  if (switchAt === null) clockOffset = null;
  roomAudioClock = null;
  vocalGridDirty = false;
  roomDrainUntil = null;
  transportOrigin = startsAt ?? ((stepWall ?? wallNow + wait * 1000) - abs * (15000 / state.bpm));
  if (!seeking) engine.recLock = new Map();
  roomPlayback = room;
  roomEditor = room && editRoom;
  roomFirstNote = room && (startsAt > wallNow || stepWall > wallNow || switchAt !== null) ? nextTime : null;
  roomMediaSync.start(room, mediaRoute);
  playing = true;
  if (replayStats || !trackingReplay) recordPlayback(replayStats || (!editRoom && playbackSources.get(state)), nextTime, abs);
  if (pat().score) preloadScore(pat().score);
  timer.postMessage('start');
  midiClockStart(ctx, abs, nextTime);
  schedule();
  document.body.classList.add('playing');
  for (const b of document.querySelectorAll('.btn.play')) b.setAttribute('aria-label', 'Stop');
  syncNowPlaying();
  if (seeking) return;
  beginListen(listenPos(abs));
  playStarted({ genre: style });
  renderHome();
}

function roomStartPending() {
  return playing && roomFirstNote !== null && ctx.currentTime < roomFirstNote;
}

function cancelRoomStart() {
  queuedRoomSwitch = roomReplayLoad = roomScoreJoin = null;
  if (roomStartPending()) {
    roomResume = null;
    stop();
  } else if (!playing) {
    clearTimeout(roomJoinTimer);
    roomJoinTimer = 0;
  }
}

function cancelRoomPrime(discard = true) {
  if (!roomPlayback) return;
  const now = ctx.currentTime;
  if (mediaRoute && roomMediaSync.cancel(now) && discard) engine.discardQueuedNotes(now);
  engine.cancelJamParams();
}

function stop(playbackOutcome = 'stop') {
  // Plain Stop retains the generated/saved selection. Pause first rolls back an
  // inaudible committed switch so it can resume the song the listener heard.
  finishListeningHandoff(false);
  listeningOutcome = playbackOutcome;
  heardStep = playbackOutcome === 'complete' ? Math.max(0, (listeningClock?.timing.steps || 1) - 1) : 0;
  const next = playbackOutcome === 'complete' ? queuedRoomSwitch : null;
  if (next?.track) return;
  queuedRoomSwitch = roomReplayLoad = roomScoreJoin = null;
  activeRoomReplay = '';
  cancelRoomPrime(false); // panic below cancels the queue once, for solo and room playback alike.
  playbackStats.end(playbackOutcome);
  trackingReplay = false;
  listens.end(listenPos(), { finished: songOver });
  clearPaused();
  endTuning();
  if (engine) { engine.recLock = null; engine.replay808Style = undefined; engine.replaySeed = undefined; }
  clearTimeout(roomJoinTimer);
  roomJoinTimer = 0;
  playing = false;
  if (queue) delete queue.pendingI;
  roomPlayback = false;
  roomEditor = false;
  roomFirstNote = null;
  if (engine) engine.editableHits.length = 0;
  handoff = null;
  for (const q of jamQueue.splice(0)) applyPart(state, q.part, q.layer);
  guardPushOffer();
  playStopped();
  timer?.postMessage('stop');
  midiClockStop();
  engine?.panic();
  uiQueue.length = 0;
  lastPlayedPat = null;
  lastPlayedPos = null;
  setPlayhead(null);
  timeline.frame(null);
  if (seq) seq.queued = null;
  if (artistLive) stopArtistLive(false);
  document.body.classList.remove('playing');
  for (const b of document.querySelectorAll('.btn.play')) b.setAttribute('aria-label', 'Play');
  renderPatterns();
  renderHome();
  releaseMedia();
  syncNowPlaying();
  if (next) startRoomReplay(next);
}

function recordPlayback(source, at, step) {
  trackingReplay = Boolean(source?.replay);
  if (!source) return;
  const { surface, trackId, genre, replay } = source;
  const score = !replay && pat()?.score ? compose(pat().score) : null;
  const steps = score ? score.at.length : state.chainOn ? parseChain(state.chain).length * 16 : 0;
  const expectedSeconds = replay ? replay.duration / 1000 : (score ? score.tempo.reduce((a, b) => a + b, 0) : steps) * 15 / state.bpm;
  const from = replay ? (Date.now() - replay.startsAt) / replay.duration : steps ? (step - seq.origin) / steps : null;
  const progress = () => replay ? (Date.now() - replay.startsAt) / replay.duration : steps
    ? (abs - seq.origin - Math.max(0, nextTime - ctx.currentTime) / engine.stepDur) / steps : null;
  playbackStats.start({ surface, ...(trackId ? { trackId } : { genre }) }, { ctx, at, from: from === null ? null : Math.max(0, from), progress, expectedSeconds });
}

// Where the listener is in the song now: bar, length in bars and the section name.
function listenPos(step = playing && seq ? abs - seq.origin : paused?.step ?? 0) {
  const source = audibleState();
  if (pendingListening) step = heardStep;
  const sid = STYLES[source.artist?.style] ? source.artist.style : style;
  const spec = source.patterns[source.current]?.score;
  const sc = spec ? compose(spec) : null;
  const chain = source.chainOn ? parseChain(source.chain) : [];
  const bars = sc ? sc.bars : chain.length;
  const bar = Math.max(0, Math.floor(step / (sc?.barLen || 16)));
  const sec = sc ? sc.sections.findLast((x) => x.at <= bar)?.name : chain.length ? sectionName(sid, chain[Math.min(bar, chain.length - 1)]) : PATTERN_NAMES[state.current];
  return { bar, bars, sec: String(sec || '').toLowerCase().replace(/\s+/g, '_') };
}
const listenSurface = () => (jukeboxNow ? 'jukebox' : songOrigin.src === 'room' ? 'room' : guest ? 'shared' : studioOpen ? 'studio' : 'home');
function listenCtx() {
  const a = state.artist || {};
  const ctx = { fp: songFingerprint(state), tid: guest?.song?.trackId || songOrigin.tid || '', seed: Number.isFinite(+a.seed) ? +a.seed : -1, style: STYLES[a.style] ? a.style : style,
    src: songOrigin.src, surf: listenSurface(), ph: songOrigin.ph || '', pt: songOrigin.pt || '', arr: songShape(state), gen: generationSettings(state), via: songOrigin.via || '', feel: isFeel(state.feel) ? state.feel : '' };
  const x = experimentFor(ctx);
  // An experiment that changes songs (`apply`) tags only songs made under it, with the arm they were made in;
  // restored, crate, shared and room songs were never treated, so they stay out of its read-out.
  if (typeof x?.exp.apply === 'function') return songOrigin.xp === x.xp ? { ...ctx, xp: x.xp, arm: songOrigin.arm } : ctx;
  return x ? { ...ctx, xp: x.xp, arm: x.arm } : ctx;
}
// The experiment arm (js/experiments.js) for a listen or a song about to be made: none when analytics is off.
function experimentFor(ctx) {
  const { lid, co, dev } = listenerContext();
  return assignExperiment(lid, { ...ctx, co, dev });
}
// Publish, share, go live and export count as signals on the song you hear (or just heard).
const SONG_SHARES = new Set(['song', 'song_sent', 'video_sent', 'video_saved', 'embed', 'soundcloud', 'public_track']);
onTrack((name, p) => {
  const kind = name === 'publish' ? (['song', 'soundcloud'].includes(p.kind) && 'publish')
    : name === 'share_link_copied' ? (SONG_SHARES.has(p.what) && 'share')
    : name === 'video_export' ? 'share' : name === 'room_go_live' ? 'live' : /^export_(wav|stems|midi)$/.test(name) ? 'keep' : null;
  if (kind === 'share') listens.share(sharingCtx(), listenPos(), p.ref ? { ref: p.ref } : {});
  else if (kind) listens.act(kind, listenPos());
});
addEventListener('pagehide', () => { if (listens.end(listenPos(), { force: true })) flushEvents(); });

const nativeHaptic = (style = 'light') => window.__untergrundNative?.haptic(style);
const toggle = () => { nativeHaptic(); return playing || tuning ? stop() : paused ? remote.play() : play(); };

// ---------------- lock screen / Control Center ----------------
// PAUSE (lock screen, headphones, or an iOS interruption) stops the transport but keeps the song;
// PLAY picks it up from the bar it paused in. A Club listener re-syncs to the room instead.
let paused = null, roomResume = null, jukeboxNow = null;
const RESUME_WINDOW = 5 * 60 * 1000;
const nowPlaying = createNowPlaying();
function clearPaused() {
  paused = null;
  document.body.classList.remove('paused');
}
function pause(reason = 'remote') {
  if (!playing && !tuning) return;
  const rollback = pendingListening ? rollbackListeningHandoff() : null;
  const step = rollback?.step ?? (playing ? resumeStep({ next: abs, origin: seq.origin, ahead: nextTime - ctx.currentTime + (engine.syncLatency || 0), stepSec: engine.stepDur, ended: songOver, barLen: trackTiming(state).barLen }) : 0);
  const live = artistLive && { ...artistLive, bar: -1 };
  const rejoin = roomResume;
  const room = roomPlayback;
  const editRoom = roomEditor;
  listens.hold(listenPos());
  stop();
  paused = { step, reason, live, at: Date.now(), resume: rejoin || (() => {
    play({ step, room, editRoom, ...rollback });
    // Artist Live carries on with the same performer and seed.
    if (live && !artistLive && (playing || tuning)) { artistLive = live; state.chainOn = true; document.body.classList.add('artist-live'); build(); syncNowPlaying(); }
  }) };
  document.body.classList.add('paused');
  if (rollback) { build(); persist(); } else renderHome();
  if (ui.npCells?.length) updateNowPlaying({ abs: step });
  syncNowPlaying();
}
function resume() {
  if (playing || tuning) return;
  const p = paused;
  clearPaused();
  ensureAudio();
  if (p) p.resume(); else play();
}
function interrupt() {
  if (!playing) return;
  if (jukeboxNow) jukeboxNow.pause(() => pause('interrupted')); else pause('interrupted');
}
// The audio clock stopping under a playing song (a call, Siri, iOS suspending the page) pauses it;
// when it runs again soon after, the song carries on.
function onAudioState() {
  roomLifecycleAt = performance.now() / 1000;
  if (ctx.state === 'running') {
    if (paused?.reason === 'interrupted' && Date.now() - paused.at < RESUME_WINDOW) remote.play();
  } else if (ctx.state !== 'closed') interrupt();
}
function restartSong() {
  if (playing) { listens.rewind(listenPos(), 0); if (!trackingReplay) playbackStats.end('skip'); return start({ step: 0 }); }
  clearPaused();
  play();
}
// ⏭ is the next Library song, else GENERATE (the next song lands on the bar, as on screen); in the Jukebox it's the next item.
const remote = {
  play: () => (jukeboxNow ? jukeboxNow.resume(resume) : resume()),
  pause: () => (jukeboxNow ? jukeboxNow.pause(() => pause()) : pause()),
  nexttrack: () => (jukeboxNow ? jukeboxNow.next() : radioNext()),
  previoustrack: () => (jukeboxNow ? jukeboxNow.prev() : restartSong()),
};

// Radio (js/radio.js): when a song ends, the next Library song or a new one in the same style starts.
// Rooms (listening or hosting), the Jukebox, Artist Live and shared links keep their own running order.
// A saved song's fingerprints as made and as reopened (sanitize can reorder keys), so hearts and ↓ match either way.
const songFps = (s) => [...new Set([songFingerprint(s), songFingerprint(sanitize(s))])];
const radioPlays = () => radioOn() && !jukeboxNow && !roomResume && !artistLive && !guest && songOrigin.src !== 'room' &&
  !hostingRoom() && !document.querySelector('.club-overlay');
async function radioNext(why = '') {
  const current = queue;
  const pick = () => nextUp({ queue: current && { ids: current.items, i: current.pendingI ?? current.i }, style, styles: STYLES, why, feel: feelPick, skip: (t) => (t.fps || songFps(t.state)).some(listens.isDowned) });
  let n = pick();
  while (n.kind === 'track') {
    const index = current.pendingI = n.i;
    const stillNext = () => queue === current && current.pendingI === index;
    if (await openRecent(current.items[index], stillNext, { queue: current, i: index }) || !stillNext()) return;
    n = pick();
  }
  queue = null;
  if (n.style !== style) {
    style = n.style; family = STYLES[style].family;
    localStorage.setItem('untergrund.family', family);
  }
  generateNow(null, { radio: true });
}
function toggleRadio() {
  const on = setRadio(!radioOn());
  trackEvent('radio', { kind: on ? 'on' : 'off' });
  toast(on ? 'Radio on: a new song starts when this one ends' : 'Radio off: music stops when the song ends');
  renderHome();
  ui.lib?.paint();
}
function radioButton() {
  const on = radioOn();
  return h('button', { class: 'np-radio' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), onclick: toggleRadio,
    title: on ? 'Radio on: a new song starts when this one ends' : 'Radio off: music stops when the song ends' }, h('i', { 'aria-hidden': 'true' }), 'RADIO');
}

// Lock-screen cover: the song's own procedural artwork, drawn once per song off the critical path.
let cover = { key: '', url: '' };
function coverArt(title, sid, source = audibleState()) {
  const key = `${title}|${sid}|${artworkKey(source)}`;
  if (cover.key !== key) {
    if (cover.url) URL.revokeObjectURL(cover.url);
    const mine = cover = { key, url: '' }, s = source;
    setTimeout(() => {
      if (cover !== mine) return;
      try {
        drawArtwork(s, { title, style: STYLES[sid]?.name, size: 512 }).toBlob((b) => {
          if (cover !== mine || !b) return;
          mine.url = URL.createObjectURL(b);
          syncNowPlaying();
        }, 'image/jpeg', 0.9);
      } catch {}
    }, 300);
  }
  return cover.url ? [{ src: cover.url, sizes: '512x512', type: 'image/jpeg' }] : null;
}

function syncNowPlaying() {
  if (!nowPlaying.supported || (!ctx && !jukeboxNow)) return;
  const jb = jukeboxNow, source = audibleState(), a = source.artist || {}, song = guest?.song, live = artistLive || paused?.live;
  const sid = STYLES[a.style] ? a.style : style;
  // A recorded set in the Jukebox plays through its own audio element.
  const ownAudio = jb?.playing() != null;
  const on = ownAudio ? jb.playing() : !!(playing || tuning);
  const title = jb?.title || song?.title || live?.title || a.title || 'Untitled set';
  nowPlaying.metadata({
    title,
    artist: jb?.artist || song?.artist || live?.profile?.name || a.name || 'UNTERGRUND',
    album: jb ? 'UNTERGRUND · JUKEBOX' : roomResume ? 'UNTERGRUND · CLUB' : live ? 'UNTERGRUND · LIVE' : `UNTERGRUND · ${STYLES[sid].name}`,
    artwork: ownAudio ? null : coverArt(title, sid),
  });
  nowPlaying.state(on ? 'playing' : 'paused');
  // A Club listener follows the room: no skipping ahead of it.
  const room = !!roomResume && !jb;
  nowPlaying.actions({ play: remote.play, pause: remote.pause, nexttrack: room ? null : remote.nexttrack, previoustrack: room ? null : remote.previoustrack });
  const timed = !ownAudio && !live && !room;
  const time = listeningTime();
  nowPlaying.position(timed && time.duration ? { duration: time.duration, position: time.elapsed } : {});
}

function audition(id) {
  ensureAudio();
  const t = ctx.currentTime + 0.01;
  if (id === 'acid') engine.acid(t, { n: 0, a: true }, false, false, engine.stepDur * 2);
  else { const st = engine.step; engine.step = null; engine.trigger(id, t, 1); engine.step = st; }
}

function auditionNote(n) {
  if (playing) return;
  ensureAudio();
  engine.acid(ctx.currentTime + 0.01, { n, a: false }, false, false, engine.stepDur * 2);
}

let recClock = null;
const setRecTime = (text) => { for (const el of document.querySelectorAll('.rec-time')) el.textContent = text; };
async function toggleRec() {
  ensureAudio();
  if (!setRec?.supported) return toast('This browser cannot record. Try Chrome or Safari.');
  if (!setRec.on) {
    setRec.start();
    if (!playing) play();
    toast('Recording your set. Tap REC again to cut and publish it.');
    recClock = setInterval(() => setRecTime(fmtTime(setRec.elapsed())), 500);
  } else {
    clearInterval(recClock); setRecTime('');
    const take = await setRec.stop();
    if (take.duration < 1 || !take.blob.size) toast('Nothing was recorded');
    else {
      const a = state.artist || {};
      openSetCutter({
        take, toast, download,
        defaults: { title: `${a.title || trackTitle((Math.random() * 144) | 0)} (Live)`, style: STYLES[a.style] ? a.style : style, bpm: state.bpm, artist: a.name || 'UNTERGRUND' },
        soundcloud: (wav, title) => showPublish({ audio: wav, title }),
      });
    }
  }
  document.body.classList.toggle('recording', setRec.on);
}

// ---------------- state ops ----------------
const pat = () => state.patterns[state.current];

function setParam(tid, id, v) {
  touched();
  if (engine) engine.setParam(tid, id, v); else state.params[tid][id] = v;
  persist();
}
function setMaster(id, v) {
  if (engine) engine.setMaster(id, v); else state.master[id] = v;
  persist();
}

// Undo / redo. `label` names the edit for the toast ("Undone: CLEAR pattern B").
function snapshot(like = {}) {
  const ref = libraryRef(songOrigin.library);
  if (ref) return JSON.stringify({ ...state, libraryRef: ref, ui: { style, family } });
  const { patterns, params, master, bpm, swing, key, scale, mutes, solos, locks, chain, chainOn } = state;
  const snap = { patterns, params, master, bpm, swing, key, scale, mutes, solos, locks, chain, chainOn, chainEntries: state.chainEntries ?? null, labels: state.labels || null, lyrics: state.lyrics || null, sing: state.sing || null, feel: state.feel || null };
  if ('artist' in like) snap.artist = state.artist ?? null;
  if ('remixOf' in like) snap.remixOf = state.remixOf ?? null;
  if (like.ui) snap.ui = { style, family };
  return JSON.stringify(snap);
}
// Any edit makes the song the listener's own: it keeps its notes instead of following the generator (refreshSong).
const touched = () => {
  state.fresh = 0;
  if (playbackSources.delete(state)) playbackStats.end();
};
function pushUndo(label = '', reversible = false) {
  if (typeof label !== 'string') label = '';
  touched();
  knobGesture.reset();
  const rollback = history.push(snapshot(), label, reversible);
  syncHistory();
  return rollback;
}
function restore(entry, verb) {
  knobGesture.reset();
  const { ui: was, libraryRef: ref, ...snap } = JSON.parse(entry.snap);
  const previous = songOrigin.library;
  if (was) { style = was.style; family = was.family; localStorage.setItem('untergrund.family', family); }
  if (ref) for (const k of Object.keys(state)) if (!(k in snap)) delete state[k];
  Object.assign(state, snap);
  if (!state.chainEntries) delete state.chainEntries;
  touched();
  if (!state.labels) delete state.labels;
  if (!state.lyrics) delete state.lyrics;
  if (!state.sing) delete state.sing;
  if (!state.feel) delete state.feel;
  if (snap.remixOf === null) delete state.remixOf;
  if (ref?.id !== previous?.id) songOrigin = { src: 'restored', library: bindLibrary(ref) };
  engine?.applyAll(); engine?.applyDelayTime();
  build(); persist(); toast(entry.label ? `${verb}: ${entry.label}` : verb);
}
const peekSnap = () => { const e = history.peek(); return e ? JSON.parse(e.snap) : {}; };
function undo() {
  if (!history.canUndo) return toast('Nothing to undo');
  restore(history.undo(snapshot(peekSnap())), 'Undone');
}
function redo() {
  if (!history.canRedo) return toast('Nothing to redo');
  const back = history.redo('');
  history.amend(() => snapshot(JSON.parse(back.snap)));
  restore(back, 'Redone');
}
function syncHistory() {
  for (const b of document.querySelectorAll('.undo-btn')) b.disabled = !history.canUndo;
  for (const b of document.querySelectorAll('.redo-btn')) b.disabled = !history.canRedo;
}
// One knob drag (or a burst of wheel ticks / arrow keys / MIDI CC) is one undo step.
controlHooks.change = (el, label, held) => { touched(); if (knobGesture.begin(el, held)) { history.push(snapshot(), label); syncHistory(); } };
controlHooks.end = () => knobGesture.end();

function replaceState(s, outcome, library = undefined) {
  stop(outcome);
  autoMajor = false;
  songOrigin = { ...songOrigin, library };
  state = s;
  if (engine) { engine.state = state; seq.s = state; engine.applyAll(); }
  build(); persist();
}

function showPublish({ audio = null, title = '' } = {}) {
  openPublish({
    getState: () => state,
    getStyle: () => style,
    render: async (n) => bufferToWav(await renderBars(state, n)),
    toast, audio, title,
  });
}

function showSongPublish() {
  const source = audibleState(), a = source.artist || {};
  const sid = STYLES[a.style] ? a.style : style;
  openSongPublish({
    state: clone(source), style: sid, artist: a.name || 'UNTERGRUND',
    title: a.title || trackTitle((Math.random() * 144) | 0), toast,
    soundcloud: (title) => showPublish({ title }), jukebox: showJukebox,
    share: (song) => showShare(song, 'publish'),
  });
}

const releaseMatch = (song) => ({ fingerprint: songFingerprint(song), loop: song.chainOn ? null : song.current });

function currentSong() {
  const source = audibleState(), a = source.artist || {};
  const release = playbackSources.get(source);
  const match = release?.surface === 'public' && release.trackId && releaseMatch(source);
  const trackId = match && release.fingerprint === match.fingerprint && release.loop === match.loop ? release.trackId : '';
  const snapshot = clone(source);
  if (match && !trackId) snapshot.fresh = 0;
  return { state: snapshot, trackId, title: a.title || 'Untitled set', artist: a.name || 'UNTERGRUND', style: STYLES[a.style] ? a.style : style, remixOf: source.remixOf };
}
// The song whose share sheet is open, so a share made before pressing play still names the song it shared.
let sharing = null;
const sharingCtx = () => (sharing?.song?.state ? { fp: songFingerprint(sharing.song.state), tid: sharing.song.trackId || '', style: sharing.song.style || '', surf: sharing.source || '', feel: isFeel(sharing.song.state.feel) ? sharing.song.state.feel : '' } : null);
function showShare(song = currentSong(), source = 'studio') { sharing = { song, source }; openShare({ song, toast, download, source, hue: hue(song.style), room: hostingRoom(), beforeExport: () => { if (playing) stop(); } }); }

// Play a shared or jukebox song in place; leaveGuest() puts the listener's own project back.
function listen(song, src = 'shared', via = '') {
  ensureAudio();
  if (!guest) guest = { backup: clone(state), style, origin: songOrigin };
  songOrigin = { src, tid: song.trackId || '', ...(via ? { via } : {}) };
  guest.song = song;
  if (STYLES[song.style]) style = song.style;
  stop('skip'); autoMajor = false;
  state = sanitize(clone(song.state));
  state.artist = { ...(state.artist || {}), title: song.title, name: song.artist, style: song.style };
  if (song.trackId || src === 'shared' || src === 'drop') playbackSources.set(state, { surface: 'public', trackId: song.trackId, genre: song.style,
    ...(song.trackId && releaseMatch(state)) });
  if (engine) { engine.state = state; seq.s = state; engine.applyAll(); }
  build();
  play();
}
// Shelf plays open the shared-song landing, so closing it (or remixing) hands the listener's own project back.
function playFlagship(t) {
  const song = normalizeSong({ ...t, artist: t.by });
  if (!song) return toast('Could not open that song');
  const next = { ...song, trackId: t.id, remixes: t.remixes || 0 };
  const landing = openLanding(next, 'flagship');
  countPlay(t.id);
  listen(next, 'flagship');
  landing.sync();
}
// A shared, linked or shelf song plays as a guest on the landing; closing it restores the listener's project.
// One Space listener keeps whichever landing is open in sync with the transport.
let landingNow = null;
addEventListener('keydown', (e) => { if (e.code === 'Space' && landingNow) setTimeout(landingNow.sync); }, true);
function openLanding(load, src = 'shared', via = '') {
  const landing = openSharedLanding({
    // Waiting for instruments counts as playing, like the transport toggle, so the landing shows STOP at once.
    load, isPlaying: () => playing || !!tuning,
    play: (song) => { countPlay(song.trackId); listen(song, src, via); },
    fetchSong: (id) => fetch(`/api/tracks?id=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : Promise.reject())).then(({ track: t }) => t?.state && { ...normalizeSong(t), trackId: t.id, remixes: t.remixes || 0, children: t.children || [] }),
    stop: () => { if (playing || tuning) stop(); },
    remix: remixSong,
    share: (song) => showShare(song, 'shared'),
    close: () => { leaveGuest(); window.history.replaceState(null, '', location.pathname); },
  });
  landingNow = landing;
  return landing;
}
function leaveGuest() {
  if (!guest) return;
  const { backup, style: own, origin } = guest;
  guest = null;
  style = own;
  songOrigin = origin;
  replaceState(backup, undefined, origin.library);
}
function remixSong(song, autoplay = playing) {
  const next = remixState(song, { name: loadArtistProfile().name });
  if (!next) return toast('Could not open that song');
  listens.act('keep', listenPos());
  const own = guest ? guest.backup : clone(state);
  const ref = libraryRef((guest?.origin || songOrigin).library);
  const priorStyle = guest?.style || style;
  songOrigin = { src: 'remix', tid: song.trackId || '' };
  guest = null;
  history.push(JSON.stringify({ ...own, ...(ref && { libraryRef: ref }), artist: own.artist ?? null,
    remixOf: own.remixOf ?? null, ui: { style: priorStyle, family: STYLES[priorStyle]?.family || family } }), 'REMIX');
  if (STYLES[song.style]) { style = song.style; family = STYLES[style].family; }
  const project = bindLibrary({ id: newLibraryId(), owner: cloudLibrary.owner() }, next);
  replaceState(next, undefined, project);
  if (!studioOpen) toggleStudio();
  if (autoplay) play();
  if (readShareParams(location)) window.history.replaceState(null, '', location.pathname);
  const { title, name: artist, style: remixStyle } = next.artist;
  cloudLibrary.saveGenerated({ title, artist, style: remixStyle, state: clone(next) }, project.id, (owner, revision) => {
    project.owner = owner;
    project.updatedAt = Math.max(project.updatedAt, revision);
    if (songOrigin.library === project) saveStudio();
  }, { privateOnly: true }).then((saved) => {
    const kept = saved?.synced || saved?.kept;
    if (kept) {
      countRemix(song.trackId);
      track('remix', { kind: song.trackId && !song.trackId.startsWith('local-') ? 'published' : 'link' });
    }
    toast(saved?.message || (kept ? 'Remix saved to your Library' : 'Remix opened, but could not save it to your Library'));
  }).catch(() => toast('Remix opened, but could not save it to your Library'));
  saveStudio();
}

function showJukebox() {
  let current = null;
  openJukebox({
    toast,
    onCreate: () => generateNow(),
    stopSong: (outcome) => { if (playing || tuning) stop(outcome); },
    onClose: leaveGuest,
    onNowPlaying: (ctl) => { jukeboxNow = ctl; syncNowPlaying(); },
    onRemix: () => current && remixSong(current, true),
    onShare: () => current && showShare(current, 'jukebox'),
    playReplay: async (item) => {
      ensureAudio();
      current = null;
      trackEvent('set_replay', { kind: 'jukebox' });
      const timeline = await loadReplay(item);
      await prepareTimeline(timeline);
      return playTimeline(timeline, Date.now() + 200, timelineHooks(true));
    },
    playSong: async (item) => {
      ensureAudio();
      if (item.kind === 'drop') {
        const d = dailyDrop(item.drop);
        current = { ...normalizeSong({ state: dropSong(d), title: d.title, artist: 'UNTERGRUND', style: d.style }), trackId: '' };
        trackEvent('daily_drop', { kind: 'jukebox' });
        recordDropPlay(d.date);
      } else {
        const saved = await fetchTrack(item.trackId);
        if (!saved?.state) throw new Error('track_missing');
        current = { ...normalizeSong({ ...item, state: saved.state, remixOf: saved.remixOf || item.remixOf }), trackId: item.local ? '' : item.trackId };
      }
      listen(current, item.kind === 'drop' ? 'drop' : 'jukebox');
      return jukeboxPreviewSeconds(state);
    },
  });
}

function installRoomSong(next, at, replay808Style, replaySeed, mixSpin = false) {
  playbackStats.end('skip');
  trackingReplay = false;
  listens.end(listenPos());
  if (artistLive) stopArtistLive(false);
  jamQueue.length = 0;
  seq.dropNext = false;
  engine.discardQueuedNotes(Math.max(ctx.currentTime, at - (engine.finalPeakLatency ?? 0)));
  autoMajor = false;
  state = next;
  const changesLookahead = engine.alignsFinalPeakFor?.(next) !== engine.alignsFinalPeak;
  if ((mixSpin || changesLookahead) && at > ctx.currentTime) {
    engine.fadeRoomTail(at);
    engine = new Engine(ctx, state, { vocal:vocalStem, trackQueuedNotes:true, destination:roomOutput, fixedPeakLatency:true, buildAhead: true });
    seq = new Sequencer(engine, state);
  }
  engine.state = seq.s = state;
  engine.replay808Style = replay808Style;
  engine.replaySeed = replaySeed;
  const inputAt = Math.max(ctx.currentTime, at - (engine.finalPeakLatency ?? 0));
  engine.handoffIn(inputAt);
  return inputAt;
}

// Saved Club sets replay from their timeline; `asGuest` (jukebox) keeps the listener's own project safe.
function timelineHooks(asGuest, replayStats = null, switchAt = null) {
  let replay808Style, replaySeed, inputAt = switchAt;
  return {
    load: (s, st) => {
      replaySeed = Number.isFinite(s.seed) ? s.seed : undefined;
      if (asGuest && !guest) guest = { backup: clone(state), style, origin: songOrigin };
      songOrigin = { src: asGuest ? 'jukebox' : 'room' };
      if (STYLES[st]) replay808Style = style = st;
      const next = sanitize({ ...s, artist: state.artist });
      loadSets(liveSets(next, replay808Style)).catch(() => {});
      if (switchAt !== null) {
        inputAt = installRoomSong(next, switchAt, replay808Style, replaySeed) ?? switchAt;
        return;
      }
      if (!asGuest) return replaceState(next);
      stop(); autoMajor = false; state = next;
      if (engine) { engine.state = state; seq.s = state; engine.applyAll(); }
      build();
    },
    apply: (s, st) => {
      replaySeed = Number.isFinite(s.seed) ? s.seed : undefined;
      if (STYLES[st]) replay808Style = style = st;
      const next = sanitize({ ...clone(state), ...s, chainEntries: s.chainEntries });
      loadSets(liveSets(next, replay808Style)).catch(() => {});
      // The DJ generated a new song: the replay hands off on a downbeat too, from the new song's bar 1.
      const newSong = next.chain !== state.chain && JSON.stringify(next.patterns[0]) !== JSON.stringify(state.patterns[0]);
      if (playing && seq && newSong && !pat().score && !next.patterns.some((q) => q.score)) {
        next.artist = state.artist;
        return queueSong({ next, replay808Style, replaySeed, quiet: true, origin: { src: asGuest ? 'jukebox' : 'room' }, finish: () => { build(); if (!guest) persist(); } });
      }
      if (playing && next.bpm !== state.bpm) transportOrigin = Date.now() - ((Date.now() - transportOrigin) / (15000 / state.bpm)) * (15000 / next.bpm);
      const want = next.current;
      next.current = state.current;
      state = next;
      if (engine) { engine.state = state; seq.s = state; engine.replay808Style = replay808Style; engine.replaySeed = replaySeed; engine.applyAll(); }
      if (seq && !state.chainOn && want !== seq.cur) seq.queued = want;
      build(); if (!guest) persist();
    },
    play: (opts) => play({ ...opts, room: !asGuest, editRoom: false, replayStats, replay808Style, replaySeed, switchAt: inputAt }), isPlaying: () => playing, onEnd: () => playing && stop('complete'),
  };
}
function replayToRoom(timeline, startsAt, item) {
  const replay = { timeline, startsAt, item };
  queuedRoomSwitch = roomReplayLoad = roomScoreJoin = null;
  if (playing && startsAt > Date.now()) queuedRoomSwitch = replay;
  else startRoomReplay(replay);
}

function switchRoomSet(at) {
  const next = queuedRoomSwitch;
  queuedRoomSwitch = null;
  const switchAt = at > ctx.currentTime ? at : null;
  if (!next.track) return startRoomReplay(next, switchAt);
  const { track, roomState, nextStyle, startsAt, editRoom } = next;
  const item = { ...track, startsAt };
  const t = switchAt ?? ctx.currentTime;
  stopTimeline();
  style = nextStyle;
  songOrigin = { src:'room' };
  const inputAt = installRoomSong(roomState, t, undefined, undefined, true);
  jamQueue = next.jamEdits;
  roomStatsItem = item;
  if (editRoom && track.trackId)
    playbackSources.set(state, { surface:'public', trackId:track.trackId, ...releaseMatch(state) });
  else if (!editRoom && track.public !== false)
    playbackSources.set(state, { surface:'club', trackId:track.trackId, genre:style });
  play({ startsAt, editRoom, switchAt: switchAt === null ? null : inputAt ?? switchAt });
  if (mediaRoute && !editRoom) roomMediaSync.remember(item);
  if (!editRoom) roomResume = () => joinRoomSet(item);
  build(); persist();
}

function startRoomReplay({ timeline, startsAt, item }, switchAt = null) {
  const stats = item && item.public !== false && timeline.duration > 0
    ? { surface: 'club', genre: timeline.style, replay: { startsAt, duration: timeline.duration } } : null;
  playTimeline(timeline, startsAt, timelineHooks(false, stats, switchAt));
  activeRoomReplay = item?.broadcastId || '';
  roomResume = () => replayToRoom(timeline, startsAt, item);
  if (switchAt !== null) { build(); persist(); }
  syncNowPlaying();
}

async function joinRoomReplay(item) {
  const request = roomReplayLoad = {};
  let timeline;
  try {
    timeline = item.replay.timeline || await loadReplay(item.replay);
    await prepareTimeline(timeline, +item.startsAt, { room: true });
  } catch {
    if (roomReplayLoad === request) joinRoomSet({ ...item, replay: null });
    return;
  }
  if (roomReplayLoad !== request) return;
  try { replayToRoom(timeline, +item.startsAt, item); } catch { return joinRoomSet({ ...item, replay: null }); }
  toast(`Replaying “${item.title}” with the room`);
  trackEvent('set_replay', { kind: 'room_listener' });
}

function joinRoomSet(item, { initial = false, getStartsAt } = {}) {
  if (mediaRoute && initial && roomMediaSync.duplicate(item, playing, roomPlayback, mediaRoute)) return;
  queuedRoomSwitch = roomReplayLoad = roomScoreJoin = null;
  const sameSet = roomStatsItem === item || !!(item?.broadcastId && item.broadcastId === roomStatsItem?.broadcastId);
  if (item?.replay) { roomStatsItem = item; return joinRoomReplay(item); }
  if (!item?.state) return;
  const nextStyle = STYLES[item.style] ? item.style : STYLES[item.state.artist?.style] ? item.state.artist.style : style;
  const roomState = sanitize(clone(item.state));
  const startsAt = Number.isFinite(+item.startsAt) ? +item.startsAt : Date.now();
  const localState = sanitize(state);
  const continuous = playing && roomPlayback && !artistLive && !handoff && !jamQueue.length && seq.queued === null &&
    (sameSet || Math.abs(startsAt - (transportOrigin + seq.origin * (15000 / state.bpm))) <= 30) &&
    nextStyle === style && roomState.artist?.style === localState.artist?.style && roomState.artist?.seed === localState.artist?.seed &&
    songFingerprint(roomState) === songFingerprint(localState) && JSON.stringify(roomState.sing) === JSON.stringify(localState.sing) &&
    (state.chainOn || roomState.current === state.current);
  if (!continuous && playing && roomPlayback && startsAt > Date.now()) {
    queueRoomTrack(item, roomState, nextStyle, startsAt, false);
    return;
  }
  roomStatsItem = item;
  stopTimeline();
  if (mediaRoute) roomMediaSync.begin(item, playing, roomPlayback, mediaRoute);
  songOrigin = { src: 'room' };
  if (!continuous || !sameSet) playbackStats.end('skip');
  style = nextStyle;
  if (continuous) {
    reanchorRoomSet(startsAt);
    roomState.current = state.current;
    state = roomState;
    engine.state = seq.s = state;
    roomEditor = false;
    engine.editableHits.length = 0;
    build(); persist();
  } else replaceState(roomState);
  activeRoomReplay = '';
  if (item.public !== false) playbackSources.set(state, { surface: 'club', trackId: item.trackId, genre: nextStyle });
  const scoreJoin = roomScoreJoin = continuous ? null : prepareRoomScore(roomState);
  const sync = () => {
    if (scoreJoin && (roomScoreJoin !== scoreJoin || state !== roomState)) return;
    roomScoreJoin = null;
    const calibratedStart = scoreJoin ? getStartsAt?.() : undefined;
    if (Number.isFinite(calibratedStart) && calibratedStart !== startsAt) item = { ...item, startsAt: calibratedStart };
    if (!continuous) play({ startsAt: Number.isFinite(calibratedStart) ? calibratedStart : startsAt });
    else if (!sameSet) recordPlayback(playbackSources.get(state), ctx.currentTime, abs - Math.max(0, nextTime - ctx.currentTime) / engine.stepDur);
    if (mediaRoute) roomMediaSync.remember(item);
    roomResume = () => joinRoomSet(item);
    syncNowPlaying();
    toast(`Synced to “${item.title || 'Live Machine Set'}”`);
  };
  const wait = startsAt - Date.now();
  // Prepare the graph with the same lookahead as room playback, not on the downbeat's deadline.
  const leadMs = continuous ? 40 : ROOM_LEAD * 1000;
  const ready = () => { if (scoreJoin) scoreJoin.then(sync); else sync(); };
  if (wait > Math.max(50, leadMs)) roomJoinTimer = setTimeout(ready, mediaRoute ? Math.max(0, wait - leadMs - roomMediaLead(true, mediaRoute) * 1000) : wait - leadMs);
  else ready();
}

function reanchorRoomSet(startsAt, previousStartsAt) {
  if (!playing || !roomPlayback || !Number.isFinite(startsAt)) return;
  if (queuedRoomSwitch) {
    for (const edit of queuedRoomSwitch.jamEdits || []) edit.wall += startsAt - queuedRoomSwitch.startsAt;
    queuedRoomSwitch.startsAt = startsAt;
    return;
  }
  const origin = Number.isFinite(previousStartsAt) ? transportOrigin + startsAt - previousStartsAt
    : startsAt - (seq?.origin || 0) * (15000 / state.bpm);
  if (Math.abs(origin - transportOrigin) > 0.5) vocalGridDirty = true;
  transportOrigin = origin;
}

function stopRoomStats(item) {
  if (item.broadcastId && item.broadcastId === queuedRoomSwitch?.track?.broadcastId) queuedRoomSwitch.track.public = false;
  if (!item.broadcastId || item.broadcastId !== roomStatsItem?.broadcastId) return;
  roomStatsItem.public = false;
  if (trackingReplay || playbackSources.get(state)?.surface === 'club') playbackStats.cancel();
  if (playbackSources.get(state)?.surface === 'club') playbackSources.delete(state);
}

function queueRoomTrack(track, roomState, nextStyle, startsAt, editRoom) {
  const queued = queuedRoomSwitch = { track, roomState, nextStyle, startsAt, editRoom, jamEdits:[] };
  prepareSample(roomState);
  engine.prepareVocal(roomState);
  const scoreLoading = prepareRoomScore(roomState);
  if (scoreLoading) {
    queued.scoreLoading = scoreLoading;
    scoreLoading.then(() => {
      queued.scoreLoading = null;
      if (queuedRoomSwitch === queued) schedule();
    });
  } else if (!roomState.patterns[roomState.current]?.score) loadSets(liveSets(roomState, nextStyle)).catch(() => {});
}

function startRoomBroadcast(startsAt, track, onReady) {
  queuedRoomSwitch = roomReplayLoad = roomScoreJoin = null;
  if (playing) {
    if (!track) playbackStats.end();
    roomPlayback = roomEditor = true;
    if (track) queueRoomTrack(track, clone(track.state), track.style, startsAt, true);
    schedule();
    onReady?.();
    return;
  }
  clearTimeout(roomJoinTimer);
  const opening = state, scoreJoin = roomScoreJoin = prepareRoomScore(opening);
  const sync = () => {
    if (scoreJoin && (roomScoreJoin !== scoreJoin || state !== opening)) return;
    roomScoreJoin = null;
    play({ startsAt, editRoom: true });
    if (scoreJoin) onReady?.();
  };
  roomJoinTimer = setTimeout(() => { if (scoreJoin) scoreJoin.then(sync); else sync(); }, Math.max(0, startsAt - Date.now() - (mediaRoute ? ROOM_LEAD * 1000 + roomMediaLead(true, mediaRoute) * 1000 : ROOM_LEAD * 1000)));
  if (!scoreJoin) onReady?.();
}

function showClub({ room = '', intent = '' } = {}) {
  const prepareTrack = (track) => ({
    style: STYLES[track.style] ? track.style : style,
    state: refreshSong(sanitize(clone(track.state))),
    trackId: !track.id?.startsWith('local-') && RELEASE_ID.test(track.id || '') ? track.id : '',
  });
  openClub({
    room,
    intent,
    hue,
    getState: () => state,
    getStyle: () => style,
    getReplayScene: (set) => roomPlayback && activeRoomReplay === set.broadcastId ? { style, state: audibleState() } : set,
    prepareTrack,
    loadTrack: (track) => {
      const next = prepareTrack(track);
      style = next.style;
      replaceState(next.state);
      if (next.trackId) playbackSources.set(state, { surface: 'public', trackId: next.trackId, ...releaseMatch(state) });
    },
    // Rooms count steps from where the playing song started (a GENERATE handoff restarts the song, not the clock).
    getTransport: () => ({ playing, startsAt: transportOrigin + (seq?.origin || 0) * (15000 / state.bpm) }),
    onLeaveRoom: cancelRoomStart,
    getReleaseId: () => {
      const source = playbackSources.get(state);
      return source?.trackId && source.fingerprint === songFingerprint(state) ? source.trackId : '';
    },
    onPlaybackUnavailable: stopRoomStats,
    startRoomBroadcast,
    unlockAudio: async () => {
      ensureAudio();
      if (ctx.state !== 'running') await ctx.resume().catch(() => {});
      return ctx.state === 'running';
    },
    joinRoomSet,
    reanchorRoomSet,
    replayToRoom,
    jam: {
      queuePart: queueJamPart,
      pending: (part) => (queuedRoomSwitch?.jamEdits ?? jamQueue).find((q) => q.part === part)?.wall || 0,
      reset: () => {
        jamQueue = [];
        if (queuedRoomSwitch?.jamEdits) queuedRoomSwitch.jamEdits.length = 0;
      },
    },
    toast,
  });
}

function loadArtistProject(item) {
  style = item.style;
  replaceState(sanitize(clone(item.state)));
  toast(`Loaded “${item.title}”`);
}

function startArtistLive(item = null) {
  if (item) loadArtistProject(item);
  if (artistLive) return;
  const profile = loadArtistProfile();
  artistLive = {
    profile,
    seed: item?.seed ?? ((Math.random() * 1e9) | 0),
    title: item?.title || state.artist?.title || 'Live Session',
    savedDj: state.master.dj,
    bar: -1,
  };
  state.chainOn = true;
  document.body.classList.add('artist-live');
  if (!playing) play();
  else { build(); syncNowPlaying(); }
  toast(`${profile.name} is performing “${artistLive.title}”`);
}

function stopArtistLive(rebuild = true) {
  if (!artistLive) return;
  const savedDj = artistLive.savedDj ?? 0;
  artistLive = null;
  if (seq) seq.roll = null;
  engine?.setThrow(false);
  engine?.riserStop();
  if (engine) engine.setMaster('dj', savedDj); else state.master.dj = savedDj;
  document.body.classList.remove('artist-live');
  const liveBtn = document.querySelector('.live-toggle');
  if (liveBtn) {
    liveBtn.classList.remove('on');
    liveBtn.textContent = 'LIVE';
  }
  if (rebuild) build();
  persist();
  syncNowPlaying();
  toast('Artist Live stopped');
}

function artistTick(step) {
  if (!artistLive || step % 16 !== 0 || !seq || !engine) return;
  const bar = Math.floor(step / 16);
  if (bar === artistLive.bar) return;
  artistLive.bar = bar;
  let x = (artistLive.seed + bar * 2654435761) | 0;
  const r = () => { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; return (x >>> 0) / 4294967296; };

  seq.roll = null;
  engine.setThrow(false);
  if (bar % 16 === 0) engine.riserStop();

  if (bar > 0 && bar % 8 === 0) {
    const target = (seq.cur + 2) % state.patterns.length;
    const source = state.patterns[target];
    const amount = .1 + artistLive.profile.energy / 650;
    const evolved = mutate(source, artistLive.seed + bar * 97, amount, SCALES[state.scale].notes);
    for (const id of TRACK_IDS) if (state.locks[id]) {
      evolved.steps[id] = clone(source.steps[id]);
      evolved.len[id] = source.len[id];
    }
    state.patterns[target] = evolved;
    touched();
    persist();
  }

  if (bar % 8 === 6 && r() < artistLive.profile.space / 80) engine.setThrow(true);
  if (bar % 8 === 7 && r() < .35 + artistLive.profile.energy / 180) {
    seq.roll = ['ch', 'snare', 'ride', 'perc'][Math.floor(r() * 4)];
  }
  if (bar % 16 === 14 && r() < .35 + artistLive.profile.energy / 170) engine.riserStart();

  const phase = bar % 16;
  const filter = phase < 2 ? -.18 + phase * .08 : phase >= 14 ? (phase - 13) * .11 : 0;
  engine.setMaster('dj', filter);
}

function selectPattern(i, pos = null) {
  const pattern = state.patterns[i];
  const scoped = pattern.at?.some((t) => t.grid);
  selectedGridSection = pos != null && scoped ? { pattern, chain: state.chain, entries: state.chainEntries, pos } : null;
  if (playing && !state.chainOn) {
    seq.queued = i === seq.cur ? null : i;
    if (seq.queued === null) { state.current = i; build(); }
    renderPatterns();
    return;
  }
  if (pos != null && !scoped && state.current === i) return;
  state.current = i;
  build(); persist();
}

let autoMajor = false;
// EUPHORIC and the major-key song genres want major; leaving them puts back the minor they borrowed. Returns the new autoMajor.
function matchStyleScale(s = state) {
  const major = style === 'euphoric' || MAJOR_STYLES.has(style);
  if (major && s.scale === 'minor') { s.scale = 'major'; return true; }
  if (!major && autoMajor && s.scale === 'major') { s.scale = 'minor'; return false; }
  return autoMajor;
}

function doGenerate() {
  pushUndo(`GENERATE pattern ${PATTERN_NAMES[state.current]}`);
  const seed = (Math.random() * 1e9) | 0;
  const before = clone(pat());
  const lockedParams = Object.fromEntries(TRACK_IDS.filter((id) => state.locks[id]).map((id) => [id, clone(state.params[id])]));
  autoMajor = matchStyleScale();
  const g = generate(style, seed, state.scale);
  state.patterns[state.current] = Object.assign(g.pattern, { genre: style });
  for (const id of TRACK_IDS) if (state.locks[id]) {
    state.patterns[state.current].steps[id] = clone(before.steps[id]);
    state.patterns[state.current].len[id] = before.len[id];
  }
  applyOverrides(state, g, !playing);
  for (const [id, params] of Object.entries(lockedParams)) state.params[id] = params;
  engine?.applyAll(); engine?.applyDelayTime();
  build(); persist();
  trackEvent('generate', { genre: style, kind: 'pattern' });
  toast(`${STYLES[style].name} pattern → ${PATTERN_NAMES[state.current]}${TRACK_IDS.some((id) => state.locks[id]) ? ' · locked tracks kept' : ''}`);
}

// Hum-to-hook: the sheet in hum-ui.js edits the song only through these.
const humApi = {
  state: () => state, engine: () => engine, ensureAudio, toast, play, stop, playing: () => playing,
  edit: (fn, label = 'HUM') => { pushUndo(label); fn(state); engine?.applyAll(); build(); persist(); },
  buildSong: (hum) => { stopPreview(); generatedAt = performance.now(); doGenerateSet(hum); if (!playing) play(); },
};

// `steer(state)` (from Describe it) returns the final state to keep, before it is built, played and saved.
function doGenerateSet(hum = null, drop = null, steer = null) {
  pushUndo(hum ? 'HUM song' : drop ? 'DAILY DROP' : 'NEW SET');
  adoptPlan(planSet(hum, drop, steer));
}

// A whole new song written into a copy of the project. adoptPlan makes it the one you hear
// now; queueSong makes it the one you hear from the next downbeat.
function planSet(hum = null, drop = null, steer = null, withBpm = !playing) {
  const s = clone(state), id = style;
  let seed = drop ? drop.seed : songSeed();
  const source = clone(pat());
  const lockedParams = Object.fromEntries(TRACK_IDS.filter((t) => s.locks[t]).map((t) => [t, clone(s.params[t])]));
  s.scale = songScale(s);
  const major = matchStyleScale(s);
  const asked = drop ? null : feelPick;
  if (typeof hum === 'function' && !drop) seed = humSeed(id, s.scale, hum, 24, asked);
  const g = generate(id, seed, s.scale, { feel: songFeel(id, seed, asked) });
  s.patterns = arrangement(g.pattern, seed, g.bpm >= 115);
  if (source.score?.composer) for (const q of s.patterns) if (q.score?.form) q.score.composer = source.score.composer;
  s.key = g.key;
  for (const p of s.patterns) for (const t of TRACK_IDS) if (s.locks[t]) {
    p.steps[t] = clone(source.steps[t]);
    p.len[t] = source.len[t];
  }
  applyOverrides(s, g, withBpm);
  for (const [t, params] of Object.entries(lockedParams)) s.params[t] = params;
  // A new song starts with every part on: mutes and solos from the last song (or a stray 1-7 key) would silence it.
  for (const k of ['mutes', 'solos']) s[k] = Object.fromEntries(TRACK_IDS.map((t) => [t, !!(s.locks[t] && s[k]?.[t])]));
  s.chainOn = true;
  s.ending = true;
  // A score sets its own tempo even mid-set; a masterwork keeps its title and composer.
  if (g.pattern.score) s.bpm = g.bpm;
  if (typeof hum === 'function' && !g.pattern.score) { const r = hum(s.bpm, s.scale); s.key = r.key; if (r.hook) placeHook(s.patterns, r.hook); }
  applySongPlan(s, id, seed, drop ? 'song' : songLength, asked);
  const piece = PIECE[g.pattern.score?.piece];
  const title = piece ? piece.title : drop ? drop.title : trackTitle(seed);
  const artist = piece ? piece.composer : loadAvatar().name || 'UNTERGRUND';
  s.artist = { name: artist, title, style: id, seed, created: new Date().toISOString() };
  delete s.remixOf; delete s.drop; delete s.lyrics;
  // Hummed, prompted, experiment and locked-track songs aren't just their seed, so they keep the notes and mix they were written with.
  s.fresh = typeof hum === 'function' || typeof steer === 'function' || TRACK_IDS.some((t) => s.locks[t]) ? 0 : 1;
  if (drop) Object.assign(s, { drop: drop.date, remixOf: { id: '', title: `Daily Drop · ${drop.title}`, artist: 'UNTERGRUND' } });
  const prompt = typeof steer === 'function' ? pendingPrompt : null;
  pendingPrompt = null;
  if (typeof steer === 'function') Object.assign(s, steer(s));
  const origin = { src: typeof hum === 'function' ? 'hum' : drop ? 'drop' : steer ? 'prompt' : 'generate', ...(prompt ? { ph: promptHash(prompt), pt: promptText(prompt) } : {}) };
  // A running experiment changes only the variant arm's new songs, and only the one thing its `apply` does.
  const x = experimentFor({ style: id, src: origin.src, surf: listenSurface() });
  if (typeof x?.exp.apply === 'function') {
    if (x.arm === 'variant') { x.exp.apply(s, { seed }); s.fresh = 0; }
    Object.assign(origin, { xp: x.xp, arm: x.arm });
  }
  return {
    next: s, undo: true, autoMajor: major, origin,
    finish: (landed = false) => {
      const title = s.artist.title;
      build(); persist();
      trackEvent('generate', { genre: id, kind: 'song' });
      if (!landed) toast(piece ? `${piece.composer.split(' ').pop()}: ${title}` : `New ${STYLES[id].name} track “${title}”`);
      // The drop itself is everyone's; only a published version joins today's remixes.
      const { drop: _d, remixOf: _r, ...own } = clone(state);
      const source = songOrigin, generated = drop ? own : clone(state);
      const project = source.library = bindLibrary({ id: newLibraryId(), owner: cloudLibrary.owner() });
      cloudLibrary.saveGenerated({ title, artist, style: id, state: generated }, project.id, (owner, revision) => {
        project.owner = owner;
        project.updatedAt = Math.max(project.updatedAt, revision);
        if (songOrigin === source) saveStudio();
      }).then((saved) => {
        if (!saved?.private && source.library === project) {
          delete source.library;
          if (songOrigin === source) saveStudio();
        }
        if (saved?.message) return toast(saved.message);
        if (!saved || saved.private && !saved.synced && !saved.kept) return toast('Could not save that song to your Library');
        toast(`“${title}” saved to ${saved.private ? (saved.synced ? 'your cloud Library' : 'this device') : (saved.shared ? 'the shared CRATE' : 'your CRATE')}`);
      }).catch(() => toast('Could not save that song to your Library'));
      saveStudio();
    },
  };
}
function adoptPlan(plan) {
  if (playing) listens.end(listenPos());
  if (plan.origin) songOrigin = plan.origin;
  autoMajor = plan.autoMajor ?? false;
  for (const k of Object.keys(state)) if (!(k in plan.next)) delete state[k];
  adoptState(plan.next);
  if (playing) beginListen(listenPos());
  if (engine?.recLock) engine.recLock = new Map();
  plan.finish();
}

function doMutate() {
  pushUndo(`MUTATE pattern ${PATTERN_NAMES[state.current]}`);
  const before = clone(pat());
  state.patterns[state.current] = mutate(pat(), (Math.random() * 1e9) | 0, variation, SCALES[state.scale].notes);
  for (const id of TRACK_IDS) if (state.locks[id]) {
    state.patterns[state.current].steps[id] = clone(before.steps[id]);
    state.patterns[state.current].len[id] = before.len[id];
  }
  build(); persist();
}

function createVariation() {
  const from = state.current;
  const next = (from + 1) % state.patterns.length;
  pushUndo(`VAR ${PATTERN_NAMES[from]} → ${PATTERN_NAMES[next]}`);
  const source = clone(pat());
  const evolved = mutate(source, (Math.random() * 1e9) | 0, variation, SCALES[state.scale].notes);
  for (const id of TRACK_IDS) if (state.locks[id]) {
    evolved.steps[id] = clone(source.steps[id]);
    evolved.len[id] = source.len[id];
  }
  state.patterns[next] = evolved;
  selectPattern(next);
  persist();
  toast(`${PATTERN_NAMES[from]} evolved → ${PATTERN_NAMES[next]} · ${Math.round(variation * 100)}% change`);
}

function randomTrack(id) {
  pushUndo(`RND ${TRACK_BY_ID[id].name}`);
  const g = generate(style, (Math.random() * 1e9) | 0);
  pat().steps[id] = g.pattern.steps[id];
  pat().len[id] = g.pattern.len[id];
  reviseRoomHits(id, state.current);
  renderRow(id); if (id === 'acid') renderRoll(); persist();
}

function clearTrack(id) {
  pushUndo(`CLR ${TRACK_BY_ID[id].name}`);
  pat().steps[id] = id === 'acid' ? Array.from({ length: STEPS }, emptyAcidStep) : Array(STEPS).fill(0);
  reviseRoomHits(id, state.current);
  renderRow(id); if (id === 'acid') renderRoll(); persist();
}

function rotateTrack(id, dir) {
  pushUndo(`ROTATE ${TRACK_BY_ID[id].name}`);
  const len = pat().len[id];
  const s = pat().steps[id];
  const head = s.slice(0, len);
  const r = dir > 0 ? [head[len - 1], ...head.slice(0, len - 1)] : [...head.slice(1), head[0]];
  for (let i = 0; i < len; i++) s[i] = r[i];
  reviseRoomHits(id, state.current);
  renderRow(id); if (id === 'acid') renderRoll(); persist();
}

// ---------------- helpers ----------------
function download(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const stamp = () => new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');

let toastTimer = 0;
function toast(msg) {
  let el = document.querySelector('.toast');
  if (!el) { el = h('div', { class: 'toast', role: 'status', 'aria-live': 'polite' }); document.body.append(el); }
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

const noteName = (n) => KEYS[(((state.key + n) % 12) + 12) % 12] + (Math.floor((36 + state.key + n) / 12) - 1);
const trackActive = (id) => {
  const anySolo = TRACK_IDS.some((x) => state.solos[x]);
  return !state.mutes[id] && (!anySolo || state.solos[id]);
};

// ---------------- build ----------------
// keepHeader leaves the transport header in place so an open menu there (style, key, FILE) survives playback redraws.
function build({ keepHeader = false } = {}) {
  const focused = app.contains(document.activeElement) ? document.activeElement?.dataset.npFocus : null;
  const genreFocus = ui.home?.contains(document.activeElement) && document.activeElement.dataset.genreFocus;
  const top = keepHeader && ui.pats?.closest('header.top');
  if (top?.parentNode === app) { for (const n of [...app.children]) if (n !== top) n.remove(); } else app.innerHTML = '';
  ui.rows = {};
  document.body.classList.toggle('studio-open', studioOpen);
  document.body.dataset.stab = studioTab;
  document.body.dataset.spage = String(stepPage);
  app.append(top?.parentNode === app ? '' : buildHeader(), studioOpen ? remixAttributionBanner({ title: state.artist?.title, remixOf: state.remixOf, onShare: () => showShare() }) : '', studioOpen ? studioTabs() : '', buildGenerateHome(guidedCreate()), state.patterns[0]?.score ? '' : timeline.mount(), h('main', { class: 'main studio-workspace' }, h('div', { class: 'left' }, buildGrid(), buildEditor()), buildMaster()), buildTabBar());
  restoreListeningFocus(focused);
  guardPushOffer();
  renderPatterns();
  for (const id of TRACK_IDS) renderRow(id);
  renderRoll();
  if (ui.playhead) ui.lastAbs = null;
  const tab = document.querySelector('.family-tab.on'), row = tab?.parentElement;
  if (row && row.scrollWidth > row.clientWidth) {
    const t = tab.getBoundingClientRect(), r = row.getBoundingClientRect();
    row.scrollLeft += t.left - r.left - (row.clientWidth - t.width) / 2;
  }
  restoreGenreFocus(genreFocus);
}

function studioTabs() {
  const pick = (id) => {
    studioTab = id; localStorage.setItem('untergrund.studio-tab', id);
    document.body.dataset.stab = id;
    for (const b of nav.children) { const on = b.dataset.tab === id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
    scrollTo({ top: 0 });
  };
  const nav = h('nav', { class: 'studio-tabs', 'aria-label': 'Studio sections' },
    STUDIO_TABS.map(([id, label]) => h('button', { class: 'studio-tab' + (id === studioTab ? ' on' : ''), 'data-tab': id, 'aria-pressed': String(id === studioTab), onclick: () => pick(id) }, label)));
  return nav;
}

function toggleStudio() {
  studioOpen = !studioOpen;
  localStorage.setItem('untergrund.studio-open', studioOpen ? '1' : '0');
  build();
}

const STYLE_HUE = {
  jazzfunk: '#d9aa4c',
  ...Object.fromEntries(HIPHOP_STYLES.map((id) => [id, HIPHOP[id].color])),
  symphony: '#e8c27a', concerto: '#f0d9a8', nocturne: '#9fb4ff', repertoire: '#d8b4fe',
  hypnotic: '#30d158', industrial: '#ff6a3d', acid: '#ffd60a', dub: '#3ad6c6', peak: '#ff4d86', hardtechno: '#ff3b3b',
  deephouse: '#6f9bff', minimal: '#e4e4ea', ukg: '#b892ff', euphoric: '#ff9ad5', neosoul: '#ffb347', boombap: '#dca86e', swing: '#e8c478', modal: '#79b9cc', bossa: '#a5c78a',
  breaks: '#ff9340', electro: '#2bd9ff', dnb: '#7dff9a', trance: '#a98bff', ambient: '#8fd8ff',
  amapiano: '#f5c542', afrobeats: '#ff7b54', reggaeton: '#e83cff', bailefunk: '#4dff4d', trap: '#9b5cff', drill: '#5c7cff', jerseyclub: '#00ffd0', hyperpop: '#ff5ce1',
  pop: '#ff6fae', rnb: '#c77dff', rock: '#ff453a', folk: '#d4a373', country: '#e9b44c',
};
const hue = (id) => STYLE_HUE[id] || '#30d158';

function setSong(on) {
  state.chainOn = on;
  document.querySelector('.chain-toggle')?.classList.toggle('on', on);
  if (seq) seq.chainPos = Math.ceil(abs / 16);
  timeline.refresh();
  if (pat().at?.some((t) => t.grid)) renderAllRows();
  persist();
}

function beforeTimelineEdit() {
  const scoped = !playing && selectedGridPosition() != null;
  pushUndo('SONG edit');
  return scoped;
}

function afterTimelineEdit(i, pos) {
  if (pos != null) {
    const pattern = pat();
    selectedGridSection = i === state.current ? { pattern, chain: state.chain, entries: state.chainEntries, pos } : null;
  }
  renderAllRows();
  persist();
  const inp = document.querySelector('input.chain');
  if (inp) inp.value = state.chain;
}

const timeline = songTimeline({
  state: () => state,
  kind: () => (GROOVE_STYLES.has(style) ? 'groove' : 'club'),
  playing: () => playing,
  current: () => state.current,
  before: beforeTimelineEdit,
  after: afterTimelineEdit,
  select: selectPattern,
  jump: (bar) => play({ step: bar * 16 }),
  setSong,
  track: (kind) => trackEvent('song_edit', { kind }),
});

function styleGlyph(id) {
  const r = rng([...id].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7));
  return h('i', { class: 'glyph', 'aria-hidden': 'true' },
    Array.from({ length: 7 }, (_, i) => h('em', { style: `--h:${18 + Math.round(r() * 82)}%;--d:${(i * 0.07).toFixed(2)}s` })));
}

// Press-and-hold audition: two bars rendered offline, looped straight to the speakers.
const previewCache = new Map();
let preview = null;
async function startPreview(id, card) {
  if (playing) { toast('Stop playback to preview a sound'); return; }
  ensureAudio();
  stopPreview();
  const token = {};
  preview = token;
  card.classList.add('previewing');
  try {
    let p = previewCache.get(id);
    if (!p) {
      const snap = clone(state);
      const scale = id === 'euphoric' ? 'major' : 'minor';
      const seed = (Math.random() * 1e9) | 0, g = generate(id, seed, scale);
      Object.assign(snap, { artist: { style: id, seed }, patterns: [g.pattern], current: 0, chainOn: false, scale, mutes: {}, solos: {} });
      applyOverrides(snap, g, true);
      p = { buf: await renderBars(snap, 2, { tail: 1 }), loopEnd: 0.05 + (32 * 60) / snap.bpm / 4 };
      previewCache.set(id, p);
    }
    if (preview !== token) return;
    const src = ctx.createBufferSource(), gain = ctx.createGain();
    Object.assign(src, { buffer: p.buf, loop: true, loopStart: 0.05, loopEnd: p.loopEnd });
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.9, ctx.currentTime + 0.03);
    src.connect(gain).connect(ctx.destination);
    src.start();
    Object.assign(token, { src, gain });
  } catch (err) {
    console.error(err);
    reportError(err, { kind: 'preview' });
    if (preview === token) { preview = null; card.classList.remove('previewing'); }
  }
}
function stopPreview() {
  const p = preview;
  preview = null;
  document.querySelectorAll('.generate-style.previewing').forEach((c) => c.classList.remove('previewing'));
  if (p?.src && ctx) {
    const t = ctx.currentTime;
    p.gain.gain.cancelScheduledValues(t);
    p.gain.gain.setTargetAtTime(0, t, 0.04);
    p.src.stop(t + 0.3);
  }
}

// The next GENERATE's seed is drawn as soon as a style is picked, so that song's recordings can start downloading first.
let nextSeed = null, warmed = '';
const songSeed = () => { const s = nextSeed ?? ((Math.random() * 1e9) | 0); nextSeed = null; return s; };
function preloadStyle(id) {
  nextSeed ??= (Math.random() * 1e9) | 0;
  if (warmed === `${id}:${nextSeed}:${feelPick}`) return;
  warmed = `${id}:${nextSeed}:${feelPick}`;
  const g = generate(id, nextSeed, state.scale, { feel: songFeel(id, nextSeed, feelPick) });
  if (g.pattern.score) preloadScore(g.pattern.score).catch(() => {});
  else loadSets(liveSets(g, id));
}
function selectStyle(id) { style = id; preloadStyle(id); if (STYLES[id].family === 'CLASSICAL') loadPiano(); build(); }
function lengthPicker() {
  const opt = (id, label, title) => h('button', { class: 'gen-length-opt' + (songLength === id ? ' on' : ''), 'aria-pressed': String(songLength === id), title,
    onclick: () => { songLength = id; localStorage.setItem('untergrund.length', id); build(); } }, label);
  return h('div', { class: 'gen-length', role: 'group', 'aria-label': 'Song length' },
    opt('song', 'FULL SONG · 3–4 MIN', 'Verses that develop, a bridge, an instrumental and a bigger last chorus'),
    opt('sketch', 'SKETCH · ~1 MIN', 'Just the idea: intro, verse, chorus, out'));
}
// How do you want to feel? Any (the seed picks) or one feeling; GENERATE and Radio write every song in it.
const feelAsked = () => (STYLES[style].family === 'CLASSICAL' ? null : feelPick);
function feelPicker() {
  const opt = (id, label, title) => h('button', { class: 'feel-chip' + (feelPick === id ? ' on' : ''), type: 'button', 'data-feel': id || 'any', 'aria-pressed': String(feelPick === id), title,
    onclick: () => { feelPick = id; if (id) localStorage.setItem('untergrund.feel', id); else localStorage.removeItem('untergrund.feel'); build(); } }, label);
  const row = h('div', { class: 'gen-feel', role: 'group', 'aria-label': 'How do you want to feel?', onscroll: () => { feelScroll = row.scrollLeft; } },
    opt(null, 'Any', 'Each song picks a feeling that fits the genre'),
    FEEL_IDS.map((id) => opt(id, FEELS[id].label, `Every new song feels ${FEELS[id].label.toLowerCase()}`)));
  // build() replaces the row: on phone (where it scrolls) keep where the listener left it, with the picked chip in view.
  queueMicrotask(() => {
    if (!row.isConnected) return;
    row.scrollLeft = feelScroll;
    const on = row.querySelector('.on');
    if (!on || row.scrollWidth <= row.clientWidth) return;
    const box = row.getBoundingClientRect(), chip = on.getBoundingClientRect(), fade = row.clientWidth * 0.15 + 4;
    if (chip.left < box.left + 20) row.scrollLeft += chip.left - box.left - 20;
    else if (chip.right > box.right - fade) row.scrollLeft += chip.right - box.right + fade;
    feelScroll = row.scrollLeft;
  });
  return row;
}

function selectFamily(f) {
  family = f;
  localStorage.setItem('untergrund.family', f);
  if (STYLES[style].family !== f) style = Object.keys(STYLES).find((id) => STYLES[id].family === f);
  build();
}

function chooseGenre(id) {
  const next = STYLES[id];
  if (!next) return;
  style = id;
  selectFamily(next.family);
}
function generateNow(drop = null, { radio = false } = {}) {
  if (pendingListening) return toast('The next track is starting. Try again on the downbeat.');
  if (!drop?.date) drop = null;
  roomResume = null;
  queue = null;
  stopPreview();
  generatedAt = performance.now();
  localStorage.setItem('untergrund.made', '1');
  if (window.__untergrundNative) nativeHaptic('medium'); else navigator.vibrate?.(12);
  // Building the next song blocks the main thread; queue more audio first so it can't starve.
  if (playing) schedule(0.4);
  // The new song arrives at its own tempo; from silence it starts at once.
  const plan = planSet(null, drop, null, true);
  if (radio) plan.origin = { ...plan.origin, src: 'radio' };
  const score = plan.next.patterns.some((q) => q.score);
  // A score starts at its first bar: its bars breathe (rubato) and can be 3/4, so there is no shared downbeat.
  if (playing && !score && !pat().score) {
    queueSong(plan);
    // Then warm the next GENERATE's recordings, after the waiting song's own are in.
    return void loadSets(liveSets(plan.next)).catch(() => {}).then(() => preloadStyle(style));
  }
  if (playing) stop();
  pushUndo('GENERATE');
  adoptPlan(plan);
  if (!playing) play();
  // Then warm the next GENERATE's recordings, after this song's own have the connection to themselves.
  Promise.resolve(tuning?.done).then(() => preloadStyle(style));
}
// "In the style of": the composer model the CLASSICAL generator writes in ('' = UNTERGRUND's own rules).
function setComposer(name) {
  pushUndo(`STYLE ${name || 'UNTERGRUND'}`);
  for (const q of state.patterns) if (q.score?.form) { if (name) q.score.composer = name; else delete q.score.composer; }
  persist(); build();
  toast(name ? `Rewriting in the style of ${name}` : 'Rewriting in the UNTERGRUND style');
  if (!playing) return;
  stop(); ensureAudio();
  preloadScore(pat().score).then(() => { if (!playing) play(); });
}
// Perform one masterwork from the REPERTOIRE, from its first bar.
function playPiece(id) {
  const p = PIECE[id];
  if (!p) return;
  if (playing) stop();
  if (style !== 'repertoire' || !state.patterns.every((q) => q.score)) { style = 'repertoire'; family = 'CLASSICAL'; doGenerateSet(); }
  songOrigin = { src: 'piece' };
  pushUndo(p.title);
  for (const q of state.patterns) q.score = { piece: id };
  state.bpm = p.bpm; state.key = 0;
  state.artist = { ...state.artist, name: p.composer, title: p.title, style: 'repertoire' };
  persist(); build();
  ensureAudio();
  engine.applyAll();
  toast(`Opening ${p.title}…`);
  preloadScore({ piece: id }).then(() => { if (!playing && pat().score?.piece === id) play(); }, (e) => toast(`Couldn't open the score: ${e.message}`));
}
function offerMoment() { return playing && state.drop === dailyDrop().date && !studioOpen && !document.querySelector('.overlay, .club-overlay'); }
function playDrop(drop) {
  style = drop.style;
  family = STYLES[style].family;
  localStorage.setItem('untergrund.family', family);
  trackEvent('daily_drop', { kind: 'make', genre: style });
  dropCue = false;
  recordDropPlay(drop.date);
  generateNow(drop);
  // Ask about daily alerts once their drop has held them for 30 seconds.
  setTimeout(() => { if (playing && state.drop === drop.date && shouldOffer()) pushOffer(offerMoment); }, 30e3);
}
// A Daily Drop notification (or a ?drop= link): with music on, today's drop takes over on the bar; from silence the card opens ready to play.
function openDropLink(q) {
  if (!isDropDate(q.get('drop'))) return;
  if (q.get('from') === 'push') trackEvent('push', { kind: 'open' });
  window.history.replaceState(null, '', location.pathname);
  if (playing) return playDrop(dailyDrop());
  dropOpen = true; dropCue = true;
  if (studioOpen) toggleStudio(); else renderHome();
  ui.home?.querySelector('.drop-card')?.scrollIntoView({ block: 'center' });
}
function surprise() {
  const ids = Object.keys(STYLES).filter((id) => id !== style);
  style = ids[(Math.random() * ids.length) | 0];
  family = STYLES[style].family;
  localStorage.setItem('untergrund.family', family);
  generateNow();
}
async function openRecent(t, stillNext, cursor = null) {
  ensureAudio();
  try {
    const project = t.cloud || t.pending ? await cloudLibrary.load(t.id) : null;
    const track = project ? { ...t, state: project.state } : t.state ? t : await fetchTrack(t.id);
    if (stillNext && !stillNext()) return false;
    if (!track?.state) throw new Error('track_missing');
    const saved = track.style || t.style;
    if (STYLES[saved]) { style = saved; family = STYLES[saved].family; }
    const next = refreshSong(sanitize(track.state)), origin = { src: 'crate', tid: String(t.id || '').startsWith('local-') ? '' : t.id || '' };
    if (project || t.private) origin.library = bindLibrary({ id: t.id, owner: project?.owner || '', updatedAt: project?.updatedAt ?? t.revision }, next);
    const advanceQueue = () => {
      if (!cursor || queue !== cursor.queue) return;
      queue.i = cursor.i;
      if (queue.pendingI === cursor.i) delete queue.pendingI;
    };
    if (playing && !pat().score && !next.patterns.some((q) => q.score)) queueSong({ next, origin, finish: () => { advanceQueue(); build(); persist(); } });
    else {
      songOrigin = origin;
      replaceState(next, undefined, origin.library);
      advanceQueue();
      play();
    }
    return true;
  } catch {
    if (!stillNext) toast('Could not load that track');
    return false;
  }
}

// Open a published track from its public page (/?track=<id>) or the following feed.
async function openShared(id, autoplay = false) {
  if (autoplay) ensureAudio();
  try {
    const track = await fetchReleaseTrack(id);
    if (!track?.state) throw new Error('track_missing');
    if (STYLES[track.style]) { style = track.style; family = STYLES[track.style].family; }
    const next = refreshSong(sanitize(track.state));
    next.artist = { ...(next.artist || {}), title: track.title, name: track.artist || next.artist?.name, style: track.style };
    songOrigin = { src: 'shared', tid: track.id || id };
    replaceState(next, 'skip');
    playbackSources.set(state, { surface: 'public', trackId: track.id || id, ...releaseMatch(state) });
    if (autoplay) play(); else toast(`Loaded “${track.title}”. Press play.`);
  } catch { toast('Could not load that track'); }
}

const genreTempo = ({ bpm: [low, high] }) => `${low}–${high} BPM`;

function styleCard(id, value, playback) {
  const avg = (value.bpm[0] + value.bpm[1]) / 2;
  const card = h('button', {
    type: 'button', class: 'generate-style' + (style === id ? ' on' : '') + (playback === 'PLAYING' ? ' playing' : ''),
    'aria-pressed': String(style === id), 'data-genre-focus': `style-${id}`,
    style: `--hue:${hue(id)};--beat:${(60 / avg).toFixed(3)}s`,
    title: 'Tap to choose. Press and hold to hear it.',
    oncontextmenu: (e) => e.preventDefault(),
  }, h('span', { class: 'genre-card-meta' }, styleGlyph(id), h('span', { class: 'genre-tempo' }, genreTempo(value)),
    h('span', { class: 'genre-card-states' },
      style === id && h('span', { class: 'genre-state selected' }, h('span', { 'aria-hidden': 'true' }, '✓ '), 'SELECTED'),
      playback && h('span', { class: 'genre-state' }, playback),
      h('span', { class: 'genre-state preview' }, 'PREVIEW'))),
  h('b', {}, value.name), h('span', { class: 'genre-tag' }, value.tag));
  let holdTimer = 0, held = false, hover = 0;
  card.addEventListener('pointerenter', (e) => { if (e.pointerType === 'mouse') hover = setTimeout(() => preloadStyle(id), 150); });
  card.addEventListener('pointerdown', () => {
    held = false;
    ensureAudio();
    preloadStyle(id);
    holdTimer = setTimeout(() => { held = true; startPreview(id, card); }, 380);
  });
  const end = () => { clearTimeout(holdTimer); clearTimeout(hover); if (held) stopPreview(); };
  for (const type of ['pointerup', 'pointerleave', 'pointercancel']) card.addEventListener(type, end);
  card.addEventListener('click', () => { if (held) { held = false; return; } selectStyle(id); });
  return card;
}

// Move the cached canvas into rebuilt cards instead of redrawing grain while audio runs.
let listeningSleeve = { key: '', canvas: null };
function listeningArtwork(title, sid, source) {
  const key = `${artworkKey(source)}|${title}|${sid}`;
  if (listeningSleeve.key !== key) listeningSleeve = {
    key, canvas: drawArtwork(source, { title, style: STYLES[sid].name, size: 360 }),
  };
  return listeningSleeve.canvas;
}

function buildNowPlaying(primary, feels = null, pro = true) {
  const source = audibleState(), a = source.artist || {};
  const { src } = pendingListening?.previousTransport.songOrigin || songOrigin;
  const sid = STYLES[a.style] ? a.style : style;
  const spec = source.patterns[source.current]?.score;
  const sc = spec ? compose(spec) : null;
  const chain = sc ? sc.sections : source.chainOn ? parseChain(source.chain) : [];
  const reactions = reactionButtons();
  ui.npTiming = trackTiming(source);
  if (playing && listeningClock && !pendingListening) listeningClock.timing = ui.npTiming;
  const time = listeningTime();
  ui.npElapsed = h('b', {}, formatTime(time.elapsed));
  const status = paused ? 'PAUSED' : tuning ? 'LOADING INSTRUMENTS' : playing ? 'NOW PLAYING' : listeningOutcome === 'complete' ? 'FINISHED' : 'READY TO PLAY';
  const action = playing ? 'Pause' : paused ? 'Resume' : 'Play';
  const next = handoff?.plan.next || pendingListening?.plan.next;
  const queued = next ? h('div', { class: 'np-queued', role: 'group', 'aria-label': 'Next track' },
    h('div', {}, h('span', {}, 'NEXT'), h('b', {}, next.artist?.title || 'Untitled set'),
      h('small', {}, pendingListening ? 'Starting on the downbeat…' : handoff.due ? 'Starts on the next bar' : 'Loading instruments. This track keeps playing.')),
    h('button', { class: 'btn ghost', type: 'button', ...(pendingListening ? { disabled: true } : {}), onclick: () => cancelNextSong(), 'aria-label': 'Cancel next track' }, 'CANCEL')) : null;
  ui.npScore = sc;
  ui.npCanvas = h('canvas', { class: 'np-viz', width: 1200, height: 220, 'aria-hidden': 'true' });
  ui.npSection = h('b', {}, sc ? sc.sections[0].name : chain.length ? sectionName(sid, chain[0]) : `PATTERN ${PATTERN_NAMES[source.current]}`);
  ui.npBar = h('span', {}, sc ? `BAR 1 / ${sc.bars}` : chain.length ? `BAR 1 / ${chain.length}` : '');
  // Long songs show one cell per 4-bar section so the strip stays legible on a phone.
  ui.npGroup = chain.length > 48 ? 4 : 1;
  ui.npCells = Array.from({ length: Math.ceil(chain.length / ui.npGroup) }, () => h('i', { class: 'np-cell' }));
  ui.npChain = chain;
  ui.npStyle = sid;
  queueMicrotask(() => updateNowPlaying({ abs: paused?.step ?? heardStep }));
  return [
    h('div', { class: 'now-playing', 'data-state': playing ? 'playing' : paused ? 'paused' : 'ready' },
      h('div', { class: 'np-top' }, h('span', { class: 'np-eyebrow' }, h('i', { class: 'np-dot' }), status), h('span', { class: 'np-top-r' }, radioButton(), reactions.buttons)),
      reactions.reasons,
      h('div', { class: 'np-identity' },
      h('div', { class: 'np-sleeve', 'aria-hidden': 'true' }, listeningArtwork(a.title || 'Untitled set', sid, source)),
      h('div', { class: 'np-caption' }, h('h1', {}, a.title || 'Untitled set'),
      // A listener hears a feeling, not a tempo and key (those stay in Studio); songs without one show tempo and key.
      h('div', { class: 'np-meta' }, [a.name || 'UNTERGRUND', STYLES[sid].name, ...(!sc && isFeel(source.feel) ? [FEELS[source.feel].label.toUpperCase()]
        : [`${source.bpm} BPM`, sc?.meta ? sc.meta.key.toUpperCase() : `${KEYS[source.key]} ${sc ? (spec.mode === 'm' ? 'MINOR' : 'MAJOR') : SCALES[source.scale]?.name || 'MINOR'}`])]
        .flatMap((v, i) => [i ? ' ' : '', h('span', {}, i ? `· ${v}` : v)])),
      pro && a.title && ['generate', 'prompt', 'hum'].includes(src) ? compareArrangements(src === 'prompt') : null)),
      h('div', { class: 'np-transport', role: 'group', 'aria-label': 'Playback' },
        h('button', { class: 'np-play' + (playing ? ' on' : ''), type: 'button', ...(tuning ? { disabled: true } : {}),
          title: paused ? 'Resume from the start of this bar (Space)' : `${action} (Space)`,
          'data-np-focus': 'play', onclick: () => playing ? remote.pause() : remote.play() }, h('i', { 'aria-hidden': 'true' }), tuning ? 'LOADING…' : action.toUpperCase()),
        h('button', { class: 'np-end btn ghost', type: 'button', 'data-np-focus': 'stop', ...(!playing && !paused && !tuning ? { disabled: true } : {}), onclick: () => stop(),
          title: 'Stop and return to the beginning. Recording is separate.' }, h('i', { 'aria-hidden': 'true' }), tuning ? 'CANCEL LOADING' : 'STOP'),
        h('span', { class: 'np-time', 'aria-label': 'Track time' }, ui.npElapsed, h('span', {}, time.duration ? ` / ${formatTime(time.duration)}` : ` · ${time.mode}`))),
      h('div', { class: 'np-progress', role: 'group', 'aria-label': 'Song arrangement (not seekable)' }, h('div', { class: 'np-label' }, ui.npSection, ui.npBar), h('div', { class: 'np-cells' }, ui.npCells)),
      h('div', { class: 'np-energy' }, h('span', {}, 'LIVE ENERGY'), ui.npCanvas), queued),
    h('div', { class: 'generate-actions np-actions' },
      h('span', { class: 'np-create-label' }, 'NEXT GENERATION'),
      primary,
      feels,
      ...lifecycleActions()),
  ];
}

// The explicit reactions: love or down the song you hear, one tap each. After a down, four optional one-tap reasons
// (never a text box); everything else (where it was, what it is, what you did next) is read from the listen itself.
const DOWN_WHY = { boring: 'Boring', no_feeling: "Didn't feel anything", sounds_bad: 'Sounds bad', not_my_style: 'Not my style' };
// Now Playing can render before the next song's listen begins (song handoffs), so the controls repaint once it has.
// Now Playing and the mini-player each have a set; a tap on either repaints both.
const reactionPaints = new Set();
const reactionViews = { full: { id: '', open: false }, mini: { id: '', open: false } };
function paintReactions() {
  for (const p of reactionPaints) if (p.el.isConnected) p(); else reactionPaints.delete(p);
  ui.lib?.paint();
}
function beginListen(pos) {
  listens.begin(listenCtx(), pos);
  paintReactions();
}
function reactionButtons(surface = 'full') {
  const l = listens.recent();
  if (!l || l.fp !== songFingerprint(audibleState())) return { buttons: null, reasons: null };
  const view = reactionViews[surface];
  if (view.id !== l.id) { view.id = l.id; view.open = false; }
  const tap = (fn) => {
    const on = fn(listenPos());
    if (on != null) { paintReactions(); nativeHaptic(on ? 'medium' : 'light'); }
    return on;
  };
  const controls = createReactions({ view, labels: DOWN_WHY,
    getState: () => { const cur = listens.recent(); return { id: cur?.id || '', loved: listens.isLoved(cur?.fp), downed: listens.isDowned(cur?.fp), why: cur?.why }; },
    onLove: () => tap(listens.toggleLove), onDown: () => tap(listens.toggleDown),
    onReason: (why) => {
      if (!listens.reason(why, listenPos())) return;
      paintReactions(); nativeHaptic('light');
      // Not for me, and why: with Radio on, the next song takes over on the bar.
      if (playing && radioPlays()) { trackEvent('radio', { kind: 'skip' }); radioNext(why); }
    },
  });
  for (const p of reactionPaints) if (!p.el.isConnected) reactionPaints.delete(p);
  reactionPaints.add(controls.paint);
  return controls;
}

// After a song plays: keep it, share it, play it live. The first step not yet taken on this device is lit, with one line on why.
const NEXT_STEP = {
  kept: ['PUBLISH', 'gives it its own page you can send anyone.'],
  shared: ['SHARE', 'makes a link or a 9:16 video for your story.'],
  live: ['GO LIVE', 'plays it to a Club room. Anyone can drop in.'],
};
function lifecycleActions() {
  const next = Object.keys(NEXT_STEP).find((m) => !did(m));
  const step = (m, cls, title, onclick, ...label) => h('button', { class: `btn ghost np-step ${cls}` + (m === next ? ' next' : ''), title, onclick }, ...label);
  const closeMenu = (e) => e.currentTarget.closest('details')?.removeAttribute('open');
  const rec = (cls) => h('button', { class: `btn ghost rec ${cls}`, title: 'Record your set, then cut and publish it', onclick: (e) => { closeMenu(e); toggleRec(); } }, h('span', { class: 'dot' }), 'REC', h('span', { class: 'rec-time' }));
  return [
    step('kept', 'np-pub', 'Publish to your page and the Jukebox', () => showSongPublish(), 'PUBLISH'),
    step('shared', 'np-share', 'Link, TikTok/Reels video or embed', () => showShare(currentSong(), 'now_playing'), 'SHARE'),
    step('live', 'np-live', 'Play this to a Club room, in sync for everyone', () => { trackEvent('go_live_nudge', { kind: 'now_playing' }); showClub({ intent: 'live' }); }, h('i', { 'aria-hidden': 'true' }), 'GO LIVE'),
    h('details', { class: 'menu np-more' },
      h('summary', { class: 'btn ghost', title: 'More: Studio, hum a melody, record', 'aria-label': 'More actions' }, h('span', { 'aria-hidden': 'true' }, '•••')),
      h('div', { class: 'menu-pop' },
        h('button', { class: 'btn ghost', title: 'Sequencer, mixer, export and every control', onclick: (e) => { closeMenu(e); toggleStudio(); } }, 'REFINE IN STUDIO'),
        pat()?.score ? null : h('button', { class: 'btn ghost', title: 'Hum a melody and make it the hook', onclick: (e) => { closeMenu(e); openHum(humApi, { from: 'studio' }); } }, 'HUM A MELODY'),
        rec('np-rec'))),
    // While recording, REC (with its timer) stays in the row so you can stop it.
    rec('np-rec-on'),
    next ? h('p', { class: 'np-next' }, h('b', {}, NEXT_STEP[next][0]), ' ', NEXT_STEP[next][1]) : null,
  ];
}

function updateNowPlaying(ev) {
  const cells = ui.npCells;
  if (!cells?.length || !cells[0].isConnected) return;
  const sc = ui.npScore;
  if (sc) {
    const bar = Math.floor(ev.abs / (sc.barLen || 16)) % sc.bars, j = sc.sections.findLastIndex((x) => x.at <= bar);
    concertBar(bar);
    if (cells.bar === bar) return;
    cells.bar = bar;
    cells.forEach((c, k) => { c.classList.toggle('now', k === j); c.classList.toggle('past', k < j); });
    ui.npSection.textContent = sc.sections[j].name;
    ui.npBar.textContent = `BAR ${bar + 1} / ${sc.bars}`;
    return;
  }
  const i = Math.floor(ev.abs / 16) % ui.npChain.length;
  if (cells.idx === i) return;
  cells.idx = i;
  const ci = Math.floor(i / (ui.npGroup || 1));
  cells.forEach((c, j) => { c.classList.toggle('now', j === ci); c.classList.toggle('past', j < ci); });
  ui.npSection.textContent = sectionName(ui.npStyle, ui.npChain[i]);
  ui.npBar.textContent = `BAR ${i + 1} / ${ui.npChain.length}`;
}

function drawNowPlaying() {
  if (ui.npElapsed?.isConnected) {
    const text = formatTime(listeningTime().elapsed);
    if (ui.npElapsed.textContent !== text) ui.npElapsed.textContent = text;
  }
  const cv = ui.npCanvas;
  if (!cv || !engine || !cv.isConnected) return;
  const g = cv.getContext('2d'), W = cv.width, H = cv.height;
  const an = engine.analyser;
  const fd = ui.npFd || (ui.npFd = new Uint8Array(an.frequencyBinCount));
  an.getByteFrequencyData(fd);
  g.clearRect(0, 0, W, H);
  g.fillStyle = hue(ui.npStyle);
  const bars = 64, gap = 7, bw = (W - gap * (bars - 1)) / bars, nyq = ctx.sampleRate / 2, bins = fd.length;
  for (let b = 0; b < bars; b++) {
    const f0 = 30 * Math.pow(16000 / 30, b / bars), f1 = 30 * Math.pow(16000 / 30, (b + 1) / bars);
    const i0 = Math.floor((f0 / nyq) * bins), i1 = Math.max(i0 + 1, Math.floor((f1 / nyq) * bins));
    let m = 0;
    for (let i = i0; i < i1 && i < bins; i++) m = Math.max(m, fd[i]);
    const v = Math.pow(m / 255, 1.8);
    const bh = Math.max(6, v * H), x = b * (bw + gap), y = (H - bh) / 2;
    g.globalAlpha = 0.3 + v * 0.7;
    g.beginPath();
    if (g.roundRect) g.roundRect(x, y, bw, bh, bw / 2); else g.rect(x, y, bw, bh);
    g.fill();
  }
  g.globalAlpha = 1;
}

function restoreListeningFocus(key) {
  if (!key) return;
  const next = ui.home?.querySelector(`[data-np-focus="${key}"]`);
  const reaction = key.startsWith('reaction-') && ui.home?.querySelector('.np-down');
  const fallback = reaction || ui.home?.querySelector('.np-play:not(:disabled), .np-end:not(:disabled)');
  (next && !next.disabled && next.getClientRects().length ? next : fallback)?.focus({ preventScroll: true });
}
function restoreGenreFocus(key) {
  if (key) ui.home?.querySelector(`[data-genre-focus="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}
function syncFamilyRail(row) {
  row.classList.toggle('has-before', row.scrollLeft > 1);
  row.classList.toggle('has-after', row.scrollWidth - row.clientWidth - row.scrollLeft > 1);
}
const familyRailSize = new ResizeObserver(([{ target }]) => syncFamilyRail(target));

function renderHome() {
  const old = ui.home;
  if (!old?.isConnected) return;
  const focused = old.contains(document.activeElement) ? document.activeElement?.dataset.npFocus : null;
  const genreFocus = old.contains(document.activeElement) && document.activeElement.dataset.genreFocus;
  const scroll = old.querySelector('.family-tabs')?.scrollLeft || 0;
  old.replaceWith(buildGenerateHome(guidedCreate()));
  restoreListeningFocus(focused);
  const row = ui.home.querySelector('.family-tabs');
  if (row) row.scrollLeft = scroll;
  restoreGenreFocus(genreFocus);
  guardPushOffer();
}

const hasMade = () => studioOpen || playing || !!state.artist?.title || localStorage.getItem('untergrund.made') === '1' || cloudLibrary.recent().length > 0;
let guide, guideOwner;
function guidedCreate() {
  if (guide === undefined && (hasMade() || location.search || location.hash)) guide = null;
  if (guide === null) return null;
  if (!cloudLibrary.ready()) { guide?.pause(); return null; }
  const owner = cloudLibrary.owner();
  if (guide?.active && owner && owner !== guideOwner && cloudLibrary.tracks().length) {
    guide.pause();
    guide = null;
    return null;
  }
  guideOwner = owner;
  if (guide === undefined) guide = firstSession({
    initialPrompt: describeDraft(),
    style: () => style,
    quiet: () => { if (playing || tuning) stop(); },
    save: async (choice) => {
      choice.previous = state;
      choice.project ??= bindLibrary({ id: newLibraryId(), owner: cloudLibrary.owner() }, choice.state);
      const { artist: { title, name: artist, style } } = choice.state;
      return cloudLibrary.saveGenerated({ title, artist, style, state: choice.state }, choice.project.id, (owner, revision) => {
        choice.project.owner = owner;
        choice.project.updatedAt = revision;
      }, { privateOnly: true });
    },
    done: (choice) => {
      localStorage.setItem('untergrund.made', '1');
      if (state === choice.previous && !guest) {
        pushUndo('FIRST SESSION');
        history.amend(() => snapshot({ artist: true, ui: true }));
        style = choice.state.artist.style;
        family = STYLES[style].family;
        localStorage.setItem('untergrund.family', family);
        songOrigin = { src: 'guide' };
        replaceState(clone(choice.state), undefined, choice.project);
        saveStudio();
      } else renderHome();
    },
    close: () => { guide = null; renderHome(); ui.home?.querySelector('.describe-input')?.focus(); },
    viewLibrary: () => {
      showLibrary();
      document.querySelector('.lib-ov .pub-head button')?.focus({ preventScroll: true });
    },
  });
  if (studioOpen || playing || tuning) guide?.pause();
  return guide;
}
function buildGenerateHome(guidance = null) {
  ui.npCanvas = null; ui.npCells = null;
  const styles = Object.entries(STYLES);
  const families = [...new Set(styles.map(([, v]) => v.family))];
  if (!families.includes(family)) family = STYLES[style].family;
  const selected = STYLES[style];
  const currentStyle = audibleState().artist?.style;
  const playback = playing ? 'PLAYING' : paused ? 'PAUSED' : '';
  const genreIndex = h('select', { class: 'genre-index', 'aria-label': 'All genres', 'data-genre-focus': 'index',
    onchange: (e) => chooseGenre(e.currentTarget.value) },
    h('option', { value: '', disabled: true, selected: true }, 'All genres'),
    families.map((f) => h('optgroup', { label: f }, styles.filter(([, v]) => v.family === f).map(([id, v]) => h('option', { value: id }, v.name)))));
  const rail = h('div', { class: 'family-tabs', role: 'group', 'aria-label': 'Genre family', onscroll: (e) => syncFamilyRail(e.currentTarget) },
    families.map((f) => h('button', { class: 'family-tab' + (f === family ? ' on' : ''), 'aria-pressed': String(f === family), 'data-genre-focus': `family-${f}`, onclick: () => selectFamily(f) }, f)),
    h('button', { class: 'family-tab surprise', title: 'Pick any genre and generate', onclick: surprise }, 'SURPRISE ME'));
  familyRailSize.disconnect();
  familyRailSize.observe(rail);
  const picker = h('div', { class: 'generate-families' },
    h('div', { class: 'genre-selected-summary', style: `--hue:${hue(style)}` },
      h('div', { class: 'genre-selected-label' }, 'SELECTED GENRE'),
      h('div', { class: 'genre-selected-title' }, h('strong', {}, selected.name), h('span', { class: 'genre-tempo' }, genreTempo(selected))),
      h('div', { class: 'genre-selected-details' }, h('span', {}, selected.family), h('span', { class: 'genre-tag' }, selected.tag))),
    favoriteGenres.length ? h('div', { class: 'listener-shortcuts', role: 'group', 'aria-label': 'Favorite genres' },
      h('span', {}, 'FAVORITES'), favoriteGenres.map((id) => h('button', { type: 'button',
        class: 'btn ghost' + (id === style ? ' on' : ''), 'aria-pressed': String(id === style),
        'data-genre-focus': `favorite-${id}`, onclick: () => chooseGenre(id) }, STYLES[id].name))) : null,
    h('div', { class: 'genre-rack-label' }, h('span', {}, 'BROWSE BY FAMILY'), genreIndex),
    rail,
    h('div', { class: 'generate-styles' }, styles.filter(([, v]) => v.family === family).map(([id, v]) => styleCard(id, v, currentStyle === id && playback))),
    h('div', { class: 'generate-hint' }, 'Tap to choose. Press and hold to hear it.'));
  // While a new song waits for its downbeat the button fills up to the switch.
  const wait = handoff?.due ? Math.max(0, handoff.due - performance.now()) : 0, band = handoff && !handoff.due;
  const primary = tuning
    ? h('button', { class: 'generate-primary tuning', 'aria-busy': 'true', disabled: true },
      h('span', {}, 'LOADING INSTRUMENTS'), h('small', {}, tuning.label))
    : h('button', { class: 'generate-primary' + (performance.now() - generatedAt < 900 ? ' fired' : '') + (wait || band ? ' gen-queued' : ''), ...(pendingListening ? { disabled: true } : {}), style: wait ? `--gen-wait:${Math.round(handoff.total)}ms;--gen-at:${Math.round(wait - handoff.total)}ms` : null, onclick: () => generateNow() },
      h('span', {}, playing || paused || state.artist?.title ? 'Generate next' : 'Generate a track'),
      h('small', {}, [selected.name, feelAsked() ? FEELS[feelAsked()].label : genreTempo(selected),
        selected.family === 'CLASSICAL' ? 'full piece' : songLength === 'sketch' ? 'sketch' : 'full song',
        handoff && 'replaces queued track'].filter(Boolean).join(' · ')));
  const showNp = (playing || !!paused || !!state.artist?.title) && !studioOpen;
  const guided = !studioOpen && guidance;
  const guideFirst = guided && (!showNp || !guided.active);
  const quickCreate = guideFirst && !showNp;
  // First visit shows only the essentials; the rest unlocks once a track has been made.
  const made = hasMade();
  if (playing) localStorage.setItem('untergrund.made', '1');
  // The home re-renders often; keep the reveal running across rebuilds by offsetting its delay.
  if (made && madeShown === false) unlockAt = performance.now();
  madeShown = made;
  const since = performance.now() - unlockAt, unlock = unlockAt > 0 && since < 900;
  const hum = !made || STYLES[style].family === 'CLASSICAL' ? null : humButton(humApi);
  // Secondary like the length picker: first run keeps GENERATE the only choice.
  const feels = made && STYLES[style].family !== 'CLASSICAL' ? feelPicker() : null;
  const left = showNp ? [dropCue && !playing ? dropPeek() : null, ...buildNowPlaying(primary, feels, !guidance?.active)] : [
    !quickCreate && h('div', { class: 'generate-copy' },
      h('div', { class: 'generate-eyebrow' }, 'TRACK GENERATOR'),
      h('h1', {}, 'Make a finished track.'),
      h('p', {}, made ? 'Change it in words, refine it in Studio, or play it live in the Club.' : 'One tap writes, arranges and plays a whole song. Pick a sound first, or describe the song you want.'),
      made || dropCue ? dropPeek() : null),
    h('div', { class: 'generate-actions' },
      studioOpen ? primary : h('div', { class: 'gen-wrap' }, primary, hum),
      feels,
      made && STYLES[style].family !== 'CLASSICAL' ? lengthPicker() : null,
      made ? h('button', { class: 'btn refine-toggle', onclick: toggleStudio }, studioOpen ? 'HIDE STUDIO' : 'REFINE IN STUDIO') : null,
      studioOpen ? hum : null),
  ];
  const classical = STYLES[style].family === 'CLASSICAL' || !!(playing && pat()?.score);
  const concert = classical ? concertPanel({ state: () => state, engine: () => engine, ensureAudio, persist, score: pat()?.score || null, repertoire: style === 'repertoire', onPiece: playPiece, onComposer: setComposer, stopTransport: () => playing && stop() }) : null;
  const recent = cloudLibrary.recent();
  const recents = recent.length ? h('div', { class: 'recents' },
    h('div', { class: 'recents-label' }, 'RECENT TRACKS'),
    h('div', { class: 'recents-row' }, recent.map((t) => h('button', { class: 'recent', style: `--hue:${hue(t.style)}`, onclick: () => openRecent(t) },
      h('i'), h('b', {}, t.title || 'Untitled'), h('span', {}, [STYLES[t.style]?.name, t.bpm && `${t.bpm} BPM`].filter(Boolean).join(' · ')))))) : null;
  const following = followingRow({ hue, onPlay: (t) => openShared(t.id, true), onLoad: renderHome });
  const flagship = flagshipShelf({ onPlay: playFlagship, onLoad: renderHome });
  const live = made ? liveStrip() : null;
  const guideArea = guided ? h('div', { class: 'first-session-area' }, guided.panel) : null;
  const secondary = quickCreate ? h('details', { class: 'guide-alternative' },
    h('summary', {}, 'Or generate by genre'),
    h('div', { class: 'guide-alternative-content' }, picker, left[1], made || dropCue ? dropPeek() : null, concert)) : null;
  if (secondary) secondary.open = ui.home?.querySelector('.guide-alternative')?.open ?? false;
  const home = h('section', { role: studioOpen ? 'region' : 'main', 'aria-label': 'Create', class: 'generate-home' + (showNp ? ' is-playing' : '') + (concert ? ' has-concert' : '') + (live && !live.hidden ? ' has-live' : '') + (made ? '' : ' first-run') + (unlock ? ' unlock' : '') + (guideFirst ? ' guide-first' : ''), style: `--hue:${hue(showNp ? currentStyle || style : style)}` + (unlock ? `;--ua:${-Math.round(since)}ms` : '') },
    guideFirst ? guideArea : null, quickCreate ? secondary : left,
    guideFirst ? null : guideArea || describeBox(!guidance?.active), live, quickCreate ? null : picker, quickCreate ? null : concert, recents, following, flagship,
    h('div', { class: 'home-foot-links' },
      h('a', { class: 'home-research', href: '/start/' }, 'GETTING STARTED', h('span', {}, 'Create, listen, remix and release')),
      h('a', { class: 'home-research', href: '/research/' }, 'RESEARCH', h('span', {}, 'How we measure the sound')),
      h('a', { class: 'home-research', href: '/pricing' }, 'PLANS', h('span', {}, 'Free studio and Studio Pro')),
      h('a', { class: 'home-research', href: '/legal/' }, 'LEGAL', h('span', {}, 'Rights, privacy and terms'))));
  ui.home = home;
  return home;
}

// LIVE NOW on Home: public rooms to drop into, and the GO LIVE nudge. Hidden while the directory is off.
let liveSeen = false;
function liveStrip() {
  const dir = liveDirectory();
  if (dir.enabled && !liveSeen) { liveSeen = true; trackEvent('live_rooms', { kind: dir.rooms.length ? 'shown' : 'empty' }); }
  return liveNowRow({
    dir, hue, playing: playing || paused, title: state.artist?.title, mine: hostingRoom(),
    avatar: (dj) => avatarNode(dj, 'lr-avatar'),
    onJoin: (r) => showClub({ room: r.id }),
    onLobby: () => showClub({ intent: 'lobby' }),
    onGoLive: () => { trackEvent('go_live_nudge', { kind: 'home' }); showClub({ intent: 'live' }); },
  });
}
function refreshLiveStrip(dir = liveDirectory()) {
  const el = ui.home?.isConnected && ui.home.querySelector(':scope > .live-now');
  if (!el) return;
  if (el.hidden === dir.enabled) renderHome();
  else el.replaceWith(liveStrip());
}
watchLiveRooms(refreshLiveStrip);
addEventListener('untergrund:club-closed', () => { refreshLiveStrip(); fetchLiveRooms({ maxAge: 0 }).then(refreshLiveStrip); });

function dropPeek() {
  const card = () => dropCard({ hue, cue: dropCue, onMake: playDrop, onLoad: renderHome, onPlay: (t) => { countPlay(t.id); trackEvent('daily_drop', { kind: 'play', genre: t.style }); openShared(t.id, true); } });
  if (dropOpen) return card();
  const d = dailyDrop();
  return h('button', { class: 'drop-peek', type: 'button', style: `--drop:${hue(d.style)}`, 'aria-expanded': 'false', title: 'Today’s drop',
    onclick: () => { dropOpen = true; const el = card(); el.classList.add('drop-in'); ui.home.querySelector('.drop-peek')?.replaceWith(el); } },
    h('i', { 'aria-hidden': 'true' }), h('span', {}, 'Today’s drop'), h('b', {}, d.title));
}

function describeBox(pro = true) {
  return describeBar({
    pro,
    state: () => state, style: () => style, styleName: (id) => STYLES[id].name, depth: () => history.depth, fresh: () => !hasMade(),
    pushUndo, undo, track: (p) => trackEvent('describe', p), prompted: (text) => { pendingPrompt = text; }, kind: () => (GROOVE_STYLES.has(style) ? 'groove' : 'club'),
    // Undo of a genre switch also brings back the old genre and song title.
    switchGenre: (id, steer, label) => {
      const was = { style, family }, artist = clone(state.artist ?? null);
      style = id; family = STYLES[id].family; localStorage.setItem('untergrund.family', family);
      doGenerateSet(null, null, (s) => {
        history.amend((snap) => JSON.stringify({ ...JSON.parse(snap), artist, ui: was }));
        if (label) history.relabel(label);
        return steer(s);
      });
      if (playing && pat().score) stop();
    },
    // Prompt to song: a normal GENERATE in the spec's style, rewritten by the spec before it plays.
    song: (spec, label, done, lyrics) => {
      const was = { style, family }, artist = clone(state.artist ?? null);
      style = spec.style; family = STYLES[style].family; localStorage.setItem('untergrund.family', family);
      if (playing) stop();
      doGenerateSet(null, null, (s) => {
        history.amend((snap) => JSON.stringify({ ...JSON.parse(snap), artist, ui: was }));
        history.relabel(label);
        const next = songState(spec, s.artist.seed, s).state;
        // Written lyrics sing their title: the song takes it too.
        const out = lyrics ? fitLyrics({ ...next, lyrics, artist: lyrics.title ? { ...next.artist, title: lyrics.title } : next.artist }, spec.style) : next;
        done(out.artist.title, out.key, out.scale);
        return out;
      });
      play();
    },
    commit: (next) => { adoptState({ ...next, fresh: 0 }); build(); persist(); },
    persist: () => persist(),
    sung: () => engine?.prepareVocal(),
    highlight: (bars) => timeline.flash(bars),
  });
}

function adoptState(next) {
  if (playbackSources.delete(state)) playbackStats.end('skip');
  if (playing && next.bpm !== state.bpm) transportOrigin = Date.now() - ((Date.now() - transportOrigin) / (15000 / state.bpm)) * (15000 / next.bpm);
  Object.assign(state, next);
  engine?.prepareVocal();
  engine?.applyAll(); engine?.applyDelayTime();
}


function openArtist() {
  openArtistStudio({
    getState: () => state,
    loadProject: loadArtistProject,
    performProject: startArtistLive,
    publishProject: (item) => { loadArtistProject(item); showPublish(); },
    publishCurrent: () => showSongPublish(),
    toast,
  });
}

function closeOverlays() {
  for (let i = 0; i < 4 && document.querySelector('.overlay, .club-overlay'); i++) {
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  }
}
function buildTabBar() {
  const tab = (label, on, onclick) => h('button', { class: `tab tab-${label.toLowerCase()}` + (on ? ' on' : ''), ...(on && { 'aria-current': 'page' }), onclick: () => { closeOverlays(); onclick(); guardPushOffer(); } }, h('i', { class: `tab-ico ${label.toLowerCase()}`, 'aria-hidden': 'true' }), h('span', {}, label));
  return h('nav', { class: 'tabbar', 'aria-label': 'Sections' },
    tab('Create', !studioOpen, () => { if (studioOpen) toggleStudio(); else scrollTo({ top: 0, behavior: 'smooth' }); }),
    tab('Studio', studioOpen, () => { if (!studioOpen) toggleStudio(); }),
    tab('Club', false, showClub),
    tab('Library', false, showLibrary),
    tab('Artist', false, openArtist));
}

const cloudLibrary = createCloudLibrary({
  change: () => { ui.lib?.paint(); renderHome(); },
  onConflict: (owner, id, copy, message) => {
    const project = projectRefs.get(id);
    if (project?.owner === owner) {
      projectRefs.delete(id);
      project.id = copy.id;
      project.updatedAt = copy.revision;
      projectRefs.set(copy.id, project);
      if (songOrigin.library === project) saveStudio();
    }
    toast(message);
  },
});
async function refreshLibrary() {
  await cloudLibrary.refresh();
  const project = songOrigin.library;
  if (project && !project.owner) return cloudLibrary.resumeDraft(project.id, (owner, revision) => {
    project.owner = owner;
    project.updatedAt = Math.max(project.updatedAt, revision);
    if (songOrigin.library === project) saveStudio();
  });
}
refreshLibrary().catch(() => {});
window.addEventListener('online', () => { refreshLibrary().catch(() => {}); });

// Library (js/library.js): newest songs first. Tapping one plays the list on from there.
function showLibrary() {
  if (ui.lib?.el.isConnected) return;
  trackEvent('library', { kind: 'open' });
  ui.lib = openLibrary({
    tracks: cloudLibrary.tracks, styles: STYLES, hue,
    cloud: cloudLibrary.connected, notice: cloudLibrary.notice,
    onRemove: (item) => cloudLibrary.remove(item.id).catch(() => toast('Could not remove that song from your Library')),
    fps: songFps,
    isLoved: (fp) => listens.isLoved(fp), isDowned: (fp) => listens.isDowned(fp),
    nowFp: () => (playing || tuning || paused ? songFingerprint(state) : ''),
    onPlay: (items, i) => {
      trackEvent('library', { kind: 'play' });
      clearPaused();
      queue = { items, i };
      openRecent(items[i]);
    },
    onJukebox: showJukebox,
    onCreate: () => generateNow(),
    radio: { on: radioOn, toggle: toggleRadio },
    onClose: () => { ui.lib = null; },
  });
  cloudLibrary.refresh();
}

// The mini-player (js/mini-player.js): on every screen while a song plays or is paused, except where Now Playing
// (or GENERATE) is already on screen, and over Rooms and the Jukebox, which have their own players.
const mini = createMiniPlayer({
  onOpen: () => { closeOverlays(); if (studioOpen) toggleStudio(); document.querySelector('.np-play')?.focus({ preventScroll: true }); document.querySelector('.np-transport')?.scrollIntoView({ block: 'center', behavior: 'instant' }); },
  onToggle: () => { nativeHaptic(); return playing || tuning ? remote.pause() : remote.play(); },
  onNext: () => { nativeHaptic(); remote.nexttrack(); },
  onRadio: toggleRadio,
  onCancelNext: () => cancelNextSong(),
});
document.body.append(mini.el);
let miniAt = 0;
const phone = matchMedia('(max-width: 760px)');
function syncMini() {
  const t = performance.now();
  if (t - miniAt < 200) return;
  miniAt = t;
  // A sleeve can fill a zoomed viewport. Hide only when the full transport is
  // actually visible, not merely some part of the listening card.
  const zone = innerHeight - (phone.matches ? 140 : 76);
  const box = (el) => el?.getBoundingClientRect();
  const np = box(document.querySelector('.np-transport'));
  const other = document.querySelector('.overlay:not(.lib-ov), .club-overlay, .jb');
  const home = !document.querySelector('.overlay') && np?.height && np.top >= 0 && np.bottom <= zone;
  const on = !!(playing || tuning || paused) && !jukeboxNow && !roomResume && songOrigin.src !== 'room' && !other && !home;
  const visibilityChanged = mini.show(on);
  if (!on) return;
  const source = audibleState(), a = source.artist || {}, sid = STYLES[a.style] ? a.style : style, l = listens.recent();
  const layoutChanged = mini.paint({ title: a.title || 'Untitled set', artist: a.name || 'UNTERGRUND', styleName: STYLES[sid].name, hue: hue(sid), state: source,
    playing: !!playing, loading: !!tuning, paused: !!paused, radio: radioOn(), listen: l?.id || '',
    nextTitle: (handoff?.plan.next || pendingListening?.plan.next)?.artist?.title || '', committed: !!pendingListening }, () => reactionButtons('mini'));
  if (visibilityChanged || layoutChanged) clearPhoneFocus(document.activeElement);
  const time = listeningTime(), timing = listeningClock?.timing;
  const step = paused?.step ?? heardStep, bar = Math.floor(step / (timing?.barLen || 16));
  const section = timing?.sections?.findLast((x) => x.at <= bar)?.name || (timing?.chain.length
    ? sectionName(sid, timing.chain[Math.min(bar, timing.chain.length - 1)]) : `Pattern ${PATTERN_NAMES[source.current]}`);
  mini.progress(time.duration ? 100 * time.elapsed / time.duration : 0,
    `${formatTime(time.elapsed)}${time.duration ? ` / ${formatTime(time.duration)}` : ` · ${time.mode}`} · ${section}`);
}

function buildHeader() {
  const playBtn = h('button', { class: 'btn play', title: 'Start / Stop. Space pauses or resumes.', 'aria-label': playing ? 'Stop' : 'Play', onclick: toggle },
    h('span', { class: 'ico-play', 'aria-hidden': 'true' }), h('span', { class: 'ico-stop', 'aria-hidden': 'true' }));
  const bpm = numBox({ min: 60, max: 200, step: 1, def: 133, label: 'BPM' }, state.bpm, (v) => {
    if (playing && v !== state.bpm) {
      const currentStep = (Date.now() - transportOrigin) / (15000 / state.bpm);
      transportOrigin = Date.now() - currentStep * (15000 / v);
    }
    state.bpm = v; touched(); engine?.applyDelayTime(); persist();
  }, { cls: 'bpm' });
  bpm.el.title = 'Tempo — drag / wheel / arrows';
  const swing = knob({ id: 'swing', label: 'SWING', min: 0, max: 0.6, def: 0.06 }, state.swing, (v) => { state.swing = v; touched(); persist(); },
    { size: 36, format: (v) => Math.round(v * 100) + '%', cls: 'sm' });
  const key = h('select', { class: 'sel', title: 'Key', 'aria-label': 'Key', onchange: (e) => { state.key = +e.target.value; touched(); persist(); renderRow('acid'); renderRoll(); } },
    KEYS.map((k, i) => { const o = h('option', { value: i }, k); if (i === state.key) o.selected = true; return o; }));
  const scale = h('select', { class: 'sel', 'aria-label': 'Scale', title: 'Scale used by the acid generator and highlighted in the piano roll',
    onchange: (e) => { state.scale = e.target.value; autoMajor = false; touched(); persist(); renderRoll(); } },
    Object.entries(SCALES).map(([id, s]) => { const o = h('option', { value: id }, s.name); if (id === state.scale) o.selected = true; return o; }));

  const pats = h('div', { class: 'pats' }, PATTERN_NAMES.map((n, i) => h('button', { class: 'pat', 'data-i': i, onclick: () => selectPattern(i), title: `Pattern ${n} (← →)`, 'aria-label': `Pattern ${n}` }, n)));
  ui.pats = pats;
  const patTools = h('div', { class: 'tools' },
    h('button', { class: 'btn ghost', title: 'Copy pattern', onclick: () => { clipboard = clone(pat()); toast(`Copied ${PATTERN_NAMES[state.current]}`); } }, 'COPY'),
    h('button', { class: 'btn ghost', title: 'Paste pattern', onclick: () => { if (!clipboard) return toast('Clipboard empty'); pushUndo(`PASTE pattern ${PATTERN_NAMES[state.current]}`); state.patterns[state.current] = clone(clipboard); build(); persist(); } }, 'PASTE'),
    h('button', { class: 'btn ghost', title: 'Clear pattern', onclick: () => { pushUndo(`CLEAR pattern ${PATTERN_NAMES[state.current]}`); state.patterns[state.current] = emptyPattern(); build(); persist(); } }, 'CLEAR'));

  const chainInput = h('input', { class: 'chain', value: state.chain, spellcheck: 'false', 'aria-label': 'Chain', title: 'Arrangement: one letter per bar, e.g. AABBCCDD',
    oninput: (e) => {
      const chain = e.target.value.toUpperCase().replace(/[^A-H]/g, '');
      const caret = e.target.value.slice(0, e.target.selectionStart).toUpperCase().replace(/[^A-H]/g, '').length;
      setChain(state, chain, undefined, caret - Math.max(0, chain.length - state.chain.length));
      renderAllRows();
      touched(); persist(); timeline.refresh();
    } });
  const chainBtn = h('button', { class: 'btn toggle chain-toggle' + (state.chainOn ? ' on' : ''), title: 'Play the arrangement chain',
    onclick: () => setSong(!state.chainOn) }, 'CHAIN');

  const styleSel = h('select', { class: 'sel', title: 'Generator style', 'aria-label': 'Generator style', onchange: (e) => { style = e.target.value; build(); } },
    Object.entries(STYLES).map(([k, v]) => { const o = h('option', { value: k }, v.name); if (k === style) o.selected = true; return o; }));

  const bars = h('select', { class: 'sel', title: 'Bars to render', 'aria-label': 'Bars to render' }, [4, 8, 16, 32, 64].map((b) => { const o = h('option', { value: b }, b + ' BARS'); if (b === 16) o.selected = true; return o; }));
  const exportBtn = h('button', { class: 'btn', title: 'Offline render to 24-bit / 48 kHz WAV (follows chain if on)', onclick: async (e) => {
    const btn = e.currentTarget; btn.disabled = true; btn.textContent = 'RENDERING…';
    try {
      const buf = await renderBars(state, +bars.value);
      download(bufferToWav(buf), `untergrund-${state.bpm}bpm-${bars.value}bars-${stamp()}.wav`);
      toast(`Rendered ${bars.value} bars · 48 kHz / 24-bit WAV`);
      trackEvent('export_wav', { bars: +bars.value });
    } catch (err) { console.error(err); reportError(err, { kind: 'render' }); toast('Render failed: ' + err.message); }
    btn.disabled = false; btn.textContent = 'EXPORT WAV';
  } }, 'EXPORT WAV');
  const recBtn = h('button', { class: 'btn rec', title: 'Record your set any time, then cut and publish it', onclick: toggleRec }, h('span', { class: 'dot' }), 'REC', h('span', { class: 'rec-time' }));
  const jukeboxBtn = h('button', { class: 'btn', title: 'Play every song and set published on UNTERGRUND', onclick: showJukebox }, 'JUKEBOX');
  const libraryBtn = h('button', { class: 'btn', title: 'Your songs: play them back, hear the ones you loved', onclick: showLibrary }, 'LIBRARY');
  const artistBtn = h('button', { class: 'btn artist-btn', title: 'Build the artist identity, catalog and release calendar', onclick: openArtist }, 'ARTIST');
  const clubBtn = h('button', { class: 'btn club-btn', title: 'Enter an avatar listening room for UNTERGRUND-native sets', onclick: () => showClub() }, 'CLUB');
  const liveBtn = h('button', {
    class: 'btn live-toggle' + (artistLive ? ' on' : ''),
    title: 'Let the autonomous artist perform and evolve this set',
    onclick: () => artistLive ? stopArtistLive() : startArtistLive(),
  }, artistLive ? 'LIVE ON' : 'LIVE');
  const publishBtn = h('button', { class: 'btn sc', title: 'Publish to the UNTERGRUND jukebox, and optionally SoundCloud', onclick: showSongPublish }, 'PUBLISH');

  const fileIn = h('input', { type: 'file', accept: '.json,application/json', style: 'display:none', onchange: async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try { replaceState(sanitize(JSON.parse(await f.text()))); toast('Project loaded'); } catch { toast('Could not read that file'); }
  } });

  return h('header', { class: 'top' },
    h('div', { class: 'brand' }, h('div', { class: 'logo', 'aria-hidden': 'true' }, h('i'), h('b')), h('div', {}, h('div', { class: 'name', ...(studioOpen && { role: 'heading', 'aria-level': '1' }) }, 'UNTERGRUND'))),
    h('div', { class: 'group transport' }, playBtn, recBtn, h('div', { class: 'transport-fields studio-only' }, h('div', { class: 'field' }, h('label', {}, 'BPM'), bpm.el), swing.el,
      h('div', { class: 'field' }, h('label', {}, 'KEY'), key), h('div', { class: 'field' }, h('label', {}, 'SCALE'), scale))),
    h('div', { class: 'group studio-only' }, h('div', { class: 'field' }, h('label', {}, 'PATTERN'), pats), patTools),
    h('div', { class: 'group studio-only studio-more' }, chainBtn, chainInput),
    h('div', { class: 'group gen studio-only studio-more' }, styleSel,
      h('button', { class: 'btn accent', title: 'Generate a pattern into this slot (G)', onclick: doGenerate }, 'GENERATE'),
      h('button', { class: 'btn', title: 'Generate a whole 8-pattern arrangement and enable chain', onclick: () => doGenerateSet() }, 'NEW SET'),
      h('button', { class: 'btn ghost', title: 'Small variation (M)', onclick: doMutate }, 'MUTATE'),
      h('select', { class: 'sel variation', 'aria-label': 'Variation amount', title: 'How far the next variation moves from this pattern', onchange: (e) => { variation = +e.target.value; } },
        h('option', { value: .12 }, 'SUBTLE'), h('option', { value: .25, selected: true }, 'EVOLVE'), h('option', { value: .55 }, 'WILD')),
      h('button', { class: 'btn ghost evolve', title: 'Create an evolved copy in the next pattern slot', onclick: createVariation }, 'VAR →'),
      h('button', { class: 'btn ghost undo-btn', title: 'Undo (Ctrl+Z)', onclick: () => undo(), ...(!history.canUndo && { disabled: '' }) }, 'UNDO'),
      h('button', { class: 'btn ghost redo-btn', title: 'Redo (Ctrl+Shift+Z)', onclick: () => redo(), ...(!history.canRedo && { disabled: '' }) }, 'REDO')),
    h('div', { class: 'group studio-only studio-more' }, liveBtn, publishBtn,
      h('details', { class: 'menu' }, h('summary', { class: 'btn ghost', title: 'Export audio, save or open a project file' }, 'FILE'),
        h('div', { class: 'menu-pop' },
          h('div', { class: 'menu-row' }, bars, exportBtn),
          ...exportButtons({ getState: () => state, getBars: () => +bars.value, getPlaybackStyle: () => engine?.playbackStyle, download, toast, track: trackEvent, reportError }),
          h('button', { class: 'btn ghost', title: 'Save project file (.json) to reopen later', onclick: () => download(new Blob([JSON.stringify(state)], { type: 'application/json' }), `untergrund-${stamp()}.json`) }, 'SAVE PROJECT'),
          h('button', { class: 'btn ghost', title: 'Open a saved project file', onclick: () => fileIn.click() }, 'OPEN PROJECT'), fileIn,
          h('button', { class: 'btn ghost', title: 'Share a link, a 9:16 video or an embed code', onclick: () => showShare() }, 'SHARE LINK & VIDEO'),
          h('button', { class: 'btn ghost', title: 'Keyboard shortcuts (?)', onclick: showHelp }, 'KEYBOARD SHORTCUTS')))),
    h('nav', { class: 'group nav seg', 'aria-label': 'Sections' },
      h('button', { class: 'btn' + (studioOpen ? '' : ' on'), ...(!studioOpen && { 'aria-current': 'page' }), title: 'Generate and play songs', onclick: () => { if (studioOpen) toggleStudio(); } }, 'CREATE'),
      h('button', { class: 'btn studio-toggle' + (studioOpen ? ' on' : ''), ...(studioOpen && { 'aria-current': 'page' }), title: 'Sequencer, mixer, export and every control', onclick: () => { if (!studioOpen) toggleStudio(); } }, 'STUDIO'),
      clubBtn, libraryBtn, jukeboxBtn, artistBtn),
    h('button', { type: 'button', class: 'btn ghost listener-entry', 'aria-haspopup': 'dialog',
      onclick: () => openListenerAccount() }, h('i', { 'aria-hidden': 'true' }), 'ACCOUNT'),
    h('button', { class: 'btn ghost tools-toggle studio-only', 'aria-expanded': 'false', onclick: (e) => {
      const open = document.body.classList.toggle('tools-open');
      e.currentTarget.setAttribute('aria-expanded', String(open));
      e.currentTarget.textContent = open ? 'FEWER TOOLS' : 'MORE TOOLS';
    } }, 'MORE TOOLS'));
}

function renderPatterns() {
  if (!ui.pats) return;
  for (const b of ui.pats.children) {
    const i = +b.dataset.i;
    const p = state.patterns[i];
    const has = TRACK_IDS.some((id) => (id === 'acid' ? p.steps.acid.some((s) => s.on) : p.steps[id].some(Boolean)));
    b.classList.toggle('cur', i === state.current);
    b.classList.toggle('has', has);
    b.classList.toggle('queued', !!(playing && seq && seq.queued === i));
    b.classList.toggle('live', !!(playing && lastPlayedPat === i));
    b.setAttribute('aria-pressed', String(i === state.current));
    const label = [`Pattern ${PATTERN_NAMES[i]}`, !has && 'empty', b.classList.contains('queued') && 'queued', b.classList.contains('live') && 'playing'].filter(Boolean).join(', ');
    if (b.getAttribute('aria-label') !== label) b.setAttribute('aria-label', label);
  }
}

function buildGrid() {
  const grid = h('section', { class: 'grid panel' });
  const pages = h('div', { class: 'step-pages', role: 'group', 'aria-label': 'Steps shown' },
    ['1–8', '9–16'].map((label, i) => h('button', { class: 'step-page' + (i === stepPage ? ' on' : ''), 'aria-pressed': String(i === stepPage),
      onclick: () => { stepPage = i; document.body.dataset.spage = String(i); for (const [j, b] of [...pages.children].entries()) { b.classList.toggle('on', j === i); b.setAttribute('aria-pressed', String(j === i)); } } }, label)));
  grid.append(pages);
  const head = h('div', { class: 'row head' }, h('div', { class: 'tname' }, ''), h('div', { class: 'ms' }),
    h('div', { class: 'steps' }, Array.from({ length: STEPS }, (_, i) => h('div', { class: 'num' + (i % 4 === 0 ? ' beat' : '') }, String(i + 1)))),
    h('div', { class: 'len-h' }, 'LEN'), h('div', { class: 'lvl-h' }, 'LVL'));
  grid.append(head);
  let paint = null;
  window.onpointerup = () => { paint = null; };
  grid.addEventListener('keydown', stepKeys);

  TRACKS.forEach((t, ti) => {
    const id = t.id;
    const name = h('button', { class: 'tname', style: `--tc:${t.color}`, title: `${t.name} — click to edit & audition (key ${ti + 1} mutes)`, 'aria-pressed': String(selected === id),
      onclick: () => { selected = id; build(); audition(id); } }, h('span', { class: 'led' }), t.name);
    const m = h('button', { class: 'm', title: 'Mute', 'aria-label': `Mute ${t.name}`, onclick: () => toggleTrackFlag('mutes', id) }, 'M');
    const s = h('button', { class: 's', title: 'Solo', 'aria-label': `Solo ${t.name}`, onclick: () => toggleTrackFlag('solos', id) }, 'S');
    const l = h('button', { class: 'l', title: 'Lock this track so generation and evolution preserve it', 'aria-label': `Lock ${t.name}`,
      onclick: () => { state.locks[id] = !state.locks[id]; renderAllRows(); persist(); } }, 'L');
    const cells = Array.from({ length: STEPS }, (_, i) => h('div', { class: 'step' + (i % 4 === 0 ? ' beat' : ''), 'data-i': i, role: 'button', tabindex: '-1' }, h('span', { class: 'nl', 'aria-hidden': 'true' })));
    const steps = h('div', { class: 'steps', style: `--tc:${t.color}`, role: 'group', 'aria-label': `${t.name} steps` }, cells);
    steps.addEventListener('contextmenu', (e) => e.preventDefault());
    steps.addEventListener('pointerdown', (e) => {
      const cell = e.target.closest('.step'); if (!cell) return;
      e.preventDefault();
      steps.releasePointerCapture?.(e.pointerId);
      const i = +cell.dataset.i;
      pushUndo(`${t.name} step ${i + 1}`);
      setStepFocus(id, i, false);
      paint = { id, i, target: stepTarget(id, i, e) };
      applyStep(id, i, paint.target);
    });
    steps.addEventListener('pointerover', (e) => {
      if (!paint || paint.id !== id || !e.buttons) return;
      const cell = e.target.closest('.step'); if (!cell) return;
      if (+cell.dataset.i !== paint.i && !paint.many) { paint.many = true; history.relabel(`PAINT ${t.name} steps`); }
      applyStep(id, +cell.dataset.i, paint.target);
    });
    const len = numBox({ min: 1, max: STEPS, step: 1, def: STEPS }, pat().len[id], (v) => { pat().len[id] = v; reviseRoomHits(id, state.current); renderRow(id); persist(); }, { cls: 'len', name: `${t.name} LEN` });
    len.el.title = 'Track length (polymeter) — drag / wheel';
    const lvlQ = MIX_PARAMS[0];
    const lvl = knob(lvlQ, state.params[id].level, (v) => { setParam(id, 'level', v); if (selected === id) ui.editorKnobs?.level?.set(v); },
      { size: 28, color: t.color, format: (v) => formatValue(lvlQ, v), cls: 'mini', name: `${t.name} ${lvlQ.label}` });
    const row = h('div', { class: 'row' + (selected === id ? ' sel' : ''), 'data-id': id }, name, h('div', { class: 'ms' }, m, s, l), steps, len.el, lvl.el);
    ui.rows[id] = { row, name, cells, m, s, l, len, lvl };
    grid.append(row);
  });
  return grid;
}

// Keyboard on the step grid: one tab stop (roving tabindex), arrows move, Space/Enter toggle (shift = accent, alt = slide).
let stepFocus = { id: TRACK_IDS[0], i: 0 };
function setStepFocus(id, i, focus = true) {
  ui.rows[stepFocus.id]?.cells[stepFocus.i]?.setAttribute('tabindex', '-1');
  stepFocus = { id, i };
  const c = ui.rows[id]?.cells[i];
  if (!c) return;
  c.setAttribute('tabindex', '0');
  if (focus) c.focus();
}
function stepKeys(e) {
  const cell = e.target.closest?.('.step[role="button"]');
  if (!cell || e.ctrlKey || e.metaKey) return;
  const id = cell.closest('.row').dataset.id, i = +cell.dataset.i;
  const ids = TRACK_IDS.filter((x) => ui.rows[x]);
  let r = ids.indexOf(id), c = i;
  if (e.key === ' ' || e.key === 'Enter') {
    e.preventDefault(); e.stopPropagation();
    if (e.repeat) return;
    pushUndo(`${TRACK_BY_ID[id].name} step ${i + 1}`);
    applyStep(id, i, stepTarget(id, i, { shiftKey: e.shiftKey, altKey: e.altKey, button: 0 }));
    return;
  }
  if (e.key === 'ArrowLeft') c = Math.max(0, i - 1);
  else if (e.key === 'ArrowRight') c = Math.min(STEPS - 1, i + 1);
  else if (e.key === 'ArrowUp') r = Math.max(0, r - 1);
  else if (e.key === 'ArrowDown') r = Math.min(ids.length - 1, r + 1);
  else if (e.key === 'Home') c = 0;
  else if (e.key === 'End') c = STEPS - 1;
  else return;
  e.preventDefault(); e.stopPropagation();
  setStepFocus(ids[r], c);
}

function selectedGridPosition() {
  const section = selectedGridSection;
  return section?.pattern === pat() && section.chain === state.chain && section.entries === state.chainEntries ? section.pos : null;
}

function gridPosition() {
  if (!state.chainOn) return null;
  if (playing) return lastPlayedPat === state.current ? lastPlayedPos : null;
  return selectedGridPosition();
}

function stepTarget(id, i, e) {
  const cur = gridSteps(pat(), id, state.chainOn, gridPosition())[i];
  const alt = e.shiftKey || e.button === 2;
  if (id === 'acid') {
    if (e.altKey) return { mode: 's', val: !(cur.on && cur.s) };
    if (alt) return { mode: 'a', val: !(cur.on && cur.a) };
    return { mode: 'on', val: !cur.on };
  }
  if (alt) return cur === 2 ? 1 : 2;
  return cur ? 0 : 1;
}

function reviseRoomHits(track, pattern) {
  if (roomEditor && !document.hidden && ctx.state === 'running') engine.reviseHits(track, pattern);
}

function toggleTrackFlag(key, id) {
  state[key][id] = !state[key][id];
  // A mute or solo is the listener's own mix, so the song stops following the generator and keeps it.
  if (key !== 'locks') state.fresh = 0;
  if (key === 'mutes') reviseRoomHits(id);
  if (key === 'solos') reviseRoomHits();
  renderAllRows(); persist();
}

function applyStep(id, i, target) {
  editGridStep(pat(), id, i, target, state.chainOn ? gridPosition() : -1);
  if (id === 'acid') renderRoll();
  reviseRoomHits(id, state.current);
  renderRow(id); renderPatterns(); persist();
}

function renderAllRows() {
  for (const id of TRACK_IDS) renderRow(id);
  renderRoll();
}

function renderRow(id) {
  const r = ui.rows[id]; if (!r) return;
  const p = pat();
  const len = p.len[id];
  r.len.set(len);
  r.row.classList.toggle('muted', !trackActive(id));
  r.m.classList.toggle('on', !!state.mutes[id]);
  r.s.classList.toggle('on', !!state.solos[id]);
  r.l.classList.toggle('on', !!state.locks[id]);
  r.m.setAttribute('aria-pressed', String(!!state.mutes[id]));
  r.s.setAttribute('aria-pressed', String(!!state.solos[id]));
  r.l.setAttribute('aria-pressed', String(!!state.locks[id]));
  if (id === selected && ui.edMs) for (const [k, key] of [['m', 'mutes'], ['s', 'solos'], ['l', 'locks']]) { ui.edMs[k].classList.toggle('on', !!state[key][id]); ui.edMs[k].setAttribute('aria-pressed', String(!!state[key][id])); }
  const name = TRACK_BY_ID[id].name;
  const steps = gridSteps(p, id, state.chainOn, gridPosition());
  r.cells.forEach((c, i) => {
    const v = steps[i];
    const out = i >= len;
    c.classList.toggle('out', out);
    let on, words;
    if (id === 'acid') {
      on = !!v.on;
      c.classList.toggle('on', v.on);
      c.classList.toggle('acc', v.on && v.a);
      c.classList.toggle('slide', v.on && v.s);
      c.firstChild.textContent = v.on ? noteName(v.n).replace(/\d+$/, '') : '';
      words = on ? [noteName(v.n), v.a && 'accent', v.s && 'slide'] : [];
    } else {
      on = v > 0;
      c.classList.toggle('on', v > 0);
      c.classList.toggle('acc', v === 2);
      words = [v === 2 && 'accent'];
    }
    c.setAttribute('aria-pressed', String(on));
    c.setAttribute('aria-label', [`${name} step ${i + 1}`, on ? 'on' : 'off', ...words, out && 'past track length'].filter(Boolean).join(', '));
    c.setAttribute('tabindex', id === stepFocus.id && i === stepFocus.i ? '0' : '-1');
  });
}

function setPlayhead(ev) {
  const p = pat();
  if (!ev && p.at?.some((t) => t.grid)) renderAllRows();
  for (const id of TRACK_IDS) {
    const r = ui.rows[id]; if (!r) continue;
    const prev = r.ph;
    const i = ev ? ev.abs % p.len[id] : -1;
    if (prev != null && prev !== i) r.cells[prev]?.classList.remove('ph');
    if (i >= 0) {
      r.cells[i].classList.add('ph');
      const v = gridSteps(p, id, state.chainOn, gridPosition())[i];
      if ((id === 'acid' ? v.on : v) && trackActive(id) && ev.pat === state.current) {
        r.name.classList.remove('hit'); void r.name.offsetWidth; r.name.classList.add('hit');
      }
    }
    r.ph = i >= 0 ? i : null;
  }
  if (ui.rollCols) {
    const i = ev ? ev.abs % p.len.acid : -1;
    ui.rollCols.forEach((col, j) => col.classList.toggle('ph', j === i));
  }
}

// ---------------- editor ----------------
function buildEditor() {
  const t = TRACK_BY_ID[selected];
  const id = t.id;
  ui.editorKnobs = {};
  const voice = Math.round(state.params[id].voice || 0);
  const hidden = VOICE_HIDDEN[id]?.[voice] || [];
  const progLocked = id === 'stab' && state.patterns[state.current]?.prog?.length > 0;
  const mk = (q) => {
    if (q.id === 'voice' && q.list) return voiceChips(q, id, voice, t.color);
    const k = knob(q, state.params[id][q.id], (v) => {
      setParam(id, q.id, v);
      if (q.id === 'level') ui.rows[id]?.lvl.set(v);
      if (q.id === 'voice') { const ed = document.querySelector('.editor'); ed?.replaceWith(buildEditor()); }
    }, { color: t.color, format: (v) => formatValue(q, v), name: `${t.name} ${q.label}` });
    ui.editorKnobs[q.id] = k;
    if (progLocked && q.id === 'chord') {
      k.el.classList.add('locked');
      k.el.title = 'Chords follow this pattern\'s progression. Clear the pattern or generate a techno style to pick one chord.';
    }
    return k.el;
  };
  const tools = h('div', { class: 'etools' },
    h('button', { class: 'btn ghost', title: 'Rotate left', 'aria-label': `Rotate ${t.name} left`, onclick: () => rotateTrack(id, -1) }, '◀'),
    h('button', { class: 'btn ghost', title: 'Rotate right', 'aria-label': `Rotate ${t.name} right`, onclick: () => rotateTrack(id, 1) }, '▶'),
    h('button', { class: 'btn ghost', title: `Random ${t.name} line in ${STYLES[style].name} style`, onclick: () => randomTrack(id) }, 'RND'),
    h('button', { class: 'btn ghost', title: 'Clear track', onclick: () => clearTrack(id) }, 'CLR'));
  const hint = {
    drum: 'Tap a step to add a hit · shift or right-click makes it louder · drag to paint',
    acid: 'Tap a step to play a note · shift = accent · alt = slide · set notes in the piano roll',
    stab: 'Tap a step to play a chord · shift or right-click makes it louder',
    sampler: 'Tap a step to play a slice · SCATTER picks slices · MELODY sings it in key',
  }[t.kind];
  const flag = (key, cls, label, title) => h('button', { class: cls, title, 'aria-label': `${title} ${t.name}`, onclick: () => toggleTrackFlag(key, id) }, label);
  ui.edMs = { m: flag('mutes', 'm', 'M', 'Mute'), s: flag('solos', 's', 'S', 'Solo'), l: flag('locks', 'l', 'L', 'Lock') };
  const picker = h('div', { class: 'track-pick', role: 'group', 'aria-label': 'Track' },
    TRACKS.map((x) => h('button', { class: 'track-chip' + (x.id === id ? ' on' : ''), style: `--tc:${x.color}`, 'aria-pressed': String(x.id === id), onclick: () => { selected = x.id; build(); audition(x.id); } }, x.name)),
    h('div', { class: 'ms' }, ui.edMs.m, ui.edMs.s, ui.edMs.l));
  const ed = h('section', { class: 'editor panel', style: `--tc:${t.color}` }, picker,
    h('div', { class: 'ehead' }, h('div', { class: 'etitle' }, h('span', { class: 'sw' }), t.name), h('div', { class: 'hint' }, hint), tools),
    h('div', { class: 'ebody' },
      h('div', { class: 'kgroup' }, h('div', { class: 'glabel' }, 'INSTRUMENT & TONE'), h('div', { class: 'knobs' }, t.params.filter((q) => !hidden.includes(q.id)).map(mk))),
      h('div', { class: 'kgroup' }, h('div', { class: 'glabel' }, 'MIX'), h('div', { class: 'knobs' }, MIX_PARAMS.map(mk)))));
  ui.roll = null; ui.rollCols = null;
  if (id === 'acid') ed.append(buildRoll());
  if (id === 'vox') ed.append(samplePanel());
  if (id === 'stab' && !pat()?.score) ed.append(melodyPanel(humApi));
  return ed;
}

// Named instruments read better as choices than as a knob position.
function voiceChips(q, id, voice, color) {
  const pick = (i) => {
    setParam(id, 'voice', i);
    document.querySelector('.editor')?.replaceWith(buildEditor());
    document.querySelector(`.voice-chips [data-v="${i}"]`)?.focus();
  };
  return h('div', { class: 'voice-chips', role: 'radiogroup', 'aria-label': `${TRACK_BY_ID[id].name} instrument`, style: `--kc:${color}` },
    q.list.map((name, i) => h('button', {
      class: `vchip${i === voice ? ' on' : ''}`, role: 'radio', 'aria-checked': String(i === voice), 'data-v': String(i),
      onclick: () => i !== voice && pick(i),
    }, name[0] + name.slice(1).toLowerCase())));
}

function samplePanel() {
  const name = h('b', {}, getSample(state).name);
  const info = h('small', {}, '');
  const show = (s) => { name.textContent = s.name; info.textContent = `${s.slices.length} slices · ${s.buffer.duration.toFixed(1)}s · stays on this device`; };
  show(getSample(state));
  const off = onSample((s) => (document.body.contains(name) ? show(s) : off()));
  let rec = null;
  const reset = () => { rec = null; recBtn.textContent = 'RECORD'; recBtn.classList.remove('live'); };
  const recBtn = h('button', { class: 'btn accent', title: 'Record up to 20s from your mic: voice, room, street, anything', onclick: async () => {
    if (rec) { const r = rec; reset(); await r.stop().catch(() => toast('Recording failed')); return; }
    try {
      rec = await startRecording();
      recBtn.textContent = 'STOP'; recBtn.classList.add('live');
      rec.done.then(() => { toast('Recording chopped into VOX'); }, () => {}).finally(() => rec && reset());
    } catch { reset(); toast('Microphone unavailable'); }
  } }, 'RECORD');
  const rights = h('input', { type: 'checkbox' });
  const file = h('input', { type: 'file', accept: 'audio/*', style: 'display:none', onchange: async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (f) await loadAudioFile(f).then(() => toast(`Loaded ${f.name}`), () => toast('Could not decode that audio file'));
  } });
  const load = h('button', { class: 'btn ghost', onclick: () => (rights.checked ? file.click() : toast('Confirm you recorded it or own the rights first')) }, 'LOAD FILE');
  return h('div', { class: 'sampler' },
    h('div', { class: 'glabel' }, 'SOURCE'), name, info, recBtn, load,
    h('label', {}, rights, 'I recorded it or own the rights'),
    h('button', { class: 'btn ghost', onclick: () => { getSample(state); useSynthVox(); } }, 'SYNTH VOX'), file);
}

function buildRoll() {
  const notes = [];
  for (let n = 12; n >= -12; n--) notes.push(n);
  const wrap = h('div', { class: 'roll' });
  const labels = h('div', { class: 'rlabels' }, notes.map((n) => h('div', { class: 'rl' + (n % 12 === 0 ? ' root' : '') }, '')), h('div', { class: 'rl ctl' }, 'ACC'), h('div', { class: 'rl ctl' }, 'SLIDE'));
  const cols = [];
  const grid = h('div', { class: 'rgrid' });
  for (let i = 0; i < STEPS; i++) {
    const col = h('div', { class: 'rcol' + (i % 4 === 0 ? ' beat' : '') });
    for (const n of notes) {
      col.append(h('div', { class: 'rc' + (n % 12 === 0 ? ' root' : ''), onpointerdown: (e) => {
        e.preventDefault();
        pushUndo(`ACID note, step ${i + 1}`);
        const st = gridSteps(pat(), 'acid', state.chainOn, gridPosition())[i];
        if (st.on && st.n === n) applyStep('acid', i, { mode: 'on', val: false });
        else { applyStep('acid', i, { mode: 'n', val: n }); auditionNote(n); }
      } }));
    }
    const toggleFlag = (f) => (e) => {
      e.preventDefault();
      pushUndo(`ACID ${f === 'a' ? 'accent' : 'slide'}, step ${i + 1}`);
      const st = gridSteps(pat(), 'acid', state.chainOn, gridPosition())[i];
      applyStep('acid', i, { mode: f, val: !st[f] });
    };
    col.append(h('div', { class: 'rc ctl acc', onpointerdown: toggleFlag('a') }), h('div', { class: 'rc ctl sl', onpointerdown: toggleFlag('s') }));
    cols.push(col);
    grid.append(col);
  }
  wrap.append(labels, grid);
  ui.roll = { labels, notes };
  ui.rollCols = cols;
  return wrap;
}

function renderRoll() {
  if (!ui.roll || !ui.rollCols) return;
  const { labels, notes } = ui.roll;
  const steps = gridSteps(pat(), 'acid', state.chainOn, gridPosition());
  const len = pat().len.acid;
  notes.forEach((n, r) => {
    const name = noteName(n);
    const black = name.includes('#');
    labels.children[r].textContent = name;
    labels.children[r].classList.toggle('black', black);
    const inScale = SCALES[state.scale].notes.some((x) => ((x % 12) + 12) % 12 === ((n % 12) + 12) % 12);
    labels.children[r].classList.toggle('offscale', !inScale);
    ui.rollCols.forEach((col) => {
      col.children[r].classList.toggle('black', black);
      col.children[r].classList.toggle('offscale', !inScale);
    });
  });
  ui.rollCols.forEach((col, i) => {
    const st = steps[i];
    col.classList.toggle('out', i >= len);
    notes.forEach((n, r) => col.children[r].classList.toggle('on', st.on && st.n === n));
    col.children[notes.length].classList.toggle('on', st.on && st.a);
    col.children[notes.length + 1].classList.toggle('on', st.on && st.s);
  });
}

// ---------------- master ----------------
function buildMaster() {
  const canvas = h('canvas', { class: 'viz', width: 640, height: 260 });
  ui.canvas = canvas;
  const mk = (q, size = 46, cls = '') => knob(q, state.master[q.id], (v) => setMaster(q.id, v), { size, format: (v) => formatValue(q, v), cls, name: `MASTER ${q.label}` }).el;
  const by = Object.fromEntries(MASTER_PARAMS.map((q) => [q.id, q]));
  const hold = (label, keyName, title, on, off) => {
    const b = h('button', { class: 'btn perf' + (heldPads.has(keyName) ? ' on' : ''), title: `${title} (hold ${keyName})` }, label, h('small', {}, keyName));
    const down = (e) => {
      e.preventDefault();
      if (heldPads.has(keyName)) return;
      if (!playing) play();
      heldPads.set(keyName, off); b.classList.add('on'); on();
    };
    const up = () => { keyPads.delete(keyName); const f = heldPads.get(keyName); if (!f) return; heldPads.delete(keyName); document.querySelectorAll('.btn.perf.on').forEach((x) => x.lastChild.textContent === keyName && x.classList.remove('on')); f(); };
    b.addEventListener('pointerdown', down);
    b.addEventListener('pointerup', up);
    b.addEventListener('pointercancel', up);
    b.addEventListener('contextmenu', (e) => e.preventDefault());
    ui.perf[keyName] = { down: () => { if (!heldPads.has(keyName)) keyPads.add(keyName); down(new Event('x')); }, up };
    return b;
  };
  ui.perf = {};
  return h('aside', { class: 'master panel' },
    h('div', { class: 'mhead' }, h('span', {}, 'MASTER'), h('span', { class: 'meter-txt' })),
    canvas,
    h('div', { class: 'mknobs big' }, mk(by.dj, 84, 'dj'), h('div', { class: 'mk2' }, mk(by.duck), mk(by.drive), mk(by.volume))),
    h('div', { class: 'glabel' }, 'SPACE · ECHO'),
    h('div', { class: 'mknobs' }, mk(by.revLevel), mk(by.revTone), mk(by.dlyTime), mk(by.dlyFb), mk(by.dlyLevel)),
    h('div', { class: 'glabel' }, 'PERFORM'),
    h('div', { class: 'perfs' },
      hold('ROLL', 'R', 'Ratchet the selected drum (or snare) at 1/32', () => { if (seq) seq.roll = TRACK_BY_ID[selected].kind === 'drum' && selected !== 'kick' ? selected : 'snare'; }, () => { if (seq) seq.roll = null; }),
      hold('THROW', 'T', 'Throw everything into delay + reverb', () => engine.setThrow(true), () => engine.setThrow(false)),
      hold('RISER', 'Y', 'Noise riser that builds over 4 bars', () => engine.riserStart(), () => engine.riserStop())),
    midiStrip(),
    h('div', { class: 'foot' }, `${getSample(state).source === 'synth' ? 'synths + recorded CC0 / CC BY instruments' : 'synth + your own samples'} · 48k/24-bit export`));
}

function drawViz() {
  const cv = ui.canvas; if (!cv) return;
  const g = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  g.fillStyle = '#1c1c1e'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#2c2c2f'; g.lineWidth = 1;
  for (const f of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) {
    const x = Math.log(f / 25) / Math.log(20000 / 25) * (W - 30);
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x, H); g.stroke();
  }
  const meterEl = document.querySelector('.meter-txt');
  if (!engine) { g.fillStyle = '#6e6e74'; g.font = '600 18px JetBrains Mono, monospace'; g.fillText('PRESS SPACE', 20, H / 2); return; }
  const an = engine.analyser;
  const fd = ui.fd || (ui.fd = new Float32Array(an.frequencyBinCount));
  const td = ui.td || (ui.td = new Float32Array(an.fftSize));
  an.getFloatFrequencyData(fd);
  an.getFloatTimeDomainData(td);
  const sr = ctx.sampleRate, bins = fd.length, bars = 72, mw = W - 30;
  for (let b = 0; b < bars; b++) {
    const f0 = 25 * Math.pow(20000 / 25, b / bars), f1 = 25 * Math.pow(20000 / 25, (b + 1) / bars);
    const i0 = Math.floor((f0 / (sr / 2)) * bins), i1 = Math.max(i0 + 1, Math.floor((f1 / (sr / 2)) * bins));
    let m = -140;
    for (let i = i0; i < i1 && i < bins; i++) m = Math.max(m, fd[i]);
    const tilt = 3 * Math.log2(Math.max(1, (f0 + f1) / 2 / 100));
    const n = Math.max(0, Math.min(1, (m + tilt + 95) / 85));
    const x = (b / bars) * mw, w = mw / bars - 1.5, hh = n * (H - 10);
    const grad = g.createLinearGradient(0, H, 0, H - hh);
    grad.addColorStop(0, '#0a3a7a'); grad.addColorStop(1, n > 0.85 ? '#ffffff' : '#0a84ff');
    g.fillStyle = grad; g.fillRect(x, H - hh, w, hh);
  }
  g.strokeStyle = 'rgba(255,255,255,0.75)'; g.lineWidth = 1.5; g.beginPath();
  let start = 0;
  for (let i = 1; i < td.length / 2; i++) if (td[i - 1] < 0 && td[i] >= 0) { start = i; break; }
  const span = 1024;
  let peak = 0, sum = 0;
  for (let i = 0; i < td.length; i++) { const a = Math.abs(td[i]); if (a > peak) peak = a; sum += td[i] * td[i]; }
  for (let i = 0; i < span; i++) {
    const x = (i / span) * mw, y = H * 0.32 - td[start + i] * H * 0.28;
    i ? g.lineTo(x, y) : g.moveTo(x, y);
  }
  g.stroke();
  const pdb = 20 * Math.log10(peak || 1e-6), rdb = 10 * Math.log10(sum / td.length || 1e-12);
  ui.peakHold = Math.max(pdb, (ui.peakHold ?? -60) - 0.4);
  const mh = (db) => Math.max(0, Math.min(1, (db + 36) / 36)) * (H - 4);
  g.fillStyle = '#28282b'; g.fillRect(W - 22, 0, 16, H);
  g.fillStyle = rdb > -6 ? '#ffffff' : '#30d158'; g.fillRect(W - 20, H - mh(rdb), 12, mh(rdb));
  g.fillStyle = ui.peakHold > -0.5 ? '#fff' : '#ff8080'; g.fillRect(W - 22, H - mh(ui.peakHold) - 2, 16, 2);
  if (meterEl) meterEl.textContent = `PK ${pdb > -60 ? pdb.toFixed(1) : '-∞'}  RMS ${rdb > -60 ? rdb.toFixed(1) : '-∞'} dB`;
}

// The room lights play the master bus: lows pump the key light, mids lift it, highs open the air light (a closed filter darkens the room).
const lights = { kick: 0, floor: 0, glow: 0, air: 0, hue: '', out: {}, fd: null, still: matchMedia('(prefers-reduced-motion: reduce)') };
function setLight(el, name, v) {
  const s = v.toFixed(3);
  if (lights.out[name] !== s) { lights.out[name] = s; el.style.setProperty(name, s); }
}
function drawLights() {
  const tint = hue(style);
  if (tint !== lights.hue) { lights.hue = tint; roomLights.style.setProperty('--room', tint); }
  let lo = 0, mid = 0, hi = 0;
  if (playing && engine?.analyser && !lights.still.matches) {
    const an = engine.analyser, fd = lights.fd || (lights.fd = new Uint8Array(an.frequencyBinCount));
    an.getByteFrequencyData(fd);
    const hz = ctx.sampleRate / 2 / fd.length;
    const band = (f0, f1) => {
      const i0 = Math.floor(f0 / hz), i1 = Math.max(i0 + 1, Math.floor(f1 / hz));
      let sum = 0;
      for (let i = i0; i < i1; i++) sum += fd[i];
      return sum / (i1 - i0) / 255;
    };
    lo = band(35, 120); mid = band(200, 2000); hi = band(4000, 12000);
  }
  lights.floor += (lo - lights.floor) * 0.05;
  const hit = Math.min(1, Math.max(0, lo - lights.floor) * 3);
  lights.kick = hit > lights.kick ? hit : lights.kick * 0.88;
  lights.glow += (mid - lights.glow) * 0.06;
  lights.air += (hi - lights.air) * 0.05;
  setLight(roomLights, '--kick', lights.kick);
  setLight(roomLights, '--glow', lights.glow);
  setLight(roomLights, '--air', lights.air);
  const logo = document.querySelector('.top .logo');
  if (logo) logo.style.setProperty('--kick', lights.out['--kick']);
}

function frame() {
  finishListeningHandoff();
  if (playing && ctx) {
    const lat = engine.syncLatency;
    let ev = null;
    while (uiQueue.length && uiQueue[0].t + lat <= ctx.currentTime) ev = uiQueue.shift();
    if (ev) {
      heardStep = ev.abs;
      const previousGridPos = gridPosition();
      lastPlayedPos = ev.pos;
      if (ev.pat !== lastPlayedPat) {
        const followView = lastPlayedPat === null || state.current === lastPlayedPat || state.chainOn;
        lastPlayedPat = ev.pat;
        if (followView && state.current !== ev.pat) { state.current = ev.pat; build({ keepHeader: true }); }
        renderPatterns();
      }
      if (previousGridPos !== gridPosition() && pat().at?.some((t) => t.grid)) renderAllRows();
      setPlayhead(ev);
      updateNowPlaying(ev);
      syncLyrics(Math.floor(ev.abs / 16));
      timeline.frame(ev);
      const pattern = state.patterns[ev.pat];
      const step = ev.abs % 16;
      window.dispatchEvent(new CustomEvent('untergrund:step', { detail: {
        abs: ev.abs,
        step,
        bar: Math.floor(ev.abs / 16),
        kick: !!pattern?.steps?.kick?.[step % (pattern?.len?.kick || 16)],
        accent: step % 4 === 0,
        section: state.chainOn ? sectionName(style, ev.pat) : '',
      } }));
    }
  }
  drawViz();
  drawNowPlaying();
  drawLights();
  syncMini();
  requestAnimationFrame(frame);
}

// ---------------- keyboard ----------------
function showHelp() {
  const close = () => ov.remove();
  const rows = [
    ['SPACE', 'play / pause · resumes at the start of the bar'], ['1–9', 'mute track'], ['SHIFT + 1–9', 'solo track'], ['← →', 'previous / next pattern (queued at bar end)'],
    ['G', 'generate pattern'], ['M', 'mutate pattern'], ['CTRL + Z', 'undo'], ['CTRL + SHIFT + Z / CTRL + Y', 'redo'], ['R (hold)', 'roll / ratchet'], ['T (hold)', 'FX throw'], ['Y (hold)', 'riser'],
    ['STEP CLICK', 'toggle · shift/right-click = accent · drag paints'], ['ACID STEP', 'alt-click = slide'], ['KNOBS', 'drag · wheel · shift = fine · double-click = reset'],
    ['L', 'lock a track so generate / mutate / variation keeps it'], ['VAR →', 'evolve this loop into the next pattern slot'],
    ['SCALE', 'guides acid generation and highlights the piano roll'], ['LEN', 'per-track length → polymeter (try 12, 7, 15)'],
    ['ARTIST', 'identity, musical DNA, generated catalog + release calendar'], ['LIVE', 'autonomous evolving performance of the current set'],
    ['CLUB', 'avatar rooms for listening to music made inside UNTERGRUND'],
    ['CHAIN', 'letters = bars, e.g. AAAABBBBCCCC'], ['PUBLISH', 'render + artwork + metadata → SoundCloud'],
  ];
  const ov = h('div', { class: 'overlay', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Controls', onclick: (e) => { if (e.target === ov) close(); } },
    h('div', { class: 'modal panel' }, h('div', { class: 'mtitle' }, 'UNTERGRUND · CONTROLS'),
      h('table', {}, rows.map(([k, v]) => h('tr', {}, h('td', { class: 'k' }, k), h('td', {}, v)))),
      h('p', { class: 'tip' }, 'Club tips: keep MASTER FILTER for transitions, sidechain 40–60%, kick RUMBLE + DRIVE for warehouse weight, ' +
        'and play the arrangement with CHAIN. Render with EXPORT WAV (48 kHz / 24-bit) or capture a live jam with REC.'),
      h('button', { class: 'btn accent', onclick: close }, 'CLOSE')));
  document.body.append(ov);
}

window.addEventListener('keydown', (e) => {
  if (isText(document.activeElement)) return;
  if (e.repeat && !['ArrowLeft', 'ArrowRight'].includes(e.key)) { if ([' ', 'r', 't', 'y'].includes(e.key.toLowerCase())) e.preventDefault(); return; }
  const k = e.key.toLowerCase();
  if (e.code === 'Space') {
    // Native controls own their Space activation; inputs and editable fields keep typing.
    if (e.defaultPrevented || document.activeElement?.closest('button, a, summary, [contenteditable="true"]')) return;
    e.preventDefault(); playing || tuning ? remote.pause() : remote.play(); return;
  }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && ((k === 'z' && e.shiftKey) || (k === 'y' && !e.shiftKey))) { e.preventDefault(); redo(); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey && k === 'z') { e.preventDefault(); undo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const digit = e.code.startsWith('Digit') ? +e.code.slice(5) : NaN;
  if (digit >= 1 && digit <= TRACK_IDS.length) {
    const id = TRACK_IDS[digit - 1];
    toggleTrackFlag(e.shiftKey ? 'solos' : 'mutes', id); return;
  }
  if (k === 'arrowleft' || k === 'arrowright') {
    e.preventDefault();
    const base = playing && seq?.queued != null ? seq.queued : (playing ? lastPlayedPat ?? state.current : state.current);
    selectPattern((base + (k === 'arrowright' ? 1 : 7)) % 8);
    return;
  }
  if (k === 'g') return doGenerate();
  if (k === 'm') return doMutate();
  if (ui.perf?.[k.toUpperCase()]) { e.preventDefault(); ui.perf[k.toUpperCase()].down(); }
  if (k === '?') showHelp();
});
window.addEventListener('keyup', (e) => {
  const K = e.key.toUpperCase();
  if (ui.perf?.[K]) ui.perf[K].up();
});

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) roomLifecycleAt = performance.now() / 1000;
  saveStudio();
  // Going to the lock screen or another app: queue extra audio before timers slow down.
  if (playing && document.hidden) schedule(BG_LEAD);
});
document.addEventListener('freeze', () => {
  if (playing && roomPlayback && roomAudioClock) roomAudioClock.frozenOutputTime = engine.audibleTime(ctx.currentTime);
});
document.addEventListener('resume', () => {
  roomLifecycleAt = performance.now() / 1000;
  if (ctx?.state === 'running') schedule();
});
window.addEventListener('pageshow', () => { roomLifecycleAt = performance.now() / 1000; });

prepareSample(null);
build();
onAccount(({ account }) => {
  const prefs = account?.listener;
  const favorites = (prefs?.favoriteGenres || []).filter((id) => Object.hasOwn(STYLES, id));
  const nextDefault = prefs?.defaultGenre;
  const changed = favoriteGenres.join() !== favorites.join();
  const applyDefault = !playing && !paused && !tuning && !guest && Object.hasOwn(STYLES, nextDefault) &&
    (nextDefault !== listenerDefault || account.id !== listenerAccountID);
  favoriteGenres = favorites;
  listenerDefault = nextDefault;
  listenerAccountID = account?.id;
  if (applyDefault) {
    style = nextDefault;
    family = STYLES[style].family;
    build();
  } else if (changed) renderHome();
});
getAccount();
// Once the page is idle, warm the recordings the selected style and the saved song will play.
(window.requestIdleCallback || ((f) => setTimeout(f, 1500)))(() => {
  preloadStyle(style);
  initPush();
  if (pat()?.score) preloadScore(pat().score).catch(() => {}); else loadSets(liveSets(state));
}, { timeout: 4000 });
// A saved masterwork reopens with its score (and section map) once the notes arrive.
if (pat()?.score?.piece) loadPiece(pat().score.piece).then(() => { if (!playing) build(); }, () => {});
requestAnimationFrame(frame);
onPushChange(() => { if (dropOpen && !playing) renderHome(); });
navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.type === 'untergrund:open') openDropLink(new URL(e.data.url, location.href).searchParams); });
const shared = readShareParams(location);
function openAccountLink(resetOnly = false) {
  const resetToken = new URLSearchParams(location.hash.slice(1)).get('reset-password');
  if (resetOnly && !resetToken) return false;
  const accountParams = new URLSearchParams(location.search);
  const googleResult = accountParams.get('account');
  if (googleResult === null && !resetToken) return false;
  accountParams.delete('account');
  const search = accountParams.toString();
  window.history.replaceState(window.history.state, '', location.pathname + (search ? '?' + search : '') + (resetToken ? '' : location.hash));
  if (resetToken) {
    for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
    closeOverlays();
  }
  openListenerAccount({ googleResult, resetToken });
  return true;
}
window.addEventListener('hashchange', () => openAccountLink(true));
if (!openAccountLink()) {
  if (shared) setTimeout(() => {
    // "Remix this track" from a release page goes straight into a credited remix.
    // An account's release can outlive its crate copy, so the public record is tried first, as the release page does.
    if (shared.id && new URLSearchParams(location.search).has('remix')) {
      fetchReleaseTrack(shared.id)
        .then((t) => t?.state && { ...normalizeSong(t), trackId: t.id })
        .then((song) => (song ? remixSong(song, false) : toast('Could not open that song')), () => toast('Could not open that song'));
      return;
    }
    const load = shared.code ? decodeSong(shared.code)
      : fetch(`/api/tracks?id=${encodeURIComponent(shared.id)}`).then((r) => (r.ok ? r.json().then((j) => j.track) : Promise.reject()))
        .catch(() => fetchReleaseTrack(shared.id)).then((t) => t?.state && { ...normalizeSong(t), trackId: t.id, remixes: t.remixes || 0, children: t.children || [] }).catch(() => null);
    openLanding(load, 'shared', shared.ref);
  });
  else if (new URLSearchParams(location.search).has('drop')) setTimeout(() => openDropLink(new URLSearchParams(location.search)));
  else if (new URLSearchParams(location.search).has('room')) setTimeout(showClub);
  else if (new URLSearchParams(location.search).has('jukebox')) setTimeout(showJukebox);
  else if (new URLSearchParams(location.search).has('track')) openShared(new URLSearchParams(location.search).get('track'));
  else if (new URLSearchParams(location.search).has('artist')) setTimeout(openArtist);
}
restoreSample();
initMidi({
  state: () => state, selected: () => selected, playing: () => playing, persist, setParam, setMaster, toggle,
  play: (step) => play({ step, delay: 0.01 }), stop: () => { if (playing) stop(); },
  pad: (k, down) => ui.perf?.[k]?.[down ? 'down' : 'up'](),
  // External clock: pull the transport toward where that clock says `step` started (Date ms).
  align: (step, at, blend) => { if (playing) transportOrigin += (at - step * (15000 / state.bpm) - transportOrigin) * blend; },
  latency: () => engine?.syncLatency ?? 0,
  graphLatency: () => engine?.finalPeakLatency ?? 0,
});
restoreVoice();
window.__untergrund = { get state() { return state; }, get engine() { return engine; } };

document.addEventListener('click', (e) => {
  for (const m of document.querySelectorAll('details.menu[open]')) if (!m.contains(e.target)) m.open = false;
});
// Native Tab scrolling can leave a focused control beneath fixed phone chrome.
function clearPhoneFocus(target) {
  if (!(target instanceof HTMLElement) || !matchMedia('(max-width: 760px)').matches) return;
  // Let the browser's own focus scrolling finish before correcting occlusion.
  requestAnimationFrame(() => {
    if (document.activeElement !== target || !target.matches(':focus-visible')) return;
    const nav = document.querySelector('.tabbar');
    const player = document.querySelector('.miniplayer:not([hidden])');
    if (!nav?.getClientRects().length || nav.contains(target) || player?.contains(target) || target.closest('[role="dialog"]')) return;
    const rect = target.getBoundingClientRect();
    const sections = document.querySelector('.studio-tabs')?.getBoundingClientRect();
    const top = sections?.height && sections.top <= 0 ? sections.bottom + 8 : 8;
    const playerBox = player?.getBoundingClientRect();
    const extras = player?.querySelector('.mini-extras')?.getBoundingClientRect();
    const bottom = Math.min(nav.getBoundingClientRect().top, playerBox?.height ? playerBox.top : Infinity, extras?.height ? extras.top : Infinity) - 8;
    const shift = rect.bottom > bottom ? rect.bottom - bottom : rect.top < top ? rect.top - top : 0;
    if (shift) window.scrollBy({ top: shift, behavior: 'instant' });
  });
}
document.addEventListener('focusin', ({ target }) => clearPhoneFocus(target), true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  for (const m of document.querySelectorAll('details.menu[open]')) { m.open = false; if (m.contains(document.activeElement)) m.querySelector('summary')?.focus(); }
});
