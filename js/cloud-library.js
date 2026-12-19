import { getAccount, onAccount } from './account.js';
import { libraryTracks, recentTracks, saveLocalProject, saveLocalTrack, saveTrack } from './crate.js';
import { sanitize } from './state.js';
import { songFingerprint } from './listen.js';

const deviceKey = (id) => `untergrund.library.pending.v1.${id}`;
const cacheKey = (id) => `untergrund.library.cache.v1.${id}`;
export const newLibraryId = () => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const readPending = (id) => {
  try { const rows = JSON.parse(localStorage.getItem(deviceKey(id))); return Array.isArray(rows) ? rows : []; } catch { return []; }
};
const writePending = (id, rows) => {
  try { localStorage.setItem(deviceKey(id), JSON.stringify(rows)); return true; } catch { return false; }
};
function readCache(owner) {
  try { const rows = JSON.parse(localStorage.getItem(cacheKey(owner)) || '[]'); return Array.isArray(rows) ? rows : []; } catch { return []; }
}
function writeCache(owner, rows) {
  try { localStorage.setItem(cacheKey(owner), JSON.stringify(rows.slice(0, 8))); } catch {}
}
const full = 'Your cloud Library is full (100 songs). Remove a song to sync more.';
const tooLarge = 'This song is too large to sync (200 KB limit).';
const MAX_UPLOAD_BYTES = 200_000;
const revisionOf = (row) => row?.revision ?? row?.updatedAt ?? 0;
const copySuffix = ' (edited on this device)';
const conflictMessage = 'A newer version was kept in your Library. Your edits were kept as a separate song.';
const saveNotice = (error, kept) => {
  const location = kept ? ' It stays on this device.' : ' The song could not be saved to your Library.';
  return (error === 'library_full' ? full : error === 'too_large' ? tooLarge : 'Cloud Library sync is unavailable.') + location;
};

async function api(account, body, id) {
  const query = new URLSearchParams({ library: account, ...(id && { id }) });
  const res = await fetch(`/api/account?${query}`, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});
  const json = await res.json();
  if (!res.ok) throw new Error(json.error || 'library_unavailable');
  return json;
}

export function createCloudLibrary({ get = getAccount, subscribe = onAccount, device = libraryTracks, deviceRecent = recentTracks, request = api,
  read = readPending, write = writePending, readSaved = readCache, writeSaved = writeCache,
  savePublic = saveTrack, saveLocal = saveLocalTrack, saveDevice = saveLocalProject, change = () => {}, onConflict = () => {} } = {}) {
  let account = '', known = false, checked = false, listed = false, epoch = 0, syncing = null;
  let cloud = new Map(), removed = new Set(), notice = '', conflictNotice = '';
  const flights = new Map(), timers = new Map();
  const connected = () => !!account;
  const alive = (id, version) => id === account && version === epoch;
  const pending = (owner, id) => read(owner).find((row) => row.id === id);
  const cached = (owner, id) => readSaved(owner).find((row) => row.id === id);
  const forget = (owner, id) => writeSaved(owner, readSaved(owner).filter((row) => row.id !== id));
  const localRemix = (id) => device().find((row) => row.id === id && row.private);
  const deviceBase = (row, owner, saved) => row.syncedOwner === owner ? row.syncedRevision :
    revisionOf(row) === revisionOf(saved) ? revisionOf(saved) : 0;
  function markDevice(owner, sent, revision) {
    if (!sent.deviceRevision) return;
    const row = localRemix(sent.id);
    if (!row) return;
    saveDevice({ ...row, syncedOwner: owner, syncedRevision: revision, reconciledRevision: sent.deviceRevision });
  }
  function cache(owner, id, project) {
    const rows = readSaved(owner), previous = rows.find((row) => row.id === id);
    if (revisionOf(previous) <= revisionOf(project)) {
      writeSaved(owner, [{ id, ...project }, ...rows.filter((row) => row.id !== id)]);
    }
  }

  function stage(owner, row) {
    const current = pending(owner, row.id);
    if (current && revisionOf(current) >= revisionOf(row)) return true;
    const rest = read(owner).filter((item) => item.id !== row.id);
    const existing = current || row.baseRevision || (owner === account && cloud.has(row.id)) || cached(owner, row.id);
    return (existing || rest.filter((item) => !item.baseRevision && !(owner === account && cloud.has(item.id))).length < 30) &&
      write(owner, [...rest, row]);
  }

  function acknowledge(owner, sent, item) {
    const rows = read(owner), revision = revisionOf(item);
    write(owner, rows.flatMap((row) => {
      if (row.id !== item.id) return [row];
      if (revisionOf(row) <= revision) return [];
      if ((row.baseRevision || 0) === (sent.baseRevision || 0)) return [{ ...row, baseRevision: revision }];
      return [row];
    }));
  }

  function copyConflict(owner, row, project) {
    const { id, title, artist, style, state } = row;
    const copy = {
      id: newLibraryId(), title: (title || 'Untitled').slice(0, 80 - copySuffix.length).trimEnd() + copySuffix,
      artist, style, state, bpm: state.bpm, created: new Date().toISOString(), revision: Date.now(), conflictCopy: true,
    };
    if (!write(owner, [...read(owner).filter((item) => item.id !== id), copy])) {
      return null;
    }
    markDevice(owner, row, row.baseRevision);
    const { created } = row;
    const item = { id, title, artist, style, created, ...cloud.get(id), bpm: project.state.bpm, revision: revisionOf(project), cloud: true };
    cloud.set(id, item);
    cache(owner, id, { ...project, item });
    conflictNotice = conflictMessage;
    onConflict(owner, id, copy, conflictMessage);
    return copy;
  }

  function tracks() {
    if (!account) return device();
    const rows = new Map(cloud);
    for (const row of device()) if (!removed.has(row.id)) {
      rows.set(row.id, { ...row, ...rows.get(row.id) });
    }
    for (const row of read(account)) if (!removed.has(row.id)) {
      const saved = rows.get(row.id);
      if (!saved?.cloud || revisionOf(row) > revisionOf(saved)) rows.set(row.id, { ...saved, ...row, pending: true });
    }
    return [...rows.values()].filter((row) => !removed.has(row.id))
      .sort((a, b) => String(b.created).localeCompare(String(a.created)));
  }

  function schedule(owner, id) {
    if (!owner || owner !== account) return;
    const key = `${owner}:${id}`;
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(() => { timers.delete(key); void flush(owner, id); }, 500));
  }

  function flush(owner, id, fallback) {
    const version = epoch, key = `${owner}:${id}`;
    if (!owner || !alive(owner, version) || removed.has(id)) return Promise.resolve({});
    if (flights.has(key)) return flights.get(key);
    const current = pending(owner, id) || fallback;
    if (!current) return Promise.resolve({ item: cloud.get(id) });
    const active = (async () => {
      try {
        const { title, artist, style, created, state, baseRevision = 0 } = current;
        const body = { action: 'upsert', id, title, artist, style, created, state, baseRevision, revision: revisionOf(current) };
        if (new TextEncoder().encode(JSON.stringify(body)).length > MAX_UPLOAD_BYTES) throw new Error('too_large');
        const { item } = await request(owner, body);
        if (item.id !== id || revisionOf(item) !== revisionOf(current)) throw new Error('invalid_ack');
        if (!alive(owner, version) || removed.has(id)) return {};
        const playable = sanitize(current.state);
        if (item.fps?.includes(songFingerprint(playable))) cache(owner, id, { state: playable, revision: item.revision, item });
        acknowledge(owner, current, item);
        markDevice(owner, current, current.deviceRevision === revisionOf(item) ? revisionOf(item) : current.baseRevision);
        if (revisionOf(item) >= revisionOf(cloud.get(id))) cloud.set(id, { ...item, cloud: true });
        if (pending(owner, id)) schedule(owner, id);
        return { item };
      } catch (err) {
        if (alive(owner, version) && err.message === 'revision_conflict') {
          try {
            const project = await request(owner, null, id);
            if (!alive(owner, version) || removed.has(id)) return {};
            const copy = copyConflict(owner, pending(owner, id) || current, project);
            if (!copy) {
              notice = 'A newer version exists. A separate copy could not be saved on this device; your edits are still pending.';
              return { error: 'revision_conflict' };
            }
            return { ...await flush(owner, copy.id), message: notice || conflictMessage };
          } catch (error) { err = error; }
        }
        if (alive(owner, version)) {
          if (err.message === 'track_deleted') { cloud.delete(id); removed.add(id); forget(owner, id); }
          else {
            const newer = pending(owner, id);
            notice = (current.conflictCopy ? conflictMessage + ' ' : '') +
              saveNotice(err.message, !!newer || device().some((row) => row.id === id));
            if (revisionOf(newer) > revisionOf(current)) schedule(owner, id);
          }
        }
        return { error: err.message };
      } finally { if (alive(owner, version)) change(); }
    })();
    flights.set(key, active);
    active.finally(() => { if (flights.get(key) === active) flights.delete(key); });
    return active;
  }

  function sync() {
    if (syncing) return syncing;
    const id = account, version = epoch;
    if (!id) return Promise.resolve(false);
    const previous = new Map(cloud);
    const pendingSync = (async () => {
      try {
        const list = await request(id);
        if (!alive(id, version)) return false;
        const latest = new Map(list.items.map((row) => [row.id, { ...row, cloud: true }]));
        for (const key of list.removed) removed.add(key);
        for (const [key, row] of cloud) {
          if (row !== previous.get(key) && revisionOf(row) > revisionOf(latest.get(key))) latest.set(key, row);
        }
        for (const key of removed) latest.delete(key);
        cloud = latest;
        listed = true;
        notice = '';
        change();
        const seen = new Set();
        for (const row of [...read(id), ...device()]) {
          if (!alive(id, version)) return false;
          if (seen.has(row.id) || removed.has(row.id)) continue;
          seen.add(row.id);
          let queued = pending(id, row.id);
          const saved = cloud.get(row.id);
          const deviceEdit = row.private && revisionOf(row) >
            (row.syncedOwner === id ? row.reconciledRevision : revisionOf(saved));
          if (!queued && saved && !deviceEdit) continue;
          if (!cloud.has(row.id) && cloud.size >= list.limit) {
            notice = (row.conflictCopy ? conflictMessage + ' ' : '') + saveNotice('library_full', true);
            continue;
          }
          if (!revisionOf(queued)) {
            queued = row.private ? { ...row, deviceRevision: revisionOf(row), baseRevision: deviceBase(row, id, saved) }
              : { ...row, revision: Date.now() };
            if (!stage(id, queued) && row.private) continue;
          }
          const { error } = await flush(id, row.id, queued);
          if (error && !['too_large', 'library_full', 'invalid_state', 'track_deleted'].includes(error)) break;
        }
        return true;
      } catch {
        if (alive(id, version)) notice = 'Cloud Library is unavailable. Songs on this device are still available.';
        return false;
      } finally { if (alive(id, version)) change(); }
    })();
    syncing = pendingSync;
    const done = () => { if (syncing === pendingSync) syncing = null; };
    pendingSync.then(done, done);
    return pendingSync;
  }

  function setAccount(info) {
    const first = !checked;
    checked = true;
    if (info?.unavailable) { if (first) change(); return; }
    known = true;
    const id = info?.account && !info.account.anon ? info.account.id : '';
    if (id === account) { if (first) change(); return; }
    account = id; epoch++; cloud = new Map(); removed = new Set(); notice = ''; conflictNotice = ''; syncing = null;
    listed = false;
    change();
    if (account) sync();
  }

  async function refresh() {
    setAccount(await get(true));
    return sync();
  }

  async function saveGenerated(track, trackId = newLibraryId(), onPrivate = () => {}, { privateOnly = false } = {}) {
    const expected = account;
    const unowned = pending('', trackId);
    const original = pending(expected, trackId) || unowned ||
      { ...track, id: trackId, revision: Date.now(), bpm: track.state.bpm, created: new Date().toISOString(), ...(privateOnly && { private: true }) };
    stage(expected, original);
    const info = await get(true);
    setAccount(info);
    const row = pending(expected, trackId) || original;
    if (expected && expected !== account) return { private: true, synced: false, kept: !!pending(expected, trackId) };
    if (!account) {
      if (row.private) {
        const kept = saveDevice(row);
        if (kept) { write('', read('').filter((item) => item.id !== trackId)); change(); }
        return { private: true, synced: false, kept };
      }
      const { title, artist, style, state } = row;
      const local = { title, artist, style, state };
      const saved = await (info.unavailable ? saveLocal(local) : savePublic(local));
      write('', read('').filter((item) => item.id !== trackId || revisionOf(item) > revisionOf(row)));
      return saved;
    }
    const owner = account;
    const kept = stage(owner, row);
    if (kept && (!expected || unowned)) write('', read('').filter((item) => item.id !== trackId || revisionOf(item) > revisionOf(row)));
    onPrivate(owner, revisionOf(row));
    const { item, error, message } = await flush(owner, trackId, row);
    return item ? { private: true, synced: true, item, owner, message } :
      { private: true, synced: false, kept, ...(error && { message: message || saveNotice(error, kept) }) };
  }

  async function load(id) {
    const owner = account, version = epoch;
    if (!owner) throw new Error('sign_in_required');
    if (removed.has(id)) throw new Error('track_missing');
    const queued = pending(owner, id);
    const onDevice = queued || cached(owner, id) || device().find((row) => row.id === id);
    const view = (row) => ({ state: row.state, updatedAt: revisionOf(row), owner });
    if (onDevice && globalThis.navigator?.onLine === false) return view(onDevice);
    try {
      const project = await request(owner, null, id);
      if (!alive(owner, version)) throw new Error('account_changed');
      cache(owner, id, { ...project, item: cloud.get(id) || cached(owner, id)?.item });
      return view(pending(owner, id) || project);
    } catch (err) {
      if (!alive(owner, version) || ['account_changed', 'sign_in_required'].includes(err.message) ||
          err.message === 'track_missing' && !pending(owner, id) || !onDevice) throw err;
      return view(pending(owner, id) || onDevice);
    }
  }

  function update(owner, id, state, after = 0) {
    const deviceRow = !owner && localRemix(id);
    if (deviceRow && account) owner = account;
    const queued = pending(owner, id);
    if (!owner && !queued && !deviceRow || owner && known && owner !== account || owner === account && removed.has(id)) return;
    if (!owner && deviceRow && !queued) {
      const revision = Math.max(Date.now(), after + 1, revisionOf(deviceRow) + 1);
      const kept = saveDevice({ ...deviceRow, state, revision });
      if (kept) change();
      return { revision, kept };
    }
    const saved = owner === account && cloud.get(id);
    const local = cached(owner, id);
    const row = queued || saved || local?.item || deviceRow || device().find((row) => row.id === id) ||
      { id, title: state.artist?.title, artist: state.artist?.name, style: state.artist?.style };
    const revision = Math.max(Date.now(), after + 1, revisionOf(saved) + 1, revisionOf(queued) + 1, revisionOf(local) + 1, revisionOf(deviceRow) + 1);
    const { title, artist, style, created } = row;
    const baseRevision = queued ? queued.baseRevision || 0 : deviceRow ? deviceBase(deviceRow, owner, saved) : after || revisionOf(local) || revisionOf(saved);
    const kept = stage(owner, { id, title, artist, style, created, state, bpm: state.bpm, revision, baseRevision,
      conflictCopy: queued?.conflictCopy, private: queued?.private, deviceRevision: queued?.deviceRevision || (deviceRow ? revisionOf(deviceRow) : undefined) });
    if (kept) schedule(owner, id);
    else if (owner) { notice = 'Could not save the Library edit on this device.'; change(); }
    return { revision, kept, owner };
  }

  async function remove(id) {
    const owner = account, version = epoch;
    if (!owner) return false;
    await request(owner, { action: 'delete', id });
    if (!alive(owner, version)) return false;
    cloud.delete(id); removed.add(id);
    forget(owner, id);
    write(owner, read(owner).filter((row) => row.id !== id));
    change();
    return true;
  }

  subscribe(setAccount);
  return { connected, owner: () => account, ready: () => checked && (!account || listed), refresh, tracks, recent: () => (account ? tracks() : deviceRecent()).slice(0, 8),
    saveGenerated, resumeDraft: (id, onPrivate) => {
      const row = pending('', id);
      if (account && row) return saveGenerated(row, id, onPrivate);
    }, load, update, remove, notice: () => notice || conflictNotice };
}
