// Generated tracks: shared through /api/tracks when storage is configured, otherwise kept in this browser.
import { track as trackEvent } from './analytics.js';
const LOCAL_KEY = 'untergrund.crate.v1';
const FIRST = ['Null', 'Blind', 'Concrete', 'Velvet', 'Neon', 'Hollow', 'Static', 'Golden', 'Last', 'Night', 'Glass', 'Low'];
const SECOND = ['Signal', 'Raum', 'Pulse', 'Tunnel', 'Bloom', 'Echo', 'System', 'Hour', 'Window', 'Choir', 'Engine', 'Tide'];

export const trackTitle = (seed) => `${FIRST[seed % FIRST.length]} ${SECOND[Math.floor(seed / FIRST.length) % SECOND.length]}`;

const localTracks = () => { try { return JSON.parse(localStorage.getItem(LOCAL_KEY)) || []; } catch { return []; } };
function keepLocal(track) {
  const tracks = [track, ...localTracks().filter((t) => t.id !== track.id)].slice(0, 30);
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(tracks)); return true; } catch { return false; }
}
const meta = ({ state, ...rest }) => rest;

export const recentTracks = () => localTracks().map(meta);
// Every song made or saved in this browser, newest first, with its state (for the Library).
export const libraryTracks = () => localTracks().filter((t) => t?.state);

export async function listCrate() {
  try {
    const res = await fetch('/api/tracks');
    if (res.ok) {
      const shared = (await res.json()).tracks || [];
      const pending = localTracks().filter((t) => !t.private && String(t.id).startsWith('local-')).map((t) => ({ ...meta(t), localOnly: true }));
      return { shared: true, tracks: [...pending, ...shared] };
    }
  } catch {}
  return { shared: false, tracks: localTracks().filter((t) => !t.private).map((t) => ({ ...meta(t), localOnly: true })) };
}

export async function fetchTrack(id) {
  const local = localTracks().find((t) => t.id === id);
  if (local?.state) return local;
  const res = await fetch(`/api/tracks?id=${encodeURIComponent(id)}`);
  if (!res.ok) throw new Error('track_missing');
  return (await res.json()).track;
}

export function saveLocalTrack(track) {
  const local = { ...track, id: `local-${Date.now().toString(36)}`, bpm: track.state.bpm, created: new Date().toISOString() };
  keepLocal(local);
  trackEvent('save_track', { shared: false });
  return { shared: false, track: local };
}

export function saveLocalProject(track) {
  return keepLocal({ ...track, private: true, bpm: track.state.bpm });
}

export async function saveTrack(track) {
  try {
    const res = await fetch('/api/tracks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(track) });
    if (res.ok) {
      const saved = { ...(await res.json()).track, state: track.state };
      keepLocal(saved);
      trackEvent('save_track', { shared: true });
      return { shared: true, track: saved };
    }
  } catch {}
  return saveLocalTrack(track);
}

// Today's Daily Drop remixes, best first. Without shared storage, the drop remixes saved in this browser.
export async function listDrop(date) {
  try {
    const res = await fetch(`/api/tracks?drop=${encodeURIComponent(date)}`);
    if (res.ok) return { shared: true, tracks: (await res.json()).tracks || [] };
  } catch {}
  return { shared: false, tracks: localTracks().filter((t) => !t.private && (t.drop || t.state?.drop) === date).map((t) => ({ ...meta(t), localOnly: true })) };
}

const counted = new Set();
export function countPlay(id) {
  if (!id || String(id).startsWith('local-') || counted.has(id)) return;
  counted.add(id);
  fetch(`/api/tracks?play=${encodeURIComponent(id)}`, { method: 'POST' }).catch(() => {});
}
