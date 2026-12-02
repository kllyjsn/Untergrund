// Read-only listening metadata. Follow the same tempo map as the renderer, never drive audio.
import { parseChain, feelTempo } from './engine.js';
import { compose } from './classical.js';
import { artworkKey } from './artwork.js';
import { PATTERN_NAMES } from './params.js';
import { HIPHOP_STYLES } from './hiphop.js';

export const GROOVE_STYLES = new Set(['jazzfunk', 'bossa', 'swing', 'modal', 'neosoul', 'boombap', ...HIPHOP_STYLES,
  'deephouse', 'ukg', 'euphoric', 'amapiano', 'afrobeats', 'reggaeton', 'trap', 'drill', 'hyperpop', 'pop', 'rnb', 'rock', 'folk', 'country']);
const SECTION_NAMES = {
  groove: ['INTRO', 'BUILD', 'VERSE', 'FILL', 'BRIDGE', 'BRIDGE', 'HOOK', 'HOOK'],
  club: ['INTRO', 'BUILD', 'DROP', 'FILL', 'BREAKDOWN', 'BREAKDOWN', 'DROP', 'HALF-TIME'],
};
export const sectionName = (style, pattern) => SECTION_NAMES[GROOVE_STYLES.has(style) ? 'groove' : 'club'][pattern] || PATTERN_NAMES[pattern];
export function trackSection(state, step = 0) {
  const timing = trackTiming(state), bar = Math.max(0, Math.floor(step / timing.barLen));
  if (timing.sections) return timing.sections.findLast((s) => s.at <= bar % (timing.steps / timing.barLen))?.name || '';
  return timing.chain.length ? sectionName(state.artist?.style, timing.chain[bar % timing.chain.length]) : `PATTERN ${PATTERN_NAMES[state.current]}`;
}

const cache = new WeakMap();
export const formatTime = (seconds = 0) => {
  const n = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
};

export function trackTiming(state, { loopBars = 0 } = {}) {
  const spec = state.patterns.find((p) => p.score)?.score;
  const score = spec ? compose(spec) : null;
  const key = [artworkKey(state), state.chainOn, state.chain, state.feel, state.ending, state.sing?.on, state.artist?.style, state.patterns.map((p) => p.sec).join(','), loopBars].join('|');
  const old = cache.get(state);
  if (old?.key === key && old.score === score) return old.value;
  const chain = state.chainOn ? parseChain(state.chain) : [];
  const steps = score ? score.at.length : (chain.length || loopBars) * 16;
  const offsets = new Float64Array(steps + 1), base = 15 / state.bpm;
  for (let i = 0; i < steps; i++) offsets[i + 1] = offsets[i] + base * (score ? score.tempo[i]
    : chain.length ? feelTempo(state, chain, Math.floor(i / 16), i % 16) : 1);
  const value = {
    duration: steps && !score?.waiting ? offsets[steps] : null,
    finite: !!state.ending && !score?.waiting && (!!score || chain.length >= 16),
    steps, barLen: score?.barLen || 16, sections: score?.sections || null, chain, waiting: !!score?.waiting,
    at(step) {
      const pos = Math.max(0, Number.isFinite(step) ? step : 0);
      if (!steps) return pos * base;
      const cycles = Math.floor(pos / steps), within = pos % steps, i = Math.floor(within);
      return cycles * offsets[steps] + offsets[i] + (offsets[i + 1] - offsets[i]) * (within - i);
    },
  };
  cache.set(state, { key, score, value });
  return value;
}
