import assert from 'node:assert/strict';
import { defaultState, freshSong, generate, songChain, sanitize, STYLES } from '../js/state.js';
import { KIT_BACKBEAT } from '../js/params.js';
import { patternAt } from '../js/scope.js';
import { encodeSong, decodeSong, readShareParams, songLink, remixState, creditLine, embedCode, normalizeSong, newShareRef, SHARE_REF } from '../js/share-code.js';
import { peakWindow } from '../js/video.js';
import { flagshipTrackHref } from '../js/flagship.js';
import { handleCrate, handleRemix, memoryStore } from '../api/_lib/crate.js';
import { artworkKey, artworkSeed } from '../js/artwork.js';
import { withChrome } from './chrome.mjs';

const publicState = defaultState();
publicState.fresh = 0;
const release = { id: 'published-source', title: 'Night Index', artist: 'Signal Study', style: 'acid', state: publicState };
const verified = await withChrome(async (run) => {
  for (const [i, evalInPage] of run.entries()) {
    const signedIn = i === 1;
    const result = await evalInPage(`(async () => {
      localStorage.clear();
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (url) => { copied = url; } } });
      const source = ${JSON.stringify(release)};
      const account = ${signedIn} ? { id: 'test-listener', anon: false, providers: ['email'] } : null;
      let copied, upload, publishedWrites = 0;
      const events = [];
      const waitFor = async (find) => {
        for (let i = 0; i < 200; i++) {
          const result = find();
          if (result) return result;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error('Timed out: ' + find);
      };
      const realFetch = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        const path = new URL(url, location.href);
        if (path.pathname === '/api/account') {
          if (path.searchParams.has('track')) return Response.json({ track: source });
          if (!path.searchParams.has('library')) return Response.json({ enabled: true, account });
          if (options?.method === 'POST') {
            upload = JSON.parse(options.body);
            const { id, title, artist, style, created, revision, state } = upload;
            return Response.json({ item: { id, title, artist, style, created, revision, bpm: state.bpm } });
          }
          return Response.json({ items: [], removed: [], limit: 100 });
        }
        if (path.pathname === '/api/tracks' && options?.method === 'POST' && !path.search) publishedWrites++;
        if (path.pathname.startsWith('/api/')) return Response.json({ enabled: false });
        return realFetch(url, options);
      };
      history.replaceState(null, '', '/t/' + source.id);
      document.body.innerHTML = '<main id="page"></main><script id="page-data" type="application/json"></script>';
      document.querySelector('#page-data').textContent = JSON.stringify({ kind: 'track', site: location.origin, track: source });
      const { onTrack } = await import('/js/analytics.js');
      onTrack((name, props) => { if (['share_link_copied', 'remix'].includes(name)) events.push([name, props]); });
      await import('/js/page.js');
      document.querySelector('.pp-share').click();
      const href = document.querySelector('.pp-remix').getAttribute('href');
      const releaseCopy = copied;
      const { shareLinks } = await import('/js/share.js');
      const scoreLink = await shareLinks({ trackId: source.id, style: 'symphony' });
      const embed = new DOMParser().parseFromString(await (await fetch('/embed.html')).text(), 'text/html');
      document.body.replaceChildren(embed.querySelector('.player'));
      history.replaceState(null, '', scoreLink.embed);
      await import('/js/embed.js');
      await waitFor(() => !document.querySelector('#link').disabled);
      document.querySelector('#link').click();
      const embedCopy = copied;
      document.body.innerHTML = '<div id="app"></div>';
      history.replaceState(null, '', href);
      await import('/js/main.js');
      const { libraryTracks, listCrate } = await import('/js/crate.js');
      const copy = await waitFor(() => account ? upload : libraryTracks().find(t => t.private));
      await waitFor(() => events.some(([name]) => name === 'remix'));
      const editor = window.__untergrund.state;
      const bpm = editor.bpm + 1;
      document.querySelector('[aria-label="BPM"]').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
      await waitFor(() => (account ? upload : libraryTracks().find(t => t.id === copy.id))?.state.bpm === bpm);
      return { studio: document.body.classList.contains('studio-open'), path: location.pathname, search: location.search,
        id: copy.id, title: copy.title, attribution: copy.state.remixOf, loaded: editor.artist.title, fresh: editor.fresh, publishedWrites,
        copied: new URL(releaseCopy).pathname, embedCopy: new URL(embedCopy).pathname, scoreLink: new URL(scoreLink.link).pathname, events,
        edited: editor.bpm === bpm && source.state.bpm !== bpm,
        visibleInCrate: (await listCrate()).tracks.some(t => t.id === copy.id) };
    })()`);
    assert.match(result.id, /^local-/);
    assert.deepEqual({ ...result, id: '' }, { id: '', studio: true, path: '/', search: '',
      title: 'Night Index (Remix)', attribution: { id: release.id, title: release.title, artist: release.artist },
      loaded: 'Night Index (Remix)', fresh: 0, publishedWrites: 0, copied: '/t/published-source', embedCopy: '/t/published-source',
      scoreLink: '/t/published-source', edited: true,
      events: [['share_link_copied', { what: 'public_track' }], ['share_link_copied', { what: 'public_track' }], ['remix', { kind: 'published' }]], visibleInCrate: false });
  }
  return true;
}, { pages: 2 });
console.log(verified ? 'public sharing and remix passed: canonical links, credited Studio copy, guest Library and signed-in sync'
  : 'public sharing and remix browser test skipped, Chrome not installed');

const playerShare = await withChrome((run) => run(`(async () => {
  const release = ${JSON.stringify(release)};
  release.state.chainOn = false;
  release.state.current = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = (url, options) => {
    const path = new URL(url, location.href);
    if (path.pathname === '/api/account' && path.searchParams.has('track')) return Promise.resolve(Response.json({ track: release }));
    if (path.pathname.startsWith('/api/')) return Promise.resolve(Response.json({ enabled: false }, { status: 503 }));
    return realFetch(url, options);
  };
  history.replaceState(null, '', '/?track=' + release.id);
  document.body.innerHTML = '<div id="app"></div>';
  await import('/js/main.js');
  const waitFor = async (find) => {
    for (let i = 0; i < 200; i++) {
      const result = find();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    throw new Error('Timed out: ' + find);
  };
  const share = async () => {
    document.querySelector('.np-share').click();
    const link = await waitFor(() => {
      const value = document.querySelector('.share-link')?.value;
      return value?.startsWith(location.origin) && new URL(value);
    });
    document.querySelector('[aria-label="SHARE"] .pub-head button').click();
    return link;
  };
  await waitFor(() => window.__untergrund.state.artist?.title === release.title);
  const canonical = (await share()).pathname;
  document.querySelector('.studio-toggle').click();
  document.querySelector('[aria-label="Pattern B"]').click();
  document.querySelector('.tab-create').click();
  const actual = await share();
  const { decodeSong } = await import('/js/share-code.js');
  const copy = await decodeSong(actual.searchParams.get('s'));
  return { canonical, fallback: actual.pathname, current: copy?.state.current, chainOn: copy?.state.chainOn };
})()`));
if (playerShare) {
  assert.deepEqual(playerShare, { canonical: '/t/published-source', fallback: '/', current: 1, chainOn: false });
  console.log('player share passed: canonical for the published loop, snapshot for the selected loop');
}

// One sleeve survives a code link, release metadata and playhead changes.
// Include legacy seed-less snapshots and property-order changes from sanitization.
for (const legacy of [false, true]) {
  const state = freshSong('hypnotic', 431403);
  state.fresh = 0;
  state.artist = { name: 'Signal Study', title: 'Night Index', style: 'hypnotic', seed: 431403 };
  if (legacy) delete state.artist.seed;
  const before = structuredClone(state), key = artworkKey(state);
  const song = { state, title: 'Night Index', artist: 'Signal Study', style: 'hypnotic' };
  const decoded = await decodeSong(await encodeSong(song));
  assert.equal(artworkSeed(decoded.state), artworkSeed(state), 'link and release retain the same sleeve seed');
  assert.equal(artworkKey(decoded.state), key, 'sanitized notes retain sleeve identity');
  const moved = structuredClone(state);
  moved.current = (moved.current + 1) % moved.patterns.length;
  moved.artist = { ...moved.artist, title: 'Renamed', name: 'Another name' };
  assert.equal(artworkKey(moved), key, 'playhead and display metadata do not recolor the sleeve');
  assert.deepEqual(state, before, 'artwork identity never mutates a saved song');
}

// Round trip: every style survives encode → URL → decode and equals its sanitized self.
for (const style of Object.keys(STYLES)) {
  const state = defaultState();
  state.patterns = state.patterns.map((_, i) => generate(style, 1000 + i));
  Object.assign(state, { chainOn: true, chain: songChain(style, 7) });
  const song = { state, title: `Null Signal ${style}`, artist: 'Nova', style };
  const code = await encodeSong(song);
  assert.match(code, /^z[A-Za-z0-9_-]+$/, 'url safe');
  assert(code.length < 4000, `${style} link is short (${code.length})`);
  const { code: parsed } = readShareParams(new URL(songLink('https://www.untergrund.sh', { code })));
  const back = await decodeSong(parsed);
  assert.equal(back.title, song.title);
  assert.equal(back.artist, 'Nova');
  assert.equal(back.style, style);
  assert.deepEqual(back.state, sanitize(state), `${style} state round-trips`);
  assert.deepEqual(sanitize(back.state), back.state, 'decoded state is already sanitized');
}

{
  const state = freshSong('drill', 211);
  const fill = state.chain.indexOf('CDG') + 1;
  assert(fill > 0);
  const back = await decodeSong(await encodeSong({ state }));
  assert.equal(back.state.master.kit, KIT_BACKBEAT, 'a shared Drill song keeps its recorded snare');
  const bass = patternAt(back.state.patterns[3], fill).steps.acid;
  assert.equal(bass[14].v, 0.71, 'a shared Drill song keeps the softer first pickup hit');
  assert.equal(bass[15].v, undefined, 'the second hit keeps its original velocity');
}

// Hash links and short ids parse too; junk never throws.
assert.deepEqual(readShareParams(new URL('https://x.sh/#s=zAbc')), { code: 'zAbc' });
assert.deepEqual(readShareParams(new URL('https://x.sh/?t=abc-123<script>')), { id: 'abc-123script' });
assert.equal(songLink('https://x.sh', { id: 'abc-123' }), 'https://x.sh/t/abc-123', 'stored tracks share their release page');
assert.equal(songLink('https://x.sh', { id: 'abc-123', release: false }), 'https://x.sh/?t=abc-123', 'classical pieces open in the app');
for (const [style, info] of Object.entries(STYLES)) {
  assert.equal(flagshipTrackHref({ id: 'abc-123', style }), info.family === 'CLASSICAL' ? '/?t=abc-123' : '/t/abc-123', style);
}
assert.equal(songLink('https://x.sh', { id: 'abc-123' }, '/embed.html'), 'https://x.sh/embed.html?t=abc-123');
assert.equal(readShareParams(new URL('https://x.sh/?jukebox')), null);
// Share refs: one per shared link, read back on arrival; anything malformed is dropped.
assert.match(newShareRef(), SHARE_REF);
assert.equal(songLink('https://x.sh', { id: 'abc-123' }, '/', 'k3j9x0aa'), 'https://x.sh/t/abc-123?r=k3j9x0aa');
assert.equal(songLink('https://x.sh', { id: 'abc-123', release: false }, '/', 'k3j9x0aa'), 'https://x.sh/?t=abc-123&r=k3j9x0aa');
assert.equal(songLink('https://x.sh', { code: 'zAbc' }, '/', 'k3j9x0aa'), 'https://x.sh/?s=zAbc&r=k3j9x0aa');
assert.equal(songLink('https://x.sh', { id: 'abc-123' }, '/', '<bad>'), 'https://x.sh/t/abc-123');
assert.deepEqual(readShareParams(new URL('https://x.sh/?t=abc-123&r=k3j9x0aa')), { id: 'abc-123', ref: 'k3j9x0aa' });
assert.deepEqual(readShareParams(new URL('https://x.sh/?s=zAbc&r=k3j9x0aa')), { code: 'zAbc', ref: 'k3j9x0aa' });
assert.deepEqual(readShareParams(new URL('https://x.sh/?t=abc-123&r=NOPE!')), { id: 'abc-123' });
for (const junk of ['', 'z', 'z!!!', 'zAAAA', 'j' + btoa('{"s":1}'), 'x' + 'A'.repeat(10), 'z' + 'A'.repeat(70_000)]) assert.equal(await decodeSong(junk), null);

// Hostile payload is clamped by the existing sanitizer.
const evil = defaultState();
evil.bpm = 9999; evil.params.kick.level = 99;
const evilCode = 'j' + Buffer.from(JSON.stringify({ v: 1, t: 'A\u0007'.repeat(100), a: '<b>x</b>', y: 'nope', s: evil })).toString('base64url');
const clamped = await decodeSong(evilCode);
assert.equal(clamped.state.bpm, 240);
assert.equal(clamped.state.params.kick.level, 1.2);
assert.equal(clamped.title.length, 80);
assert(!clamped.title.includes('\u0007'));
assert.equal(clamped.style, 'hypnotic');

// Remix attribution: forked into the remixer's name, credit kept through sanitize and a re-share.
const original = { state: defaultState(), title: 'Velvet Tunnel', artist: 'Nova', style: 'deep', trackId: 'abc123' };
const remix = remixState(original, { name: 'Jason' });
assert.deepEqual(remix.remixOf, { id: 'abc123', title: 'Velvet Tunnel', artist: 'Nova' });
assert.equal(remix.artist.name, 'Jason');
assert.equal(remix.artist.title, 'Velvet Tunnel (Remix)');
assert.deepEqual(sanitize(remix).remixOf, remix.remixOf);
assert.equal(creditLine(remix.remixOf), 'Remix of Velvet Tunnel by Nova');
const reshared = await decodeSong(await encodeSong({ state: remix, title: remix.artist.title, artist: 'Jason', style: 'deep' }));
assert.equal(creditLine(reshared.remixOf), 'Remix of Velvet Tunnel by Nova');
assert.equal(sanitize({ ...defaultState(), remixOf: { title: '' } }).remixOf, undefined);
const songCredit = await decodeSong(await encodeSong({ state: defaultState(), title: 'Velvet Tunnel', artist: 'Nova', remixOf: { title: 'Low Choir', artist: 'Night Listener' } }));
assert.equal(creditLine(songCredit.remixOf), 'Remix of Low Choir by Night Listener');
assert.equal(normalizeSong({ state: { patterns: 'x' } }), null);
assert.match(embedCode('https://www.untergrund.sh/embed.html?t=abc', 'A "quoted" song'), /title="A &quot;quoted&quot; song on UNTERGRUND"/);

// Peak window: the clip starts at the fullest stretch of the chain, entered from its fill.
const peakState = { ...defaultState(), chainOn: true, chain: 'AABDCCCCHH' };
peakState.patterns = peakState.patterns.map((p, i) => ({ ...p, steps: Object.fromEntries(Object.entries(p.steps).map(([k, v]) => [k, k === 'acid' ? v : v.map(() => (i === 2 || i === 6 ? 1 : 0))])) }));
assert.equal(peakWindow(peakState, 4), 3, 'starts on the D fill right before the C drop');
assert.equal(peakWindow({ ...peakState, chain: 'AABBCCCCHH' }, 4), 4);
assert.equal(peakWindow({ ...peakState, chainOn: false }, 8), 0);

// Remix counts with the backend on; 503 when storage is off.
const store = memoryStore();
assert.equal((await handleRemix('POST', 'x', null)).status, 503);
const created = await handleCrate('POST', { title: 'Velvet Tunnel', artist: 'Nova', style: 'deep', state: remix }, store);
const id = created.json.track.id;
assert.equal(created.json.track.remixOf.title, 'Velvet Tunnel');
assert.equal((await handleRemix('GET', id, store)).status, 405);
assert.equal((await handleRemix('POST', 'missing', store)).status, 404);
assert.equal((await handleRemix('POST', id, store, 'a')).json.remixes, 1);
assert.equal((await handleRemix('POST', id, store, 'b')).json.remixes, 2);
assert.equal((await handleCrate('GET', null, store, id)).json.track.remixes, 2);
console.log('share links and remix attribution passed');

// Layout & flow verification at 1440x900 desktop and 390x844 mobile:
// 1. Release page hierarchy (no orphan COPY LINK wrap; Remix above fold on 390px)
// 2. Studio remix attribution banner (track title + "Remix of <track> by <artist>" + Share button)
// 3. Embed controls (comfortable touch/read size + clear COPY EMBED label & tooltip)
for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  const layout = await withChrome(async ([releasePage, studioPage, embedPage]) => {
    const loadCss = (hrefs) => `await Promise.all(${JSON.stringify(hrefs)}.map((href) => new Promise((res, rej) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; l.onload = res; l.onerror = rej; document.head.append(l); })));`;
    const releaseMetrics = await releasePage(`(async () => {
      document.body.className = 'pp';
      ${loadCss(['/css/style.css', '/css/pages.css'])}
      const source = ${JSON.stringify(release)};
      history.replaceState(null, '', '/t/' + source.id);
      document.body.innerHTML = '<header class="pp-top"><a class="pp-brand" href="/"><span class="logo"><b></b></span><span>UNTERGRUND</span></a><a class="pp-make" href="/">Make a track</a></header><main id="page" class="pp-main"></main><script id="page-data" type="application/json"></script>';
      document.querySelector('#page-data').textContent = JSON.stringify({ kind: 'track', site: location.origin, track: source, cat: 'UG-TEST01' });
      await import('/js/page.js');
      document.body.offsetHeight;
      const remix = document.querySelector('.pp-remix-hero').getBoundingClientRect();
      const share = document.querySelector('.pp-share').getBoundingClientRect();
      const play = document.querySelector('.pp-play').getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        sameRow: Math.abs(remix.top - share.top) < 4,
        remixTop: Math.round(remix.top),
        remixBottom: Math.round(remix.bottom),
        shareLeft: Math.round(share.left),
        remixRight: Math.round(remix.right),
        playHeight: Math.round(play.height),
      };
    })()`);

    const studioMetrics = await studioPage(`(async () => {
      localStorage.clear();
      ${loadCss(['/css/style.css'])}
      const source = ${JSON.stringify(release)};
      const realFetch = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        const path = new URL(url, location.href);
        if (path.pathname === '/api/account' && path.searchParams.has('track')) return Response.json({ track: source });
        if (path.pathname.startsWith('/api/')) return Response.json({ enabled: false });
        return realFetch(url, options);
      };
      history.replaceState(null, '', '/?t=' + source.id + '&remix=1');
      document.body.innerHTML = '<div id="app"></div>';
      await import('/js/main.js');
      const waitFor = async (find) => {
        for (let i = 0; i < 200; i++) {
          const v = find();
          if (v) return v;
          await new Promise((r) => setTimeout(r, 25));
        }
        throw new Error('Timed out waiting for Studio remix banner');
      };
      const banner = await waitFor(() => document.querySelector('.studio-remix-banner'));
      document.body.offsetHeight;
      const rect = banner.getBoundingClientRect();
      const title = banner.querySelector('.studio-remix-title')?.textContent;
      const credit = banner.querySelector('.studio-remix-credit')?.textContent;
      const href = banner.querySelector('.studio-remix-link')?.getAttribute('href');
      banner.querySelector('.studio-remix-share').click();
      const shareDialog = await waitFor(() => document.querySelector('[aria-label="SHARE"]'));
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        visible: rect.height > 0 && rect.width > 0 && rect.top >= 0 && rect.bottom <= window.innerHeight,
        title, credit, href, shareOpened: !!shareDialog,
      };
    })()`);

    const embedMetrics = await embedPage(`(async () => {
      let copied = '';
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { copied = text; } } });
      const source = ${JSON.stringify(release)};
      const realFetch = window.fetch.bind(window);
      window.fetch = async (url, options) => {
        const path = new URL(url, location.href);
        if (path.pathname === '/api/account' && path.searchParams.has('track')) return Response.json({ track: source });
        if (path.pathname.startsWith('/api/')) return Response.json({ enabled: false });
        return realFetch(url, options);
      };
      const doc = new DOMParser().parseFromString(await (await fetch('/embed.html')).text(), 'text/html');
      document.head.replaceChildren(...doc.head.querySelectorAll('style'));
      document.body.replaceChildren(doc.querySelector('.player'));
      history.replaceState(null, '', '/embed.html?t=' + source.id);
      await import('/js/embed.js');
      for (let i = 0; i < 200 && document.querySelector('#link').disabled; i++) await new Promise((r) => setTimeout(r, 25));
      document.body.offsetHeight;
      const linkBtn = document.querySelector('#link');
      const copyBtn = document.querySelector('#copy');
      const linkRect = linkBtn.getBoundingClientRect();
      const copyRect = copyBtn.getBoundingClientRect();
      const linkFont = parseFloat(getComputedStyle(linkBtn).fontSize);
      const copyFont = parseFloat(getComputedStyle(copyBtn).fontSize);
      const initialCopyLabel = copyBtn.textContent;
      copyBtn.click();
      await new Promise((r) => setTimeout(r, 20));
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        initialCopyLabel,
        copyLabel: copyBtn.textContent,
        copyTitle: copyBtn.getAttribute('title'),
        linkHeight: Math.round(linkRect.height),
        copyHeight: Math.round(copyRect.height),
        linkFont, copyFont,
        copiedIframe: copied.startsWith('<iframe '),
      };
    })()`);

    return { releaseMetrics, studioMetrics, embedMetrics };
  }, { pages: 3, viewport });
  if (layout) {
    const minEmbedHeight = viewport.width <= 400 ? 40 : 36;
    assert.equal(layout.releaseMetrics.overflow, false, `release page no horizontal overflow at ${viewport.width}px`);
    assert.equal(layout.releaseMetrics.sameRow, true, `Remix and Copy Link sit on the same row at ${viewport.width}px`);
    assert.ok(layout.releaseMetrics.remixBottom <= viewport.height, `Remix CTA is above the fold at ${viewport.width}x${viewport.height} (bottom=${layout.releaseMetrics.remixBottom})`);
    assert.equal(layout.studioMetrics.overflow, false, `Studio remix landing no overflow at ${viewport.width}px`);
    assert.equal(layout.studioMetrics.visible, true, `Studio remix attribution banner visible above fold at ${viewport.width}px`);
    assert.equal(layout.studioMetrics.title, 'Night Index (Remix)');
    assert.equal(layout.studioMetrics.credit, 'Remix of Night Index by Signal Study');
    assert.equal(layout.studioMetrics.href, '/t/published-source');
    assert.equal(layout.studioMetrics.shareOpened, true, `Studio remix banner SHARE button opens share sheet at ${viewport.width}px`);
    assert.equal(layout.embedMetrics.overflow, false, `embed player no overflow at ${viewport.width}px`);
    assert.equal(layout.embedMetrics.initialCopyLabel, 'COPY EMBED', `embed button says COPY EMBED at ${viewport.width}px`);
    assert.equal(layout.embedMetrics.copyLabel, 'COPIED', `embed COPY EMBED feedback after click at ${viewport.width}px`);
    assert.match(layout.embedMetrics.copyTitle, /iframe.*embed/i, `embed button tooltip explains iframe embed code`);
    assert.ok(layout.embedMetrics.linkHeight >= minEmbedHeight, `embed COPY LINK height >= ${minEmbedHeight}px (got ${layout.embedMetrics.linkHeight})`);
    assert.ok(layout.embedMetrics.copyHeight >= minEmbedHeight, `embed COPY EMBED height >= ${minEmbedHeight}px (got ${layout.embedMetrics.copyHeight})`);
    assert.ok(layout.embedMetrics.linkFont >= 11, `embed COPY LINK font >= 11px (got ${layout.embedMetrics.linkFont})`);
    assert.ok(layout.embedMetrics.copyFont >= 11, `embed COPY EMBED font >= 11px (got ${layout.embedMetrics.copyFont})`);
    assert.equal(layout.embedMetrics.copiedIframe, true, `embed COPY EMBED copies iframe HTML`);
    console.log(`layout & flow verified at ${viewport.width}x${viewport.height}: release remix bottom=${layout.releaseMetrics.remixBottom}px, studio banner visible, embed buttons=${layout.embedMetrics.copyHeight}px/${layout.embedMetrics.copyFont}px`);
  }
}
