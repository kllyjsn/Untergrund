import { track } from './analytics.js';
import { guidedProLink } from './describe-ui.js';
import { PRO_DRAFT_PROMPT_LIMIT } from './pro-plan.js';
import { bufferToWav, renderBars } from './render.js';
import { localSpec, songState } from './song-spec.js';
import { STYLES } from './state.js';
import { h } from './ui.js';

const SEEN = 'untergrund.first-session';
const variants = [
  { name: 'Balanced', note: 'The original pacing', shape: (s) => s },
  { name: 'Quick lift', note: 'A shorter lead-in and a stronger peak', shape: (s) => ({
    ...s, bars: ['intro', 'build'].includes(s.role) ? Math.min(s.bars, 4) : s.bars,
    energy: Math.min(1, s.energy + 0.16),
  }) },
  { name: 'Spacious', note: 'Less intensity and more room between peaks', shape: (s) => ({
    ...s, bars: s.role === 'drop' ? Math.max(2, s.bars - 4) : s.bars,
    energy: Math.max(0, s.energy - 0.18),
  }) },
];

export function firstSession({ style, quiet, save, done, close, viewLibrary, initialPrompt = '' }) {
  try {
    if (localStorage.getItem(SEEN)) return null;
    localStorage.setItem(SEEN, '1');
  } catch { return null; }
  const panel = h('section', { class: 'first-session', 'aria-label': 'Guided first session' });
  const audio = h('audio', { controls: '', hidden: '', 'aria-label': 'Arrangement preview' });
  const progress = h('span', { class: 'first-session-progress', role: 'status' }, `0 of ${variants.length} played`);
  const status = h('p', { class: 'first-session-status', role: 'status' });
  const heard = new Set();
  let prompt = '', playing = -1, picked = -1, busy = false, closed = false, saved = false, version = 0, url;
  let options, previews, picks, saveButton;
  const button = (label, onclick, extra = {}) => h('button', { class: 'btn ghost', type: 'button', onclick, ...extra }, label);
  const title = (label) => h('h2', { tabindex: '-1' }, label);
  const skip = () => button('Skip guide', () => finish('guide_skip'));
  const update = () => {
    previews.forEach((b, i) => { b.disabled = busy; b.setAttribute('aria-pressed', String(i === playing)); });
    picks.forEach((b, i) => { b.disabled = heard.size < options.length || busy; b.setAttribute('aria-pressed', String(i === picked)); });
    saveButton.disabled = picked < 0 || busy;
  };
  function disposePreview() {
    version++;
    playing = -1;
    audio.pause();
    audio.hidden = true;
    audio.removeAttribute('src');
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    if (options) update();
  }
  function finish(event) {
    if (busy) return;
    track(event);
    closed = true;
    disposePreview();
    close();
  }
  audio.addEventListener('playing', () => {
    if (playing < 0 || heard.has(playing)) return;
    heard.add(playing);
    track('guide_preview');
    progress.textContent = `${heard.size} of ${options.length} played`;
    if (heard.size === options.length) {
      track('guide_compared');
      status.textContent = 'Pick the arrangement you want to keep.';
    } else status.textContent = '';
    update();
  });
  async function preview(i) {
    disposePreview();
    quiet();
    const mine = version;
    playing = i;
    status.textContent = `Preparing ${options[i].name}…`;
    update();
    try {
      const option = options[i];
      option.wav ??= bufferToWav(await renderBars(option.state, 2, { startBar: option.startBar, tail: 0.5 }));
      if (mine !== version) return;
      url = URL.createObjectURL(option.wav);
      audio.src = url;
      audio.hidden = false;
      audio.setAttribute('aria-label', `${option.name} preview`);
      status.textContent = `Ready to play: ${option.name}.`;
      await audio.play().catch(() => {});
    } catch {
      if (mine !== version) return;
      status.textContent = 'Could not prepare this preview. Try again.';
      disposePreview();
    }
  }
  function offer(result) {
    saved = true;
    const heading = title('Saved to your Library');
    const pro = guidedProLink(prompt);
    const proNote = h('p', { hidden: '' }, 'You tried three free variations made in your browser. Studio Pro makes three AI-written arrangements designed around your brief.');
    pro.link.hidden = true;
    panel.replaceChildren(heading, h('p', {}, result.synced ? 'Your arrangement is in your cloud Library.' :
      result.message || 'Your arrangement is saved on this device.'),
    proNote,
    h('div', { class: 'first-session-actions' },
      button('View in Library', () => { finish('guide_done'); viewLibrary(); }, { class: 'btn accent' }),
      button('Done', () => finish('guide_done')), pro.link));
    pro.ready.then((enabled) => {
      if (enabled && !closed) {
        proNote.hidden = pro.link.hidden = false;
        track('guide_pro_offer');
      }
    });
    queueMicrotask(() => heading.focus({ preventScroll: true }));
  }
  async function keep() {
    if (picked < 0 || busy) return;
    disposePreview();
    busy = true;
    update();
    const choice = options[picked];
    status.textContent = 'Saving to your Library…';
    let result;
    try {
      result = await save(choice);
      if (!result?.synced && !result?.kept) throw new Error('save failed');
    } catch {
      status.textContent = 'Could not save to your Library. Try again.';
      return;
    } finally {
      busy = false;
      update();
    }
    track('guide_saved');
    offer(result);
    done(choice);
  }
  function make(text) {
    if (!text || options) return;
    prompt = text;
    track('guide_prompt');
    const seed = (Math.random() * 1e9) | 0;
    const spec = localSpec(prompt, { style: style(), seed });
    options = variants.map((v, i) => {
      const sections = spec.sections.map(v.shape);
      const state = songState({ ...spec, sections }, seed + i + 1).state;
      const lift = sections.findIndex((s) => s.role === 'verse' || s.role === 'drop');
      const startBar = Math.max(0, sections.slice(0, Math.max(0, lift)).reduce((bars, s) => bars + s.bars, 0) - 1);
      state.artist = { ...state.artist, created: new Date().toISOString() };
      state.fresh = 0;
      return { name: v.name, note: v.note, state, startBar };
    });
    track('guide_arrangements');
    const heading = title('2. Hear three free variations');
    previews = options.map(({ name }, i) => button('Play', () => preview(i), { 'aria-label': `Play ${name}` }));
    picks = options.map(({ name }, i) => button('Pick', () => {
      if (picked === i) return;
      if (picked < 0) track('guide_pick');
      picked = i;
      status.textContent = `Picked ${name}.`;
      update();
    }, { 'aria-label': `Pick ${name}` }));
    saveButton = button('Save to Library', keep);
    panel.replaceChildren(heading, h('p', {}, 'Play each preview, then pick one to save.'),
      h('div', { class: 'first-session-choices' }, options.map(({ name, note }, i) =>
        h('div', {}, h('div', {}, h('strong', {}, name), h('small', {}, note)),
          h('div', { class: 'first-session-actions' }, previews[i], picks[i])))),
      h('div', { class: 'first-session-playback' }, audio, progress),
      status, h('div', { class: 'first-session-actions' }, saveButton, skip()));
    update();
    heading.focus({ preventScroll: true });
  }
  const input = h('input', { class: 'describe-input', 'aria-label': 'Your first song prompt', required: '',
    maxlength: PRO_DRAFT_PROMPT_LIMIT, placeholder: 'Warm deep house for a sunrise drive' });
  input.value = initialPrompt;
  panel.append(h('h1', { class: 'first-session-title' }, 'Describe your first song'), h('p', {}, 'Try three free variations of your idea and keep your favorite.'),
    h('form', { class: 'first-session-actions', onsubmit: (event) => { event.preventDefault(); make(input.value.trim()); } },
      input, h('button', { class: 'describe-go', type: 'submit' }, 'Make variations')), h('div', {}, skip()));
  track('guide_shown');
  return { panel, get active() { return !closed && !saved; }, pause: () => { if (playing >= 0) disposePreview(); } };
}
