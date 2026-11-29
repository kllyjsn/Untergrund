import { compose } from './classical.js';
import { PATTERN_NAMES } from './params.js';

export function songShape(state) {
  const score = state.patterns?.[state.current]?.score;
  const sc = score ? compose(score) : null;
  const name = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 10);
  const shape = sc ? sc.sections.map((x, i) => `${name(x.name)}-${(sc.sections[i + 1]?.at ?? sc.bars) - x.at}`).join('.')
    : state.chainOn ? String(state.chain || '').toLowerCase().replace(/[^a-z]/g, '') : String(PATTERN_NAMES[state.current] || '').toLowerCase();
  return shape.length <= 80 ? shape : sc ? shape.slice(0, shape.lastIndexOf('.', 80)) : shape.slice(0, 80);
}
