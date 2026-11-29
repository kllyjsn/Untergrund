// Creator account client: anonymous device identity, handle claims, SoundCloud sign-in, follows, and the
// "Your public page" panel in the Artist sheet. Everything no-ops gracefully when /api/account is off.
import { h } from './ui.js';
import * as sc from './soundcloud.js';
import { fetchTrack } from './crate.js';
import { STYLES } from './state.js';

const API = '/api/account';
const SIGN_OUT_KEY = 'untergrund.account.signed-out';
const OFF = { enabled: false, account: null, following: [], unavailable: false };
const UNAVAILABLE = { ...OFF, unavailable: true };
let cache = null, pending = null;
const listeners = new Set();
export const onAccount = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const set = (patch) => { cache = { ...(cache || OFF), ...patch }; listeners.forEach((fn) => fn(cache)); return cache; };
const clearAccount = () => {
  pending = null;
  set({ account: null, following: [], unavailable: false });
};
const finishSignOut = () => {
  sc.disconnect();
  clearAccount();
  try { localStorage.setItem(SIGN_OUT_KEY, `${Date.now()}-${Math.random()}`); } catch {}
};
globalThis.addEventListener?.('storage', (event) => {
  if (event.key === SIGN_OUT_KEY && event.newValue) clearAccount();
});

async function call(method, body, query = '') {
  const res = await fetch(API + query, { method, credentials: 'same-origin', ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  return { ok: res.ok, status: res.status, json: await res.json().catch(() => ({})) };
}

export async function getAccount(force = false) {
  if (cache && !force && !cache.unavailable) return cache;
  if (!pending) {
    const read = call('GET').then((r) => r.ok ? { ...r.json, unavailable: false } :
      r.status === 503 && r.json.enabled === false ? OFF : UNAVAILABLE, () => UNAVAILABLE)
      .then((result) => pending === read ? set(result) : cache || OFF)
      .finally(() => { if (pending === read) pending = null; });
    pending = read;
  }
  return pending;
}

export async function accountAction(action, fields = {}) {
  const r = await call('POST', { action, ...fields });
  if (!r.ok) throw new Error(r.json.error || 'unavailable');
  if (action === 'signout') {
    finishSignOut();
  } else if (r.json.account) {
    set({ account: r.json.account, ...(action === 'preferences' ? {} : { following: [] }) });
    if (action !== 'preferences') getAccount(true);
  }
  return r.json;
}

// Anonymous identity, created the first time this browser publishes or follows.
export async function ensureDevice() {
  const a = await getAccount();
  if (!a.enabled || a.account) return a.account;
  const r = await call('POST', { action: 'device' }).catch(() => null);
  return r?.ok ? set({ account: r.json.account }).account : null;
}

export async function checkHandle(handle) {
  const r = await call('GET', null, `?check=${encodeURIComponent(handle)}`).catch(() => null);
  return r?.ok ? r.json : { available: false, error: 'offline' };
}

export const HANDLE_HELP = {
  too_short: 'At least 3 characters.', too_long: '24 characters max.', invalid: 'Use letters, numbers, - or _.',
  reserved: 'That one is reserved. Try another.', taken: 'Already taken. Try another.', offline: 'Can’t check right now.', rate_limited: 'Too many tries. Wait a minute.',
};

export async function claim(handle, profile = {}) {
  const r = await call('POST', { action: 'claim', handle, ...profile });
  if (!r.ok) throw new Error(HANDLE_HELP[r.json.error] || 'Could not claim that link.');
  set({ account: r.json.account });
  migrateLocalSongs();
  return r.json.account;
}

let syncTimer = 0;
export function syncProfile(profile) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => { if (cache?.account?.handle) call('POST', { action: 'profile', ...profile }).then((r) => r.ok && set({ account: r.json.account })).catch(() => {}); }, 600);
}

export async function follow(handle, on = true) {
  const r = await call('POST', { action: on ? 'follow' : 'unfollow', handle });
  if (!r.ok) throw new Error(r.json.error === 'rate_limited' ? 'Slow down a little.' : r.json.error === 'cannot_follow_self' ? 'That’s you.' : 'Could not update follow.');
  const following = new Set(cache?.following || []);
  if (on) following.add(handle); else following.delete(handle);
  set({ following: [...following] });
  if (!cache.account) getAccount(true);
  return r.json;
}

export async function signInWithSoundCloud() {
  const json = await sc.connect({ endpoint: `${API}?action=soundcloud` });
  if (!json?.account) throw new Error('SoundCloud sign-in failed');
  await getAccount(true);
  migrateLocalSongs();
  return json.account;
}

export async function signOut() {
  await call('POST', { action: 'signout' }).catch(() => {});
  finishSignOut();
}

// The signed-in artist's published tracks (from their public page), or [] without a claimed link.
export async function myTracks() {
  const a = await getAccount();
  if (!a.account?.handle) return [];
  const r = await call('GET', null, `?handle=${encodeURIComponent(a.account.handle)}`).catch(() => null);
  return r?.ok ? r.json.tracks || [] : [];
}

export async function fetchFeed() {
  const r = await call('GET', null, '?feed=1').catch(() => null);
  return r?.ok ? r.json.items || [] : [];
}

export async function fetchPublicTrack(id) {
  const r = await call('GET', null, `?track=${encodeURIComponent(id)}`).catch(() => null);
  return r?.ok ? r.json : null;
}

export async function fetchReleaseTrack(id) {
  const { track, artist } = (await fetchPublicTrack(id)) || {};
  return track?.state ? { ...track, artist: artist?.name || track.artist } : fetchTrack(id);
}

// Songs published while storage was off live only in this browser; publish them under the account now.
export async function migrateLocalSongs() {
  let items = [];
  try { items = (await idb('all')).filter((it) => it.kind === 'song' && it.local && String(it.trackId).startsWith('local-')); } catch { return 0; }
  let crate = [];
  try { crate = JSON.parse(localStorage.getItem('untergrund.crate.v1')) || []; } catch {}
  let moved = 0;
  for (const it of items.slice(0, 20)) {
    const track = crate.find((t) => t.id === it.trackId);
    if (!track?.state) continue;
    const res = await fetch('/api/jukebox', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'song', title: it.title, style: it.style, artist: cache?.account?.name || it.artist, bpm: it.bpm, state: track.state,
        accountId: cache?.account?.id }) }).catch(() => null);
    if (!res?.ok) break;
    await idb('delete', it.id).catch(() => {});
    moved++;
  }
  return moved;
}

function idb(op, key) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('untergrund-jukebox', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('items', { keyPath: 'id' });
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const st = open.result.transaction('items', op === 'all' ? 'readonly' : 'readwrite').objectStore('items');
      const req = op === 'all' ? st.getAll() : st.delete(key);
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    };
  });
}

export const pageUrl = (handle) => `${location.origin}/a/${handle}`;
const shortUrl = (handle) => `${location.host.replace(/^www\./, '')}/a/${handle}`;
export const suggestHandle = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);

// "Your public page" panel for the Artist sheet. `getProfile` returns { name, bio, dna } from the artist DNA.
export function accountPanel({ getProfile, toast }) {
  const el = h('section', { class: 'acct-panel' }, h('div', { class: 'acct-label' }, 'YOUR LINK'), h('p', { class: 'acct-dim' }, 'Loading…'));
  const copy = async (text) => { try { await navigator.clipboard.writeText(text); toast('Link copied'); } catch { toast(text); } };
  async function render() {
    const [a, cfg] = await Promise.all([getAccount(), sc.getConfig().catch(() => ({ enabled: false }))]);
    el.replaceChildren(h('div', { class: 'acct-label acct-heading' }, 'YOUR LINK', h('a', { href: '/pricing' }, 'PLANS')));
    if (!a.enabled) return el.append(h('p', { class: 'acct-dim' }, 'Artist pages go live once public storage is connected. Your music stays saved in this browser.'));
    const acct = a.account;
    const signedIn = acct && !acct.anon;
    const signedInFooter = () => h('div', { class: 'acct-foot' },
      h('span', { class: 'acct-dim' }, acct.providers.includes('soundcloud') ? 'Signed in with SoundCloud.' : 'Signed in.'),
      h('button', { class: 'btn ghost acct-out', onclick: async () => { await signOut(); toast('Signed out'); render(); } }, 'SIGN OUT'));
    const scBtn = (label) => cfg.enabled ? h('button', { class: 'btn sc acct-sc', onclick: async (e) => {
      const b = e.currentTarget; b.disabled = true; b.textContent = 'CONNECTING…';
      try { const who = await signInWithSoundCloud(); toast(who.handle ? `Signed in as @${who.handle}` : 'Signed in with SoundCloud'); render(); }
      catch (err) { toast(err.message); b.disabled = false; b.textContent = label; }
    } }, label) : null;
    if (acct?.handle) {
      const avatar = acct.avatar ? h('img', { class: 'acct-avatar', src: acct.avatar, alt: '' }) : h('span', { class: 'acct-avatar' }, (acct.name || acct.handle).slice(0, 2).toUpperCase());
      el.append(
        h('div', { class: 'acct-live' }, avatar,
          h('div', { class: 'acct-who' }, h('b', {}, acct.name || acct.handle), h('a', { href: `/a/${acct.handle}`, target: '_blank', rel: 'noopener' }, shortUrl(acct.handle))),
          h('div', { class: 'acct-btns' },
            h('a', { class: 'btn', href: `/a/${acct.handle}`, target: '_blank', rel: 'noopener' }, 'VIEW PAGE'),
            h('button', { class: 'btn ghost', onclick: () => copy(pageUrl(acct.handle)) }, 'COPY LINK'))),
        signedIn ? signedInFooter()
          : h('div', { class: 'acct-foot' }, h('span', { class: 'acct-dim' }, 'Saved to this browser. Sign in to keep it on every device.'), scBtn('SIGN IN WITH SOUNDCLOUD')));
      return;
    }
    if (signedIn) {
      const { displayName, defaultGenre, favoriteGenres = [] } = acct.listener || {};
      const favorites = favoriteGenres.map((id) => STYLES[id]?.name).filter(Boolean);
      el.replaceChildren(h('div', { class: 'acct-label acct-heading' }, 'YOUR ACCOUNT', h('a', { href: '/pricing' }, 'PLANS')));
      el.append(h('dl', { class: 'acct-details' },
        h('dt', {}, 'Profile'), h('dd', {}, displayName || acct.name || 'No display name'),
        h('dt', {}, 'Email'), h('dd', {}, acct.email || 'No email on this account'),
        h('dt', {}, 'Preferences'), h('dd', {}, [
          STYLES[defaultGenre]?.name && `Default genre: ${STYLES[defaultGenre].name}`,
          favorites.length && `Favorites: ${favorites.join(', ')}`,
        ].filter(Boolean).join(' · ') || 'No listening preferences set')), signedInFooter());
    }
    const prof = getProfile();
    const input = h('input', { class: 'inp acct-input', maxlength: 24, placeholder: 'yourname', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false',
      value: suggestHandle(prof.name && prof.name !== 'UNTERGRUND' ? prof.name : ''), 'aria-label': 'Choose your link' });
    const hint = h('div', { class: 'acct-hint' }, 'Letters, numbers, - or _.');
    const go = h('button', { class: 'btn accent acct-go' }, 'CLAIM');
    let seq = 0, timer = 0;
    const check = () => {
      clearTimeout(timer);
      const v = input.value.trim().toLowerCase(), my = ++seq;
      if (!v) { hint.textContent = 'Letters, numbers, - or _.'; hint.className = 'acct-hint'; return; }
      timer = setTimeout(async () => {
        const r = await checkHandle(v);
        if (my !== seq) return;
        hint.textContent = r.available ? `${shortUrl(r.handle)} is yours to claim.` : HANDLE_HELP[r.error || 'taken'];
        hint.className = 'acct-hint ' + (r.available ? 'ok' : 'bad');
      }, 250);
    };
    input.oninput = () => { const lower = input.value.toLowerCase().replace(/\s+/g, '-'); if (lower !== input.value) input.value = lower; check(); };
    input.onkeydown = (e) => { if (e.key === 'Enter') go.click(); e.stopPropagation(); };
    go.onclick = async () => {
      go.disabled = true;
      try { const acc = await claim(input.value.trim(), getProfile()); toast(`${shortUrl(acc.handle)} is yours`); render(); }
      catch (err) { hint.textContent = err.message; hint.className = 'acct-hint bad'; go.disabled = false; }
    };
    el.append(
      h('p', { class: 'acct-copy' }, 'Claim a free link. Every song you publish gets its own page that plays instantly.'),
      h('div', { class: 'acct-claim' }, h('span', { class: 'acct-prefix' }, `${location.host.replace(/^www\./, '')}/a/`), input, go),
      hint);
    if (!signedIn && cfg.enabled) {
      el.append(h('div', { class: 'acct-foot' }, h('span', { class: 'acct-dim' }, 'Have SoundCloud? Use it to sign in on any device.'), scBtn('SIGN IN WITH SOUNDCLOUD')));
    }
    if (input.value) check();
  }
  render();
  return el;
}
