// A non-modal disclosure. Dismissal changes only the view, never the recorded vote.
import { h } from './ui.js';

let active = null, serial = 0;
const outside = (target) => { if (active && !active.contains(target)) active.close(); };
document.addEventListener('pointerdown', (e) => outside(e.target), true);
document.addEventListener('focusin', (e) => outside(e.target), true);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || !active) return;
  e.preventDefault(); e.stopPropagation();
  active.close(true);
}, true);

export function createReactions({ view, labels, getState, onLove, onDown, onReason }) {
  const id = `reaction-reasons-${++serial}`;
  let buttons, reasons;
  const owner = {
    view,
    contains: (target) => buttons.contains(target) || reasons.contains(target),
    close(restore = false) {
      view.open = false;
      reasons.hidden = true;
      down.setAttribute('aria-expanded', 'false');
      if (active === owner) active = null;
      if (restore && down.isConnected) down.focus({ preventScroll: true });
    },
  };
  function reveal() {
    if (active && active.view !== view) active.close();
    active = owner;
    view.open = true;
    reasons.hidden = false;
    down.setAttribute('aria-expanded', 'true');
    chips[0]?.focus();
  }
  const down = h('button', { class: 'np-down', type: 'button', 'aria-label': 'Not for me',
    'data-np-focus': 'reaction-down', 'aria-controls': id, 'aria-expanded': 'false',
    onclick: () => {
      if (getState().downed) { reveal(); return; }
      if (onDown() === true) reveal();
    } }, h('i', { 'aria-hidden': 'true' }));
  const love = h('button', { class: 'np-love', type: 'button', 'aria-label': 'Love this song',
    'data-np-focus': 'reaction-love', onclick: () => { owner.close(); onLove(); } }, h('i', { 'aria-hidden': 'true' }));
  const chips = Object.entries(labels).map(([why, label]) => h('button', {
    class: 'np-why-chip', type: 'button', 'data-why': why, 'data-np-focus': `reaction-${why}`,
    onclick: () => { owner.close(true); onReason(why); },
  }, label));
  reasons = h('div', { class: 'np-why', id, ...(view.open ? {} : { hidden: true }), role: 'group', 'aria-label': 'Why? (optional)' },
    h('span', {}, 'WHY? · OPTIONAL'), chips,
    h('button', { class: 'np-why-undo', type: 'button', 'data-np-focus': 'reaction-undo',
      onclick: () => { owner.close(true); if (getState().downed) onDown(); } }, 'UNDO NOT FOR ME'),
    h('button', { class: 'np-why-dismiss', type: 'button', 'data-np-focus': 'reaction-close',
      'aria-label': 'Close reaction reasons', onclick: () => owner.close(true) }, 'DONE'));
  buttons = h('span', { class: 'np-react' }, down, love);
  function paint() {
    const { id, loved, downed, why } = getState();
    if (view.id !== id) { view.id = id; owner.close(reasons.contains(document.activeElement)); }
    love.classList.toggle('on', loved); love.setAttribute('aria-pressed', String(loved));
    love.title = loved ? 'Loved. Tap to undo' : 'Love this song';
    down.classList.toggle('on', downed); down.setAttribute('aria-pressed', String(downed));
    down.title = downed ? 'Not for me. Choose a reason or undo' : 'Not for me';
    if (!downed) owner.close();
    if (view.open) {
      if (active && active.view !== view) active.close();
      active = owner;
      reasons.hidden = false;
    } else if (active?.view === view) active = null;
    down.setAttribute('aria-expanded', String(view.open));
    for (const c of chips) c.setAttribute('aria-pressed', String(why === c.dataset.why));
  }
  paint.el = buttons;
  paint();
  return { buttons, reasons, paint };
}
