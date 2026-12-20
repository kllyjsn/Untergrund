// Hydrates the server-rendered public pages (/t/<id>, /a/<handle>): artwork, instant playback, follow, share.
import { h } from './ui.js';
import { drawArtwork } from './artwork.js';
import { STYLES } from './state.js';
import { KEYS, SCALES } from './params.js';
import { TRAITS } from './artist.js';
import { createPlayer, songBars, songOf } from './player.js';
import { follow, getAccount, fetchPublicTrack } from './account.js';
import { createListens, songFingerprint, generationSettings } from './listen.js';
import { analytics, signal, flushEvents, track as trackEvent } from './analytics.js';
import { SHARE_REF, newShareRef, songLink } from './share-code.js';
import { publicSongShape } from './song-shape.js';
import { isFeel } from './feel.js';
import { formatTime, trackSection } from './track-timing.js';

const data = JSON.parse(document.getElementById('page-data').textContent);
const main = document.getElementById('page');
const line = (t) => [STYLES[t.style]?.name, t.bpm && `${t.bpm} BPM`, `${KEYS[t.key] ?? ''} ${(SCALES[t.scale]?.name || 'minor').toLowerCase()}`.trim()].filter(Boolean).join(' · ');
const fmt = formatTime;
let toastTimer = 0;
function toast(msg) {
  let el = document.querySelector('.pp-toast');
  if (!el) { el = h('div', { class: 'pp-toast', role: 'status' }); document.body.append(el); }
  el.textContent = msg; el.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('on'), 2200);
}
async function share(url, title, native = matchMedia('(pointer: coarse)').matches) {
  if (navigator.share && native) { try { await navigator.share({ title, url }); return true; } catch (e) { if (e.name === 'AbortError') return false; } }
  try { await navigator.clipboard.writeText(url); toast('Link copied'); return true; }
  catch { prompt('Copy the link:', url); return false; }
}
const art = (track, size = 900) => {
  const c = drawArtwork(track.state, { title: track.title, style: STYLES[track.style]?.name, size });
  c.setAttribute('aria-label', `Cover art for ${track.title}`);
  return c;
};

const counted = new Set();
function countPlay(id) {
  if (!id || counted.has(id) || data.kind === 'missing') return;
  counted.add(id);
  fetch(`/api/tracks?play=${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => {});
}

const player = createPlayer({ onStart: (bar) => current?.onStart?.(bar), onBar: (bar, total) => current?.onBar(bar, total), onTime: (elapsed, total) => current?.onTime?.(elapsed, total), onEnd: () => current?.onEnd() });
let current = null;
// Listen signals for the release player (docs/listen-signals.md). A visitor who came through a shared link (?r=<ref>)
// carries that ref as `via`; analytics' Do Not Track/GPC/automation opt-outs apply here as in the app.
const listens = createListens({ emit: signal });
const reactionPaints = [];
const paintReactions = () => reactionPaints.forEach((paint) => paint());
const arrivedVia = ((r) => (SHARE_REF.test(r) ? r : ''))(new URLSearchParams(location.search).get('r') || '');
let heardPos = null, pageRef = '';
addEventListener('pagehide', () => { if (listens.end(heardPos, { force: true })) flushEvents(); });

function listenContext(track, song) {
  const seed = +track.state?.artist?.seed;
  return { fp: songFingerprint(track.state), tid: track.id, seed: Number.isFinite(seed) ? seed : -1, style: track.style || '', gen: generationSettings(song),
    src: arrivedVia ? 'shared' : 'release', surf: 'release', arr: publicSongShape(song, songBars(song)), feel: isFeel(track.state.feel) ? track.state.feel : '',
    ...(arrivedVia ? { via: arrivedVia } : {}) };
}

function updateHeardPosition(bar, bars) {
  heardPos = { bar, bars, sec: '' };
  return heardPos;
}

function publicReactions(ctx) {
  const matches = () => {
    const l = listens.recent(), song = ctx();
    return !!(l && song && l.tid === song.tid && l.fp === song.fp);
  };
  const tap = (fn) => () => { if (matches()) fn(heardPos); paintReactions(); };
  const down = h('button', { class: 'np-down', type: 'button', 'aria-label': 'Not for me', onclick: tap(listens.toggleDown) }, h('i', { 'aria-hidden': 'true' }));
  const love = h('button', { class: 'np-love', type: 'button', 'aria-label': 'Love this song', onclick: tap(listens.toggleLove) }, h('i', { 'aria-hidden': 'true' }));
  function paint() {
    const fp = ctx()?.fp, enabled = matches();
    for (const [btn, on, label] of [[down, listens.isDowned(fp), 'Not for me'], [love, listens.isLoved(fp), 'Love this song']]) {
      btn.disabled = !enabled; btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on));
      btn.title = on ? `${btn === love ? 'Loved' : label}. Tap to undo` : label;
    }
  }
  paint();
  reactionPaints.push(paint);
  return h('span', { class: 'np-react pp-react' }, down, love);
}

function startTrack(ctl, state, releaseId) {
  listens.end(heardPos);
  current?.reset();
  current = ctl;
  player.play(state, releaseId);
}

function trackView(track, artist, { localOnly = false } = {}) {
  const page = main.querySelector('.pp-track') || h('article', { class: 'pp-track' });
  const song = songOf(track.state), total = songBars(song), secs = player.duration(song);
  const ctx = listenContext(track, song), react = publicReactions(() => ctx);
  const cells = Array.from({ length: total }, () => h('i'));
  const time = h('span', { class: 'pp-time', 'aria-label': 'Track time' }, `0:00 / ${fmt(secs)}`);
  const section = h('span', { class: 'pp-section' }, `${trackSection(song)} · BAR 1 / ${total}`);
  const status = h('span', { class: 'pp-status' }, 'READY TO PLAY');
  const btn = h('button', { class: 'pp-play', type: 'button', 'aria-label': `Play ${track.title}` }, h('i'), h('span', {}, 'Play'));
  const stopBtn = h('button', { class: 'pp-stop', type: 'button', disabled: true }, 'Stop');
  const setBtn = (on, ready = false) => {
    const active = current === ctl;
    const loading = !ready && active && player.loading, paused = !ready && active && player.paused;
    const action = loading ? 'Loading instruments…' : on ? 'Pause' : paused ? 'Resume' : 'Play';
    btn.classList.toggle('on', on && !loading); btn.disabled = loading;
    btn.setAttribute('aria-busy', String(loading));
    btn.lastChild.textContent = action; btn.setAttribute('aria-label', `${action} ${track.title}`);
    stopBtn.disabled = !on && !paused;
    stopBtn.textContent = loading ? 'Cancel loading' : 'Stop';
    status.textContent = loading ? 'LOADING INSTRUMENTS' : on ? 'NOW PLAYING' : paused ? 'PAUSED' : 'READY TO PLAY';
    document.body.classList.toggle('pp-playing', on && !loading);
  };
  const reset = () => { setBtn(false, true); cells.forEach((c) => { c.className = ''; }); time.textContent = `0:00 / ${fmt(secs)}`; section.textContent = `${trackSection(song)} · BAR 1 / ${total}`; };
  const ctl = {
    onStart: (bar = 0) => {
      setBtn(true); countPlay(track.id);
      listens.begin(ctx, updateHeardPosition(bar, total)); paintReactions();
    },
    onBar: (bar) => { updateHeardPosition(bar, total); cells.forEach((c, i) => { c.className = i < bar ? 'past' : i === bar ? 'now' : ''; }); section.textContent = `${trackSection(song, bar * 16)} · BAR ${bar + 1} / ${total}`; },
    onTime: (elapsed, duration) => { const text = `${fmt(elapsed)} / ${fmt(duration)}`; if (time.textContent !== text) time.textContent = text; },
    reset,
    onEnd: () => { listens.end(heardPos, { finished: true }); setBtn(false); status.textContent = 'FINISHED'; time.textContent = `${fmt(secs)} / ${fmt(secs)}`; cells.forEach((c) => { c.className = 'past'; }); },
  };
  btn.onclick = () => {
    if (current === ctl && player.playing) { player.pause(); listens.end(heardPos); setBtn(false); return; }
    if (current === ctl && player.paused) { player.resume(); return; }
    startTrack(ctl, track.state, localOnly ? '' : track.id); setBtn(true);
  };
  stopBtn.onclick = () => { if (current === ctl) { player.stop(); listens.end(heardPos); } reset(); };
  // Sharing from the release page mints its own ref, like the app's share sheet: one per page view, so every link
  // shared from it joins to the listen's single share signal.
  const shareRelease = async (native) => {
    const ref = analytics?.enabled ? (pageRef ||= newShareRef()) : '';
    if (await share(songLink(location.origin, { id: track.id }, '/', ref), `${track.title} — ${artist?.name || track.artist || 'UNTERGRUND'}`, native)) {
      trackEvent('share_link_copied', { what: 'public_track' });
      listens.share(ctx, heardPos, ref ? { ref } : {}, { matchSong: true });
    }
  };
  if ('mediaSession' in navigator) navigator.mediaSession.metadata = new MediaMetadata({ title: track.title, artist: artist?.name || track.artist || 'UNTERGRUND', album: 'UNTERGRUND' });
  const by = artist ? h('a', { class: 'pp-by', href: `/a/${artist.handle}` }, artist.name) : h('span', { class: 'pp-by' }, track.artist || 'UNTERGRUND');
  page.classList.add('pp-release');
  const created = new Date(track.created), date = Number.isFinite(created.getTime()) ? created.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }) : '';
  const fact = (k, v) => (v ? h('div', {}, h('dt', {}, k), h('dd', {}, v)) : null);
  page.replaceChildren(
    h('div', { class: 'pp-art' }, art(track)),
    h('div', { class: 'pp-info' },
      h('div', { class: 'pp-eyebrow' }, h('span', {}, 'RELEASE'), data.cat ? h('span', { class: 'pp-cat' }, data.cat) : null),
      h('h1', {}, track.title),
      by,
      h('div', { class: 'pp-meta' }, line(track)),
      remixOf(track),
      status,
      h('div', { class: 'pp-actions' },
        h('div', { class: 'pp-transport' },
          !localOnly && track.state.patterns?.some((p) => p.score) ? h('a', { class: 'pp-link', href: songLink('', { id: track.id, release: false }, '/', arrivedVia) }, 'Open player') : [btn, stopBtn, react]),
        h('div', { class: 'pp-utility' },
          h('a', { class: 'pp-remix pp-remix-hero', href: `/?t=${encodeURIComponent(track.id)}&remix=1` }, 'Remix this track'),
          localOnly ? null : h('button', { class: 'pp-share', type: 'button', onclick: () => shareRelease(false) }, 'Copy link'),
          !localOnly && navigator.share ? h('button', { class: 'pp-share', type: 'button', onclick: () => shareRelease(true) }, 'Share') : null,
          data.room ? h('a', { class: 'pp-link', href: `/?room=${encodeURIComponent(data.room)}` }, 'Join the live room') : null)),
      h('div', { class: 'pp-progress', role: 'group', 'aria-label': 'Song arrangement (not seekable)' }, section, time,
        h('div', { class: total > 64 ? 'pp-cells dense' : 'pp-cells', 'aria-hidden': 'true' }, cells)),
      h('dl', { class: 'pp-facts' }, fact('Released', date), fact('Length', fmt(secs)), fact('Made in', 'UNTERGRUND')),
      localOnly ? h('p', { class: 'pp-note' }, 'Only this browser can open this page until public storage is connected.') : null));
  if (!page.isConnected) main.replaceChildren(page);
  if (!main.querySelector('.pp-yours')) page.after(h('section', { class: 'pp-yours', 'aria-label': 'Make your own' },
    h('div', {}, h('span', { class: 'pp-label' }, 'OPEN SOURCE SONG'), h('h2', {}, 'Make it yours.'),
      h('p', {}, 'Save an editable, credited copy to your Library and open it in Studio. The original stays unchanged.')),
    h('div', { class: 'pp-yours-go' }, h('a', { class: 'pp-remix', href: `/?t=${encodeURIComponent(track.id)}&remix=1` }, 'Remix this track'), h('a', { class: 'pp-link', href: '/' }, 'Start from scratch'))));
  const remixes = localOnly ? [] : data.remixes || [];
  main.querySelector('.pp-remixes')?.remove();
  if (remixes.length) main.querySelector('.pp-yours').after(h('section', { class: 'pp-tracks pp-remixes' }, h('div', { class: 'pp-label' }, `REMIXES · ${remixes.length}`),
    h('ol', { class: 'pp-list' }, trackRows(remixes, (t) => [t.artist, line(t), t.plays ? `${t.plays} play${t.plays === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')))));
}

function remixOf(track) {
  const r = track.remixOf;
  if (r?.title && r.id) return h('div', { class: 'pp-credit' }, 'Remix of ', h('a', { href: `/t/${encodeURIComponent(r.id)}` }, r.title), ` by ${r.artist || 'UNTERGRUND'}`);
  const drop = track.drop || track.state?.drop;
  if (drop) return h('div', { class: 'pp-credit' }, `Remix of the Daily Drop · ${drop}`);
  return r?.title ? h('div', { class: 'pp-credit' }, `Remix of ${r.title} by ${r.artist || 'UNTERGRUND'}`) : null;
}

function trackRows(tracks, sub = line) {
  const rows = tracks.map((t) => {
    const play = h('button', { class: 'pp-row-play', type: 'button', 'aria-label': `Play ${t.title}` }, h('i'));
    const bar = h('i', { class: 'pp-row-bar' });
    let song, ctx;
    const react = publicReactions(() => ctx);
    const reset = () => { play.classList.remove('on'); play.setAttribute('aria-label', `Play ${t.title}`); bar.style.width = '0'; };
    const ctl = {
      reset,
      onStart: () => { countPlay(t.id); listens.begin(ctx, updateHeardPosition(0, songBars(song))); paintReactions(); },
      onBar: (b, total) => { updateHeardPosition(b, total); bar.style.width = `${((b + 1) / total) * 100}%`; },
      onEnd: () => { listens.end(heardPos, { finished: true }); reset(); const next = rows[rows.indexOf(row) + 1]; if (next && current === ctl) next.querySelector('.pp-row-play').click(); },
    };
    play.onclick = async () => {
      if (player.playing && current === ctl) { player.stop(); listens.end(heardPos); current = null; reset(); return; }
      play.classList.add('busy');
      if (!t.state) t.state = (await fetchPublicTrack(t.id))?.track?.state;
      play.classList.remove('busy');
      if (!t.state) return toast('Couldn’t load that track');
      song = songOf(t.state); ctx = listenContext(t, song);
      startTrack(ctl, t.state, t.id); play.classList.add('on'); play.setAttribute('aria-label', `Stop ${t.title}`);
    };
    const row = h('li', { class: 'pp-row' },
      h('a', { href: `/t/${t.id}` }, h('img', { src: `/api/page?og=${encodeURIComponent(t.id)}&v=3`, alt: '', loading: 'lazy' }),
        h('span', {}, h('b', {}, t.title), h('small', {}, sub(t)))), h('div', { class: 'pp-row-actions' }, react, play), bar);
    return row;
  });
  return rows;
}

function artistView(artist, tracks) {
  const root = main.querySelector('.pp-artist');
  const avatar = artist.avatar ? h('img', { class: 'pp-avatar', src: artist.avatar, alt: '' }) : h('div', { class: 'pp-avatar', 'aria-hidden': 'true' }, artist.name.slice(0, 2).toUpperCase());
  const followers = h('b', {}, String(artist.followers)), followWord = h('span', {}, '');
  const setFollowers = (n) => { followers.textContent = String(n); followWord.textContent = n === 1 ? ' follower' : ' followers'; };
  setFollowers(artist.followers);
  const followBtn = h('button', { class: 'pp-play pp-follow', type: 'button', hidden: true }, h('span', {}, 'Follow'));
  const url = `${location.origin}/a/${artist.handle}`;
  const dna = artist.dna && TRAITS.map(([id, label]) => h('div', { class: 'pp-trait' }, h('span', {}, label), h('i', { style: `--v:${artist.dna[id] ?? 0}%` }), h('b', {}, String(artist.dna[id] ?? 0))));
  const rows = trackRows(tracks);
  root.replaceChildren(
    h('div', { class: 'pp-hero' }, avatar,
      h('div', { class: 'pp-who' },
        h('span', { class: 'pp-eyebrow' }, 'ARTIST', artist.pro ? [' · ', h('a', { class: 'pp-pro', href: '/pricing' }, 'STUDIO PRO')] : null),
        h('h1', {}, artist.name),
        h('div', { class: 'pp-handle' }, `@${artist.handle}`),
        artist.bio ? h('p', { class: 'pp-bio' }, artist.bio) : null,
        h('div', { class: 'pp-stats' }, h('span', {}, followers, followWord), h('span', {}, h('b', {}, String(tracks.length)), tracks.length === 1 ? ' track' : ' tracks'),
          artist.soundcloud ? h('a', { href: artist.soundcloud, target: '_blank', rel: 'noopener' }, 'SoundCloud') : null),
        h('div', { class: 'pp-actions' }, followBtn, h('button', { class: 'pp-link', type: 'button', onclick: () => share(url, artist.name) }, 'Share')))),
    dna ? h('section', { class: 'pp-dna' }, h('div', { class: 'pp-label' }, 'ARTIST DNA'), dna) : null,
    h('section', { class: 'pp-tracks' }, h('div', { class: 'pp-label' }, 'TRACKS'),
      rows.length ? h('ol', { class: 'pp-list' }, rows) : h('p', { class: 'pp-note' }, 'No tracks yet. Follow to hear the first one.')));

  fetch(`/api/account?handle=${encodeURIComponent(artist.handle)}`, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : null)).then((info) => {
    if (!info) return;
    let on = info.isFollowing;
    const paint = () => { followBtn.classList.toggle('on', on); followBtn.firstChild.textContent = info.isMe ? 'Edit your page' : on ? 'Following' : 'Follow'; };
    followBtn.hidden = false; paint();
    setFollowers(info.artist.followers);
    followBtn.onclick = async () => {
      if (info.isMe) { location.href = '/?artist'; return; }
      followBtn.disabled = true;
      try { const r = await follow(artist.handle, !on); on = r.following; setFollowers(r.followers); paint(); toast(on ? `Following ${artist.name}` : 'Unfollowed'); }
      catch (e) { toast(e.message); }
      followBtn.disabled = false;
    };
  }).catch(() => {});
  getAccount();
}

function localTrack(id) {
  try { return (JSON.parse(localStorage.getItem('untergrund.crate.v1')) || []).find((t) => t.id === id && t.state) || null; } catch { return null; }
}

if (data.kind === 'room') location.replace(data.join);
else if (data.kind === 'track') trackView(data.track, data.artist);
else if (data.kind === 'artist') artistView(data.artist, data.tracks);
else if (data.kind === 'missing' && data.what === 'track') {
  const t = localTrack(data.id);
  if (t) { document.title = `${t.title} — UNTERGRUND`; trackView(t, null, { localOnly: true }); }
}
