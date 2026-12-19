import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withChrome } from './chrome.mjs';

const styles = [...(await readFile('index.html', 'utf8')).matchAll(/rel="stylesheet" href="(css\/[^"]+)"/g)].map(([, path]) => '/' + path);

for (const mode of ['signed-out', 'signed-in', 'offline']) {
  const signedIn = mode === 'signed-in';
  const mobile = !signedIn;
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const checked = await withChrome(async (run) => {
    const result = await run(`(async () => {
      localStorage.clear();
      const fetchLive = window.fetch.bind(window);
      const uploads = [], publicSaves = [], draftRequests = [], events = [];
      const account = ${signedIn} ? { id: 'listener', providers: ['email'] } : null;
      let finishAccount;
      const delayedAccount = new Promise(resolve => { finishAccount = resolve; });
      let item;
      window.fetch = async (url, opts) => {
        if (url === '/api/account') {
          if (${mode === 'offline'}) throw new TypeError('Failed to fetch');
          if (${mode === 'signed-out'}) return delayedAccount;
          return Response.json({ enabled: true, account });
        }
        if (url === '/api/song-drafts') {
          if (opts?.method === 'POST') draftRequests.push(opts.body);
          return Response.json({ enabled: true });
        }
        if (url.startsWith('/api/account?library=')) {
          if (opts?.method === 'POST') {
            const body = JSON.parse(opts.body);
            uploads.push(body);
            const { state, ...meta } = body;
            item = { ...meta, bpm: state.bpm };
            return Response.json({ item });
          }
          return Response.json({ items: item ? [item] : [], removed: [], limit: 100 });
        }
        if (url === '/api/tracks' && opts?.method === 'POST') publicSaves.push(opts.body);
        if (url.startsWith('/api/')) return Response.json({ enabled: false });
        return fetchLive(url, opts);
      };
      const wait = async (fn) => {
        for (let i = 0; i < 300; i++) {
          const result = fn();
          if (result) return result;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error('Timed out: ' + fn + ' ' + document.querySelector('.first-session')?.textContent);
      };
      await Promise.all(${JSON.stringify(styles)}.map(href => new Promise((resolve, reject) => {
        const link = Object.assign(document.createElement('link'), { href, rel: 'stylesheet', onload: resolve, onerror: reject });
        document.head.append(link);
      })));
      document.body.innerHTML = '<div id="app"></div>';
      const { onTrack } = await import('/js/analytics.js');
      const { songFingerprint } = await import('/js/listen.js');
      const { defaultState } = await import('/js/state.js');
      onTrack((n, p) => { if (n.startsWith('guide_')) events.push([n, p]); });
      await import('/js/main.js');
      const prompt = 'Deep house for a sunrise drive at 123 bpm';
      if (${mode === 'signed-out'}) {
        const describe = document.querySelector('.describe .describe-input');
        describe.value = prompt;
        describe.dispatchEvent(new Event('input', { bubbles: true }));
        finishAccount(Response.json({ enabled: true, account }));
      }
      const guide = await wait(() => document.querySelector('.first-session'));
      const button = (label) => [...guide.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent) === label);
      const ask = () => guide.querySelector('.describe-pro-link:not([hidden])');
      const rect = el => el.getBoundingClientRect();
      const navTop = () => rect(document.querySelector('.tabbar')).top || innerHeight;
      const alternative = () => document.querySelector('.guide-alternative');
      const generate = () => alternative().querySelector('.generate-primary');
      const picker = () => alternative().querySelector('.generate-families');
      const freshLayout = rect(guide).bottom < rect(alternative()).top && rect(alternative()).bottom < navTop()
        && !rect(generate()).height && !rect(picker()).height;
      const summary = alternative().querySelector('summary');
      summary.focus();
      const space = new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true });
      const nativeSpace = summary.dispatchEvent(space);
      summary.click();
      await wait(() => alternative().open);
      const alternativesVisible = rect(picker()).height > 0 && rect(generate()).height > 0
        && rect(generate()).top > rect(picker()).bottom && rect(generate()).right < rect(alternative()).right;
      alternative().querySelector('.family-tab.on').click();
      const disclosurePreserved = alternative().open;
      alternative().querySelector('summary').click();
      await wait(() => !alternative().open);
      const field = guide.querySelector('input');
      const carriedPrompt = field.value;
      const urlHasPrompt = decodeURIComponent(location.href).includes(prompt);
      const initialPro = Boolean(document.querySelector('.describe-pro') || ask());
      field.value = prompt;
      field.form.requestSubmit();
      const names = ['Balanced', 'Quick lift', 'Spacious'];
      const before = { canPick: !button('Pick Quick lift').disabled, canSave: !button('Save to Library').disabled, pro: Boolean(ask()) };
      const audio = guide.querySelector('audio');
      const progress = guide.querySelector('.first-session-progress');
      const rows = [...guide.querySelector('.first-session-choices').children];
      const concise = rows.every((row, i) => row.querySelector('strong').textContent === names[i]
        && [...row.querySelectorAll('button')].map(b => b.textContent).join('/') === 'Play/Pick');
      const stacked = rows.every((row, i) => rect(row).width === rect(row.parentElement).width
        && (i === 0 || rect(row).top > rect(rows[i - 1]).top));
      const previews = [];
      let playbackLayout;
      for (const [i, name] of names.entries()) {
        button('Play ' + name).click();
        await wait(() => events.filter(([n]) => n === 'guide_preview').length === i + 1 && audio.currentTime > 0);
        if (i === 0) {
          const player = rect(audio), count = rect(progress);
          playbackLayout = progress.textContent === '1 of 3 played'
            && player.width > 0 && count.left >= player.right && count.top < player.bottom
            && count.right < rect(guide).right
            && player.top >= rect(rows.at(-1)).bottom && Math.max(player.bottom, count.bottom) < navTop();
        }
        const wav = await (await fetch(audio.src)).arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', wav));
        previews.push([...digest].join(','));
      }
      const savesBeforePick = uploads.length + (JSON.parse(localStorage.getItem('untergrund.crate.v1')) || []).length;
      button('Pick Quick lift').click();
      button('Save to Library').click();
      const link = await wait(ask);
      const family = { active: document.querySelector('.family-tab.on').textContent, stored: localStorage.getItem('untergrund.family') };
      const studio = JSON.parse(localStorage.getItem('untergrund.v1'));
      const device = JSON.parse(localStorage.getItem('untergrund.crate.v1')) || [];
      const saved = ${signedIn} ? uploads[0] : device[0];
      let destination;
      link.addEventListener('click', event => { event.preventDefault(); destination = event.currentTarget.getAttribute('href'); });
      link.click();
      const viewLibrary = button('View in Library');
      const receiptActions = viewLibrary.parentElement === button('Done').parentElement
        && viewLibrary.parentElement === link.parentElement && rect(guide).bottom < navTop()
        && rect(guide).top < rect(document.querySelector('.now-playing')).top;
      let openedLibrary = null;
      if (${mode === 'offline'}) {
        viewLibrary.click();
        const library = await wait(() => document.querySelector('.lib-ov'));
        openedLibrary = library.textContent.includes(saved.title) && !document.querySelector('.first-session')
          && library.contains(document.activeElement);
        [...library.querySelectorAll('button')].find(b => b.textContent === 'CLOSE').click();
      } else button('Done').click();
      const { firstSession } = await import('/js/first-session.js');
      const seenAgain = Boolean(firstSession({}));
      document.querySelector('.undo-btn').click();
      const undone = await wait(() => {
        const state = JSON.parse(localStorage.getItem('untergrund.v1'));
        return !state.libraryRef && state;
      });
      const undo = { patterns: JSON.stringify(undone.patterns) === JSON.stringify(defaultState().patterns),
        title: undone.artist?.title || '', genre: undone.artist?.style || '', family: document.querySelector('.family-tab.on').textContent };
      return { freshLayout, nativeSpace, alternativesVisible, disclosurePreserved, concise, stacked, playbackLayout, receiptActions, openedLibrary,
        initialPro, before, previews, savesBeforePick, count: uploads.length + device.length, devicePrivate: device[0]?.private || false,
        uploads: uploads.length, publicSaves, draftRequests, events, destination, promptHeld: sessionStorage.getItem('untergrund.pro-prompt') === prompt,
        sameSong: songFingerprint(saved.state) === songFingerprint(studio), owner: studio.libraryRef.owner || '',
        bpm: saved.state.bpm, genre: saved.state.artist.style, seenAgain, family, undo, carriedPrompt, urlHasPrompt };
    })()`);
    assert.equal(result.freshLayout, true, 'the whole guide and collapsed alternative fit above the fold');
    assert.equal(result.nativeSpace, true, 'the playback shortcut does not cancel Space on the disclosure');
    assert.equal(result.alternativesVisible, true, 'the genre picker and Generate are available on demand');
    assert.equal(result.disclosurePreserved, true, 'changing genre does not close the alternative');
    assert.equal(result.concise, true, 'comparison buttons do not repeat arrangement titles');
    assert.equal(result.stacked, mobile, 'mobile uses full-width comparison rows');
    assert.equal(result.playbackLayout, true, 'shared playback and progress sit together below the choices and above the nav');
    assert.equal(result.receiptActions, true, 'all receipt actions are grouped and View in Library fits above the nav');
    assert.equal(result.openedLibrary, mode === 'offline' ? true : null, 'View in Library opens and focuses the saved song list and dismisses the receipt');
    assert.equal(result.initialPro, false);
    assert.deepEqual(result.before, { canPick: false, canSave: false, pro: false });
    assert.equal(new Set(result.previews).size, 3, 'all three playable previews have different audio');
    assert.equal(result.savesBeforePick, 0);
    assert.equal(result.count, 1);
    assert.equal(result.uploads, Number(signedIn));
    assert.equal(result.devicePrivate, !signedIn);
    assert.deepEqual(result.publicSaves, []);
    assert.deepEqual(result.draftRequests, []);
    assert.deepEqual(result.events, ['guide_shown', 'guide_prompt', 'guide_arrangements', 'guide_preview', 'guide_preview', 'guide_preview',
      'guide_compared', 'guide_pick', 'guide_saved', 'guide_pro_offer', 'guide_pro_click', 'guide_done'].map(n => [n, {}]));
    assert.equal(result.destination, '/pricing');
    assert.equal(result.promptHeld, true);
    assert.equal(result.sameSong, true);
    assert.equal(result.owner, signedIn ? 'listener' : '');
    assert.equal(result.bpm, 123);
    assert.equal(result.genre, 'deephouse');
    assert.equal(result.seenAgain, false);
    assert.equal(result.carriedPrompt, mode === 'signed-out' ? 'Deep house for a sunrise drive at 123 bpm' : '');
    assert.equal(result.urlHasPrompt, false);
    assert.deepEqual(result.family, { active: 'HOUSE', stored: 'HOUSE' }, 'reload will use the guided song’s genre family');
    assert.deepEqual(result.undo, { patterns: true, title: '', genre: '', family: 'TECHNO' });
    return true;
  }, { viewport });
  if (checked) console.log(`Guided first session passed: three playable free previews, one private ${signedIn ? 'cloud' : 'device'} save, then Studio Pro (${mode})`);
}

for (const fromCloud of [false, true]) {
  const checked = await withChrome(async (run) => {
    const result = await run(`(async () => {
      const fetchLive = window.fetch.bind(window);
      const row = { id: 'previous-song', title: 'Previously saved', style: 'deephouse', bpm: 121, revision: 1 };
      let finishAccount, finishLibrary, listing = false;
      const account = new Promise(resolve => { finishAccount = resolve; });
      const library = new Promise(resolve => { finishLibrary = resolve; });
      window.fetch = (url, opts) => {
        if (url === '/api/account') return account;
        if (url.startsWith('/api/account?library=')) { listing = true; return library; }
        if (url.startsWith('/api/')) return Promise.resolve(Response.json({ enabled: false }));
        return fetchLive(url, opts);
      };
      const wait = async (fn) => {
        for (let i = 0; i < 100; i++) {
          if (fn()) return;
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        throw new Error('Timed out: ' + fn);
      };
      if (!${fromCloud}) localStorage.setItem('untergrund.crate.v1', JSON.stringify([{ ...row, private: true }]));
      document.body.innerHTML = '<div id="app"></div>';
      await import('/js/main.js');
      const guide = () => Boolean(document.querySelector('.first-session'));
      const beforeAccount = guide();
      finishAccount(Response.json({ enabled: true, account: ${fromCloud} ? { id: 'listener' } : null }));
      if (${fromCloud}) await wait(() => listing);
      const beforeLibrary = guide();
      finishLibrary(Response.json({ items: [row], removed: [], limit: 100 }));
      await wait(() => document.querySelector('.recent b')?.textContent === row.title);
      return { beforeAccount, beforeLibrary, after: guide(), describe: Boolean(document.querySelector('.describe-row')),
        generate: Boolean(document.querySelector('.generate-home > .generate-actions .generate-primary')),
        alternative: Boolean(document.querySelector('.guide-alternative')),
        markedSeen: Boolean(localStorage.getItem('untergrund.first-session')) };
    })()`);
    assert.deepEqual(result, { beforeAccount: false, beforeLibrary: false, after: false, describe: true, generate: true, alternative: false, markedSeen: false });
    return true;
  });
  if (checked) console.log(`Guided first session skipped for a returning creator with a ${fromCloud ? 'cloud' : 'local'} song`);
}
