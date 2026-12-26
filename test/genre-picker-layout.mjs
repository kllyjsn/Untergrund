import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { withChrome } from './chrome.mjs';

const css = [...(await readFile('index.html', 'utf8')).matchAll(/rel="stylesheet" href="(css\/[^"]+)"/g)].map(([, path]) => '/' + path);

for (const [width, height] of [[1440, 900], [390, 844]]) {
  for (const fresh of [false, true]) {
    const checked = await withChrome(async (run) => {
      const result = await run(`(async () => {
        const q = (selector) => document.querySelector(selector);
        const qa = (selector) => [...document.querySelectorAll(selector)];
        const rect = (el) => el.getBoundingClientRect();
        const tick = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        localStorage.clear();
        if (!${fresh}) localStorage.setItem('untergrund.made', '1');
        const fetchLive = window.fetch.bind(window);
        window.fetch = (url, opts) => {
          if (url === '/api/rooms') return Promise.resolve(Response.json({ enabled: true, rooms: [] }));
          return String(url).startsWith('/api/') ? Promise.resolve(Response.json({ enabled: false })) : fetchLive(url, opts);
        };
        await Promise.all(${JSON.stringify(css)}.map(href => new Promise((resolve, reject) => {
          document.head.append(Object.assign(document.createElement('link'), { href, rel: 'stylesheet', onload: resolve, onerror: reject }));
        })));
        document.body.innerHTML = '<div id="app"></div>';
        await import('/js/main.js');
        await document.fonts.ready;
        for (let i = 0; i < 100 && (${fresh} ? !q('.guide-alternative') : !q('.generate-home.has-live')); i++) {
          await new Promise(resolve => setTimeout(resolve, 25));
        }
        await tick();

        const disclosure = () => q('.guide-alternative');
        const summary = () => q('.genre-selected-summary');
        const generate = () => q('.generate-primary');
        const navTop = () => rect(q('.tabbar')).top || innerHeight;
        const fits = (el) => {
          const box = rect(el);
          return box.width > 0 && box.height > 0 && box.left >= 0 && box.right <= innerWidth;
        };
        const layout = () => {
          const cards = qa('.generate-style');
          const [first, second, third] = cards.map(rect);
          return document.documentElement.scrollWidth <= innerWidth && document.body.scrollWidth <= innerWidth
            && [q('.generate-families'), summary(), generate(), ...cards].every(fits)
            && first.top === second.top && first.right < second.left && third.top > first.bottom
            && Math.abs(first.width - second.width) <= 1
            && qa('.family-tab').every(b => rect(b).height >= (${width} === 390 ? 44 : 36));
        };
        const family = () => q('.family-tab.on').textContent;
        const selected = () => {
          const cards = qa('.generate-style[aria-pressed="true"]');
          if (cards.length !== 1 || !cards[0].matches('.on') || !cards[0].querySelector('.genre-state.selected')) return null;
          return cards[0].querySelector('b').textContent;
        };
        const metadata = () => [
          summary().querySelector('strong').textContent,
          summary().querySelector('.genre-tempo').textContent,
          ...[...summary().querySelector('.genre-selected-details').children].map(el => el.textContent),
          generate().querySelector('small').textContent,
        ];
        const initial = ${fresh}
          ? !disclosure().open && rect(disclosure()).top > rect(q('.first-session')).bottom
            && rect(disclosure()).bottom <= navTop() && !rect(summary()).height && !rect(generate()).height
          : !disclosure() && q('.generate-home').classList.contains('has-live') && rect(generate()).bottom <= navTop();
        if (${fresh}) disclosure().querySelector('summary').click();
        await tick();
        const opened = !${fresh} || disclosure().open;
        const initialLayout = layout();
        const overflowCue = ${width} !== 390 || q('.family-tabs.has-after') !== null;
        const initialChoice = [family(), selected(), metadata()];
        const initialIndex = q('.genre-index').value;
        const activate = (el) => { el.focus(); el.click(); };
        activate(qa('.family-tab').find(b => b.textContent === 'HOUSE'));
        const changedFamily = [family(), selected(), qa('.generate-style b').map(b => b.textContent)];
        const familyIndex = q('.genre-index').value;
        const familyFocus = q('.family-tab.on') === document.activeElement;
        activate(qa('.generate-style').find(card => card.querySelector('b').textContent === 'MINIMAL'));
        const genreFocus = q('.generate-style.on') === document.activeElement;
        const choice = [family(), selected(), metadata()];
        const styleIndex = q('.genre-index').value;
        const selectionLayout = layout();
        const selectionKeptOpen = !${fresh} || disclosure().open;

        const pickFromIndex = (id) => {
          const index = q('.genre-index');
          index.focus();
          index.value = id;
          index.dispatchEvent(new Event('change', { bubbles: true }));
        };
        const stepIndex = (offset) => {
          const index = q('.genre-index');
          index.selectedIndex += offset;
          index.dispatchEvent(new Event('change', { bubbles: true }));
          return [q('.genre-index').value, family(), selected(), q('.genre-index') === document.activeElement];
        };
        pickFromIndex('hardtechno');
        const consecutive = [stepIndex(1), stepIndex(1), stepIndex(-1)];
        pickFromIndex('rock');
        const fromIndex = [family(), selected(), q('.genre-index') === document.activeElement];
        pickFromIndex('');
        const unchanged = family() === 'ROCK & ROOTS' && selected() === 'ROCK' && !q('.now-playing');
        const indexLayout = layout() && (!${fresh} || disclosure().open);
        return { initial, opened, initialLayout, overflowCue, initialChoice, changedFamily, familyFocus,
          genreFocus, choice, selectionLayout, selectionKeptOpen, fromIndex, unchanged, indexLayout,
          initialIndex, familyIndex, styleIndex, consecutive };
      })()`);
      const label = `${width}x${height} ${fresh ? 'fresh' : 'returning'}`;
      for (const key of ['initial', 'opened', 'initialLayout', 'overflowCue', 'familyFocus', 'genreFocus',
        'selectionLayout', 'selectionKeptOpen', 'unchanged', 'indexLayout']) assert.equal(result[key], true, `${label}: ${key}`);
      assert.deepEqual(result.initialChoice, ['TECHNO', 'HYPNOTIC',
        ['HYPNOTIC', '130–134 BPM', 'TECHNO', 'deep · rolling', 'HYPNOTIC · 130–134 BPM · full song']], label);
      assert.deepEqual(result.changedFamily, ['HOUSE', 'DEEP HOUSE', ['DEEP HOUSE', 'MINIMAL', 'UK GARAGE', 'EUPHORIC']], label);
      assert.deepEqual(result.choice, ['HOUSE', 'MINIMAL',
        ['MINIMAL', '124–128 BPM', 'HOUSE', 'clicks · space', 'MINIMAL · 124–128 BPM · full song']], label);
      assert.deepEqual([result.initialIndex, result.familyIndex, result.styleIndex], ['hypnotic', 'deephouse', 'minimal'], label);
      assert.deepEqual(result.consecutive, [
        ['deephouse', 'HOUSE', 'DEEP HOUSE', true],
        ['minimal', 'HOUSE', 'MINIMAL', true],
        ['deephouse', 'HOUSE', 'DEEP HOUSE', true],
      ], label);
      assert.deepEqual(result.fromIndex, ['ROCK & ROOTS', 'ROCK', true], label);
      console.log('genre picker layout passed: ' + label);
      return true;
    }, { viewport: { width, height } });
    if (checked === null) {
      console.log('genre picker layout skipped: Chrome is not installed');
      process.exit(0);
    }
  }
}
