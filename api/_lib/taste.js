import { DEFAULTS, parseShape } from './improve.js';
import { KEYS } from '../../js/params.js';

const RATES = ['love', 'replay', 'complete', 'skip', 'down'];
const NUMBERS = ['bpm', 'swing', 'sections', 'bars'];
const MIX = ['key', 'scale', 'src', 'feel', 'reasons'];
const LABELS = { bpm: 'BPM', swing: 'Swing', sections: 'Sections', bars: 'Bars', key: 'Keys', scale: 'Scales', src: 'Sources', feel: 'Feelings', reasons: 'Down reasons' };
const num = (x) => Math.round(x * 100) / 100;
const median = (values) => {
  const sorted = values.sort((a, b) => a - b), mid = Math.floor(sorted.length / 2);
  return sorted.length ? num(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) : null;
};
const counts = (values) => {
  const m = new Map();
  for (const v of values) if (v) m.set(v, (m.get(v) || 0) + 1);
  return m;
};

function profile(rows) {
  const settings = rows.map((l) => {
    const shape = parseShape(l.arr);
    return { ...l.gen, key: KEYS[l.gen?.key], sections: shape.length || null,
      bars: l.end?.bars || (shape.length ? shape.at(-1).at + shape.at(-1).bars : null),
      src: l.src, feel: l.feel, reasons: l.down ? l.why : null };
  });
  const medians = {}, samples = {}, mix = {}, countsByMix = {};
  for (const name of NUMBERS) {
    const values = settings.map((g) => g[name]).filter(Number.isFinite);
    samples[name] = values.length; medians[name] = median(values);
  }
  for (const name of MIX) {
    const m = countsByMix[name] = counts(settings.map((g) => g[name]));
    samples[name] = [...m.values()].reduce((a, b) => a + b, 0);
    mix[name] = [...m].sort(([a, x], [b, y]) => y - x || a.localeCompare(b)).slice(0, 3).map(([value, count]) => ({ value, count }));
  }
  return { group: { count: rows.length, medians, samples, mix }, countsByMix };
}

function differences(a, b) {
  const medians = {}, mix = {};
  for (const name of NUMBERS) {
    const x = a.group.medians[name], y = b.group.medians[name];
    medians[name] = x === null || y === null ? null : num(x - y);
  }
  for (const name of MIX) {
    const x = a.countsByMix[name], y = b.countsByMix[name], n = a.group.samples[name], m = b.group.samples[name];
    mix[name] = n && m ? [...new Set([...x.keys(), ...y.keys()])].map((value) => ({
      value, pp: num(100 * ((x.get(value) || 0) / n - (y.get(value) || 0) / m)),
    })).filter((v) => v.pp).sort((u, v) => Math.abs(v.pp) - Math.abs(u.pp) || u.value.localeCompare(v.value)).slice(0, 3) : [];
  }
  return { count: a.group.count - b.group.count, medians, mix };
}

function hint(liked, skipped, delta, minListens) {
  if (Math.min(liked.count, skipped.count) < minListens) return null;
  const enough = (k) => Math.min(liked.samples[k], skipped.samples[k]) >= minListens;
  const d = delta.medians, ideas = [];
  if (enough('bpm') && d.bpm) ideas.push(`${liked.medians.bpm} BPM`);
  if (enough('swing') && d.swing) ideas.push(`swing around ${liked.medians.swing}`);
  if (enough('bars') && d.bars) ideas.push(`arrangements around ${liked.medians.bars} bars`);
  if (enough('scale')) {
    const scale = liked.mix.scale[0]?.value;
    if (delta.mix.scale.some(({ value, pp }) => value === scale && pp > 0)) ideas.push(`${scale} scales`);
  }
  return ideas.length ? `Lean toward ${ideas.join(', ')} in the next test; liked listens had more of these settings.`
    : 'No clear settings difference; keep collecting feedback before changing this genre.';
}

export function tasteReport(rows = [], { minListens = DEFAULTS.minListens } = {}) {
  const byStyle = new Map();
  for (const l of rows) if (l.style) (byStyle.get(l.style) || byStyle.set(l.style, []).get(l.style)).push(l);
  const genres = [...byStyle].map(([style, listens]) => {
    const rates = Object.fromEntries(RATES.map((k) => [k, listens.filter((l) => l[k]).length / listens.length]));
    const a = profile(listens.filter((l) => l.love || l.replay || (l.complete && l.keep)));
    const b = profile(listens.filter((l) => l.skip || l.down));
    const liked = a.group, skipped = b.group, delta = differences(a, b);
    return { style, listens: listens.length, rates, liked, skipped, delta, hint: hint(liked, skipped, delta, minListens) };
  }).sort((a, b) => b.listens - a.listens || a.style.localeCompare(b.style));
  return { minListens, genres };
}

const text = (v) => String(v ?? '—').replace(/[|<>\r\n]/g, ' ');
const signed = (v) => v == null ? '—' : `${v > 0 ? '+' : ''}${v}`;
export function toMarkdown({ genres, coverage }) {
  const out = ['# Taste · liked vs skipped by genre', ''];
  if (coverage) out.push(`${coverage.from} to ${coverage.to} (UTC)`, '');
  if (!genres.length) out.push('No genre listens in this range.');
  for (const g of genres) {
    const rates = RATES.map((k) => `${k} ${num(g.rates[k] * 100)}%`).join(' · ');
    out.push(`## ${text(g.style)}`, '', `${g.listens} listens · ${rates}`, '',
      '| Metric | Liked | Skipped | Liked − skipped |', '| --- | ---: | ---: | ---: |',
      `| Listens | ${g.liked.count} | ${g.skipped.count} | ${signed(g.delta.count)} |`);
    for (const k of NUMBERS) out.push(`| Median ${LABELS[k]} | ${text(g.liked.medians[k])} | ${text(g.skipped.medians[k])} | ${signed(g.delta.medians[k])} |`);
    for (const k of MIX) {
      const group = (s) => s.mix[k].map((x) => `${text(x.value)} (${x.count})`).join(', ') || '—';
      out.push(`| ${LABELS[k]} | ${group(g.liked)} | ${group(g.skipped)} | ${g.delta.mix[k].map((x) => `${text(x.value)} ${signed(x.pp)} pp`).join(', ') || '—'} |`);
    }
    out.push('', g.hint || 'Not enough listens in both groups to suggest a direction.', '');
  }
  return out.join('\n') + '\n';
}
