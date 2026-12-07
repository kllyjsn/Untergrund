import { TRACK_IDS, TRACK_BY_ID, MIX_PARAMS, MASTER_PARAMS, STEPS, SCALES, CHORDS, HAND_KIT, MARIMBA_STAB, KIT_BACKBEAT, defaultParams, defaultMaster } from './params.js';
import { rng } from './dsp.js';
import { PALETTE_INSTRUMENTS, PALETTE_DEFAULTS, instrumentFor } from './palette-defaults.js';
import { planSections, formChain, parseForm, sectionSpans, developSong, developFinalDrop, writePeak, LENGTHS, MAX_SONG_BARS } from './longform.js';
import { FORMS, SECTIONS } from './classical.js';
import { MODELS } from './composer-models.js';
import { POCKETS, STYLE_POCKET } from './groove.js';
import { REPERTOIRE, PIECE } from './repertoire.js';
import { cleanLabels } from './timeline.js';
import { cleanChainEntries } from './chain.js';
import { withMelody, writeMelody, melodySteps, MELODY_BARS, SING_PROFILES } from './melody.js';
import { stepDeg } from './motif.js';
import { cleanLyrics } from './lyrics.js';
import { SING_VOICES } from './sing-score.js';
import { cleanTakes, patternAt, setTake } from './scope.js';
import { pickFeel, isFeel, FEELS } from './feel.js';
import { FUNK_HANDS, FUNK_VOX, funkHandBar } from './baile.js';
import { festivalBuilds } from './festival-build.js';
import { isJazz, generateJazz } from './jazz.js';
import { BOSSA_PARTS, isBossaPart, bossaChart, bossaForm, bossaPreview } from './bossa.js';
import { HIPHOP, HIPHOP_STYLES, hiphopGroove, hiphopMotif } from './hiphop.js';
import { rootsTags, cleanRoots } from './roots.js';

export const STYLES = {
  hypnotic: { name: 'HYPNOTIC', bpm: [130, 134], family: 'TECHNO', tag: 'deep · rolling' },
  industrial: { name: 'INDUSTRIAL', bpm: [136, 142], family: 'TECHNO', tag: 'hard · metallic' },
  acid: { name: 'ACID', bpm: [132, 138], family: 'TECHNO', tag: '303 · elastic' },
  dub: { name: 'DUB TECHNO', bpm: [122, 127], family: 'TECHNO', tag: 'spacious · low' },
  peak: { name: 'PEAK TIME', bpm: [142, 150], family: 'TECHNO', tag: 'urgent · main room' },
  hardtechno: { name: 'HARD TECHNO', bpm: [150, 158], family: 'TECHNO', tag: 'distorted · relentless' },
  deephouse: { name: 'DEEP HOUSE', bpm: [120, 124], family: 'HOUSE', tag: 'warm · minor 9ths' },
  minimal: { name: 'MINIMAL', bpm: [124, 128], family: 'HOUSE', tag: 'clicks · space' },
  ukg: { name: 'UK GARAGE', bpm: [130, 134], family: 'HOUSE', tag: '2-step · shuffled' },
  euphoric: { name: 'EUPHORIC', bpm: [126, 134], family: 'HOUSE', tag: 'emotional · vocal chops' },
  neosoul: { name: 'NEO-SOUL', bpm: [84, 94], family: 'JAZZ & HIP-HOP', tag: 'Glasper · Dilla swing' },
  boombap: { name: 'BOOM BAP', bpm: [88, 96], family: 'JAZZ & HIP-HOP', tag: 'dusty · jazz chords' },
  swing: { name: 'SWING', bpm: [132, 176], family: 'JAZZ & HIP-HOP', tag: 'walking bass · ride' },
  modal: { name: 'MODAL', bpm: [120, 144], family: 'JAZZ & HIP-HOP', tag: 'quartal · dorian' },
  bossa: { name: 'BOSSA NOVA', bpm: [126, 142], family: 'JAZZ & HIP-HOP', tag: 'Jobim · nylon groove' },
  jazzfunk: { name: 'JAZZ-FUNK', bpm: [96, 110], family: 'JAZZ & HIP-HOP', tag: 'Headhunters · Rhodes' },
  ...Object.fromEntries(HIPHOP_STYLES.map((id) => {
    const { name, bpm, tag } = HIPHOP[id];
    return [id, { name, bpm, family: 'JAZZ & HIP-HOP', tag }];
  })),
  breaks: { name: 'BREAKS', bpm: [128, 136], family: 'BREAKS & BASS', tag: 'broken · funky' },
  electro: { name: 'ELECTRO', bpm: [124, 130], family: 'BREAKS & BASS', tag: '808 · robotic' },
  dnb: { name: 'DRUM & BASS', bpm: [170, 176], family: 'BREAKS & BASS', tag: 'rolling · sub' },
  trance: { name: 'TRANCE', bpm: [136, 140], family: 'TRANCE & AMBIENT', tag: 'supersaws · lift' },
  ambient: { name: 'AMBIENT', bpm: [92, 104], family: 'TRANCE & AMBIENT', tag: 'beatless · drifting' },
  amapiano: { name: 'AMAPIANO', bpm: [112, 116], family: 'AFRO & LATIN', tag: 'log drum · shakers' },
  afrobeats: { name: 'AFROBEATS', bpm: [100, 110], family: 'AFRO & LATIN', tag: 'bounce · marimba' },
  reggaeton: { name: 'REGGAETON', bpm: [90, 98], family: 'AFRO & LATIN', tag: 'dembow · 808' },
  bailefunk: { name: 'BAILE FUNK', bpm: [128, 134], family: 'AFRO & LATIN', tag: 'tamborzão · Rio' },
  trap: { name: 'TRAP', bpm: [138, 148], family: 'TRAP & POP', tag: 'half-time · 808 slides' },
  drill: { name: 'DRILL', bpm: [140, 146], family: 'TRAP & POP', tag: 'sliding 808 · skippy' },
  jerseyclub: { name: 'JERSEY CLUB', bpm: [136, 144], family: 'TRAP & POP', tag: 'triplet kicks · chops' },
  hyperpop: { name: 'HYPERPOP', bpm: [150, 162], family: 'TRAP & POP', tag: 'K-pop sugar · distorted' },
  pop: { name: 'POP', bpm: [96, 120], family: 'POP & R&B', tag: 'I–V–vi–IV · radio band' },
  rnb: { name: 'R&B', bpm: [68, 90], family: 'POP & R&B', tag: 'ii–V extensions · laid back' },
  rock: { name: 'ROCK', bpm: [118, 148], family: 'ROCK & ROOTS', tag: 'driven guitars · live kit' },
  folk: { name: 'SINGER-SONGWRITER', bpm: [76, 104], family: 'ROCK & ROOTS', tag: 'acoustic · piano · intimate' },
  country: { name: 'COUNTRY', bpm: [100, 126], family: 'ROCK & ROOTS', tag: 'boom-chick · walk-ups' },
  symphony: { name: 'SYMPHONY', bpm: [104, 120], family: 'CLASSICAL', tag: 'sonata form · full orchestra' },
  concerto: { name: 'PIANO CONCERTO', bpm: [100, 112], family: 'CLASSICAL', tag: 'piano soloist · orchestra' },
  nocturne: { name: 'NOCTURNE', bpm: [60, 72], family: 'CLASSICAL', tag: 'solo piano · cantabile' },
  repertoire: { name: 'REPERTOIRE', bpm: [60, 200], family: 'CLASSICAL', tag: 'real masterworks' },
};

const range = (n, f) => Array.from({ length: n }, (_, i) => f(i));
// Song genres written in a major key: asked for in minor, they still play their melodies and bass in major.
export const MAJOR_STYLES = new Set(['pop', 'rnb', 'folk', 'country']);

export function emptyAcidStep() { return { on: false, n: 0, a: false, s: false }; }

export function emptyPattern() {
  const steps = {};
  const len = {};
  for (const id of TRACK_IDS) {
    steps[id] = id === 'acid' ? range(STEPS, emptyAcidStep) : range(STEPS, () => 0);
    len[id] = STEPS;
  }
  return { steps, len };
}

export const clone = (o) => JSON.parse(JSON.stringify(o));

export function euclid(k, n, rot = 0) {
  return range(n, (i) => {
    const j = (i + rot) % n;
    return Math.floor((j * k) / n) !== Math.floor(((j - 1) * k) / n) || j === 0 ? 1 : 0;
  });
}

const pad16 = (arr) => range(STEPS, (i) => arr[i] || 0);
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];

function acidLine(r, { density = 0.65, accent = 0.3, slide = 0.22, scale = [0, 0, 0, 3, 5, 7, 10, 12], jump = 0.18 } = {}) {
  return range(STEPS, (i) => {
    const on = i === 0 || r() < density;
    if (!on) return emptyAcidStep();
    let n = pick(r, scale);
    if (r() < jump) n += r() < 0.5 ? 12 : -12;
    n = Math.max(-12, Math.min(12, n));
    return { on: true, n, a: r() < accent, s: r() < slide };
  });
}

function rollingBass(r) {
  const alt = r() < 0.5;
  return range(STEPS, (i) => {
    if (i % 4 === 0) return emptyAcidStep();
    const n = alt && i % 4 === 3 ? 12 : 0;
    return { on: true, n, a: i % 4 === 2, s: false };
  });
}

// Seeded groove bass: root on the one, then syncopated chord tones from a genre's slot grammar.
function grooveBass(r, slots, k, scale, slide = 0.15) {
  const pos = new Set([0]);
  for (let g = 0; pos.size < k && g < 64; g++) pos.add(pick(r, slots));
  const d = (i) => scale[i] ?? 12;
  const tones = [0, 0, 0, 12, d(4), d(4) - 12, d(6) - 12, d(2), d(3)];
  return range(STEPS, (i) => (pos.has(i) ? { on: true, n: i === 0 ? 0 : pick(r, tones), a: i === 0 || r() < 0.25, s: r() < slide } : emptyAcidStep()));
}

// The generator's musician model. These are constraints, not slogans: every
// hook below keeps one identity, breathes, answers the harmony, develops over
// time, and saves its biggest risk for a peak.
export const MUSICIAN_PRINCIPLES = Object.freeze({
  listen: 'land important notes on the current chord',
  respond: 'write an answer instead of repeating the call',
  space: 'leave rests so the groove can speak',
  develop: 'return to one motif with controlled changes',
  risk: 'save the widest leap and octave lift for the peak',
  remember: 'keep the same motif identity through the song',
});

// Hook profiles (NEO-SOUL and BOOM BAP keep their Rhodes licks instead):
// voice, octave, notes per bar, rhythm weighting, lengths, range and expression.
const HOOKS = {
  techno: { v: ['pulse'], o: 0, hits: [3, 5], w: (i) => (i % 2 ? 0.9 : i % 4 === 2 ? 0.6 : 0.25), len: [1, 1, 2], lo: -2, hi: 5, leap: 0.2, x: [0.35, 0.45, 0.35, 0.62] },
  dub: { v: ['mallet'], o: 0, hits: [2, 3], w: (i) => (i % 4 === 2 || i % 4 === 3 ? 0.8 : 0.2), len: [3, 4, 6], lo: -1, hi: 5, leap: 0.3, x: [0.62, 0.28, 0.55, 0.48] },
  house: { v: ['vocal', 'reed'], o: 0, hits: [3, 5], w: (i) => (i % 4 === 3 || i % 4 === 2 ? 0.8 : i % 4 === 0 ? 0.4 : 0.3), len: [1, 2, 2, 3], lo: -2, hi: 5, leap: 0.2, x: [0.48, 0.35, 0.52, 0.55] },
  anthem: { v: ['analog'], o: 0, hits: [4, 7], w: (i) => (i % 2 === 0 ? 0.8 : 0.35), len: [1, 2, 2, 3, 4], lo: 0, hi: 9, leap: 0.3, x: [0.25, 0.62, 0.26, 0.65] },
  ambient: { v: ['mallet'], o: 0, hits: [2, 3], w: (i) => (i % 4 === 0 ? 0.8 : 0.15), len: [4, 6, 8], lo: 0, hi: 9, leap: 0.4, x: [0.7, 0.32, 0.7, 0.38] },
  afro: { v: ['vocal', 'reed'], o: 0, hits: [3, 5], w: (i) => ([0, 3, 6, 8, 10, 11, 14].includes(i) ? 0.85 : 0.15), len: [1, 1, 2], lo: -2, hi: 5, leap: 0.25, x: [0.46, 0.4, 0.55, 0.52] },
  trap: { v: ['mallet', 'reed'], o: 1, hits: [3, 5], w: (i) => ([0, 3, 6, 8, 10, 12, 14].includes(i) ? 0.85 : 0.1), len: [2, 2, 3], lo: -2, hi: 5, leap: 0.3, x: [0.58, 0.45, 0.48, 0.4] },
  // UK garage: skippy, chopped vocal phrases on the off-16ths.
  garage: { v: ['vocal'], o: 0, hits: [5, 7], w: (i) => (i % 2 ? 0.85 : 0.25), len: [1, 1, 1, 2], lo: -2, hi: 5, leap: 0.3, x: [0.42, 0.45, 0.6, 0.42] },
  // Liquid drum & bass: few long notes floating over fast drums.
  dnb: { v: ['analog'], o: 0, hits: [2, 3], w: (i) => (i % 8 === 0 ? 0.8 : i % 4 === 2 ? 0.5 : 0.15), len: [4, 6, 8], lo: 0, hi: 7, leap: 0.35, x: [0.6, 0.5, 0.4, 0.6] },
  // Amapiano: short offbeat marimba figures; the log drum carries the weight.
  piano: { v: ['marimba'], o: 0, hits: [4, 6], w: (i) => (i % 4 === 3 || i % 4 === 1 ? 0.8 : 0.2), len: [1, 1, 2], lo: -2, hi: 6, leap: 0.3, x: [0.45, 0.4, 0.6, 0.45] },
  // Hyperpop: busy, high, wide leaps.
  pop: { v: ['pulse'], o: 1, hits: [6, 9], w: (i) => (i % 2 === 0 ? 0.8 : 0.5), len: [1, 1, 2], lo: 0, hi: 9, leap: 0.45, x: [0.2, 0.8, 0.3, 0.25] },
  // Song genres: a singable line on the band's own instrument (the recorded chord player answers the hook).
  song: { v: ['vocal', 'reed'], o: 0, hits: [4, 6], w: (i) => ([0, 2, 3, 6, 8, 10, 11, 14].includes(i) ? 0.8 : 0.2), len: [1, 2, 2, 3, 4], lo: 0, hi: 7, leap: 0.25, x: [0.4, 0.5, 0.45, 0.55] },
  soulful: { v: ['vocal', 'warm'], o: 0, hits: [3, 5], w: (i) => (i % 4 === 2 || i % 4 === 3 ? 0.8 : 0.3), len: [2, 3, 4, 6], lo: -2, hi: 7, leap: 0.3, x: [0.55, 0.4, 0.5, 0.5] },
  riff: { v: ['saw', 'analog'], o: 0, hits: [4, 6], w: (i) => (i % 2 === 0 ? 0.85 : 0.3), len: [1, 1, 2], lo: -2, hi: 5, leap: 0.2, x: [0.3, 0.6, 0.3, 0.6] },
  roots: { v: ['flute', 'reed'], o: 0, hits: [3, 5], w: (i) => (i % 4 === 0 ? 0.8 : i % 2 === 0 ? 0.6 : 0.15), len: [2, 2, 3, 4], lo: 0, hi: 7, leap: 0.2, x: [0.5, 0.35, 0.5, 0.4] },
  // Country's line answers up where a lead guitar or fiddle plays, clear of the strummed chords.
  twang: { v: ['flute', 'reed'], o: 1, hits: [3, 5], w: (i) => (i % 4 === 0 ? 0.8 : i % 2 === 0 ? 0.6 : 0.15), len: [2, 2, 3, 4], lo: 0, hi: 7, leap: 0.2, x: [0.5, 0.35, 0.5, 0.4] },
};
const HOOK_STYLE = {
  hypnotic: 'techno', industrial: 'techno', acid: 'techno', peak: 'techno', hardtechno: 'techno', minimal: 'techno', electro: 'techno', dub: 'dub',
  deephouse: 'house', ukg: 'garage', breaks: 'house', jerseyclub: 'garage', euphoric: 'anthem', trance: 'anthem', hyperpop: 'pop', dnb: 'dnb',
  ambient: 'ambient', amapiano: 'piano', afrobeats: 'afro', reggaeton: 'afro', bailefunk: 'afro', trap: 'trap', drill: 'trap',
  pop: 'song', rnb: 'soulful', rock: 'riff', folk: 'roots', country: 'twang',
};
// 'chop' sings the hook with the user's own recorded voice (js/voice.js); a song without one plays 'vocal'.
const TECHNO_HOOK = { hypnotic: 'softresonator', industrial: 'metalstrike', acid: 'acidlead', peak: 'ravestack', electro: 'robotformant' };
export const HOOK_VOICES = [...new Set(['pulse', 'analog', 'warm', 'vocal', 'reed', 'mallet', 'sq', 'saw', 'pluck', 'flute', 'bell', 'chop', 'softmallet', 'harpplk', 'oboe', 'airflute', 'tpt', ...Object.values(TECHNO_HOOK), ...HIPHOP_STYLES.map((id) => HIPHOP[id].hook), 'harmon', 'marimba', 'deepkeys'])];

// Every genre has several plausible ensembles. The seed chooses a player,
// register and articulation while the genre keeps its drum, harmony and room identity.
export const INSTRUMENTS = {
  swing: [[7, 1, 0, 0.35, 0.3], [13, 1, 0, 0.22, 0.25]],
  modal: [[7, 1, 0, 0.6, 0.3], [7, 1, 0, 0.45, 0.22]],
  bossa: [[13, 1, 0, 0.25, 0.2], [13, 1, 0, 0.23, 0.18], [8, 1, 0, 0.25, 0.18], [7, 1, 0, 0.32, 0.2]],
  jazzfunk: [[1, 5, 0, 0.18, 0.12], [1, 5, 0, 0.22, 0.1]],
  // voice, bass, octave, release, articulation
  hypnotic: [[6, 0, 0, 0.25, 0.25], [3, 3, 0, 0.38, 0.7], [2, 0, 0, 0.9, 0.2], [0, 0, 0, 0.28, 0.8]],
  industrial: [[6, 6, 0, 0.3, 0.75], [4, 6, 0, 0.35, 0.65], [0, 6, 0, 0.24, 0.55], [11, 6, 0, 0.65, 0.85]],
  acid: [[0, 0, 0, 0.35, 0.45], [5, 0, 1, 0.28, 0.8], [3, 0, 0, 0.4, 0.3], [6, 0, 0, 0.35, 0.75]],
  dub: [[0, 1, 0, 0.22, 0.18], [2, 1, 0, 0.3, 0.22], [3, 1, 0, 0.26, 0.2], [5, 1, 0, 0.2, 0.3]],
  peak: [[4, 8, 0, 0.3, 0.65], [6, 8, 0, 0.3, 0.75], [0, 8, 0, 0.22, 0.6], [2, 8, 1, 0.8, 0.8]],
  hardtechno: [[0, 3, 0, 0.45, 0.22], [0, 3, 1, 0.6, 0.18], [2, 3, 0, 0.65, 0.2], [2, 3, 1, 0.8, 0.15]],
  deephouse: PALETTE_INSTRUMENTS.deephouse,
  // Minimal is a felt Rhodes, a recorded piano, a dark dub chord or a slow pad over a round, filtered bass:
  // no bells, plucks or guitar, which read as toys against its dry clicks.
  minimal: [[1, 1, 0, 0.6, 0.2], [7, 1, 0, 0.7, 0.3], [2, 1, 0, 0.6, 0.2], [2, 1, 1, 0.9, 0.15]],
  ukg: [[3, 3, 0, 0.25, 0.45], [5, 3, 0, 0.75, 0.5], [4, 2, 1, 0.25, 0.85], [1, 2, 1, 0.4, 0.8]],
  euphoric: PALETTE_INSTRUMENTS.euphoric,
  // Neo-soul is a Rhodes/piano/guitar band; strings pad the changes; the horn section honked.
  neosoul: [[7, 5, 0, 1.6, 0.2], [1, 5, 0, 1.4, 0.25], [13, 5, 0, 0.75, 0.7], [10, 5, 0, 1.4, 0.2]],
  boombap: [[9, 1, 0, 0.7, 0.6], [7, 1, 0, 1.2, 0.2], [8, 1, 0, 0.6, 0.75], [10, 1, 0, 1.1, 0.3]],
  ...Object.fromEntries(HIPHOP_STYLES.map((id) => [id, HIPHOP[id].ensembles])),
  breaks: [[8, 0, 0, 0.6, 0.75], [5, 1, 1, 0.25, 0.85], [3, 0, 0, 0.55, 0.35], [1, 1, 1, 0.7, 0.5]],
  electro: [[0, 7, 0, 0.25, 0.7], [6, 7, 0, 0.4, 0.75], [5, 7, 0, 0.2, 0.9], [4, 7, 0, 0.3, 0.65]],
  dnb: PALETTE_INSTRUMENTS.dnb,
  trance: [[5, 9, 0, 0.35, 0.85], [0, 9, 1, 0.14, 0.7], [2, 9, 1, 1.2, 0.35], [4, 9, 1, 1.2, 0.15]],
  ambient: [[2, 1, 0, 2.4, 0.1], [10, 1, 1, 2.8, 0.15], [6, 1, 1, 2.2, 0.3], [1, 1, 1, 2.5, 0.15]],
  amapiano: [[7, 4, 0, 0.7, 0.35], [3, 4, 0, 0.55, 0.45], [8, 4, 0, 0.55, 0.8], [5, 4, 1, 0.25, 0.85]],
  afrobeats: [[8, 2, 0, 0.55, 0.8], [9, 1, 0, 0.55, 0.65], [1, 2, 1, 0.7, 0.45], [MARIMBA_STAB, 2, 0, 0.5, 0.5]],
  reggaeton: [[8, 2, 0, 0.45, 0.8], [5, 2, 1, 0.22, 0.9], [9, 1, 0, 0.45, 0.7], [3, 2, 1, 0.55, 0.45]],
  bailefunk: [[4, 2, 0, 0.3, 0.75], [4, 2, 0, 0.25, 0.85], [4, 2, 0, 0.4, 0.8], [4, 2, 1, 0.2, 0.9]],
  trap: [[10, 2, 1, 1.5, 0.2], [7, 2, 1, 0.75, 0.4], [6, 2, 0, 0.8, 0.7], [8, 2, 1, 0.5, 0.8], [0, 2, 1, 0.48, 0.12], [2, 2, 0, 1.8, 0.4]],
  drill: [[16, 2, 1, 1.4, 0.2], [16, 2, 0, 0.9, 0.45], [17, 2, 0, 0.5, 0.75], [6, 2, 1, 0.65, 0.8]],
  jerseyclub: [[0, 2, 1, 0.2, 0.75], [4, 2, 0, 0.2, 0.7], [8, 2, 1, 0.4, 0.8], [6, 2, 1, 0.5, 0.85]],
  hyperpop: [[0, 3, 1, 0.4, 0.85], [6, 2, 0, 0.3, 0.75], [5, 2, 1, 1.2, 0.2], [11, 3, 2, 0.65, 0.55]],
  // The song genres are recorded bands: piano, guitars (clean, driven, acoustic, jazz archtop, banjo, Gretsch twang), electric or upright bass, live kit.
  pop: [[7, 5, 0, 1, 0.4], [7, 5, 1, 1.3, 0.3], [8, 5, 0, 0.8, 0.6], [1, 5, 1, 1.2, 0.35]],
  rnb: [[7, 5, 1, 1.6, 0.2], [1, 5, 1, 1.5, 0.25], [13, 5, 1, 0.8, 0.6], [1, 1, 1, 1.4, 0.25]],
  rock: [[11, 5, 0, 0.35, 0.6], [11, 5, 1, 0.5, 0.7], [11, 1, 0, 0.6, 0.65], [11, 1, 1, 0.45, 0.75]],
  folk: [[12, 1, 0, 1.6, 0.3], [12, 5, 0, 1.4, 0.35], [7, 1, 0, 1.8, 0.2], [14, 1, 1, 1.2, 0.45]],
  country: [[12, 5, 1, 0.8, 0.5], [15, 5, 1, 0.7, 0.7], [14, 1, 1, 0.9, 0.45], [12, 5, 0, 0.85, 0.5]],
};

// A 2-bar call and answer: same rhythm both bars, the answer bends its ending (resolve or leave open).
// Deep House keys: a two-bar call and answer. The answer repeats the call's opening, then comes home to the root;
// each bar ends in rests, and the line stays between a fifth below and a fifth above middle C.
const DEEP_CALLS = [[[0, 2], [3, 1], [6, 2], [10, 3]], [[2, 1], [4, 2], [7, 1], [10, 2]], [[0, 3], [6, 1], [8, 2], [11, 2]], [[3, 2], [6, 2], [10, 1], [12, 2]], [[0, 1], [2, 1], [4, 3], [10, 2]], [[1, 2], [6, 1], [7, 2], [11, 2]]];
function deepCallAnswer(r, scale) {
  const deg = scale.length >= 7 ? scale.slice(0, 7) : scale.slice(0, scale.length - 1), N = deg.length;
  const semi = (d) => deg[((d % N) + N) % N] + 12 * Math.floor(d / N);
  const rh = pick(r, DEEP_CALLS), call = pick(r, [[4, 2, 3, 2], [2, 4, 3, 1], [4, 3, 2, 4], [0, 2, 4, 2]]);
  const answer = [call[0], call[1], pick(r, [1, 2, -1]), 0];
  const s = range(32, () => 0);
  rh.forEach(([i, l], j) => {
    s[i] = [semi(call[j]), l, j === 0 ? 0.9 : 0.78];
    s[16 + i] = [semi(answer[j]), j === 3 ? Math.min(14 - i, l + 2) : l, j === 3 ? 0.94 : 0.8];
  });
  return { v: 'deepkeys', o: 1, s, x: { space: 0.5, risk: 0.2, feel: 0.5, warmth: 0.6 } };
}

export function hookLine(r, style, scale) {
  if (Object.hasOwn(HIPHOP, style)) return hiphopMotif(HIPHOP[style], r, scale);
  const H = HOOKS[HOOK_STYLE[style]];
  if (!H) return null;
  const deg = scale.length >= 7 ? scale.slice(0, 7) : scale.slice(0, scale.length - 1);
  const N = deg.length;
  const semi = (d) => deg[((d % N) + N) % N] + 12 * Math.floor(d / N);
  const k = H.hits[0] + Math.floor(r() * (H.hits[1] - H.hits[0] + 1));
  const slots = new Set([r() < 0.6 ? 0 : pick(r, [2, 3, 6])]);
  for (let g = 0; slots.size < k && g < 200; g++) { const i = Math.floor(r() * 16); if (r() < H.w(i)) slots.add(i); }
  const pos = [...slots].sort((a, b) => a - b);
  let d = pick(r, [0, 2, 4]);
  const call = pos.map((i, j) => {
    if (j) d = Math.max(H.lo, Math.min(H.hi, d + (r() < H.leap ? pick(r, [-3, 3, 4, -4, 5]) : pick(r, [-1, 1, 1, -2, 2]))));
    const room = (pos[j + 1] ?? 16) - i;
    return [i, d, Math.max(1, Math.min(room, pick(r, H.len)))];
  });
  const s = range(32, () => 0);
  const lastD = call[call.length - 1][1];
  call.forEach(([i, dd, l], j) => {
    const arc = 0.72 + 0.22 * Math.sin(((j + 1) / (call.length + 1)) * Math.PI);
    s[i] = [semi(dd), l, j === 0 ? 0.86 : i % 4 === 0 ? 0.96 : arc];
    let a = dd;
    if (j === call.length - 1) a = lastD % N === 0 ? pick(r, [4, 2, -1]) : pick(r, [0, N]);
    else if (j === call.length - 2 && r() < 0.5) a = dd + pick(r, [1, -1]);
    const l2 = j === call.length - 1 ? Math.min(16 - i, l + pick(r, [0, 2, 4])) : l;
    s[16 + i] = [semi(a), Math.max(1, l2), j === call.length - 1 ? 0.98 : Math.max(0.68, arc - 0.04)];
  });
  const [space, risk, feel, warmth] = H.x;
  return { v: pick(r, H.v), o: H.o, s, x: { space, risk, feel, warmth } };
}

// The feeling GENERATE gives a style's song at a seed; scores carry their own expression.
// The feeling a GENERATE song plays: the one the listener asked for, else the seed's pick for the genre; scores take none.
export const songFeel = (style, seed, asked = null) => (FORMS[style] || style === 'repertoire' || !STYLES[style] ? null : isFeel(asked) ? asked : pickFeel(style, STYLES[style].family, seed));

// How well a progression carries a feeling, from its chord qualities: sad feelings lean on minor and borrowed
// chords (iv, bIII, bVI, bVII in a major key), happy ones on major chords, tense ones on suspended and dominant
// chords that keep the tonic away. Only ever weighs the genre's own progressions against each other.
const fitFeel = (prog, F, major) => {
  const n = prog.length || 1, share = (f) => prog.filter(f).length / n, iv = (h) => CHORDS[h.c]?.iv || [];
  const minor = share((h) => iv(h).includes(3) && !iv(h).includes(4));
  const borrowed = major ? share((h) => [3, 8, 10].includes(h.r) || (h.r === 5 && iv(h).includes(3) && !iv(h).includes(4))) : 0;
  const open = share((h) => [4, 5, 8, 12].includes(h.c) || (h.r === 7 && h.c !== 6)), home = share((h) => h.r === 0);
  // Opening on a minor chord (vi–IV–I–V) sounds sadder than opening on the tonic (I–V–vi–IV).
  const first = prog[0] ? (iv(prog[0]).includes(3) && !iv(prog[0]).includes(4) ? 0.5 : prog[0].r === 0 ? -0.5 : 0) : 0;
  return F.valence * (0.5 - minor - borrowed - first) + (F.tension - 0.4) * (open - home / 2);
};
// A seeded draw from `items`, weighted toward the ones that suit the feeling (one r() draw, like pick()).
const feelPick = (x, items, F, major) => {
  const w = items.map((p) => Math.exp(4 * fitFeel(p, F, major))), sum = w.reduce((a, b) => a + b, 0);
  let t = x * sum;
  for (let i = 0; i < items.length; i++) if ((t -= w[i]) < 0) return i;
  return items.length - 1;
};
// Dark techno sits in phrygian (the flat second over the pedal); every other genre keeps its own mode.
const feelMode = (style, feel, scaleName) => (feel === 'dark' && PEDAL.has(style) && (scaleName === 'minor' || scaleName === 'phrygian') ? 'phrygian' : null);

// Deep house's chorus voicing: ninths over the minor and dub chords, the major seventh opened to a ninth.
const deepChorus = ({ r, c }) => ({ r, c: (r === 7 ? c : ({ 0: 2, 1: 2, 3: 2, 7: 9 })[c] ?? c) });

// The melody shape a feeling asks for (js/melody.js writeMelody).
const feelShape = (F) => (F ? { reg: F.mel.reg, leap: F.mel.leap, arousal: F.arousal } : null);

// Returns { pattern, params, master, bpm } — params/master are partial overrides.
// With a `feel` (js/feel.js) the tempo, progression, mode and melody shape follow the feeling inside the genre's idiom,
// and `scale` is returned when the mode changed.
export function generate(style, seed = Date.now(), scaleName = 'minor', { feel = null, keepScale = false } = {}) {
  return generatePattern(style, seed, scaleName, false, feel, keepScale);
}

function generatePattern(style, seed, scaleName, starter, feel = null, keepScale = false) {
  const r = rng(seed);
  const F = !FORMS[style] && style !== 'repertoire' && style !== 'bossa' && style !== 'jazzfunk' && isFeel(feel) ? FEELS[feel] : null;
  const mode = F && !keepScale && feelMode(style, feel, scaleName);
  if (mode) scaleName = mode;
  const musicalScale = SCALES[MAJOR_STYLES.has(style) && scaleName === 'minor' ? 'major' : scaleName]?.notes || SCALES.minor.notes;
  const P = emptyPattern();
  const S = P.steps;
  const params = { kick: {}, acid: { edge: 0 }, stab: { tine: 1 }, perc: {}, ch: {}, oh: {}, ride: {}, clap: {}, snare: {}, vox: {} };
  let swing;
  const master = {};
  const hiphop = Object.hasOwn(HIPHOP, style) ? HIPHOP[style] : null;
  let hiphopHook;
  const [lo, hi] = STYLES[style].bpm;
  // A feeling sets the tempo, give or take 15% of the style's range on its own seeded stream.
  const x0 = r(), jitter = F ? (rng(Math.imul((seed | 0) ^ 0x7f4a7c15, 0x165667b1) ^ 0x2545f491)() - 0.5) * 0.3 : 0;
  // ...but never so fast that the longest form (MAX_SONG_BARS) runs under a full song (D&B's top end).
  const bpm = F ? Math.max(lo, Math.min(Math.round(lo + Math.max(0, Math.min(1, F.tempo + jitter)) * (hi - lo)), Math.floor((MAX_SONG_BARS * 240) / LENGTHS.song.lo)))
    : Math.round(lo + x0 * (hi - lo));
  if (isJazz(style)) return generateJazz(style, seed, bpm, INSTRUMENTS[style], STYLE_POCKET[style],
    F ? (x, progs) => feelPick(x, progs, F, keepScale ? musicalScale.includes(4) : style === 'swing') : null,
    keepScale ? scaleName : null);
  if (style === 'repertoire') return generateRepertoire(r, P, params, master);
  if (FORMS[style]) return generateClassical(style, seed, scaleName, r, P, params, master, bpm);

  S.kick = range(STEPS, (i) => (i % 4 === 0 ? (i === 0 ? 2 : 1) : 0));
  const offbeatOH = range(STEPS, (i) => (i % 4 === 2 ? 1 : 0));
  const hatTemplates = [
    range(STEPS, (i) => (i % 4 === 2 ? 2 : 1)),
    range(STEPS, (i) => (i % 4 === 0 ? 0 : i % 4 === 2 ? 2 : 1)),
    range(STEPS, (i) => (i % 2 === 1 ? 1 : 0)),
    range(STEPS, (i) => ([1, 3, 6, 7, 9, 11, 14, 15].includes(i) ? (i % 4 === 3 ? 2 : 1) : 0)),
  ];

  if (hiphop) {
    hiphopGroove(hiphop, r, musicalScale, S, params, master);
    hiphopHook = hookLine(r, style, musicalScale);
    swing = hiphop.swing;
  } else if (style === 'hypnotic') {
    S.ch = pick(r, hatTemplates);
    S.oh = offbeatOH;
    S.ride = r() < 0.6 ? range(STEPS, (i) => (i % 4 === 2 ? 1 : 0)) : range(STEPS, (i) => (i % 2 === 0 ? 0 : 1));
    S.perc = pad16(euclid(pick(r, [3, 5, 7]), 16, Math.floor(r() * 8)));
    P.len.perc = pick(r, [12, 14, 15, 16]);
    S.acid = rollingBass(r);
    S.stab = pad16([0, 0, 0, 1]);
    P.len.stab = pick(r, [7, 11, 13]);
    if (r() < 0.5) S.clap[12] = 1;
    Object.assign(params.kick, { tune: 44 + r() * 6, decay: 0.5 + r() * 0.25, drive: 0.35, rumble: 0.45, punch: 0.5 });
    const bassShade = r();
    Object.assign(params.acid, starter
      ? { wave: 0.15, cutoff: 180 + bassShade * 120, reso: 8, envmod: 0.35, decay: 0.18, accent: 0.4, drive: 0.35 }
      : { wave: 0.32, cutoff: 180 + bassShade * 90, reso: 0.55, envmod: 0.17, decay: 0.065, accent: 0.4, drive: 0.16 });
    Object.assign(params.stab, { chord: pick(r, [1, 3, 4]), cutoff: 1100, decay: 0.22, env: 0.4 });
    Object.assign(params.perc, { tune: 180 + r() * 300, metal: 0.4, bend: 0.3 });
    master.duck = 0.55;
  } else if (style === 'industrial') {
    if (r() < 0.5) S.kick[14] = 1; else S.kick[15] = 1;
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 2 : 1));
    S.oh = offbeatOH;
    S.ride = range(STEPS, (i) => (i % 2 ? 1 : 0));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    for (let k = 0; k < 3; k++) S.snare[pick(r, [3, 7, 10, 11, 13, 15])] = 1;
    S.perc = pad16(euclid(5, 16, Math.floor(r() * 16)));
    P.len.perc = pick(r, [15, 16]);
    S.stab = pad16(pick(r, [[0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1], [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]]));
    if (r() < 0.5) S.acid = acidLine(r, { density: 0.45, scale: [0, 0, ...musicalScale], accent: 0.5, slide: 0.1 });
    Object.assign(params.kick, { tune: 40 + r() * 6, decay: 0.75, drive: 0.85, rumble: 0.7, punch: 0.7, click: 0.5 });
    Object.assign(params.clap, { tone: 900, decay: 0.35 });
    Object.assign(params.perc, { tune: 90 + r() * 120, metal: 0.8, noise: 0.5, bend: 0.7 });
    Object.assign(params.acid, { wave: 0.65, cutoff: 720, reso: 3.5, envmod: 0.43, drive: 0.31, decay: 0.19 });
    master.duck = 0.6; master.drive = 0.35;
  } else if (style === 'acid') {
    S.ch = pick(r, hatTemplates);
    S.oh = offbeatOH;
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.perc = pad16(euclid(3, 16, Math.floor(r() * 8)));
    S.stab = pad16(pick(r, [[0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1]]));
    S.acid = acidLine(r, { density: 0.75, accent: 0.35, slide: 0.25, scale: [0, 0, ...musicalScale] });
    Object.assign(params.kick, { tune: 48, decay: 0.45, drive: 0.4, rumble: 0.25 });
    Object.assign(params.acid, { wave: r() < 0.7 ? 0 : 1, cutoff: 255 + r() * 195, reso: 17, envmod: 0.81, decay: 0.245, accent: 0.8, drive: 0.57 });
    master.duck = 0.45;
  } else if (style === 'dub') {
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 1 : 0));
    S.ride = range(STEPS, (i) => (i % 2 ? 1 : 0));
    S.perc = pad16(euclid(3, 16, 2));
    P.len.perc = 12;
    S.stab = pad16(pick(r, [[0, 0, 0, 1, 0, 0, 1], [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1]]));
    S.acid = range(STEPS, (i) => (i % 4 === 2 ? { on: true, n: 0, a: false, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 47, decay: 0.6, drive: 0.15, rumble: 0.5, click: 0.15 });
    Object.assign(params.stab, { chord: pick(r, [1, 2]), cutoff: 900 + r() * 600, reso: 0.6, decay: 0.24, env: 0.2, detune: 5 });
    Object.assign(params.acid, { wave: 0.4, cutoff: 140, reso: 4, envmod: 0.2, decay: 0.3, drive: 0.2, accent: 0.2 });
    master.duck = 0.65; master.dlyTime = 2; master.dlyFb = 0.62;
  } else if (style === 'peak') {
    S.kick[0] = 2;
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 2 : 1));
    S.oh = offbeatOH;
    S.ride = range(STEPS, () => 1);
    S.clap = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]);
    S.snare = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    S.perc = pad16(euclid(7, 16, Math.floor(r() * 16)));
    S.stab = pad16(pick(r, [[0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0, 0, 1]]));
    S.acid = acidLine(r, { density: 0.8, scale: [0, 0, ...musicalScale], accent: 0.4, slide: 0.15, jump: 0.3 });
    Object.assign(params.kick, { tune: 50, decay: 0.42, drive: 0.75, punch: 0.75, rumble: 0.4, click: 0.45 });
    Object.assign(params.acid, { wave: 0.72, cutoff: 1060, reso: 1.5, envmod: 0.24, decay: 0.11, accent: 0.4, drive: 0.22 });
    master.duck = 0.5; master.drive = 0.45;
  } else if (style === 'euphoric') {
    const twoStep = r() < 0.5;
    S.kick = twoStep ? pad16([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]) : S.kick;
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    if (twoStep) S.snare = pad16([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 2 : i % 2 ? 1 : 0));
    if (r() < 0.5) S.oh = offbeatOH;
    S.perc = pad16(euclid(3, 16, Math.floor(r() * 8)));
    S.stab = pad16(pick(r, [[1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0, 0, 0, 1]]));
    S.vox = pad16(pick(r, [[0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], [2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1], [0, 0, 1, 1, 0, 0, 1, 0, 0, 1, 0, 0, 2, 0, 1]]));
    S.acid = range(STEPS, (i) => ([2, 6, 10, 14].includes(i) || (i === 11 && r() < 0.6)
      ? { on: true, n: i === 10 ? pick(r, [0, musicalScale[3], musicalScale[4]]) : 0, a: false, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 50, decay: 0.5, drive: 0.2, rumble: 0.1, punch: 0.6, click: 0.3 });
    Object.assign(params.stab, { chord: pick(r, [2, 4, 7, 9, 10]), octave: 0, cutoff: 2400 + r() * 1600, reso: 3, decay: 0.9 + r() * 0.6, env: 0.25, detune: PALETTE_DEFAULTS.euphoric.detune, rev: 0.5, dly: 0.3 });
    Object.assign(params.vox, { slice: Math.floor(r() * 8), scatter: 0.4 + r() * 0.5, melody: 0.5 + r() * 0.4, length: pick(r, [0.5, 1, 1.5]), tone: 6500, rev: 0.35, dly: 0.28 });
    Object.assign(params.acid, { wave: 0.1, cutoff: 220, reso: 2, envmod: 0.15, decay: 0.35, drive: PALETTE_DEFAULTS.euphoric.drive, accent: 0.2 });
    master.duck = 0.8; master.revLevel = 0.8; master.dlyTime = 1; master.dlyFb = 0.38;
    swing = twoStep ? 0.28 : 0.14;
  } else if (style === 'hardtechno') {
    const color = ((seed >>> 0) ^ (seed >>> 2)) & 3;
    const bass = [[2, 6, 10, 14], [2, 3, 6, 10, 11, 14], [2, 6, 7, 10, 14, 15], [2, 3, 6, 7, 10, 14]][color];
    S.kick = range(STEPS, (i) => (i % 4 === 0 ? 2 : 0));
    S.oh = offbeatOH;
    S.ch = range(STEPS, (i) => (i % 2 ? 1 : 0));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.perc = pad16(euclid([3, 5, 7, 5][color], 16, Math.floor(r() * 16)));
    S.stab = pad16(pick(r, [[0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1], [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]]));
    S.acid = range(STEPS, (i) => (bass.includes(i) ? { on: true, n: 0, a: i % 4 === 2, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: [47, 49, 46, 51][color], decay: [0.42, 0.37, 0.48, 0.4][color], drive: 0.9, punch: 0.8, click: 0.3, rumble: 0.68 });
    Object.assign(params.perc, { tune: [210, 260, 230, 285][color], metal: [0.3, 0.42, 0.36, 0.48][color], noise: 0.25, bend: 0.35, level: 0.3 });
    Object.assign(params.acid, { wave: 0.55, cutoff: [210, 280, 240, 190][color], reso: 2.5, envmod: 0.25, decay: 0.18, drive: 0.75 });
    Object.assign(params.stab, { cutoff: 850, reso: 0.8, detune: 9, rev: 0.22, dly: 0.12 });
    Object.assign(params.clap, { tone: 950, decay: 0.2, level: 0.45 });
    Object.assign(params.ch, { tune: 1, decay: 0.055, level: 0.4 });
    Object.assign(params.oh, { tune: 1, decay: 0.26, level: 0.34 });
    master.duck = 0.7; master.drive = 0.08;
  } else if (style === 'deephouse') {
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 1 : 0));
    // A hand shaker playing every 16th; the HOUSE pocket decides which ones it leans on
    S.perc = range(STEPS, (i) => (i % 4 === 1 && r() < 0.3 ? 0 : 1));
    S.oh = range(STEPS, (i) => (i % 4 === 2 && r() < 0.4 ? 1 : 0));
    S.ride = range(STEPS, (i) => (i % 2 ? 1 : 0));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.stab = pad16(pick(r, [[0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1], [0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]]));
    S.acid = range(STEPS, (i) => ([0, 3, 7, 10].includes(i) ? { on: true, n: i === 7 ? musicalScale[4] : i === 10 ? musicalScale[2] : 0, a: false, s: i === 3 } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 51, decay: 0.38, drive: 0.15, rumble: 0.1, punch: 0.45, click: 0.2 });
    Object.assign(params.stab, { voice: 1, chord: pick(r, [1, 2]), cutoff: 1300 + r() * 500, reso: 2, decay: 0.7, env: 0.3, detune: PALETTE_DEFAULTS.deephouse.detune, rev: 0.4, dly: 0.25 });
    master.humanize = 0.32; master.warmth = 0.22; master.room = 0.2;
    Object.assign(params.acid, { wave: 0.05, cutoff: 260, reso: 2, envmod: 0.12, decay: 0.4, drive: PALETTE_DEFAULTS.deephouse.drive, accent: 0.2 });
    Object.assign(params.ride, { tone: 6000, decay: 0.6 });
    Object.assign(params.ch, { tone: 8500 });
    Object.assign(params.oh, { tone: 8000 });
    master.duck = 0.6; master.revLevel = 0.6;
    swing = 0.3;
  } else if (style === 'minimal') {
    S.kick = range(STEPS, (i) => (i % 4 === 0 ? 1 : 0));
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 1 : 0));
    // A soft shaker on a Euclidean loop that drifts against the bar, not a clicking sine clave.
    S.perc = pad16(euclid(pick(r, [5, 7]), 16, Math.floor(r() * 16)));
    P.len.perc = pick(r, [11, 13, 15]);
    S.snare = pad16([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]);
    S.clap[12] = 1;
    S.acid = range(STEPS, (i) => ([2, 10].includes(i) ? { on: true, n: i === 10 ? musicalScale[3] : 0, a: false, s: false } : emptyAcidStep()));
    S.stab = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    P.len.stab = 13;
    Object.assign(params.kick, { tune: 58, decay: 0.24, drive: 0.05, rumble: 0, punch: 0.6, click: 0.35, level: 0.78 });
    Object.assign(params.perc, { tune: 300, decay: 0.08, noise: 0.35, level: 0.42 });
    Object.assign(params.snare, { tune: 240, snappy: 0.15, decay: 0.08, level: 0.5 });
    Object.assign(params.ch, { decay: 0.12, tone: 8000, level: 0.48 });
    // A soft ride on the off-beats in the full groove gives the top end air without a bright lead.
    S.ride = range(STEPS, (i) => (i % 4 === 2 ? 1 : 0));
    Object.assign(params.ride, { decay: 0.5, tone: 7000, level: 0.22 });
    // A round bass with some edge for definition, barely resonant, the filter only opening a little on each note.
    Object.assign(params.acid, { wave: 0.3, cutoff: 1400, edge: 0.5, reso: 1.5, envmod: 0.3, decay: 0.12, drive: 0.1, accent: 0.1, level: 0.37 });
    Object.assign(params.stab, { chord: pick(r, [1, 2, 3]), cutoff: 1900, reso: 0.4, decay: 0.45, env: 0.45, detune: 4, level: 0.55, dly: 0.45, rev: 0.4 });
    // Clean master bus: the saturator's intermodulation of the held chords lands as faint tones at 2-2.5 kHz.
    master.duck = 0.3; master.revLevel = 0.35; master.drive = 0;
    swing = 0.04;
  } else if (style === 'ukg') {
    S.kick = pad16([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]);
    S.snare = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 2 ? (i % 4 === 3 ? 2 : 1) : 0));
    S.oh = range(STEPS, (i) => (i === 6 || i === 14 ? 1 : 0));
    S.perc = pad16([0, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]);
    S.stab = pad16(pick(r, [[0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1], [1, 0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 1]]));
    S.vox = pad16(pick(r, [[0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1], [0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1]]));
    S.acid = range(STEPS, (i) => ([0, 7, 10].includes(i) ? { on: true, n: i === 7 ? musicalScale[4] : 0, a: i === 0, s: i === 7 } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 50, decay: 0.45, drive: 0.25, rumble: 0.2 });
    Object.assign(params.snare, { tune: 220, snappy: 0.8, decay: 0.15 });
    Object.assign(params.stab, { chord: pick(r, [1, 2, 7]), cutoff: 2200, reso: 4, decay: 0.25, env: 0.5, detune: 6 });
    Object.assign(params.vox, { scatter: 0.8, melody: 0.7, length: 0.5, tone: 7000 });
    Object.assign(params.acid, { wave: 0.95, cutoff: 500, reso: 8, envmod: 0.45, decay: 0.3, drive: 0.4 });
    master.duck = 0.65;
    swing = 0.34;
  } else if (style === 'neosoul' || style === 'boombap') {
    const soul = style === 'neosoul';
    S.kick = pad16(pick(r, soul ? [[2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1], [2, 0, 0, 1, 0, 0, 0, 0, 0, 1, 1]] : [[2, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1], [2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]]));
    S.snare = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]).map((v, i) => v || ([3, 7, 10, 15].includes(i) && r() < 0.55 ? 1 : 0));
    S.clap = soul ? range(STEPS, () => 0) : pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? (i % 4 === 0 ? 2 : 1) : (r() < 0.35 ? 1 : 0)));
    // The pocket lives on the hats; a recorded ride stacked on top of them pinged like a machine.
    S.ride = range(STEPS, () => 0);
    S.stab = pad16(pick(r, [[1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1], [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]]));
    S.acid = range(STEPS, (i) => (i % 4 === 0 || (i % 4 === 3 && r() < 0.5) ? { on: true, n: pick(r, [0, musicalScale[2], musicalScale[4], musicalScale[6] ?? 10]), a: i === 0, s: r() < 0.25 } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 52, decay: soul ? 0.5 : 0.35, drive: soul ? 0.2 : 0.45, rumble: 0, punch: 0.55, click: soul ? 0.15 : 0.4 });
    // A neo-soul snare is a fat, damped backbeat; an open, ringing one clanks under Rhodes and guitar.
    Object.assign(params.snare, { tune: soul ? 190 : 170, snappy: soul ? 0.25 : 0.75, decay: soul ? 0.12 : 0.22 });
    Object.assign(params.ch, { decay: 0.05, tone: soul ? 2400 : 4800, level: soul ? 0.5 : 0.62, rev: 0.1 });
    Object.assign(params.ride, { tone: 3800, decay: 1.4, level: 0.5, rev: 0.15 });
    Object.assign(params.kick, { level: 1.05 });
    Object.assign(params.snare, { level: 0.8, rev: 0.22 });
    Object.assign(params.stab, { voice: 1, chord: pick(r, soul ? [2, 9, 10, 7] : [1, 2, 7]), octave: 0, cutoff: soul ? 1500 : 1100, reso: 1, decay: 1.4, env: soul ? 0.35 : 0.2, detune: soul ? 14 : 6, rev: 0.3, dly: 0.1, level: 0.55 });
    Object.assign(params.acid, { voice: 1, wave: 0.05, tune: -12, cutoff: 320, reso: 1, envmod: 0.1, decay: 0.5, drive: 0.3, accent: 0.15, level: 0.95, dly: 0 });
    Object.assign(params.vox, { scatter: 0.6, melody: 0.8, length: 2, tone: 4500 });
    master.humanize = soul ? 0.9 : 0.6; master.warmth = soul ? 0.4 : 0.35; master.kit = 1; master.room = soul ? 0.5 : 0.4;
    master.duck = 0; master.drive = soul ? 0.08 : 0.15; master.revLevel = 0.5;
    swing = soul ? 0.58 : 0.42;
  } else if (style === 'breaks') {
    S.kick = pad16([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.snare = pad16([0, 0, 0, 0, 2, 0, 0, 1, 0, 1, 0, 0, 2, 0, 0, 0]);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? 1 : 0));
    S.oh = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.perc = pad16(euclid(3, 16, 3));
    S.acid = acidLine(r, { density: 0.45, scale: [0, 0, ...musicalScale], accent: 0.3, slide: 0.2 });
    S.stab = pad16([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    Object.assign(params.kick, { tune: 50, decay: 0.4, drive: 0.5, punch: 0.75, rumble: 0.1 });
    Object.assign(params.snare, { tune: 190, snappy: 0.85, decay: 0.2 });
    Object.assign(params.stab, { chord: pick(r, [0, 5, 6]), cutoff: 2600, decay: 0.15, env: 0.6 });
    Object.assign(params.acid, { wave: 0.4, cutoff: 600, reso: 14, envmod: 0.55, decay: 0.18, drive: 0.6 });
    master.duck = 0.45; master.drive = 0.4;
    swing = 0.12;
  } else if (style === 'electro') {
    S.kick = pad16(pick(r, [[2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1], [2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1]]));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, () => 1);
    S.perc = pad16([0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0]);
    S.acid = acidLine(r, { density: 0.6, scale: [0, 0, 0, ...musicalScale], accent: 0.4, slide: 0.05, jump: 0.35 });
    Object.assign(params.kick, { tune: 42, decay: 1.2, drive: 0.35, punch: 0.6, rumble: 0, click: 0.6 });
    Object.assign(params.ch, { decay: 0.02, tone: 9000 });
    Object.assign(params.perc, { tune: 900, decay: 0.08, metal: 0.95, bend: 0.2 });
    Object.assign(params.acid, { wave: 0.86, cutoff: 700, reso: 2, envmod: 0.22, decay: 0.09, drive: 0.2 });
    master.duck = 0.2; master.dlyTime = 0;
  } else if (style === 'dnb') {
    S.kick = pad16([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.snare = pad16([0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? 1 : r() < 0.3 ? 1 : 0));
    S.ride = range(STEPS, (i) => (i % 4 === 2 ? 1 : 0));
    S.perc = range(STEPS, (i) => (i % 2 ? 1 : 0));
    S.acid = range(STEPS, (i) => ([0, 6, 10].includes(i) ? { on: true, n: i === 6 ? musicalScale[2] : 0, a: false, s: i === 6 } : emptyAcidStep()));
    S.stab = pad16([1]);
    Object.assign(params.kick, { tune: 55, decay: 0.3, drive: 0.4, punch: 0.85, rumble: 0, click: 0.6 });
    Object.assign(params.snare, { tune: 240, snappy: 0.9, decay: 0.18 });
    Object.assign(params.acid, { wave: 0, tune: -12, cutoff: 160, reso: 1, envmod: 0.05, decay: 0.9, drive: PALETTE_DEFAULTS.dnb.drive });
    Object.assign(params.stab, { chord: 1, cutoff: 1800, decay: 2.2, env: 0.1, rev: 0.6 });
    master.duck = 0.5; master.revLevel = 0.5;
  } else if (style === 'trance') {
    S.oh = offbeatOH;
    S.ch = range(STEPS, () => 1);
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.acid = range(STEPS, (i) => (i % 4 === 0 ? emptyAcidStep() : { on: true, n: i >= 8 ? musicalScale[5] - 12 : 0, a: i % 4 === 2, s: false }));
    S.stab = range(STEPS, (i) => (i % 2 === 0 ? (i % 4 === 0 ? 2 : 1) : 0));
    Object.assign(params.kick, { tune: 49, decay: 0.45, drive: 0.4, punch: 0.65 });
    Object.assign(params.stab, { chord: pick(r, [0, 4, 7]), octave: 1, cutoff: 3200, reso: 6, decay: 0.12, env: 0.4, detune: 34, rev: 0.45, dly: 0.35 });
    Object.assign(params.acid, { wave: 0.35, cutoff: 160, reso: 2, envmod: 0.66, decay: 0.044, accent: 0.4, drive: 0.08 });
    master.duck = 0.75; master.revLevel = 0.75; master.dlyTime = 2; master.dlyFb = 0.45;
  } else if (style === 'ambient') {
    S.kick = range(STEPS, () => 0);
    S.ch = range(STEPS, (i) => (i % 8 === 6 ? 1 : 0));
    S.perc = pad16(euclid(2, 16, 5));
    S.stab = pad16([1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.vox = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.acid = range(STEPS, (i) => (i === 0 ? { on: true, n: 0, a: false, s: false } : emptyAcidStep()));
    Object.assign(params.stab, { chord: pick(r, [2, 4, 9, 10]), cutoff: 900, reso: 2, decay: 2.5, env: 0.1, detune: 20, rev: 0.8, dly: 0.5 });
    Object.assign(params.vox, { scatter: 0.9, melody: 0.9, length: 4, tone: 3000, rev: 0.7 });
    Object.assign(params.perc, { tune: 600, decay: 0.6, metal: 0.7, noise: 0.1, rev: 0.6 });
    Object.assign(params.acid, { wave: 0, tune: -12, cutoff: 120, reso: 0, envmod: 0, decay: 1.2, drive: 0 });
    master.duck = 0; master.revLevel = 1; master.dlyFb = 0.7;
  } else if (style === 'amapiano') {
    S.kick = range(STEPS, (i) => (i % 4 === 0 ? (i === 0 ? 2 : 1) : 0));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 1 : 0));
    S.perc = range(STEPS, (i) => (i % 4 === 2 ? 2 : 1));
    const log = pick(r, [[3, 6, 10, 14], [2, 6, 9, 12, 14], [3, 7, 10, 11, 15]]);
    S.acid = range(STEPS, (i) => (log.includes(i) ? { on: true, n: pick(r, [0, 0, musicalScale[2], musicalScale[4], 12]), a: i === log[0], s: r() < 0.2 } : emptyAcidStep()));
    S.stab = pad16([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    Object.assign(params.kick, { tune: 48, decay: 0.4, drive: 0.1, punch: 0.4, click: 0.15, rumble: 0 });
    Object.assign(params.clap, { level: 0.6 });
    Object.assign(params.perc, { tune: 320, decay: 0.09, noise: 0.5 });
    Object.assign(params.stab, { chord: pick(r, [2, 9]), octave: 0, cutoff: 1600, decay: 1.1, env: 0.3, detune: 8, rev: 0.35 });
    Object.assign(params.acid, { tune: 0, cutoff: 700, decay: 0.45, drive: 0.2, accent: 0.5, level: 0.5 });
    master.duck = 0.3; master.humanize = 0.3; master.revLevel = 0.5;
    swing = 0.22;
  } else if (style === 'afrobeats') {
    S.kick = pad16(pick(r, [[2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1], [2, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 1]]));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.snare = pad16([0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 1]);
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 2 : 1));
    S.perc = pad16(euclid(5, 16, 2));
    S.stab = pad16(pick(r, [[0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1], [1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1]]));
    S.acid = range(STEPS, (i) => ([0, 6, 8, 11].includes(i) ? { on: true, n: i === 8 ? musicalScale[4] - 12 : i === 11 ? musicalScale[2] : 0, a: i === 0, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 50, decay: 0.42, drive: 0.15, punch: 0.55, click: 0.25, rumble: 0 });
    Object.assign(params.snare, { tune: 420, snappy: 0.15, decay: 0.05, level: 0.55 });
    Object.assign(params.ch, { decay: 0.03, tone: 7000, level: 0.5 });
    Object.assign(params.perc, { tune: 240, decay: 0.2, noise: 0.35, bend: 0.2 });
    Object.assign(params.stab, { chord: pick(r, [7, 10]), octave: 0, cutoff: 3000, decay: 0.5, env: 0.4, rev: 0.3, dly: 0.25, level: 0.4 });
    Object.assign(params.acid, { tune: 0, cutoff: 300, decay: 0.6, drive: 0.2, level: 0.85 });
    master.duck = 0.25; master.humanize = 0.35;
    swing = 0.36;
  } else if (style === 'reggaeton') {
    S.kick = range(STEPS, (i) => (i % 4 === 0 ? (i === 0 ? 2 : 1) : 0));
    S.snare = pad16([0, 0, 0, 2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1, 0]);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? 1 : 0));
    S.perc = pad16([0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1]);
    S.stab = pad16([1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.acid = range(STEPS, (i) => ([0, 3, 8, 11].includes(i) ? { on: true, n: 0, a: i === 0, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 46, decay: 0.6, drive: 0.3, punch: 0.6, click: 0.3, rumble: 0 });
    Object.assign(params.snare, { tune: 300, snappy: 0.55, decay: 0.09, level: 1 });
    Object.assign(params.perc, { tune: 260, decay: 0.15 });
    Object.assign(params.stab, { chord: pick(r, [0, 1]), octave: 1, cutoff: 2200, decay: 0.6, env: 0.3, dly: 0.2, level: 0.35 });
    Object.assign(params.acid, { tune: 0, cutoff: 500, decay: 0.35, drive: 0.35 });
    master.duck = 0.4;
    swing = 0.04;
  } else if (style === 'bailefunk') {
    S.kick = pad16(pick(r, [[2, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1], [2, 0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 1, 0, 0, 1]]));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? 1 : 0));
    S.perc = [...FUNK_HANDS[0]];
    S.vox = [...FUNK_VOX[0]];
    S.acid = range(STEPS, (i) => (i === 0 || i === 8 ? { on: true, n: 0, a: true, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 46, decay: 0.7, drive: 0.6, punch: 0.8, click: 0.4, rumble: 0.3 });
    Object.assign(params.clap, { tone: 1400, decay: 0.2 });
    Object.assign(params.perc, { tune: 220, decay: 0.18, noise: 0.6, bend: 0.3 });
    Object.assign(params.vox, { scatter: 0.9, melody: 0.3, length: 0.5, tone: 6000 });
    Object.assign(params.acid, { tune: 0, cutoff: 300, decay: 0.8, drive: 0.6 });
    master.duck = 0.3; master.drive = 0.35;
    swing = 0.1;
  } else if (style === 'trap') {
    S.kick = pad16(pick(r, [[2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1], [2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1]]));
    S.clap = pad16([0, 0, 0, 0, 0, 0, 0, 0, 2]);
    S.snare = pad16([0, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 4 === 0 ? 2 : r() < 0.88 ? 1 : 0));
    S.stab = pad16([1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.acid = range(STEPS, (i) => ([0, 7, 10].includes(i) ? { on: true, n: i === 10 ? 12 : 0, a: i === 0, s: i >= 7 } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 52, decay: 0.3, drive: 0.4, punch: 0.8, click: 0.5, rumble: 0 });
    Object.assign(params.clap, { tone: 1200, decay: 0.25 });
    Object.assign(params.ch, { decay: 0.025, tone: 8000, level: 0.5 });
    Object.assign(params.stab, { chord: pick(r, [0, 8]), octave: 1, cutoff: 3000, decay: 0.8, env: 0.2, rev: 0.4, dly: 0.3 });
    Object.assign(params.acid, { tune: 0, cutoff: 400, decay: 0.9, drive: 0.4, accent: 0.4 });
    master.duck = 0.2;
    swing = 0.02;
  } else if (style === 'drill') {
    S.kick = pad16(pick(r, [[2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], [2, 0, 0, 0, 0, 0, 0, 0, 0, 1]]));
    S.snare = pad16([0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1]).map((v, i) => v || (i === 11 && r() < 0.5 ? 1 : 0));
    S.clap = pad16([0, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = pad16([2, 0, 0, 1, 0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 1]);
    S.perc = pad16([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.stab = pad16([1]);
    S.acid = range(STEPS, (i) => ([0, 3, 6, 11, 12].includes(i) ? { on: true, n: pick(r, [0, 0, musicalScale[2], 12, musicalScale[4] - 12]), a: i === 0, s: i === 11 } : emptyAcidStep()));
    // The pickup has to touch its destination, and octave doubles fold to the same 808 pitch.
    const pitchClass = (n) => (n + 12) % 12;
    if (pitchClass(S.acid[11].n) === pitchClass(S.acid[12].n)) S.acid[11].n = pitchClass(S.acid[12].n) ? 0 : 7;
    Object.assign(params.kick, { tune: 50, decay: 0.17, drive: 0.35, punch: 0.75, click: 0.45, rumble: 0 });
    Object.assign(params.snare, { tune: 211, snappy: 0.64, decay: 0.15, level: 0.96 });
    params.clap.level = 0.23;
    Object.assign(params.perc, { tune: 800, decay: 0.05, metal: 0.6 });
    Object.assign(params.stab, { chord: pick(r, [0, 8]), cutoff: 1400, decay: 2, env: 0.3, rev: 0.6 });
    Object.assign(params.acid, { tune: 0, cutoff: 350, decay: 1, drive: 0.2, level: 0.45 });
    master.duck = 0.15; master.kit = KIT_BACKBEAT;
    swing = 0;
  } else if (style === 'jerseyclub') {
    S.kick = pad16(pick(r, [[2, 0, 0, 0, 2, 0, 0, 1, 0, 0, 1, 0, 2], [2, 0, 0, 1, 0, 0, 1, 0, 2, 0, 0, 0, 1, 0, 1]]));
    S.clap = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? 1 : 0));
    S.vox = pad16(pick(r, [[0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1], [1, 0, 1, 0, 0, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, 1]]));
    S.stab = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.acid = range(STEPS, (i) => (i === 0 || i === 7 ? { on: true, n: 0, a: i === 0, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 54, decay: 0.3, drive: 0.5, punch: 0.85, click: 0.6, rumble: 0 });
    Object.assign(params.clap, { tone: 1500, decay: 0.15 });
    Object.assign(params.vox, { scatter: 0.95, melody: 0.5, length: 0.5, tone: 7500 });
    Object.assign(params.stab, { chord: 1, cutoff: 2000, decay: 0.15, env: 0.6 });
    Object.assign(params.acid, { tune: 0, cutoff: 400, decay: 0.25, drive: 0.4 });
    master.duck = 0.35;
    swing = 0.08;
  } else if (style === 'hyperpop') {
    S.kick = pad16([2, 0, 0, 0, 0, 0, 1, 0, 1]);
    S.clap = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]);
    S.snare = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1]);
    S.ch = range(STEPS, (i) => (i % 4 === 2 ? 2 : 1));
    S.stab = range(STEPS, (i) => (i % 2 === 0 ? (i % 4 === 0 ? 2 : 1) : 0));
    S.vox = pad16(pick(r, [[0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 1], [1, 0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 1]]));
    S.acid = range(STEPS, (i) => ([0, 6, 8, 14].includes(i) ? { on: true, n: i === 14 ? 12 : 0, a: i === 0, s: i === 14 } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 54, decay: 0.35, drive: 0.7, punch: 0.9, click: 0.7, rumble: 0 });
    Object.assign(params.clap, { tone: 1600, decay: 0.2 });
    Object.assign(params.snare, { tune: 320, snappy: 0.9, decay: 0.1 });
    Object.assign(params.stab, { chord: pick(r, [7, 9, 10]), octave: 1, cutoff: 4500, decay: 0.2, env: 0.5, detune: 22, rev: 0.4, dly: 0.3 });
    Object.assign(params.vox, { scatter: 0.9, melody: 1, length: 0.5, tone: 9000 });
    Object.assign(params.acid, { wave: 0.6, cutoff: 900, reso: 6, envmod: 0.4, decay: 0.3, drive: 0.45, level: 0.45 });
    master.duck = 0.55; master.drive = 0.5;
    swing = 0;
  } else if (style === 'pop') {
    // Clean and tight: snare-plus-clap on the backbeat, a pushed kick, quarter hats with a pickup, piano or clean guitar
    // in a 3-3-2 pulse, and the bass sitting on the kick instead of running eighths.
    S.kick = pad16(pick(r, [[2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1], [2, 0, 0, 0, 0, 0, 0, 1, 2], [2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1]]));
    S.snare = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]);
    S.clap = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]);
    // The chorus moves: eighth hats skipping into the beat, an open hat on the "and" of 4, and a bass that answers the
    // kick with octave pops. liteVerse() pulls the verse back to quarter hats, the kick-locked bass and the downbeat chords.
    S.ch = range(STEPS, (i) => (i % 4 === 0 ? 2 : i % 2 === 0 ? 1 : i % 4 === 3 && r() < 0.5 ? 1 : 0));
    S.oh = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, r() < 0.6 ? 1 : 0]);
    S.stab = pad16(pick(r, [[2, 0, 0, 1, 0, 0, 1, 0, 2, 0, 0, 1, 0, 0, 1], [2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1], [2, 0, 0, 1, 0, 0, 2, 0, 0, 0, 1, 0, 2]]));
    const push = pick(r, [[3, 6, 10, 14], [6, 11, 14], [3, 7, 10, 13]]);
    S.acid = range(STEPS, (i) => (S.kick[i] ? { on: true, n: 0, a: i === 0, s: false } : push.includes(i) ? { on: true, n: pick(r, [0, 12, 12, 7]), a: false, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 50, decay: 0.45, drive: 0.25, punch: 0.7, rumble: 0, click: 0.35, level: 1 });
    Object.assign(params.snare, { tune: 200, snappy: 0.6, decay: 0.2, level: 0.85, rev: 0.25 });
    Object.assign(params.clap, { level: 0.42 });
    Object.assign(params.ch, { decay: 0.04, tone: 6500, level: 0.5, rev: 0.1 });
    Object.assign(params.stab, { chord: 11, octave: 0, cutoff: 3800, reso: 1, decay: 1, env: 0.4, detune: 6, rev: 0.3, dly: 0.05, level: 0.8 });
    Object.assign(params.acid, { voice: 5, wave: 0, tune: -12, cutoff: 600, reso: 1, envmod: 0.1, decay: 0.45, drive: 0, accent: 0.2, level: 1.1, dly: 0 });
    master.kit = 1; master.warmth = 0.15; master.room = 0.2; master.duck = 0.15; master.drive = 0; master.revLevel = 0.45;
    swing = 0.06;
  } else if (style === 'rnb') {
    // Slow jam: a lazy kick that skips beat 3, a fat damped backbeat with ghost notes, sparse extended chords.
    S.kick = pad16(pick(r, [[2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 2], [2, 0, 0, 1, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1], [2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 1]]));
    S.snare = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]).map((v, i) => v || ([7, 15].includes(i) && r() < 0.5 ? 1 : 0));
    S.clap = range(STEPS, () => 0);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? (i % 4 === 0 ? 2 : 1) : (r() < 0.4 ? 1 : 0)));
    S.ride = range(STEPS, () => 0);
    S.stab = pad16(pick(r, [[2, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1], [2, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1], [0, 0, 2, 0, 0, 0, 0, 0, 1]]));
    S.acid = range(STEPS, (i) => (i === 0 || i === 10 || (i === 7 && r() < 0.6) || (i === 14 && r() < 0.4) ? { on: true, n: i === 0 ? 0 : pick(r, [0, 7, 12, musicalScale[4]]), a: i === 0, s: r() < 0.3 } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 48, decay: 0.55, drive: 0.2, punch: 0.6, rumble: 0, click: 0.2, level: 1.05 });
    Object.assign(params.snare, { tune: 185, snappy: 0.45, decay: 0.16, level: 0.95, rev: 0.3 });
    Object.assign(params.ch, { decay: 0.04, tone: 5200, level: 0.65, rev: 0.1 });
    Object.assign(params.stab, { chord: 9, octave: 1, cutoff: 2200, reso: 1, decay: 1.5, env: 0.25, detune: 10, rev: 0.35, dly: 0.1, level: 0.7 });
    Object.assign(params.acid, { voice: 5, wave: 0, tune: -12, cutoff: 360, reso: 1, envmod: 0.1, decay: 0.6, drive: 0.2, accent: 0.15, level: 1, dly: 0 });
    master.kit = 1; master.warmth = 0.3; master.room = 0.45; master.duck = 0; master.drive = 0.1; master.revLevel = 0.45;
    swing = 0.35;
  } else if (style === 'rock') {
    // A band in a room: kick and a cracking backbeat, driving eighth hats, the overdriven guitar chugging eighths
    // (palm-muted in the verse, open in the chorus) with the bass locked to it and accenting with the kick.
    S.kick = pad16(pick(r, [[2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 1], [2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 2], [2, 0, 0, 0, 0, 0, 2, 0, 2, 0, 0, 0, 0, 0, 1]]));
    S.snare = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]);
    S.clap = range(STEPS, () => 0);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? (i % 4 === 0 ? 2 : 1) : 0));
    S.ride = range(STEPS, (i) => (i % 4 === 0 ? (i % 8 === 0 ? 2 : 1) : 0));
    S.oh = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, r() < 0.5 ? 1 : 0]);
    S.stab = range(STEPS, (i) => (i % 2 === 0 ? (i % 8 === 0 ? 2 : 1) : 0));
    S.acid = range(STEPS, (i) => (i % 2 === 0 ? { on: true, n: 0, a: S.kick[i] > 0, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 52, decay: 0.45, drive: 0.35, punch: 0.85, rumble: 0, click: 0.45, level: 1.1 });
    Object.assign(params.snare, { tune: 190, snappy: 0.75, decay: 0.3, level: 1.05, rev: 0.3 });
    Object.assign(params.ch, { decay: 0.06, tone: 5500, level: 0.6, rev: 0.1 });
    Object.assign(params.ride, { tone: 3800, decay: 1.2, level: 0.45, rev: 0.15 });
    Object.assign(params.stab, { chord: 6, octave: 0, cutoff: 3500, reso: 1, decay: 0.35, env: 0.6, detune: 4, rev: 0.2, dly: 0, level: 1 });
    Object.assign(params.acid, { voice: 5, wave: 0, tune: -12, cutoff: 520, reso: 1, envmod: 0.1, decay: 0.3, drive: 0.45, accent: 0.3, level: 0.7, dly: 0 });
    master.kit = 1; master.warmth = 0.3; master.room = 0.5; master.duck = 0; master.drive = 0.4; master.revLevel = 0.22;
    swing = 0;
  } else if (style === 'folk') {
    // One player and a song: a strum (down, down-up, up-down-up), root-fifth bass, a soft kick and brush-light backbeat.
    S.kick = pad16([1, 0, 0, 0, 0, 0, 0, 0, 1]);
    S.snare = pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]);
    S.ch = range(STEPS, (i) => (i % 2 === 0 ? 1 : 0));
    S.stab = pad16(pick(r, [[2, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1], [2, 0, 1, 0, 1, 0, 1, 0, 2, 0, 1, 0, 1, 0, 1], [2, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 1]]));
    S.acid = range(STEPS, (i) => (i === 0 || i === 8 ? { on: true, n: i === 8 ? 7 : 0, a: i === 0, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 54, decay: 0.4, drive: 0.1, punch: 0.4, rumble: 0, click: 0.15, level: 1.2 });
    Object.assign(params.snare, { tune: 200, snappy: 0.2, decay: 0.1, level: 0.9, rev: 0.3 });
    Object.assign(params.ch, { decay: 0.04, tone: 3000, level: 0.5, rev: 0.15 });
    Object.assign(params.stab, { chord: 11, octave: 0, cutoff: 3000, reso: 1, decay: 1.6, env: 0.3, detune: 4, rev: 0.3, dly: 0, level: 0.85 });
    Object.assign(params.acid, { voice: 1, wave: 0, tune: -12, cutoff: 340, reso: 1, envmod: 0.1, decay: 0.6, drive: 0.15, accent: 0.1, level: 1.2, dly: 0 });
    master.kit = 1; master.warmth = 0.45; master.room = 0.5; master.duck = 0; master.drive = 0.05; master.revLevel = 0.45;
    swing = 0.15;
  } else if (style === 'country') {
    // Boom-chick: bass alternates root and fifth on the beat, the guitar chops the backbeat, a train-beat snare.
    // Two grooves from the Nashville songbook. The two-step: kick on 1 and 3 with the root-fifth bass, backbeat, eighth
    // hats leaning on the "and". The train beat: the snare never stops, soft sixteenths accented on 2 and 4, foot hats.
    let h = Math.imul(seed | 0, 0x9e3779b1) >>> 0;
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
    const train = ((h ^ (h >>> 16)) >>> 0) % 5 < 2;
    S.kick = pad16(train ? [2, 0, 0, 0, 0, 0, 0, 0, 2] : pick(r, [[2, 0, 0, 0, 0, 0, 0, 0, 2], [2, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1]]));
    S.snare = train ? range(STEPS, (i) => (i % 8 === 4 ? 2 : 1)) : pad16([0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 0, 0, 2]);
    S.ch = range(STEPS, (i) => (train ? (i % 4 === 0 ? 1 : 0) : i % 2 === 0 ? (i % 4 === 2 ? 2 : 1) : 0));
    // The acoustic strums eighths, down on the beat and up on the "and" (liteVerse() turns it into the boom-chick).
    S.stab = pad16(pick(r, [[2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1, 0, 2, 0, 1], [2, 0, 1, 0, 2, 0, 1, 1, 0, 1, 1, 0, 2, 0, 1], [2, 0, 1, 1, 2, 0, 1, 0, 2, 0, 1, 1, 2, 0, 1]]));
    S.acid = range(STEPS, (i) => (i === 0 || i === 8 ? { on: true, n: i === 8 ? 7 : 0, a: i === 0, s: false } : emptyAcidStep()));
    Object.assign(params.kick, { tune: 52, decay: 0.4, drive: 0.15, punch: 0.6, rumble: 0, click: 0.3, level: 1.2 });
    Object.assign(params.snare, { tune: 210, snappy: 0.6, decay: 0.16, level: 1.15, rev: 0.25 });
    Object.assign(params.ch, { decay: 0.045, tone: 5500, level: 0.6, rev: 0.1 });
    Object.assign(params.stab, { chord: 11, octave: 0, cutoff: 3200, reso: 1, decay: 0.35, env: 0.75, detune: 4, rev: 0.25, dly: 0, level: 0.6 });
    Object.assign(params.acid, { voice: 5, wave: 0, tune: -12, cutoff: 450, reso: 1, envmod: 0.1, decay: 0.35, drive: 0.15, accent: 0.2, level: 1.2, dly: 0 });
    master.kit = 1; master.warmth = 0.35; master.room = 0.3; master.duck = 0; master.drive = 0.05; master.revLevel = 0.25;
    swing = 0.1;
  }
  const PROGS = {
    neosoul: [[[0, 2], [5, 2], [10, 9], [3, 9]], [[0, 2], [8, 9], [3, 9], [10, 10]], [[0, 2], [3, 9], [5, 1], [7, 1]], [[0, 2], [10, 9], [8, 9], [7, 1]], [[0, 2], [1, 7], [10, 2], [8, 9]]],
    boombap: [[[0, 1], [0, 1], [8, 7], [7, 1]], [[0, 2], [5, 1], [0, 2], [8, 7]], [[0, 1], [3, 7], [5, 1], [8, 9]]],
    ...Object.fromEntries(HIPHOP_STYLES.map((id) => [id, HIPHOP[id].chords])),
    deephouse: [[[0, 2], [5, 1], [3, 9], [10, 10]], [[0, 2], [8, 7], [5, 2], [7, 1]], [[0, 1], [0, 5], [8, 7], [7, 5]], [[0, 0], [10, 0], [8, 7], [7, 1]], [[0, 3], [0, 3], [5, 1], [3, 4]]],
    ukg: [[[0, 2], [5, 1], [8, 7], [7, 1]], [[0, 1], [3, 9], [10, 10], [5, 2]], [[0, 1], [7, 5], [8, 7], [5, 1]], [[0, 0], [3, 7], [10, 6], [8, 7]]],
    euphoric: [[[0, 9], [7, 10], [9, 2], [5, 9]], [[5, 9], [7, 10], [0, 9], [9, 2]], [[0, 9], [4, 1], [5, 9], [7, 5]], [[9, 1], [5, 9], [0, 10], [7, 10]]],
    trance: [[[0, 0], [8, 7], [3, 10], [10, 10]], [[0, 0], [5, 0], [8, 7], [10, 10]]],
    amapiano: [[[0, 2], [5, 1], [3, 9], [10, 10]], [[0, 1], [8, 7], [3, 9], [7, 1]], [[0, 2], [0, 2], [5, 5], [7, 1]], [[0, 1], [10, 6], [8, 7], [5, 1]]],
    afrobeats: [[[0, 1], [8, 7], [3, 10], [10, 10]], [[0, 2], [5, 1], [8, 9], [10, 10]], [[0, 1], [5, 1], [10, 10], [8, 7]], [[0, 0], [8, 7], [10, 6], [7, 5]]],
    reggaeton: [[[0, 0], [8, 10], [3, 10], [10, 10]], [[0, 1], [5, 0], [8, 10], [7, 0]]],
    trap: [[[0, 0], [8, 7], [0, 0], [7, 0]], [[0, 0], [5, 0], [8, 7], [7, 8]]],
    drill: [[[0, 0], [8, 7], [5, 0], [7, 0]], [[0, 0], [1, 7], [0, 0], [8, 7]]],
    hyperpop: [[[3, 10], [10, 10], [0, 1], [8, 7]], [[8, 9], [10, 10], [3, 9], [0, 1]]],
    // Major-key songs (11 MAJ, 12 DOM7): I–V–vi–IV, vi–IV–I–V and their cousins.
    pop: [[[0, 11], [7, 11], [9, 0], [5, 11]], [[9, 0], [5, 11], [0, 11], [7, 11]], [[0, 10], [9, 1], [5, 9], [7, 5]], [[5, 10], [0, 11], [7, 11], [9, 0]], [[0, 11], [4, 0], [5, 11], [7, 11]]],
    // ii7–V7 into a major ninth; IVmaj7–iii7–ii7–V7.
    rnb: [[[2, 1], [7, 12], [0, 9], [9, 1]], [[5, 7], [4, 1], [2, 1], [7, 12]], [[0, 9], [9, 1], [2, 2], [7, 12]], [[9, 2], [2, 1], [7, 12], [0, 7]]],
    // Power chords: I–bVII–IV, I–bIII–bVII–IV, i–bVI–bVII.
    rock: [[[0, 6], [10, 6], [5, 6], [0, 6]], [[0, 6], [3, 6], [10, 6], [5, 6]], [[0, 6], [8, 6], [10, 6], [0, 6]], [[0, 6], [0, 6], [10, 6], [5, 6]], [[0, 6], [5, 6], [8, 6], [7, 6]]],
    folk: [[[0, 11], [5, 11], [0, 11], [7, 11]], [[9, 0], [5, 10], [0, 11], [7, 5]], [[0, 10], [4, 0], [5, 11], [0, 11]], [[0, 11], [7, 11], [9, 0], [5, 10]], [[5, 11], [0, 11], [7, 11], [0, 11]]],
    // I–IV–V; the bass walks up into each change (the COUNTRY pocket).
    country: [[[0, 11], [5, 11], [0, 11], [7, 11]], [[0, 11], [0, 11], [5, 11], [7, 12]], [[0, 11], [5, 11], [7, 12], [0, 11]], [[0, 11], [9, 0], [5, 11], [7, 12]]],
  };
  if (PROGS[style]) {
    const progs = PROGS[style].map((pr) => pr.map(([root, c]) => ({ r: root, c })));
    const major = musicalScale[2] === 4;
    // Deep house plays its progression with chorus voicings, so the feeling weighs those chords.
    const main = F ? feelPick(r(), style === 'deephouse' ? progs.map((pr) => pr.map(deepChorus)) : progs, F, major) : Math.floor(r() * progs.length);
    P.prog = progs[main];
    P.alt = progs[(main + 1 + Math.floor(r() * (progs.length - 1))) % progs.length];
  }
  const VARY = { neosoul: 0.8, boombap: 0.6, deephouse: 0.4, ukg: 0.45, breaks: 0.5, euphoric: 0.3, dnb: 0.4, amapiano: 0.4, afrobeats: 0.4, reggaeton: 0.25, bailefunk: 0.35, trap: 0.35, drill: 0.4, jerseyclub: 0.3, hyperpop: 0.3, pop: 0.3, rnb: 0.6, rock: 0.35, folk: 0.4, country: 0.35 };
  if (VARY[style]) master.vary = VARY[style];
  if (STYLE_POCKET[style]) { master.pocket = STYLE_POCKET[style]; master.humanize ??= POCKETS[master.pocket].hum; }
  if (['deephouse', 'ukg', 'euphoric'].includes(style)) master.kit ??= 2;
  if (style === 'breaks') master.kit = 1;
  if (style === 'dnb') master.kit = 3;
  const dm = defaultMaster();
  for (const k of Object.keys(dm)) if (k !== 'volume' && k !== 'dj' && k !== 'swing8') master[k] ??= dm[k];
  // Each scene has its own room. Urban and club-pop records are dry and in your face; only the
  // ambient, dub and trance worlds get the big shared reverb.
  const ROOM = {
    trap: 0.22, drill: 0.22, bailefunk: 0.2, jerseyclub: 0.25, reggaeton: 0.28, boombap: 0.3, hyperpop: 0.35,
    ukg: 0.35, dnb: 0.35, afrobeats: 0.38, amapiano: 0.4, deephouse: 0.42, breaks: 0.4, neosoul: 0.4,
    pop: 0.42, rnb: 0.38, rock: 0.22, folk: 0.45, country: 0.35,
  };
  if (ROOM[style] != null) {
    master.revLevel = ROOM[style];
    params.stab.rev = +((params.stab.rev ?? 0.3) * (0.4 + ROOM[style])).toFixed(3);
  }
  const ensemble = instrumentFor(INSTRUMENTS[style], seed);
  const [stabVoice, bassVoice, octave, decay, articulation] = ensemble;
  params.stab.voice = stabVoice;
  params.stab.octave = octave;
  params.stab.decay = decay;
  params.stab.env = articulation;
  const ensembleLevel = [0.75, 0.78, 0.72, 0.78, 0.78, 0.8, 0.75, 0.9, 0.9, 0.9, 0.9, 0.85, 0.9, 0.9, 0.9, 0.9][stabVoice] ?? 0.9;
  params.stab.level = hiphop ? hiphop.mix.stab.level : Math.max(params.stab.level ?? 0.42, ensembleLevel);
  if (style === 'deephouse' && stabVoice === 3) params.stab.level = 0.48;
  const closeLevel = { 'jerseyclub:0': 0.52, 'jerseyclub:4': 0.55, 'hyperpop:6': 0.5 }[`${style}:${stabVoice}`];
  if (closeLevel) {
    params.stab.level = closeLevel;
    params.stab.cutoff = Math.min(params.stab.cutoff ?? 2400, style === 'hyperpop' ? 2200 : 1800);
  }
  if (style === 'minimal') params.stab.level *= 0.7;
  // Pop's keys carry the song alone where the piano would; they sit up with the band instead of under it.
  if (style === 'pop' && stabVoice === 1) params.stab.level = 1.1;
  // Folk and country are a band around the guitar, not a guitar over a click: it sits with the bass and kit.
  if (style === 'folk' || style === 'country') params.stab.level = 0.5;
  if (style === 'trance' && stabVoice === 0) {
    params.stab.level = 0.5;
    params.stab.cutoff = Math.min(params.stab.cutoff ?? 1800, 1800);
    params.stab.reso = Math.min(params.stab.reso ?? 1.5, 1.5);
    params.stab.detune = Math.min(params.stab.detune ?? 12, 12);
  }
  // Recorded players sit in the room, not in a delay: echoes on held strings and piano read as a synth chorus.
  if (stabVoice >= 7) {
    params.stab.dly = Math.min(params.stab.dly ?? 0.42, 0.08);
    params.stab.rev = Math.min(params.stab.rev ?? 0.3, 0.2);
  }
  params.acid.voice = style === 'hypnotic' && !starter ? 7 : bassVoice;
  if (style === 'dub') {
    Object.assign(params.stab, { level: 0.6, dly: 0.42, rev: 0.24 });
    Object.assign(params.acid, { dly: 0, rev: 0 });
    master.dlyFb = 0.52;
  }
  for (const t of ['acid', 'stab']) params[t].voice ??= 0;
  const PERC = { dnb: 3, deephouse: 3, ukg: 3, boombap: 3, neosoul: 3, breaks: 2, minimal: 3, dub: 4, euphoric: 3, ambient: 2 };
  params.perc.voice = hiphop?.percVoice ?? HAND_KIT[style] ?? PERC[style] ?? 0;
  const DUST = { boombap: 0.45, dub: 0.3, ambient: 0.2, deephouse: 0.12, minimal: 0.1 };
  master.dust = hiphop?.master.dust ?? DUST[style] ?? 0;
  master.arr = hiphop?.master.arr ?? { neosoul: 0, boombap: 0, drill: 0, ambient: 0 }[style] ?? (GROOVE.has(style) ? 0.5 : 1);
  // Per-seed identity on its own RNG so the genre grammar above stays stable.
  const r2 = rng(Math.imul((seed | 0) ^ 0x5bd1e995, 0x9e3779b1) ^ 0x2545f491);
  for (let k = 0; k < 4; k++) r2();
  const key = Math.floor(r2() * 12);
  const BASS = { deephouse: [[3, 6, 7, 10, 11, 13, 14], 4, 6], ukg: [[3, 6, 7, 10, 13, 14], 3, 5], afrobeats: [[3, 6, 8, 10, 11, 14], 4, 5] };
  if (BASS[style]) { const [slots, a, b] = BASS[style]; S.acid = grooveBass(r2, slots, a + Math.floor(r2() * (b - a + 1)), musicalScale); }
  if (['deephouse', 'ukg', 'afrobeats', 'amapiano', 'euphoric'].includes(style)) {
    for (let g = 0, n = 1 + Math.floor(r2() * 3); g < n; g++) { const i = 1 + 2 * Math.floor(r2() * 8); if (!S.ch[i]) S.ch[i] = 1; }
  }
  if (params.stab.cutoff && style !== 'hardtechno') params.stab.cutoff = Math.round(params.stab.cutoff * (0.75 + r2() * 0.6));
  if (params.stab.decay) params.stab.decay = +(params.stab.decay * (0.8 + r2() * 0.4)).toFixed(3);
  // Minimal's chords stay soft whatever the ensemble picked: a long decay, a gentle touch and a dark, unresonant filter.
  if (style === 'minimal') Object.assign(params.stab, { decay: Math.max(params.stab.decay, 0.45), env: Math.min(params.stab.env, 0.08), cutoff: Math.min(params.stab.cutoff, 1300), reso: 0.4, tine: 0.15 });
  const color = {
    'afrobeats:1': { cutoff: 600, env: 0.15, tine: 0.1 },
    'breaks:1': { cutoff: 600, env: 0.15, tine: 0.1 },
    'reggaeton:3': { cutoff: 600, env: 0.15 },
    'breaks:5': { cutoff: 900, env: 0.15 },
    'hyperpop:0': { cutoff: 900, env: 0.15 },
    'hyperpop:5': { cutoff: 350, env: 0.12 },
    'hyperpop:11': { cutoff: 900, env: 0.4, level: 0.85 },
    'ukg:5': { cutoff: 400, env: 0.2 },
  }[`${style}:${stabVoice}`];
  if (color) Object.assign(params.stab, { octave: 0, reso: 0.7, level: 1 }, color);
  const festivalTrap = style === 'trap' && (stabVoice === 0 || stabVoice === 2);
  if (festivalTrap) {
    Object.assign(params.stab, { cutoff: stabVoice === 0 ? 3000 : 2700, reso: 0.5, detune: 16, rev: 0.38, dly: 0.18, level: stabVoice === 0 ? 0.65 : 0.6 });
    master.duck = 0.65;
  }
  if (style === 'breaks' && stabVoice === 1) {
    params.acid.level = 0.18;
    params.kick.level = 0.55;
  }
  const PUNCH = { deephouse: 0.55, ukg: 0.7, afrobeats: 0.7, amapiano: 0.65, euphoric: 0.72, trance: 0.72, reggaeton: 0.7 };
  if (PUNCH[style]) {
    params.kick.punch = Math.max(params.kick.punch ?? 0, PUNCH[style]);
    params.kick.drive = Math.max(params.kick.drive ?? 0, 0.3);
    params.acid.level = style === 'trance' ? 0.72 : Math.max(params.acid.level ?? 0.55, 0.98);
  }
  const hook = hiphopHook ?? hookLine(r2, style, musicalScale);
  if (festivalTrap && hook) hook.v = 'ravestack';
  if (hook && !starter && TECHNO_HOOK[style]) hook.v = TECHNO_HOOK[style];
  if (hook && style === 'hardtechno') {
    hook.v = 'analog';
    hook.o = -1; hook.h = 1;
    hook.up = 0; hook.x.risk = 0.1;
    const vel = 0.22 + r2() * 0.08;
    hook.s = range(32, (i) => i === 0 ? [0, 12, vel] : i === 16 ? [7, 12, vel * 0.9] : 0);
  }
  // Minimal keeps the techno hook's line but plays it on a warm filtered voice, not a square pulse.
  if (hook && style === 'minimal') hook.v = 'warm';
  if (hook) { P.hook = hook; P.hm = 2; }
  // One seeded idea per track, chosen from moves that fit any groove: an octave pop at the end of
  // the bass phrase, displaced percussion, or a chord that anticipates the beat. Sometimes restraint.
  const idea = Math.floor(r2() * 4);
  const on = S.acid.map((st, i) => (st.on ? i : -1)).filter((i) => i >= 0);
  if (!hiphop) {
    if (idea === 0 && on.length > 2) S.acid[on[on.length - 1]].n += 12;
    else if (idea === 1 && S.perc.some(Boolean)) { const k = 1 + Math.floor(r2() * 3), q = S.perc.slice(); S.perc = q.map((_, i) => q[(i - k + STEPS) % STEPS]); }
    else if (idea === 2 && S.stab.some(Boolean) && !['neosoul', 'boombap', 'country', 'folk'].includes(style)) { const q = S.stab.slice(); S.stab = q.map((_, i) => q[(i + 1) % STEPS]); }
  }
  // Styles without written changes get harmony in their own idiom, from a separate stream so nothing above moves.
  if (!P.prog) {
    // Phrygian keeps the tonic chord free of the natural 2nd.
    if (mode === 'phrygian' && [2, 4].includes(Math.round(params.stab.chord ?? 0))) params.stab.chord = 1;
    const v = vampFor(style, Math.round(params.stab.chord ?? 0), rng(Math.imul((seed | 0) ^ 0x2c1b3c6d, 0x297a2d39)), F, mode);
    if (v?.pedal) P.pedal = v.pedal; else if (v) P.prog = v;
  }
  // Groove and pop genres sing: the hook becomes a vocal-length melody over the changes (js/melody.js).
  const harpHook = style === 'drill' && stabVoice === 6 && hook?.v === 'mallet';
  const gainScale = harpHook ? 0.72 : 1;
  const sung = withMelody(P.hook, rng(Math.imul((seed | 0) ^ 0x68e31da4, 0x3c6ef372) ^ 0x1b873593), style, musicalScale, { prog: P.prog, alt: P.alt, chord: params.stab.chord | 0, gainScale, shape: feelShape(F) });
  if (sung) { P.hook = sung; P.hm = 2; }
  // Deep House answers its own call on a recorded piano in the middle register instead of a sung top line.
  if (style === 'deephouse' && P.hook) { P.hook = { ...deepCallAnswer(rng(Math.imul((seed | 0) ^ 0x5bd1e995, 0x27d4eb2d)), musicalScale), ...(P.hook.m ? { m: P.hook.m } : {}) }; P.hm = 2; }
  const roots = rootsTags(style, seed, params.stab.voice, P.hook);
  if (roots) P.roots = roots;
  if (style === 'drill' && P.hook) {
    P.hook.v = harpHook ? 'harpplk' : P.hook.v === 'reed' ? 'oboe' : 'airflute';
  }
  if (LIFT.has(style) && P.prog) P.lift = 2;
  if (style === 'trap' && stabVoice === 7 && sung?.v === 'mallet' && sung.m) {
    for (const part of ['n', 'v', 'b']) for (const note of sung.m[part]) note[3] *= 0.78;
    sung.s = melodySteps(sung.m.n);
  }
  if (SONG.has(style) && P.prog && P.alt) {
    const all = PROGS[style].map((pr) => pr.map(([root, c]) => ({ r: root, c })));
    P.sections = songSections(all, P, musicalScale, Math.round(params.stab.chord ?? 0), rng(Math.imul((seed | 0) ^ 0x51ed270b, 0x27d4eb2f)), SECTION_IDIOM[style], F);
    if (style === 'deephouse') {
      // The intro holds the tonic; save the full movement and ninths for the chorus.
      P.sections.intro = [{ r: 0, c: 0 }];
      P.sections.verse = P.sections.verse.map(({ r, c }) => ({ r, c: ({ 2: 1, 9: 7 })[c] ?? c }));
      P.sections.chorus = P.prog.map(deepChorus);
      P.sections.bridge = [{ r: 8, c: 7 }, { r: 3, c: 10 }, { r: 5, c: 16 }, { r: 7, c: 5 }];
    }
    if (P.sections.chorus) { P.prog = P.sections.chorus; delete P.sections.chorus; }
  }
  if (MAJOR_STYLES.has(style) || style === 'rock') P.band = true;
  if (style === 'bailefunk') { P.funk = true; S.perc = [...FUNK_HANDS[0]]; }
  if (style === 'pop' || style === 'rock') P.lite = true;
  if (style === 'country') P.lite = 'country';
  if (style === 'gfunk') P.lite = 'gfunk';
  if (style === 'minimal') P.smooth = true;
  return { pattern: P, params, master, bpm, key, swing: swing ?? 0.06, ...(mode ? { scale: mode } : {}) };
}

// CLASSICAL pieces are scores, not step loops: the drum machine rests and the orchestra reads pattern.score.
// Sets the sung parts to the project's lyrics (js/melody.js text setting): the first verse, chorus and bridge (or pre)
// give the verse, chorus and bridge parts, so stressed syllables fall on strong beats and the title on the chorus peak.
// Deterministic from the words and the song's seed; styles that don't write songs keep their melody.
export function fitLyrics(state, style) {
  const secs = state?.lyrics?.sections, pats = state?.patterns || [];
  if (!SING_PROFILES[style]?.song || !secs?.length || !pats.some((p) => p?.hook?.m)) return state;
  const lines = (sec) => (secs.find((x) => x.sec === sec)?.lines || []).map((l) => (typeof l === 'string' ? l : l?.t)).filter(Boolean).slice(0, 4);
  const words = { n: lines('chorus'), v: lines('verse'), b: lines('bridge').length ? lines('bridge') : lines('pre') };
  if (!words.n.length && !words.v.length) return state;
  const h = [...JSON.stringify(words)].reduce((a, c) => Math.imul(a ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5);
  const scaleName = state.scale || 'minor';
  const scale = SCALES[MAJOR_STYLES.has(style) && scaleName === 'minor' ? 'major' : scaleName]?.notes || SCALES.minor.notes;
  const prog = pats.find((p) => p?.prog?.length)?.prog, alt = pats.find((p) => p?.alt?.length)?.alt;
  const m = writeMelody(rng(h ^ Math.imul(state.artist?.seed | 0, 0x9e3779b1)), style, scale, { prog, alt, chord: state.params?.stab?.chord | 0, words, shape: feelShape(isFeel(state.feel) ? FEELS[state.feel] : null) });
  if (!m?.n.length) return state;
  const s = melodySteps(m.n);
  return { ...state, patterns: pats.map((p) => (p?.hook?.m ? { ...p, hook: { ...p.hook, m: { ...m, ...(p.hook.m.c ? { c: 1 } : {}) }, s } } : p)) };
}

function generateClassical(style, seed, scaleName, r, P, params, master, bpm) {
  const mode = scaleName === 'major' ? 'M' : scaleName === 'harmonic' ? 'm' : r() < 0.55 ? 'M' : 'm';
  P.score = { form: style, seed: seed | 0, mode };
  Object.assign(params.stab, { voice: 7, octave: 0 });
  Object.assign(master, { arr: 0, vary: 0, dust: 0, kit: 0, revLevel: 0.62, humanize: 0.45 });
  const dm = defaultMaster();
  for (const k of Object.keys(dm)) if (k !== 'volume' && k !== 'dj' && k !== 'swing8') master[k] ??= dm[k];
  const key = pick(r, mode === 'M' ? [0, 2, 3, 5, 7, 10] : [0, 2, 4, 7, 9]);
  return { pattern: P, params, master, bpm, key, swing: 0 };
}

// REPERTOIRE plays a real masterwork as written, in its own key and tempo (see js/repertoire.js).
function generateRepertoire(r, P, params, master) {
  const piece = REPERTOIRE[Math.floor(r() * REPERTOIRE.length)];
  P.score = { piece: piece.id };
  Object.assign(params.stab, { voice: 7, octave: 0 });
  Object.assign(master, { arr: 0, vary: 0, dust: 0, kit: 0, revLevel: 0.6, humanize: 0.3 });
  const dm = defaultMaster();
  for (const k of Object.keys(dm)) if (k !== 'volume' && k !== 'dj' && k !== 'swing8') master[k] ??= dm[k];
  return { pattern: P, params, master, bpm: piece.bpm, key: 0, swing: 0 };
}

export function mutate(pat, seed = Date.now(), amount = 0.2, scale = SCALES.minor.notes) {
  const r = rng(seed);
  const P = clone(pat);
  const edits = Math.max(1, Math.round(amount * 10));
  for (let k = 0; k < edits; k++) {
    const id = pick(r, ['ch', 'perc', 'ride', 'snare', 'oh']);
    const i = Math.floor(r() * STEPS);
    P.steps[id][i] = P.steps[id][i] ? 0 : 1;
  }
  const ac = P.steps.acid;
  if (ac.some((s) => s.on)) {
    for (let k = 0; k < edits; k++) {
      const i = Math.floor(r() * STEPS);
      const s = ac[i];
      const roll = r();
      if (roll < 0.4) s.n = pick(r, [...scale, -12]);
      else if (roll < 0.6) s.a = !s.a;
      else if (roll < 0.8) s.s = !s.s;
      else s.on = !s.on;
    }
  }
  for (let k = 0; k < Math.max(1, Math.floor(edits / 2)); k++) {
    const i = Math.floor(r() * STEPS);
    P.steps.stab[i] = P.steps.stab[i] ? 0 : (r() < 0.25 ? 2 : 1);
  }
  return P;
}

// One-bar half-time switch: kick on the one, backbeat moved to beat 3
function halfTime(full) {
  const q = clone(full);
  q.steps.kick = pad16([2, 0, 0, 0, 0, 0, 0, 0, 0, 0, full.steps.kick[10] ? 1 : 0]);
  q.steps.clap = pad16([0, 0, 0, 0, 0, 0, 0, 0, 2]);
  q.steps.snare = pad16([0, 0, 0, 0, 0, 0, 0, 0, 1]);
  q.steps.ch = range(STEPS, (i) => (i % 2 === 0 ? 1 : 0));
  q.steps.oh = range(STEPS, () => 0);
  return q;
}

// A band verse holds back so the chorus can open up: rock keeps its eighth hats and saves the ride for the chorus;
// pop thins to kick, backbeat and quarter hats.
function liteVerse(full) {
  const q = clone(full);
  if (full.lite === 'gfunk') {
    q.steps.ch = q.steps.ch.map((v, i) => (i % 4 === 0 ? v : 0));
    q.steps.oh = range(STEPS, () => 0);
    return q;
  }
  // Country verse: boom-chick. The guitar chops 2 and 4, the snare drops to the backbeat, and the chorus opens up
  // into the strummed eighths and the full train beat or the eighth hats.
  if (full.lite === 'country') {
    q.steps.stab = q.steps.stab.map((v, i) => (i % 8 === 4 ? 2 : 0));
    q.steps.snare = q.steps.snare.map((v, i) => (i % 8 === 4 ? v : 0));
    q.steps.ch = q.steps.ch.map((v, i) => (i % 4 === 0 ? v : 0));
    q.steps.oh = range(STEPS, () => 0);
    return q;
  }
  if (q.steps.ride.some(Boolean)) {
    q.steps.ride = range(STEPS, () => 0);
    return q;
  }
  q.steps.ch = q.steps.ch.map((v, i) => (i % 4 === 0 ? v : 0));
  q.steps.clap = range(STEPS, () => 0);
  q.steps.oh = range(STEPS, () => 0);
  q.steps.acid = q.steps.acid.map((a, i) => (q.steps.kick[i] ? a : emptyAcidStep()));
  q.steps.stab = q.steps.stab.map((v) => (v === 2 ? 2 : 0));
  return q;
}

// Turn one full pattern into an 8-pattern arrangement: intro → build → peak → breakdown → return.
export function arrangement(full, seed, half = false) {
  if (full.jazz?.bossaPart) return BOSSA_PARTS.map((part, i) => {
    const p = clone(full);
    p.jazz.bossaPart = part;
    p.prog = bossaChart(part);
    p.sec = i >= 6 ? 'chorus' : part === 'solo' ? 'verse' : 'bridge';
    if (p.hook && !p.hook.h) {
      p.hook.m = bossaPreview(part, p.jazz.seed, p.prog);
      p.hook.s = Array(32).fill(0);
      for (const [at, dur, n, v] of p.hook.m.n) if (at < 32) p.hook.s[at] = [n, dur, v];
    }
    return p;
  });
  if (full.jazz) return range(8, (i) => ({ ...clone(full), sec: i === 2 ? 'verse' : 'chorus' }));
  if (full.score) return range(8, () => clone(full));
  const strip = (p, keep) => {
    const q = clone(p);
    for (const id of TRACK_IDS) if (!keep.includes(id)) q.steps[id] = id === 'acid' ? range(STEPS, emptyAcidStep) : range(STEPS, () => 0);
    return q;
  };
  const all = TRACK_IDS;
  const without = (...ids) => all.filter((x) => !ids.includes(x));
  const fill = clone(full);
  delete fill.alt;
  // A smooth style turns its phrase over with a ghost note and a dropped kick, not a snare roll.
  if (full.smooth) { fill.steps.kick[12] = 0; fill.steps.snare[15] = 1; fill.steps.oh[14] = 1; } else fill.steps.snare = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 2, 2]);
  // One chord per half bar, left to ring, so the intro has the band's sound and still leaves the verse room to grow.
  const ringIntro = (p) => { p.steps.stab = p.steps.stab.map((v, i, row) => (v && !row.slice(i < 8 ? 0 : 8, i).some(Boolean) ? 1 : 0)); return p; };
  const scenes = [
    // A band counts in with its rhythm player letting chords ring; club intros are drums alone.
    full.band ? ringIntro(strip(full, ['kick', 'ch', 'perc', 'stab'])) : strip(full, ['kick', 'ch', 'perc']),
    strip(full, ['kick', 'ch', 'oh', 'perc', 'acid']),
    // A band's verse keeps its rhythm guitar or piano; club tracks hold the chords back for the drop.
    full.lite ? liteVerse(full) : strip(full, full.band ? all : without('stab')),
    mutate(fill, seed + 1),
    strip(full, ['ride', 'perc', 'stab', 'ch']),
    strip(full, ['ride', 'perc', 'stab', 'acid', 'oh']),
    clone(full),
    half && !full.smooth ? halfTime(full) : mutate(full, seed + 2),
  ];
  for (const p of scenes) { delete p.alt; delete p.pedal; delete p.sections; delete p.band; delete p.lite; delete p.smooth; }
  if (full.pedal) for (const i of [6, 7]) scenes[i].prog = clone(full.pedal);
  // Hook: absent in the intro, teased (call only) in the verse and deep breakdown, full in the fill, breakdown and peaks.
  [0, 0, 1, 2, 2, 1, 2, 2].forEach((m, i) => { if (full.hook) scenes[i].hm = m; else delete scenes[i].hm; });
  if (full.alt) for (const i of [4, 5]) scenes[i].prog = clone(full.alt);
  if (full.sections) songScenes(scenes, full, full.sections);
  if (full.funk) {
    for (const p of scenes) delete p.funk;
    funkPhrases(scenes, songChain('bailefunk', seed));
  }
  return scenes;
}

function funkPhrases(patterns, chain, keep = []) {
  for (const p of patterns) for (const take of p.at || []) {
    for (const id of ['perc', 'vox']) if (take.steps) delete take.steps[id];
  }
  for (let bar = 0; bar < chain.length; bar++) {
    const p = patterns['ABCDEFGH'.indexOf(chain[bar])], eff = clone(patternAt(p, bar));
    for (const id of ['perc', 'vox']) {
      if (keep.includes(id) || !p.steps[id].some(Boolean)) continue;
      eff.steps[id] = [...(id === 'perc' ? FUNK_HANDS[funkHandBar(bar)] : FUNK_VOX[bar % 2])];
    }
    setTake(p, bar, eff);
  }
}

// Songs (see SONG) write each section like a songwriter would: B becomes the pre-chorus, C the verse,
// E-F the bridge and G-H the chorus, each with its own chords, register and energy.
function songScenes(scenes, full, S) {
  const st = full.steps, zero = () => range(STEPS, () => 0);
  if (S.intro) scenes[0].prog = clone(S.intro);
  // The verse keeps one chord per half bar, low in the mix of the groove; no open hats, ride or chops.
  const sparse = (row) => row.map((v, i) => (v && !row.slice(i < 8 ? 0 : 8, i).some(Boolean) ? 1 : 0));
  const verse = scenes[2];
  for (const id of ['oh', 'ride', 'vox']) verse.steps[id] = zero();
  if (!full.band) verse.steps.stab = sparse(st.stab); // a band verse keeps its rhythm part
  Object.assign(verse, { prog: clone(S.verse), sec: 'verse' });
  // Pre-chorus: the kick holds back to the one, chords pulse on the beat, harmony climbs to the dominant
  // and the melody sequences up from the verse register into the chorus.
  const pre = scenes[1] = clone(full);
  delete pre.alt; delete pre.pedal; delete pre.sections;
  pre.steps.kick = pad16([2]);
  pre.steps.oh = zero(); pre.steps.ride = zero();
  // A band keeps strumming its own part; pop and rock save the moving chorus strum for the chorus and hit the verse's chords.
  if (!full.band) pre.steps.stab = range(STEPS, (i) => (i % 4 === 0 ? 1 : 0));
  else if (full.lite === true) pre.steps.stab = clone(verse.steps.stab);
  Object.assign(pre, { prog: clone(S.pre), sec: 'pre' });
  if (full.hook) { verse.hook = clone(S.vhook || full.hook); pre.hook = clone(S.vhook || full.hook); pre.hm = 2; }
  for (const i of [4, 5]) Object.assign(scenes[i], { prog: clone(S.bridge), sec: 'bridge' });
  // The chorus opens up: open hats on the off-beats, a clap on the snare, the first chord accented.
  const ch = scenes[6];
  if (!st.oh.some(Boolean)) { ch.steps.oh[6] = 1; ch.steps.oh[14] = 1; }
  if (!st.clap.some(Boolean) && st.snare[4] && st.snare[12]) { ch.steps.clap[4] = 1; ch.steps.clap[12] = 1; }
  const first = ch.steps.stab.findIndex(Boolean);
  if (first >= 0) ch.steps.stab[first] = 2;
  for (const i of [6, 7]) scenes[i].sec = 'chorus';
}

// The written material behind a song's sections, from the style's own progressions: the chorus keeps the
// main changes, the verse gets another progression (or the chorus's opening chords at half the harmonic
// rhythm, the tonic coloured with an extension), the pre-chorus climbs without the tonic to a suspended dominant, the bridge starts away from
// home, and the verse melody sits a third below the chorus.
// Band genres write their sections in their own idiom ([root, chord] per bar; the chorus keeps the style's changes).
// Pop: a softer vi–IV–I–V colouring under the I–V–vi–IV chorus, a ii–iii–IV pre-chorus onto Vsus, a bVI–bVII
// bridge or a circle of dominants (III7 VI7 II7 V7). Rock: power-chord riffs on I, bIII and IV, a pre-chorus climbing to V, an I–bVII–IV chorus
// (unless the style's changes already have one), a bridge that steps off the tonic.
// Country: a verse that sits on I (I7 into the IV), a pre-chorus through ii to V7, and a bridge that leaves home: bVII–IV7,
// a relative-minor turn (iii vi ii) or IV7–V–vi, each landing on a Vsus or the vi (the bass walks up into each change).
const SECTION_IDIOM = {
  pop: {
    verse: [[[9, 1], [5, 7], [0, 10], [7, 4]], [[0, 10], [5, 9], [0, 10], [5, 9]], [[9, 1], [9, 1], [5, 7], [5, 7]]],
    pre: [[[2, 1], [4, 1], [5, 11], [7, 5]], [[5, 11], [9, 1], [5, 11], [7, 5]]],
    bridge: [[[8, 11], [10, 11], [5, 11], [7, 12]], [[4, 12], [9, 12], [2, 12], [7, 12]]],
  },
  rock: {
    verse: [[[0, 6], [3, 6], [5, 6], [3, 6]], [[0, 6], [0, 6], [3, 6], [5, 6]]],
    pre: [[[5, 6], [5, 6], [8, 6], [7, 6]], [[8, 6], [8, 6], [10, 6], [7, 6]]],
    bridge: [[[9, 6], [4, 6], [2, 6], [7, 6]], [[2, 6], [4, 6], [9, 6], [7, 6]]],
    chorus: [[[0, 6], [10, 6], [5, 6], [0, 6]], [[0, 6], [0, 6], [10, 6], [5, 6]]],
  },
  country: {
    verse: [[[0, 11], [0, 12], [5, 11], [0, 11]], [[0, 11], [5, 11], [0, 11], [0, 12]]],
    pre: [[[5, 11], [5, 11], [2, 0], [7, 12]], [[4, 0], [5, 11], [2, 0], [7, 12]]],
    bridge: [[[10, 11], [5, 12], [10, 11], [7, 5]], [[4, 0], [9, 0], [2, 0], [7, 5]], [[5, 12], [7, 5], [9, 0], [9, 0]]],
  },
};

function songSections(progs, P, scale, c, r, idiom, F = null) {
  const inMajor = scale[2] === 4, choose = (xs) => (F ? xs[feelPick(r(), xs, F, inMajor)] : pick(r, xs));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const rest = progs.filter((p) => !same(p, P.prog) && !same(p, P.alt));
  const [a, b] = [P.prog[0], P.prog.find((h) => h.r !== P.prog[0].r) || P.prog[1]];
  const rich = (h) => ({ r: h.r, c: { 0: 1, 1: 2, 7: 9 }[h.c] ?? h.c });
  const verse = clone(rest.length && r() < 0.7 ? choose(rest) : [rich(a), rich(a), b, b]);
  const vocab = [...P.prog, ...P.alt, ...verse], major = vocab.some((h) => h.r === 9 || h.r === 4);
  const pre = (major ? [2, 4, 5] : [5, 8, 10]).map((x) => {
    const h = vocab.find((y) => y.r === x);
    return { r: x, c: h ? h.c : major ? (x === 5 ? 9 : 1) : quality(x, c) };
  }).concat({ r: 7, c: 5 });
  // The bridge takes the changes that share the fewest chords with the verse and chorus (the alt on a tie).
  const heard = new Set([...P.prog, ...verse].map((h) => `${h.r}:${h.c}`));
  const away = (p) => p.filter((h) => !heard.has(`${h.r}:${h.c}`)).length;
  const far = [P.alt, ...progs.filter((p) => !same(p, P.prog) && !same(p, verse))].reduce((a, p) => (away(p) > away(a) ? p : a));
  const k = Math.max(0, far.findIndex((h) => h.r !== 0));
  const bridge = [...far.slice(k), ...far.slice(0, k)].map((h) => (heard.has(`${h.r}:${h.c}`) ? rich(h) : { ...h }));
  const vhook = P.hook && { ...clone(P.hook), s: P.hook.s.map((x) => (x ? [stepDeg(x[0], -2, scale), x[1], x[2]] : 0)) };
  const chords = (p) => p.map(([x, q]) => ({ r: x, c: q }));
  const own = idiom && Object.fromEntries(['verse', 'pre', 'bridge'].map((k) => [k, chords(F ? choose(idiom[k].map(chords)).map((h) => [h.r, h.c]) : pick(r, idiom[k]))]));
  if (idiom?.chorus && !(P.prog.some((h) => h.r === 10) && P.prog.some((h) => h.r === 5))) own.chorus = chords(pick(r, idiom.chorus));
  const out = { verse, pre, bridge, ...own, ...(vhook ? { vhook } : {}) };
  // Sad feelings in a major key borrow the minor iv on the way to the chorus (the heartbreak chord).
  if (F && inMajor && F.valence < -0.3) out.pre = out.pre.map((h) => (h.r === 5 && (CHORDS[h.c]?.iv || []).includes(4) ? { r: 5, c: h.c === 11 || h.c === 0 ? 0 : 1 } : h));
  return out;
}

// Techno holds its pedal and shifts it for the last two bars of every eight at the peak; dub rocks i–iv; breaks,
// electro, DnB and the club styles vamp on two chords; ambient drifts on pads, two bars per chord. Off-tonic chords
// take their diatonic natural-minor quality (III and VI major 7, VII add 9) unless the voicing is open (SUS2, 5TH).
const PEDAL = new Set(['hypnotic', 'industrial', 'acid', 'peak', 'hardtechno', 'minimal']);
const VAMP = {
  dub: [[0, 0, 0, 0, 5, 5, 0, 0]],
  breaks: [[0, 0, 5, 5], [0, 0, 8, 8]],
  electro: [[0, 0, 8, 8], [0, 0, 10, 10]],
  dnb: [[0, 0, 8, 8], [0, 0, 3, 3, 8, 8, 10, 10]],
  bailefunk: [[0, 0, 5, 5], [0, 0, 10, 10]],
  jerseyclub: [[0, 0, 10, 10], [0, 0, 8, 8]],
  ambient: [[0, 0, 8, 8, 3, 3, 10, 10], [0, 0, 5, 5, 8, 8, 3, 3]],
};
// Pop, trance and anthem songs lift the final chorus a whole step and stay there to the end.
const LIFT = new Set(['euphoric', 'trance', 'hyperpop', 'pop', 'country']);
const quality = (root, c) => (root === 0 || root === 5 || c === 4 || c === 6 ? c : root === 10 ? 10 : c === 2 ? 9 : 7);
// Phrygian pedals shift through the flat second (bII, bVI) instead of bIII and bVII.
const PHRYGIAN_SHIFT = [[1, 0], [8, 1], [1, 8]];
function vampFor(style, c, r, F = null, mode = null) {
  const chords = (roots) => roots.map((x) => ({ r: x, c: quality(x, c) }));
  if (PEDAL.has(style)) {
    const shifts = mode === 'phrygian' ? PHRYGIAN_SHIFT : [[5, 3], [8, 10], [10, 5]], all = shifts.map(([a, b]) => chords([0, 0, 0, 0, 0, 0, a, b]));
    return { pedal: all[F ? feelPick(r(), all, F, false) : Math.floor(r() * 3)] };
  }
  if (!VAMP[style]) return null;
  const all = VAMP[style].map(chords);
  return all[F ? feelPick(r(), all, F, false) : Math.floor(r() * all.length)];
}

const GROOVE = new Set(['jazzfunk', 'bossa', 'swing', 'modal', 'neosoul', 'boombap', ...HIPHOP_STYLES, 'deephouse', 'ukg', 'euphoric', 'amapiano', 'afrobeats', 'reggaeton', 'trap', 'drill', 'pop', 'rnb', 'rock', 'folk', 'country']);
// Styles written as songs, with verse, pre-chorus, chorus and bridge sections (techno, trance and ambient
// keep their repetition-led forms, where a section change is a mute or a filter, not new material).
export const SONG_STYLES = new Set([...GROOVE, 'hyperpop']);
const SONG = SONG_STYLES;
// Which section names the timeline shows for a style (timeline.js ROLES).
export const songKind = (style) => (SONG_STYLES.has(style) ? 'groove' : 'club');
// Club forms in 8-bar phrases (16 for techno), about 3 minutes. Each phrase ends on a fill or half-time bar (D/H)
// as its turnaround, and a generated song (state.ending) closes on one final downbeat instead of looping straight back.
const SONG_FORMS = {
  ambient: ['AAAAAAAAEEEEEEEEFFFFFFFFGGGGGGGGEEEEEEEEFFFFFFFFAAAAAAAA', 'AAAAAAAAEEEEEEEEGGGGGGGGFFFFFFFFGGGGGGGGEEEEAAAA'],
  techno: ['AAAAAAAABBBBBBBBCCCCCCCCCCCCCCCDGGGGGGGGGGGGGGGHEEEEEEEEFFFFFFFDGGGGGGGGGGGGGGGHCCCCCCCHCCCCCCCDBBBBBBBBAAAAAAAA', 'AAAAAAAABBBBBBBDCCCCCCCDCCCCCCCDGGGGGGGHGGGGGGGHEEEEEEEEFFFFFFFDGGGGGGGHGGGGGGGHGGGGGGGGGGGGGGGDBBBBBBBBAAAAAAAA', 'AAAAAAAABBBBBBBBCCCCCCCCCCCCCCCDEEEEEEEEFFFFFFFDGGGGGGGGGGGGGGGHGGGGGGGGGGGGGGGHCCCCCCCDBBBBAAAA'],
};

const IDIOM = { boombap: 'rap', lofihiphop: 'beat', gfunk: 'rap', phonk: 'rap', electrohiphop: 'rap', trap: 'rap', drill: 'rap', deephouse: 'house', amapiano: 'house' };
// Ambient drifts longer: each return of a texture comes back after something else has been heard, and the opening
// theme (E) comes back three times against the peak's two, so the motif stays the thread of a 3.5-minute piece.
const AMBIENT_FULL = ['AAAAAAAAEEEEEEEEGGGGGGGGFFFFFFFFEEEEEEEEFFFFFFFFGGGGGGGGEEEEEEEEFFFFFFFFAAAAAAAA', 'AAAAAAAAEEEEEEEEFFFFFFFFGGGGGGGGEEEEEEEEGGGGGGGGFFFFFFFFEEEEEEEEFFFFFFFFAAAAAAAA'];
// At drum & bass and hard-techno tempos 112 bars is under 3 minutes: a second break and a third, final drop.
const TECHNO_LONG = 'AAAAAAAABBBBBBBBCCCCCCCCCCCCCCCDGGGGGGGGGGGGGGGHEEEEEEEEFFFFFFFDGGGGGGGGGGGGGGGHCCCCCCCHCCCCCCCDGGGGGGGGGGGGGGGHBBBBBBBBAAAAAAAA';
const CLUB_SKETCH = { techno: 'AAAABBBBCCCCCCCDGGGGGGGHEEEDGGGGGGGHAAAA', ambient: 'AAAAAAAAEEEEEEEEGGGGGGGGAAAAAAAA' };
export const SONG_LENGTHS = ['song', 'sketch'];
const midBpm = (style) => (STYLES[style].bpm[0] + STYLES[style].bpm[1]) / 2;
export const songForm = (spec) => formChain(parseForm(spec));

// A generated song's form: the chain, plus its sections for song styles (longform.js grows them to the tempo and
// developSong writes the second verse, instrumental and final chorus). `length` is 'song' (3-4 min) or 'sketch'.
// `bpm` is the tempo the song will actually play at, so the form is sized in seconds, not bars.
export function songPlan(style, seed, length = 'song', bpm = midBpm(style)) {
  if (style === 'bossa') return { chain: bossaForm(length, bpm), sections: null };
  if (isJazz(style)) {
    const bars = length === 'sketch' ? 32 : Math.min(128, Math.ceil(190 * bpm / 240 / 16) * 16);
    const head = length === 'sketch' ? 8 : 16;
    return { chain: 'G'.repeat(head) + 'C'.repeat(bars - head * 2) + 'H'.repeat(head), sections: null };
  }
  if (FORMS[style] || style === 'repertoire') return { chain: 'A', sections: null };
  if (SONG.has(style)) {
    const sections = planSections(IDIOM[style] || 'pop', bpm, length, rng(Math.imul((seed | 0) ^ 0x2c1b3c6d, 0x297a2d39)), { chorusBuilds: style === 'deephouse', seeded: style === 'deephouse' });
    const chain = formChain(sections);
    if (style === 'trap') {
      const voice = pick(rng(Math.imul((seed | 0) ^ 0x6d2b79f5, 0x85ebca6b)), INSTRUMENTS.trap)[0];
      const builds = festivalBuilds(chain, style, voice, seed);
      if (builds.length) return { chain, sections, builds };
    }
    return { chain, sections };
  }
  if (style === 'hardtechno' && length !== 'sketch') {
    const r = rng(Math.imul(seed ^ 0x45d9f3b, 0x27d4eb2d));
    const phrase = ((seed >>> 0) ^ (seed >>> 2)) & 3, outro = 4 + 4 * (phrase % 2);
    const runs = [['A', 4 + 4 * phrase], ['B', 8], ['C', [16, 20, 16, 8][phrase]], ['E', 8 + 4 * (phrase % 2)], ['F', pick(r, [4, 8])], ['G', 16 + 4 * ((phrase + 1) % 3) + (phrase === 3 ? 4 : 0)], ['E', 12 - 4 * (phrase % 2)], ['F', 4 + 4 * (phrase % 2)]];
    const used = runs.reduce((n, [, len]) => n + len, 0);
    runs.push(['G', 120 - outro - used], ['B', 8], ['A', outro]);
    return { chain: runs.map(([id, len]) => id.repeat(len)).join(''), sections: null };
  }
  const kind = style === 'ambient' ? 'ambient' : 'techno';
  if (length === 'sketch') return { chain: CLUB_SKETCH[kind], sections: null };
  if (kind === 'ambient') return { chain: pick(rng(seed + 9), AMBIENT_FULL), sections: null };
  return { chain: (112 * 240) / bpm < LENGTHS.song.lo ? TECHNO_LONG : pick(rng(seed + 9), SONG_FORMS.techno), sections: null };
}
export const songChain = (style, seed, length = 'song') => songPlan(style, seed, length).chain;

// Drill answers its lower verse hook with syncopated chords and carries the pocket through the fill.
function drillVerses(pats, { chain, sections }, keep) {
  const verse = pats[2], fill = pats[3], chorus = pats[6];
  const edit = (base, rows) => ({ ...base, steps: { ...base.steps,
    ...Object.fromEntries(Object.entries(rows).filter(([id]) => !keep.includes(id))) } });
  verse.steps = edit(verse, {
    kick: pad16([2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
    ch: pad16([1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 1]),
    stab: pad16([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
    perc: pad16([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]),
  }).steps;
  const spans = sectionSpans(sections);
  let verses = 0;
  for (const { k, at, bars } of spans) {
    if (k !== 'v' || ++verses === 1 || bars < 16 || keep.includes('kick')) continue;
    const response = pad16([2, 0, 0, 0, 0, 0, 0, 1]);
    response[verses % 2 ? 13 : 11] = 1;
    for (let bar = at; bar < at + (bars >> 1) && chain[bar] === 'C'; bar++) {
      setTake(verse, bar, edit(patternAt(verse, bar), { kick: [...response] }));
    }
  }
  let firstPickup = true;
  for (let i = 1; i < spans.length; i++) {
    const { k, at } = spans[i], bar = at - 1;
    if (k !== 'c' || spans[i - 1].k !== 'v' || chain[bar] !== 'D' || chain[at] !== 'G') continue;
    fill.verseSwell = true;
    const steps = clone(verse.steps);
    steps.perc[15] = 1;
    // On repeats the 808 starts before the last kick, carrying through its tail instead of coming in after it.
    const pickup = firstPickup ? 14 : 12;
    const acid = steps.acid.map((note, step) => step === pickup ? { ...emptyAcidStep(), on: true, v: firstPickup ? 0.71 : 0.92 } :
      step === 15 ? { ...emptyAcidStep(), on: true } :
      step === 11 || step === 12 || step === 14 ? emptyAcidStep() : note);
    firstPickup = false;
    const base = patternAt(fill, bar);
    setTake(fill, bar, edit(base, {
      ...steps, acid,
      kick: pad16([2, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1]),
      ch: pad16([1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1]),
      stab: pad16([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]),
      snare: pad16([0, 0, 0, 0, 0, 0, 0, 0, 2, 0, 0, 0, 0, 0, 1, 1]),
    }));
    // Let the 808 land on the one, then answer it with the kick instead of stacking their attacks.
    const landing = patternAt(chorus, at);
    const kick = [...landing.steps.kick];
    if (!keep.includes('kick') && landing.steps.acid[0].on && kick[0] && !kick[1]) {
      [kick[0], kick[1]] = [kick[1], kick[0]];
      setTake(chorus, at, edit(landing, { kick }));
    }
  }
}

function neoSoulOpening(patterns, chain, keep, bassFill) {
  const opening = chain.match(/^A+D/);
  if (!opening) return;
  const end = opening[0].length - 1;
  const [intro, , verse, fill] = patterns;
  const comp = verse.steps.stab;
  const backbeat = pad16([0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 1]);
  const bass = range(STEPS, (i) => i === 2 || i === 8
    ? { ...emptyAcidStep(), on: true, n: i === 8 ? 7 : 0, v: i === 8 ? 0.62 : 0.74 }
    : emptyAcidStep());
  const groove = { stab: comp, snare: backbeat, ...(bassFill ? { acid: bass } : {}) };
  const edit = (base, bar, steps, extra = {}) => {
    const p = patternAt(base, bar);
    setTake(base, bar, { ...p, ...extra, steps: { ...p.steps, ...Object.fromEntries(
      Object.entries(steps).filter(([id]) => !keep.includes(id)).map(([id, row]) => [id, clone(row)]),
    ) } }, { grid: true });
  };
  for (let bar = 0; bar < end; bar++) edit(intro, bar, groove);
  const pickup = [...backbeat];
  pickup[15] = bassFill ? 2 : 1;
  if (bassFill) pickup[13] = 1;
  const hats = bassFill && !keep.includes('snare') ? intro.steps.ch.map((v, i) => i === 13 || i === 15 ? 0 : v) : intro.steps.ch;
  edit(fill, end, { ...intro.steps, ...groove, ch: hats, snare: pickup }, { hm: fill.hook?.h ? fill.hm : 0, prog: intro.prog });
}

// The form written into a fresh arrangement: chain plus the takes that develop each repeat.
// `feel` is the feeling the listener asked for; without one the seed picks a feeling that fits the genre.
export function applySongPlan(s, style, seed, length = 'song', feel = null, { soulOpening = true, soulBassFill = true } = {}) {
  const plan = songPlan(style, seed, length, s.bpm || midBpm(style));
  s.chain = plan.chain;
  // Scores carry their own expression; every other GENERATE song gets a feeling from its seed.
  const picked = songFeel(style, seed, feel);
  if (picked) s.feel = picked; else delete s.feel;
  delete s.chainEntries;
  if (style === 'bossa') {
    s.labels = { A: 'INTRO', B: 'TAG', C: 'SOLO', E: 'BRIDGE', F: 'INTERLUDE', G: 'HEAD', H: 'HEAD OUT' };
    return plan;
  }
  if (isJazz(style)) {
    s.labels = { G: 'HEAD', C: 'SOLOS', H: 'HEAD OUT' };
    return plan;
  }
  const keep = Object.keys(s.locks || {}).filter((t) => s.locks[t]);
  developSong(s.patterns, plan.sections, { keep, chorusBuilds: style === 'deephouse' });
  if (style === 'neosoul' && soulOpening) neoSoulOpening(s.patterns, plan.chain, keep, soulBassFill);
  if (style === 'hardtechno') {
    for (const i of [4, 5]) for (const id of TRACK_IDS) if (!keep.includes(id)) s.patterns[i].steps[id] = clone(s.patterns[6].steps[id]);
    for (const run of plan.chain.matchAll(/([A-H])\1*/g)) {
      const p = s.patterns['ABCDEFGH'.indexOf(run[1])];
      const id = ['perc', 'ch', 'oh'].find((t) => !keep.includes(t) && p.steps[t].some(Boolean));
      if (!id) continue;
      for (let at = run.index + 16; at < run.index + run[0].length; at += 16) {
        const level = 0.82 + (((seed >>> 0) + at) % 3) * 0.06;
        (p.at ??= []).push({ b: [at, Math.min(at + 15, run.index + run[0].length - 1)], steps: { [id]: p.steps[id].map((v) => v * level) } });
      }
    }
  }
  if (style === 'drill' && plan.sections) drillVerses(s.patterns, plan, keep);
  if (style === 'bailefunk') funkPhrases(s.patterns, plan.chain, keep);
  if (plan.chain === TECHNO_LONG) developFinalDrop(s.patterns, plan.chain, { keep });
  // The engine's festival builds follow the playing chord voice (a locked one, too), not the seed's pick.
  const drops = festivalBuilds(plan.chain, style, s.params.stab.voice, seed).map((b) => b.drop);
  if (s.feel) writePeak(s.patterns, plan.chain, FEELS[s.feel].peak, seed, { keep, drops });
  return plan;
}

// The scale a new song starts from: a dark pedal song's automatic phrygian goes back to minor.
export const songScale = (s) => (s.feel === 'dark' && s.scale === 'phrygian' ? 'minor' : s.scale);
// GENERATE's song for a style and seed, written on top of `base` (its mix, artist and mutes carry over).
// `bpm`/`swing` keep a tempo the song already plays at; a score always sets its own.
export function freshSong(style, seed, { base = defaultState(), scale = null, length = 'song', bpm = null, swing = null, feel = null, soulOpening = true, soulBassFill = true } = {}) {
  const s = clone(base);
  s.scale = scale || (style === 'euphoric' || MAJOR_STYLES.has(style) ? 'major' : songScale(s));
  if (isJazz(style) && !scale) s.scale = style === 'modal' || style === 'jazzfunk' ? 'dorian' : 'major';
  const g = generate(style, seed, s.scale, { feel: songFeel(style, seed, feel) });
  s.patterns = arrangement(g.pattern, seed, g.bpm >= 115);
  s.key = g.key;
  applyOverrides(s, g, true);
  if (bpm != null && !g.pattern.score) { s.bpm = bpm; if (swing != null) s.swing = swing; }
  s.chainOn = true;
  s.ending = true;
  s.current = 0;
  applySongPlan(s, style, seed, length, feel, { soulOpening, soulBassFill });
  return s;
}

// A song GENERATE wrote and nobody changed is just its style, seed and length, so it always plays as today's
// generator writes it: new melodies, forms, players and mixes reach songs made before them.
// `fresh` is 1 on an untouched GENERATE song and 0 once it's edited. Songs saved before the flag existed keep
// the notes they were written with: a reroll by today's generator can sound worse than the song people heard.
export function refreshable(s) {
  const a = s?.artist, style = a?.style;
  if (!a || !STYLES[style] || style === 'repertoire' || !Number.isFinite(a.seed) || !a.seed || s.remixOf || s.fresh === 0) return false;
  if (s.patterns?.some((p) => p.score?.piece)) return false;
  return s.fresh === 1;
}
// A sketch stays a sketch; anything longer than a sketch can run was a song, and grows to today's song length.
const lengthOf = (s) => String(s.chain || 'A').length * 240 / (s.bpm || 120) <= LENGTHS.sketch.hi + 10 ? 'sketch' : 'song';
export function refreshSong(s) {
  if (!refreshable(s)) return s;
  const { style, seed } = s.artist;
  const composer = s.patterns.find((p) => p.score?.composer)?.score.composer;
  // An untouched song has no mix of its own: mutes and solos saved with it were carried over from an earlier song.
  const off = () => Object.fromEntries(TRACK_IDS.map((t) => [t, false]));
  const base = { ...s, locks: off(), mutes: off(), solos: off() };
  // Only Neo soul songs already saved with the opening take get it when replayed.
  const intro = style === 'neosoul' && s.patterns[0]?.at?.find((take) => take.b[0] === 0 && take.steps?.stab?.some(Boolean));
  const soulOpening = !!intro, soulBassFill = intro?.grid && intro.steps.acid?.some((step) => step.on);
  const out = freshSong(style, seed, { base, scale: s.scale, length: lengthOf(s), bpm: s.bpm, swing: s.swing, feel: s.feel, soulOpening, soulBassFill: !!soulBassFill });
  if (composer) for (const p of out.patterns) if (p.score?.form) p.score.composer = composer;
  if (out.chain !== s.chain) delete out.labels;
  out.fresh = 1;
  return out.lyrics ? fitLyrics(out, style) : out;
}

export function defaultState() {
  // The starter also supplies defaults for missing save fields and other genres' partial overrides.
  const g = generatePattern('hypnotic', 1337, 'minor', true);
  const full = g.pattern;
  full.steps.clap = pad16([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  const s = {
    version: 1,
    bpm: 133,
    swing: 0.06,
    key: 9,
    scale: 'minor',
    current: 0,
    chainOn: false,
    chain: 'AABBCCCDEFGGGH',
    params: defaultParams(),
    master: defaultMaster(),
    mutes: {},
    solos: {},
    locks: {},
    orch: Object.fromEntries(SECTIONS.map((k) => [k, 1])),
    orchMute: Object.fromEntries(SECTIONS.map((k) => [k, false])),
    patterns: arrangement(full, 1337, true),
  };
  applyOverrides(s, g, false);
  return s;
}

export function applyOverrides(state, g, withBpm = true) {
  for (const id of ['ch', 'oh', 'perc']) state.params[id].pan = TRACK_BY_ID[id].mix.pan;
  for (const [tid, o] of Object.entries(g.params)) Object.assign(state.params[tid], o);
  Object.assign(state.master, g.master);
  state.master.swing8 = g.master.swing8 || 0;
  if (g.scale) state.scale = g.scale;
  if (withBpm) state.bpm = g.bpm;
  if (withBpm && g.swing != null) state.swing = g.swing;
}

const KEY = 'untergrund.v1';
export function save(state) {
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch {}
}
export function load(withLibrary = false) {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const state = sanitize(saved);
    return withLibrary ? { state, libraryRef: saved.libraryRef } : state;
  } catch { return null; }
}

// Fill any missing fields so older/foreign saves don't break the app.
export function sanitize(s) {
  const d = defaultState();
  if (!s || typeof s !== 'object' || !Array.isArray(s.patterns)) return d;
  const out = d;
  const safeNumber = (value, q) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.max(q.min, Math.min(q.max, n)) : q.def;
  };
  out.params = defaultParams();
  for (const id of TRACK_IDS) {
    const source = (s.params || {})[id] || {};
    for (const q of [...TRACK_BY_ID[id].params, ...MIX_PARAMS]) {
      if (source[q.id] != null) out.params[id][q.id] = safeNumber(source[q.id], q);
    }
  }
  out.master = defaultMaster();
  for (const q of MASTER_PARAMS) if ((s.master || {})[q.id] != null) out.master[q.id] = safeNumber(s.master[q.id], q);
  out.bpm = Math.max(40, Math.min(240, Number.isFinite(+s.bpm) ? +s.bpm : d.bpm));
  out.swing = Math.max(0, Math.min(.6, Number.isFinite(+s.swing) ? +s.swing : d.swing));
  out.key = Math.max(0, Math.min(11, Number.isFinite(+s.key) ? Math.round(+s.key) : d.key));
  out.current = Math.max(0, Math.min(7, Number.isFinite(+s.current) ? Math.round(+s.current) : 0));
  out.chainOn = !!s.chainOn;
  if (s.ending) out.ending = true;
  if (s.fresh === 0 || s.fresh === 1) out.fresh = s.fresh;
  out.chain = String(s.chain || d.chain).toUpperCase().replace(/[^A-H]/g, '').slice(0, 128) || d.chain;
  const chainEntries = cleanChainEntries(out.chain, s.chainEntries);
  if (chainEntries) out.chainEntries = chainEntries;
  const labels = cleanLabels(s.labels);
  if (labels) out.labels = labels;
  const lyrics = cleanLyrics(s.lyrics);
  if (lyrics) out.lyrics = lyrics;
  const sing = cleanSing(s.sing);
  if (sing) out.sing = sing;
  if (isFeel(s.feel)) out.feel = s.feel;
  out.mutes = Object.fromEntries(TRACK_IDS.map((id) => [id, !!s.mutes?.[id]]));
  out.solos = Object.fromEntries(TRACK_IDS.map((id) => [id, !!s.solos?.[id]]));
  out.locks = Object.fromEntries(TRACK_IDS.map((id) => [id, !!s.locks?.[id]]));
  out.scale = SCALES[s.scale] ? s.scale : 'minor';
  out.orch = Object.fromEntries(SECTIONS.map((k) => [k, Math.max(0, Math.min(1.5, Number.isFinite(+s.orch?.[k]) ? +s.orch[k] : 1))]));
  out.orchMute = Object.fromEntries(SECTIONS.map((k) => [k, !!s.orchMute?.[k]]));
  const cl = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(+v) ? +v : lo));
  const cleanTrack = (id, arr) => pad16(arr).map((v, j) => {
    // A closed hat keeps a written velocity below 1 (the Deep House breakdown crescendo).
    if (id === 'ch' && +v > 0 && +v < 1) return +v;
    if (id !== 'acid') return s.artist?.style === 'hardtechno' ? cl(v, 0, 2) : v === 2 ? 2 : v ? 1 : 0;
    const step = arr[j] || {};
    return {
      on: !!step.on,
      n: Math.max(-24, Math.min(24, Number.isFinite(+step.n) ? Math.round(+step.n) : 0)),
      a: !!step.a,
      s: !!step.s,
      ...(step.on && Number.isFinite(step.v) && step.v > 0 && step.v < 1 ? { v: step.v } : {}),
    };
  });
  const cleanNotes = (a) => (Array.isArray(a) ? a : []).filter(Array.isArray).slice(0, 96).map((x) => [Math.round(cl(x[0], -8, MELODY_BARS * 16 - 1)), Math.round(cl(x[1], 1, 16)), Math.round(cl(x[2], -24, 36)), cl(x[3], 0, 1), Math.round(cl(x[4], 0, 7)), Math.round(cl(x[5], 0, 95))]);
  const cleanMelody = (m) => m && Array.isArray(m.n) && m.n.length ? { bars: MELODY_BARS, n: cleanNotes(m.n), v: cleanNotes(m.v), b: cleanNotes(m.b), ...(m.c ? { c: 1 } : {}) } : null;
  const cleanHook = (hook) => Array.isArray(hook?.s) ? ({
      v: HOOK_VOICES.includes(hook.v) ? hook.v : 'pluck',
      o: Math.round(cl(hook.o, -1, 1)),
      s: range(32, (j) => { const x = hook.s[j]; return Array.isArray(x) ? [Math.round(cl(x[0], -24, 36)), Math.round(cl(x[1], 1, 16)), cl(x[2], 0, 1)] : 0; }),
      x: {
        space: cl(hook.x?.space ?? 0.4, 0, 1),
        risk: cl(hook.x?.risk ?? 0.4, 0, 1),
        feel: cl(hook.x?.feel ?? 0.4, 0, 1),
        warmth: cl(hook.x?.warmth ?? 0.5, 0, 1),
      },
      ...(hook.h ? { h: 1 } : {}),
      ...(hook.up ? { up: 1 } : {}),
      ...(cleanMelody(hook.m) ? { m: cleanMelody(hook.m) } : {}),
    }) : null;
  const cleanProg = (prog, limit = 8) => prog.slice(0, limit).map((c) => ({ r: Math.max(-12, Math.min(12, c?.r | 0)), c: Math.max(0, Math.min(CHORDS.length - 1, c?.c | 0)) }));
  out.patterns = range(8, (i) => {
    const p = s.patterns[i];
    const e = emptyPattern();
    if (!p) return e;
    const roots = cleanRoots(p.roots);
    if (roots) e.roots = roots;
    if (STYLES[p.genre]) e.genre = p.genre;
    if (isJazz(p.jazz?.style)) e.jazz = { style: p.jazz.style, seed: Number.isFinite(+p.jazz.seed) ? p.jazz.seed | 0 : 1, ...(p.jazz.progBars === 1 ? { progBars: 1 } : {}),
      ...(p.jazz.style === 'bossa' && isBossaPart(p.jazz.bossaPart) ? { bossaPart: p.jazz.bossaPart } : {}) };
    for (const id of TRACK_IDS) {
      if (Array.isArray(p.steps?.[id])) e.steps[id] = cleanTrack(id, p.steps[id]);
      if (p.len?.[id]) e.len[id] = Math.max(1, Math.min(STEPS, p.len[id] | 0));
    }
    if (p.hook && Array.isArray(p.hook.s)) {
      e.hook = cleanHook(p.hook);
      e.hm = Math.round(cl(p.hm ?? 2, 0, 2));
    }
    if (p.score?.piece && PIECE[p.score.piece]) e.score = { piece: p.score.piece };
    else if (p.score && FORMS[p.score.form]) e.score = { form: p.score.form, seed: Number.isFinite(+p.score.seed) ? +p.score.seed | 0 : 1, mode: p.score.mode === 'm' ? 'm' : 'M', ...(MODELS[p.score.composer] ? { composer: p.score.composer } : {}) };
    if (p.lift) e.lift = Math.max(0, Math.min(3, p.lift | 0));
    if (p.verseSwell === true) e.verseSwell = true;
    if (p.bare === true) e.bare = true;
    if (['verse', 'pre', 'chorus', 'bridge'].includes(p.sec)) e.sec = p.sec;
    const progLimit = e.jazz?.bossaPart ? 16 : 8;
    if (Array.isArray(p.prog) && p.prog.length) e.prog = cleanProg(p.prog, progLimit);
    const at = !e.score && cleanTakes(p.at, cleanTrack, cleanHook, (prog) => cleanProg(prog, progLimit));
    if (at) e.at = at;
    return e;
  });
  if (s.artist && typeof s.artist === 'object') {
    out.artist = {
      name: String(s.artist.name || 'UNTERGRUND').slice(0, 40),
      title: String(s.artist.title || 'Live Machine Set').slice(0, 80),
      style: STYLES[s.artist.style] ? s.artist.style : 'hypnotic',
      seed: Number.isFinite(+s.artist.seed) ? +s.artist.seed : 0,
      created: String(s.artist.created || '').slice(0, 40),
    };
  } else delete out.artist;
  const credit = s.remixOf && typeof s.remixOf === 'object' && String(s.remixOf.title || '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (credit) {
    out.remixOf = {
      id: String(s.remixOf.id || '').replace(/[^A-Za-z0-9-]/g, '').slice(0, 40),
      title: credit.slice(0, 80),
      artist: String(s.remixOf.artist || 'UNTERGRUND').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 40) || 'UNTERGRUND',
    };
  }
  // Daily Drop remixes carry the UTC date of the drop they came from (js/daily.js).
  if (typeof s.drop === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s.drop)) out.drop = s.drop;
  return out;
}

// The neural singer's settings (js/sing-ui.js): on/off, a built-in voice, vocal level in dB and a timing trim in ms.
// The stem itself is never stored: it's fetched again by content hash.
export function cleanSing(v) {
  if (!v || typeof v !== 'object') return null;
  const num = (x, lo, hi) => (Number.isFinite(+x) ? Math.max(lo, Math.min(hi, Math.round(+x))) : 0);
  const out = { on: !!v.on };
  if (SING_VOICES.includes(v.voice)) out.voice = v.voice;
  out.db = num(v.db, -24, 6);
  out.ms = num(v.ms, -250, 250);
  return out;
}
