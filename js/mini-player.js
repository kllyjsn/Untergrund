// The mini-player: the song you hear, on every screen (above the phone tab bar, along the bottom on desktop).
// Art, identity and the same transport; tap the title to return to full playback controls.
import { h } from './ui.js';
import { drawArtwork, artworkKey } from './artwork.js';

export function createMiniPlayer({ onOpen, onToggle, onNext, onRadio, onCancelNext }) {
  const art = h('span', { class: 'mini-art', 'aria-hidden': 'true' });
  const title = h('b', {}), sub = h('span', {});
  const clock = h('small', { class: 'mini-time' });
  const fill = h('i', { class: 'mini-fill' });
  const react = h('span', { class: 'mini-react' });
  const reasons = h('div', { class: 'mini-why-wrap' });
  const nextTitle = h('span', {});
  const cancel = h('button', { type: 'button', onclick: onCancelNext, 'aria-label': 'Cancel next track' }, 'CANCEL');
  const queued = h('div', { class: 'mini-queued', hidden: true }, nextTitle, cancel);
  const play = h('button', { class: 'mini-play', type: 'button', onclick: onToggle }, h('i', { 'aria-hidden': 'true' }));
  const next = h('button', { class: 'mini-next', type: 'button', title: 'Next song', 'aria-label': 'Next song', onclick: onNext }, h('i', { 'aria-hidden': 'true' }));
  const radio = h('button', { class: 'mini-radio', type: 'button', onclick: onRadio }, 'RADIO');
  const el = h('div', { class: 'miniplayer', role: 'region', 'aria-label': 'Now playing', hidden: '' },
    h('button', { class: 'mini-open', type: 'button', title: 'Open Now Playing', onclick: onOpen }, art, h('span', { class: 'mini-text' }, title, sub, clock)),
    react, h('div', { class: 'mini-extras' }, reasons, queued), radio, play, next,
    h('span', { class: 'mini-progress', 'aria-hidden': 'true' }, fill));
  let key = '', artKey = '';
  return {
    el,
    // song: { title, artist, styleName, hue, state, playing, radio, listen } (listen: the id of the listen, to rebuild reactions)
    paint(song, reactions) {
      const ak = `${song.title}|${song.styleName}|${song.state ? artworkKey(song.state) : ''}`;
      const k = [ak, song.artist, song.playing, song.loading, song.paused, song.radio, song.listen, song.nextTitle, song.committed].join('|');
      if (k === key) return;
      key = k;
      el.style.setProperty('--hue', song.hue);
      title.textContent = song.title;
      sub.textContent = [song.artist, song.styleName].filter(Boolean).join(' · ');
      play.classList.toggle('on', !!song.playing);
      const action = song.loading ? 'Cancel loading' : song.playing ? 'Pause' : song.paused ? 'Resume' : 'Play';
      play.setAttribute('aria-label', action);
      play.title = `${action} (Space)`;
      next.disabled = !!song.committed;
      queued.hidden = !song.nextTitle;
      nextTitle.textContent = `NEXT: ${song.nextTitle}${song.committed ? ' · starting…' : ' · on the next bar'}`;
      cancel.disabled = !!song.committed;
      radio.classList.toggle('on', !!song.radio);
      radio.setAttribute('aria-pressed', String(!!song.radio));
      radio.title = song.radio ? 'Radio on: a new song starts when this one ends' : 'Radio off: music stops when this song ends';
      if (ak !== artKey && song.state) {
        artKey = ak;
        try { art.replaceChildren(drawArtwork(song.state, { title: song.title, style: song.styleName, size: 96 })); } catch { art.replaceChildren(); }
      }
      const focused = react.contains(document.activeElement) || reasons.contains(document.activeElement) ? document.activeElement.dataset.npFocus : null;
      const r = reactions();
      react.replaceChildren(...[r.buttons].filter(Boolean));
      reasons.replaceChildren(...[r.reasons].filter(Boolean));
      if (focused) {
        const candidate = el.querySelector(`[data-np-focus="${focused}"]`);
        (candidate?.getClientRects().length ? candidate : el.querySelector('.np-down'))?.focus({ preventScroll: true });
      }
      return true;
    },
    progress(pct, time = '') { fill.style.width = `${Math.max(0, Math.min(100, pct))}%`; clock.textContent = time; clock.title = time; },
    show(on) {
      if (el.hidden === !on) return;
      el.hidden = !on;
      document.body.classList.toggle('mini-on', on);
      return true;
    },
  };
}
