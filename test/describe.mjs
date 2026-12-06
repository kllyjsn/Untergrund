// "Describe it": phrase -> edit table, state deltas, LLM validation, and that every edit changes what the engine plays.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { parse, applyEdits, describe, validateEdits, interpret, genreOf, suggest, CHIPS, chipsFor, needsMix, mixAdjust, TYPICAL, heard, DESCRIBE_TEXT_LIMIT } from '../js/describe.js';
import { describeBar } from '../js/describe-ui.js';
import { patternAt, changedBars } from '../js/scope.js';
import { defaultState, generate, sanitize, clone, applyOverrides, arrangement, songChain, STYLES, songKind } from '../js/state.js';
import { toSections, sectionNames } from '../js/timeline.js';
import { CHORDS } from '../js/params.js';

let fails = 0;
const t = (name, fn) => { try { fn(); } catch (e) { fails++; console.error('FAIL', name, '\n ', e.message); } };

function songFor(style, seed = 7) {
  const s = defaultState();
  const g = generate(style, seed);
  applyOverrides(s, g);
  s.patterns = arrangement(g.pattern, seed, g.bpm >= 115);
  if (g.key != null) s.key = g.key;
  if (g.scale) s.scale = g.scale;
  s.chainOn = true;
  s.chain = songChain(style, seed);
  return s;
}
const same = (a, b) => a === b || (Array.isArray(a) && JSON.stringify(a) === JSON.stringify(b));
const has = (edits, want) => want.every((w) => edits.some((e) => Object.entries(w).every(([k, v]) => same(e[k], v))));

for (const [prompt, style] of [['lo-fi hip-hop', 'lofihiphop'], ['chillhop', 'lofihiphop'], ['G-Funk', 'gfunk'],
  ['drift phonk', 'phonk'], ['electro hip-hop', 'electrohiphop'], ['old-school electro', 'electrohiphop']]) {
  t(prompt, () => assert.equal(genreOf(parse(prompt, { style: 'boombap' }).edits, 'boombap'), style));
}
t('lo-fi remains a texture on an existing genre', () => assert.equal(genreOf(parse('make it more lo-fi').edits, 'deephouse'), null));

t('a chord quality names the target without changing the song mode or harmony', () => {
  const edits = (text) => parse(text, { style: 'rnb' }).edits.map(({ src, ...edit }) => edit);
  assert.deepEqual(edits('make the minor sixth chords quieter'), [{ id: 'level', target: 'stab', amt: -1 }]);
  assert.deepEqual(edits('make the minor sixth chords plainer'), [{ id: 'harmony', amt: -1 }]);
  assert.deepEqual(edits('add minor sixth chords'), [{ id: 'harmony', amt: 1 }]);
  assert.deepEqual(edits('make the F minor 7th voicings quieter'), [{ id: 'level', target: 'stab', amt: -1 }]);
  for (const text of ['add more minor seventh chords', 'add minor sevenths', 'use F minor sevenths']) {
    assert.deepEqual(edits(text), [{ id: 'harmony', amt: 1 }], text);
  }
  for (const text of ['no minor seventh chords', 'fewer minor sevenths', 'without F minor sevenths']) {
    assert.deepEqual(edits(text), [{ id: 'harmony', amt: -1 }], text);
  }
  for (const text of ['add reverb to D minor chords', 'more reverb in D minor chords']) {
    assert.deepEqual(edits(text), [{ id: 'space', target: 'stab', amt: 1 }], text);
  }
  for (const text of ['transpose to D minor', 'transpose to D minor chords', 'set the key to D minor chords', 'change the key to D minor chords', 'modulate to D minor chords', 'keep it in D minor chords', 'lock the song in D minor chords']) {
    assert.deepEqual(edits(text), [{ id: 'key', value: 2 }, { id: 'scale', value: 'minor', explicit: true }], text);
  }
  assert.deepEqual(edits('lock the chords'), [{ id: 'lock', target: 'stab', value: true }]);
  assert.deepEqual(edits('more swing, with the F minor seventh chords quieter'), [
    { id: 'swing', amt: 1 }, { id: 'level', target: 'stab', amt: -1 },
  ]);
  assert.deepEqual(edits('with the F minor sevenths wetter'), [{ id: 'space', target: 'stab', amt: 1 }]);
  assert.deepEqual(edits('with the F minor sevenths off'), [{ id: 'mute', target: 'stab', value: true }]);
});

t('unsupported section voicing is reported without muting chords or dropping other edits', () => {
  for (const prompt of ['no minor seventh chords in the intro', 'fewer minor sevenths in the second drop', 'add more minor sevenths in the chorus', 'more minor sevenths at the end of the song']) {
    const parsed = parse(prompt, { style: 'rnb' });
    assert.deepEqual(parsed.edits, [], prompt);
    assert.equal(parsed.unsupportedHarmony.length, 1, prompt);
    assert.deepEqual(parsed.unknown, parsed.unsupportedHarmony, prompt);
  }
  const parsed = parse('no minor seventh chords in the intro, more reverb', { style: 'rnb' });
  assert.deepEqual(parsed.edits.map(({ src, ...edit }) => edit), [{ id: 'space', amt: 1 }]);
  assert.equal(parsed.unsupportedHarmony.length, 1);
  const before = songFor('rnb');
  const after = applyEdits(before, parsed.edits, { style: 'rnb' }).state;
  assert.deepEqual(after.patterns, before.patterns);
});

t('modulation distinguishes its source and destination keys', () => {
  const song = songFor('rnb');
  for (const [prompt, key] of [
    ['modulate up from D minor', 4],
    ['modulate down from D minor', 0],
    ['modulate up a step from D minor', 3],
    ['modulate up from the key of D minor', 4],
    ['modulate from C major to D minor chords', 2],
    ['modulate from the key of C major to C minor', 0],
    ['transpose up from the key of C major to the key of B flat minor', 10],
    ['transpose down a semitone from the key of D minor to a lower key', 1],
    ['transpose up from the key of D minor to a higher key', 3],
    ['transpose up to A minor', 9],
    ['transpose down from D minor to A minor', 9],
    ['transpose down from the key of D minor to the key of A minor', 9],
    ['modulate to D minor chords', 2],
  ]) {
    const after = applyEdits(song, parse(prompt, { style: 'rnb' }).edits, { style: 'rnb' }).state;
    assert.equal(after.key, key, prompt);
    assert.equal(after.scale, 'minor', prompt);
  }
  for (const [prompt, key] of [
    ['transpose down from D minor to A', 9],
    ['transpose up from A to E', 4],
    ['transpose down to A', 9],
    ['raise the key to F', 5],
    ['transpose up from the key of C minor to A please', 9],
    ['transpose from C minor to A instead', 9],
    ['Change the key to A thanks', 9],
    ['modulate from D minor to a instead please', 9],
    ['transpose down from D minor to A this time', 9],
    ['raise the key to A if possible', 9],
    ['transpose down from C minor to A sharp', 10],
    ['transpose from C minor to B', 11],
  ]) {
    const edits = parse(prompt, { style: 'rnb' }).edits;
    assert.deepEqual(edits.map((e) => e.id), ['key'], prompt);
    assert.equal(applyEdits(song, edits, { style: 'rnb' }).state.key, key, prompt);
  }
  for (const [prompt, key] of [['transpose up from A', 10], ['transpose down from A to a lower key', 8], ['transpose down from A to a lower key instead', 8], ['modulate down from G', 5]]) {
    const edits = parse(prompt, { style: 'rnb' }).edits;
    assert.deepEqual(edits.map((e) => e.id), ['key', 'keyStep'], prompt);
    assert.equal(applyEdits(song, edits, { style: 'rnb' }).state.key, key, prompt);
  }
  const politeSource = parse('transpose from the key of A please to D', { style: 'rnb' });
  assert.deepEqual(politeSource.edits.map(({ id, value }) => [id, value]), [['key', 2]]);
  const relativeTempo = parse('transpose down from D minor to a lower key please at 120 BPM', { style: 'rnb' });
  assert.equal(applyEdits(song, relativeTempo.edits, { style: 'rnb' }).state.key, 1);
  assert.deepEqual(relativeTempo.edits.map((e) => e.id), ['bpm', 'key', 'scale', 'keyStep']);
  assert.deepEqual(parse('transpose to a warmer sound', { style: 'rnb' }).edits.map((e) => e.id), ['warmth']);
});

t('named destinations survive request endings, source keys, tempo and mix clauses', () => {
  const keys = [['A', 9], ['A minor', 9, 'minor'], ['F#', 6], ['Bb', 10]];
  const leads = ['Change the key to', 'Transpose from C minor to', 'Transpose up from the key of E major to the key of'];
  const endings = ['', ' thanks', ' please', ' please for me', ' instead', ' now', ' thank you', ' again', ' this time', ' if possible', ' if you can'];
  const clauses = [
    ['', []],
    [' at 120 BPM', [['bpm', 120]]],
    [' and more reverb', [['space', 1]]],
    [' at 120 BPM, more reverb', [['bpm', 120], ['space', 1]]],
    [' at 120 BPM please with more reverb', [['bpm', 120], ['space', 1]]],
  ];
  for (const [name, pc, mode] of keys) {
    for (const lead of leads) {
      for (const ending of endings) {
        for (const [clause, otherEdits] of clauses) {
          const prompt = `${lead} ${name}${ending}${clause}`;
          const { edits, unknown } = parse(prompt, { style: 'rnb' });
          assert.deepEqual(edits.map(({ id, value, amt }) => [id, value ?? amt]).sort(),
            [['key', pc], ...(mode ? [['scale', mode]] : []), ...otherEdits].sort(), prompt);
          assert.deepEqual(unknown, [], prompt);
        }
      }
    }
  }
});

t('a standalone note can set the key alongside an explicit tempo', () => {
  for (const [prompt, pc] of [['A please at 120 BPM', 9], ['F# at 120 BPM', 6], ['at 120 BPM Bb thanks', 10]]) {
    const { edits } = parse(prompt, { style: 'rnb' });
    assert.deepEqual(edits.map(({ id, value }) => [id, value]), [['bpm', 120], ['key', pc]], prompt);
  }
  for (const prompt of ['a warmer sound at 120 BPM', 'A thank you song at 120 BPM']) {
    assert.ok(!parse(prompt, { style: 'rnb' }).edits.some(({ id }) => id === 'key'), prompt);
  }
});

for (const [where, sec] of [['in the intro', 'intro'], ['in the verse', 'verse'], ['in the chorus', 'drop'], ['at the end of the song', 'outro']]) {
  const pitch = ['transpose to D minor', 'transpose to A instead', 'transpose down from D minor to a lower key', 'change to major', 'switch to minor'];
  for (const clause of [...pitch, 'no minor sevenths', 'add richer voicings']) {
    for (const text of [`${clause} ${where}`, `${where}, ${clause}`]) {
      t(text, () => {
        const parsed = parse(text, { style: 'rnb' });
        assert.deepEqual(parsed.edits, []);
        assert.equal(parsed.unknown.length, 1);
        if (pitch.includes(clause)) assert.equal(parsed.scopedUnknown[0].sec, sec);
        else assert.deepEqual(parsed.unsupportedHarmony, parsed.unknown);
      });
    }
  }
  const compound = `${where}, transpose to A minor, change to major, no minor sevenths, more tension`;
  t(compound, () => {
    const parsed = parse(compound, { style: 'rnb' });
    assert.deepEqual(parsed.edits.map(({ id, sec, op }) => [id, sec, op]), [['section', sec, 'tension']]);
    assert.deepEqual(parsed.scopedUnknown.map((e) => e.sec), [sec, sec]);
    assert.equal(parsed.unsupportedHarmony.length, 1);
  });
}

for (const [phrase, voice] of [['add FM bass', 6], ['add pulse bass', 7], ['add wide reese bass', 8], ['add pluck bass', 9]]) {
  t(phrase, () => {
    const { edits } = parse(phrase);
    assert(has(edits, [{ id: 'bassVoice', value: voice }]));
    assert(!edits.some(({ id }) => id === 'key' || id === 'scale'));
  });
}

// 1. Phrase table: text -> edits it must contain.
const PHRASES = [
  ['darker', [{ id: 'tone', amt: -1 }]],
  ['a bit darker', [{ id: 'tone', amt: -0.5 }]],
  ['way darker', [{ id: 'tone', amt: -2 }]],
  ['brighter', [{ id: 'tone', amt: 1 }]],
  ['less busy', [{ id: 'density', amt: -1 }]],
  ['too busy', [{ id: 'density', amt: -1 }]],
  ['busier', [{ id: 'density', amt: 1 }]],
  ['bigger drop', [{ id: 'drops', amt: 1 }]],
  ['slower', [{ id: 'tempo', amt: -1 }]],
  ['faster', [{ id: 'tempo', amt: 1 }]],
  ['120 bpm', [{ id: 'bpm', value: 120 }]],
  ['more swing', [{ id: 'swing', amt: 1 }]],
  ['not enough swing', [{ id: 'swing', amt: 1 }]],
  ['add strings', [{ id: 'voice', value: 10 }]],
  ['make it sad', [{ id: 'scale', value: 'minor' }, { id: 'tempo' }]],
  ['make it happy', [{ id: 'scale', value: 'major' }]],
  ['like a 3am warehouse', [{ id: 'tone', amt: -1 }, { id: 'grit' }, { id: 'space' }]],
  ['more Glasper', [{ id: 'genre', value: 'neosoul' }, { id: 'voice', value: 1 }, { id: 'harmony' }]],
  ['darker and slower', [{ id: 'tone', amt: -1 }, { id: 'tempo', amt: -1 }]],
  ['way more reverb', [{ id: 'space', amt: 2 }]],
  ['grittier', [{ id: 'grit', amt: 1 }]],
  ['drop the kick', [{ id: 'mute', target: 'kick', value: true }]],
  ['no hats', [{ id: 'mute', target: 'ch', value: true }]],
  ['louder hats', [{ id: 'level', target: 'ch', amt: 1 }]],
  ['heavier bass', [{ id: 'level', target: 'acid', amt: 1 }]],
  ['in D minor', [{ id: 'key', value: 2 }, { id: 'scale', value: 'minor' }]],
  ['dorian', [{ id: 'scale', value: 'dorian' }]],
  ['up a key', [{ id: 'keyStep', amt: 1 }]],
  ['make it house', [{ id: 'genre', value: 'deephouse' }]],
  ['drum and bass', [{ id: 'genre', value: 'dnb' }]],
  ['more variation', [{ id: 'variation', amt: 1 }]],
  ['richer chords', [{ id: 'harmony', amt: 1 }]],
  ['darkr', [{ id: 'tone', amt: -1 }]],
];
for (const [text, want] of PHRASES) t(`parse "${text}"`, () => {
  const { edits, unknown } = parse(text, { style: 'hypnotic' });
  assert.deepEqual(unknown, [], `unknown: ${unknown}`);
  assert.ok(has(edits, want), `${JSON.stringify(edits)} lacks ${JSON.stringify(want)}`);
});
t('"richer chords" does not also turn the chords up', () => assert.ok(!parse('richer chords').edits.some((e) => e.id === 'level')));
t('unknown phrases get suggestions', () => {
  const r = describe('blorp fizz', songFor('hypnotic'), { style: 'hypnotic' });
  assert.deepEqual(r.did, []);
  assert.ok(r.suggestions.length >= 4 && r.suggestions.every((s) => parse(s).edits.length), r.suggestions.join('/'));
  assert.ok(suggest('blorp').length >= 4);
});
t('chips all parse', () => { for (const s of Object.keys(STYLES)) for (const c of chipsFor(s)) assert.ok(parse(c, { style: s }).edits.length, c); assert.ok(CHIPS.length >= 6); });

// Song genres: everyday names pick the band genre, not the club style that used to borrow the word.
for (const [phrase, value] of [['make it pop', 'pop'], ['an r&b slow jam', 'rnb'], ['rock song', 'rock'], ['grunge', 'rock'], ['singer-songwriter ballad', 'folk'],
  ['folk', 'folk'], ['country', 'country'], ['americana', 'country'], ['k-pop', 'hyperpop'], ['neo-soul', 'neosoul']]) {
  t(`"${phrase}" picks ${value}`, () => {
    const { edits } = parse(phrase, { style: 'hypnotic' });
    assert.ok(edits.some((e) => e.id === 'genre' && e.value === value), `${phrase}: ${JSON.stringify(edits)}`);
  });
}
for (const [phrase, edit] of [['overdriven guitar', { id: 'voice', value: 11 }], ['acoustic guitar', { id: 'voice', value: 12 }], ['jazz guitar', { id: 'voice', value: 13 }], ['banjo', { id: 'voice', value: 14 }], ['twangy guitar', { id: 'voice', value: 15 }], ['cello', { id: 'voice', value: 16 }], ['clarinet', { id: 'voice', value: 17 }], ['electric bass', { id: 'bassVoice', value: 5 }]]) {
  t(`"${phrase}" picks its player`, () => assert.ok(has(parse(phrase, { style: 'rock' }).edits, [edit]), JSON.stringify(parse(phrase, { style: 'rock' }).edits)));
}

t('bass-only Drill 808 requests keep the current song', () => {
  for (const text of ['make the bass sound like a Drill 808', 'switch the bass to UK Drill 808']) {
    const { edits, unknown } = parse(text, { style: 'deephouse' });
    assert.deepEqual(unknown, [], text);
    assert.deepEqual(edits.map(({ id, value }) => ({ id, value })), [{ id: 'bassVoice', value: 2 }], text);
  }
  const { edits } = parse('Make it UK Drill 808s at 142 BPM', { style: 'deephouse' });
  assert.ok(has(edits, [{ id: 'genre', value: 'drill' }, { id: 'bassVoice', value: 2 }, { id: 'bpm', value: 142 }]));
});

// Everyday phrasing: complaints, track-scoped words, dislikes, only/except. Each pair is [phrase, must have, must not have].
const EVERYDAY = [
  ['the bass is too loud', [{ id: 'level', target: 'acid', amt: -1 }], [{ id: 'volume' }, { id: 'level', target: 'acid', amt: 1 }]],
  ['turn the bass down', [{ id: 'level', target: 'acid', amt: -1 }]],
  ["i don't like the bass", [{ id: 'level', target: 'acid', amt: -1.5 }]],
  ['i hate the vocals', [{ id: 'mute', target: 'vox', value: true }]],
  ['the vocals are quiet', [{ id: 'level', target: 'vox', amt: 1 }]],
  ['faster hats', [{ id: 'density', target: 'ch', amt: 1 }], [{ id: 'tempo' }]],
  ['make the kick louder', [{ id: 'level', target: 'kick', amt: 1 }], [{ id: 'volume' }]],
  ['more reverb on the chords', [{ id: 'space', target: 'stab', amt: 1 }], [{ id: 'level' }, { id: 'space', target: undefined }]],
  ['no reverb on the vocals', [{ id: 'space', target: 'vox', amt: -1 }], [{ id: 'mute' }]],
  ['darker without the hats', [{ id: 'tone', amt: -1 }, { id: 'mute', target: 'ch', value: true }]],
  ['make the chords richer', [{ id: 'harmony', amt: 1 }], [{ id: 'level' }]],
  ['mute the kick and snare', [{ id: 'mute', target: 'kick', value: true }, { id: 'mute', target: 'snare', value: true }]],
  ['quieter hats and claps', [{ id: 'level', target: 'ch', amt: -1 }, { id: 'level', target: 'clap', amt: -1 }]],
  ['mute everything except the kick', [{ id: 'mute', target: 'kick', value: false }, { id: 'mute', target: 'acid', value: true }]],
  ['only bass and drums', [{ id: 'mute', target: 'acid', value: false }, { id: 'mute', target: 'snare', value: false }, { id: 'mute', target: 'vox', value: true }]],
  ['add a sax solo', [{ id: 'voice', value: 9 }], [{ id: 'mute' }]],
  ['spacier', [{ id: 'space', amt: 1 }], [{ id: 'tempo' }]],
  ['it feels empty', [{ id: 'density', amt: 1 }], [{ id: 'density', amt: -1 }]],
  ["it's boring", [{ id: 'variation', amt: 1 }]],
  ['make it less boring', [{ id: 'variation', amt: 1 }]],
  ['too harsh', [{ id: 'tone', amt: -0.7 }, { id: 'grit', amt: -0.5 }]],
  ['the kick is weak', [{ id: 'level', target: 'kick', amt: 1 }, { id: 'punch', amt: 1 }]],
  ['make it 140', [{ id: 'bpm', value: 140 }]],
  ['half time', [{ id: 'bpmScale', value: 0.5 }]],
  ['new melody', [{ id: 'hook', value: 2 }], [{ id: 'variation' }]],
  ['no melody', [{ id: 'hook', value: 0 }]],
  ['change the key', [{ id: 'keyStep', amt: 2 }]],
  ['like daft punk', [{ id: 'genre', value: 'deephouse' }]],
  // Part of the song: a section, one pass of it, or a bar range; the rest of the song is left alone.
  ['make the chorus hit harder', [{ id: 'section', sec: 'drop', op: 'energy', amt: 1 }], [{ id: 'punch' }, { id: 'drops' }]],
  ['make the drop hit harder', [{ id: 'section', sec: 'drop', op: 'energy', amt: 1 }], [{ id: 'punch' }]],
  ['strip the hats out of the breakdown', [{ id: 'section', sec: 'breakdown', op: 'mute', tracks: ['ch'] }], [{ op: 'add' }]],
  ['take the kick out of the intro', [{ id: 'section', sec: 'intro', op: 'mute', tracks: ['kick'] }], [{ op: 'add' }]],
  ['pull the bass out of the build', [{ id: 'section', sec: 'build', op: 'mute', tracks: ['acid'] }]],
  ['more tension in the build', [{ id: 'section', sec: 'build', op: 'tension', amt: 1 }], [{ op: 'energy' }]],
  ['the build needs more tension', [{ id: 'section', sec: 'build', op: 'tension', amt: 1 }]],
  ['less tension in the build', [{ id: 'section', sec: 'build', op: 'tension', amt: -1 }]],
  ['more suspense before the drop', [{ id: 'section', sec: 'drop', op: 'tension', amt: 1 }]],
  ['bass up an octave in the second drop', [{ id: 'section', sec: 'drop', op: 'octave', tracks: ['acid'], amt: 1, nth: 2 }], [{ id: 'level' }, { id: 'drops' }]],
  ['bass down an octave in the breakdown', [{ id: 'section', sec: 'breakdown', op: 'octave', tracks: ['acid'], amt: -1 }]],
  ['in the last chorus, melody an octave higher', [{ id: 'section', sec: 'drop', op: 'octave', tracks: ['stab'], amt: 1, nth: -1 }]],
  ['bass two octaves down in bars 9-16', [{ id: 'section', sec: 'bars', op: 'octave', tracks: ['acid'], amt: -2, bars: [9, 16] }]],
  ['no hats in bars 9-16', [{ id: 'section', sec: 'bars', op: 'mute', tracks: ['ch'], bars: [9, 16] }], [{ id: 'mute' }]],
  ['bars 9 to 16 no hats', [{ id: 'section', sec: 'bars', op: 'mute', tracks: ['ch'], bars: [9, 16] }]],
  ['mute the kick in bar 17', [{ id: 'section', sec: 'bars', op: 'mute', tracks: ['kick'], bars: [17, 17] }], [{ id: 'mute' }]],
  ['make bar 17 hit harder', [{ id: 'section', sec: 'bars', op: 'energy', amt: 1, bars: [17, 17] }]],
  ['busier hats in bars 33–40', [{ id: 'section', sec: 'bars', op: 'density', tracks: ['ch'], amt: 1, bars: [33, 40] }]],
  ['in measures 5 through 8, add claps', [{ id: 'section', sec: 'bars', op: 'add', tracks: ['clap'], bars: [5, 8] }]],
  ['the last 8 bars, no kick', [{ id: 'section', sec: 'bars', op: 'mute', tracks: ['kick'], bars: [-8, -1] }]],
  ['strip the drums in the last 8 bars', [{ id: 'section', sec: 'bars', op: 'mute', bars: [-8, -1] }]],
  ['quieter last four bars', [{ id: 'section', sec: 'bars', op: 'energy', amt: -1, bars: [-4, -1] }]],
  ['more tension in the last 4 bars', [{ id: 'section', sec: 'bars', op: 'tension', amt: 1, bars: [-4, -1] }]],
  ['no melody in the first 16 bars', [{ id: 'section', sec: 'bars', op: 'hook', value: 0, bars: [1, 16] }]],
  ['sparser hats in the first eight bars', [{ id: 'section', sec: 'bars', op: 'density', tracks: ['ch'], amt: -1, bars: [1, 8] }]],
  ['make the last bar hit harder', [{ id: 'section', sec: 'bars', op: 'energy', amt: 1, bars: [-1, -1] }]],
  ['make the second drop bigger', [{ id: 'section', sec: 'drop', op: 'energy', amt: 1, nth: 2 }]],
  ['make drop 2 bigger', [{ id: 'section', sec: 'drop', op: 'energy', amt: 1, nth: 2 }]],
  ['no hats in the first drop', [{ id: 'section', sec: 'drop', op: 'mute', tracks: ['ch'], nth: 1 }]],
  ['the final breakdown should be stripped', [{ id: 'section', sec: 'breakdown', op: 'strip', nth: -1 }]],
  ['skip the second breakdown', [{ id: 'section', sec: 'breakdown', op: 'skip', nth: 2 }]],
  ['add melody to the second chorus', [{ id: 'section', sec: 'drop', op: 'hook', value: 1, nth: 2 }]],
  ['in the second verse, busier hats', [{ id: 'section', sec: 'verse', op: 'density', tracks: ['ch'], amt: 1, nth: 2 }]],
];
const lacks = (edits, bad) => !bad.some((w) => edits.some((e) => Object.entries(w).every(([k, v]) => same(e[k], v))));
for (const [text, want, bad = []] of EVERYDAY) t(`everyday "${text}"`, () => {
  const { edits } = parse(text, { style: 'hypnotic' });
  assert.ok(has(edits, want), `${JSON.stringify(edits)} lacks ${JSON.stringify(want)}`);
  assert.ok(lacks(edits, bad), `${JSON.stringify(edits)} has one of ${JSON.stringify(bad)}`);
});
t('everyday edits land on the song', () => {
  const s = songFor('hypnotic');
  const on = (text) => describe(text, s, { style: 'hypnotic', seed: 3 });
  assert.ok(on('the bass is too loud').state.params.acid.level < s.params.acid.level);
  assert.ok(on('more reverb on the chords').state.params.stab.rev > s.params.stab.rev);
  assert.equal(on('make it 140').state.bpm, 140);
  assert.equal(on('half time').state.bpm, Math.round(s.bpm / 2));
  const solo = on('only the kick').state;
  assert.ok(!solo.mutes.kick && solo.mutes.acid && solo.mutes.ch);
  assert.ok(on('no melody').state.patterns.filter((p) => p.hook).every((p) => !p.hm));
  const fresh = on('new melody');
  assert.ok(fresh.did.includes('new melody') || fresh.did.includes('added a melody'), fresh.did.join());
  const only = on('mute everything except the kick').did;
  assert.ok(only.includes('no drums except kick') && !only.some((l) => /back in/.test(l)), only.join());
});
t('remote edits with a track target stay bounded', () => {
  const v = validateEdits([{ id: 'space', target: 'stab', amt: 9 }, { id: 'space', target: 'nope', amt: 1 }, { id: 'hook', value: 7 }, { id: 'bpmScale', value: 3 }]);
  assert.deepEqual(v.map((e) => [e.id, e.target, e.amt ?? e.value]), [['space', 'stab', 3], ['hook', undefined, 2]]);
});

// 2. State deltas.
const delta = (style, text, check, prep) => t(`${style}: "${text}" delta`, () => {
  const s = songFor(style); prep?.(s);
  const snap = JSON.stringify(s);
  const r = describe(text, s, { style, seed: 3 });
  assert.equal(JSON.stringify(s), snap, 'input state mutated');
  assert.ok(r.did.length, `no receipt: ${r.skipped}`);
  check(s, r.state, r);
});
const hits = (s) => s.patterns.reduce((n, p) => n + Object.values(p.steps || {}).reduce((m, st) => m + st.filter((x) => (typeof x === 'object' ? x?.on : x)).length, 0), 0);
for (const style of ['hypnotic', 'deephouse', 'neosoul']) {
  delta(style, 'darker', (a, b) => assert.ok(b.master.warmth > a.master.warmth || b.params.stab.cutoff < a.params.stab.cutoff));
  delta(style, 'slower', (a, b) => assert.equal(b.bpm, a.bpm - 6));
  delta(style, '100 bpm', (a, b) => assert.equal(b.bpm, 100));
  delta(style, 'more swing', (a, b) => assert.ok(b.swing > a.swing));
  delta(style, 'less busy', (a, b) => assert.ok(hits(b) < hits(a), `${hits(b)} !< ${hits(a)}`));
  delta(style, 'busier', (a, b) => assert.ok(hits(b) > hits(a), `${hits(b)} !> ${hits(a)}`));
  delta(style, 'bigger drop', (a, b) => assert.ok(b.master.arr > a.master.arr || b.master.duck > a.master.duck));
  delta(style, 'add strings', (a, b) => assert.equal(b.params.stab.voice, 10));
  delta(style, 'way more reverb', (a, b) => assert.ok(b.master.revLevel > a.master.revLevel));
  delta(style, 'grittier', (a, b) => assert.ok(b.master.drive > a.master.drive));
  delta(style, 'no hats', (a, b) => assert.equal(b.mutes.ch, true));
  delta(style, 'in D minor', (a, b) => { assert.equal(b.key, 2); assert.equal(b.scale, 'minor'); });
  delta(style, 'make it happy', (a, b) => assert.equal(b.scale, 'major'));
  delta(style, 'make it sad', (a, b) => assert.equal(b.scale, 'minor'), (s) => { s.scale = 'major'; });
  delta(style, 'darker and slower', (a, b, r) => { assert.ok(b.bpm < a.bpm); assert.ok(r.did.length >= 2); });
  delta(style, 'like a 3am warehouse', (a, b) => assert.ok(b.master.revLevel > a.master.revLevel && b.master.drive > a.master.drive));
}
t('a bit < default < way more', () => {
  const s = songFor('hypnotic');
  const w = (txt) => describe(txt, s, { style: 'hypnotic' }).state.master.revLevel - s.master.revLevel;
  assert.ok(w('a bit more reverb') > 0 && w('a bit more reverb') < w('more reverb') && w('more reverb') < w('way more reverb'));
});
t('locked tracks are left alone', () => {
  const s = songFor('hypnotic'); s.locks = { stab: true, kick: true };
  const r = describe('add strings, less busy', s, { style: 'hypnotic', seed: 3 });
  assert.equal(r.state.params.stab.voice, s.params.stab.voice);
  assert.deepEqual(r.state.patterns.map((p) => p.steps.kick), s.patterns.map((p) => p.steps.kick));
});
t('"add bass" on a cleared bass track writes notes', () => {
  const s = songFor('hypnotic');
  for (const p of s.patterns) p.steps.acid = p.steps.acid.map(() => ({ on: false, n: 0, a: false, s: false }));
  const r = describe('add bass', s, { style: 'hypnotic' });
  assert.ok(r.state.patterns.some((p) => p.steps.acid.some((x) => x.on)), r.did.join(', '));
  assert.ok(r.did.includes('added bass'), r.did.join(', '));
});
t('major remap keeps hook notes in the new scale', () => {
  const s = songFor('neosoul');
  const r = applyEdits(s, [{ id: 'scale', value: 'major' }]);
  const pcs = [0, 2, 4, 5, 7, 9, 11];
  for (const p of r.state.patterns) for (const st of p.acid || []) if (st?.on) assert.ok(pcs.includes(((st.note % 12) + 12) % 12), `note ${st.note}`);
});
for (let c = 13; c < CHORDS.length; c++) t(`${CHORDS[c].name} survives describe harmony and scale edits`, () => {
  const s = defaultState();
  s.params.stab.chord = c;
  for (const p of s.patterns) { p.prog = [{ r: 0, c }]; p.alt = [{ r: 5, c }]; }
  const { state } = applyEdits(s, [{ id: 'harmony', amt: 1 }, { id: 'scale', value: 'major' }]);
  assert.equal(state.params.stab.chord, c);
  for (const p of state.patterns) {
    assert.equal(p.prog[0].c, c);
    assert.equal(p.alt[0].c, c);
  }
});
t('genre switch goes through regenerate', () => {
  const s = songFor('hypnotic');
  assert.equal(genreOf(parse('make it house').edits, 'hypnotic'), 'deephouse');
  assert.equal(genreOf(parse('make it house').edits, 'deephouse'), null);
  assert.equal(genreOf(parse('bossa nova').edits, 'jazzfunk'), 'bossa');
  assert.equal(genreOf(parse('Kind of Blue').edits, 'swing'), 'modal');
  assert.equal(genreOf(parse('bebop with trumpet').edits, 'neosoul'), 'swing');
  assert.equal(genreOf(parse('make it jazz').edits, 'bossa'), null);
  const r = describe('make it house and darker', s, { style: 'hypnotic', regenerate: (g) => songFor(g, 9) });
  assert.equal(r.genre, 'deephouse');
  assert.ok(r.did[0].includes('DEEP') || r.did[0].toLowerCase().includes('house'), r.did[0]);
});

// 3. Closed vocabulary for an optional, off-by-default LLM.
t('validateEdits drops anything outside the vocabulary', () => {
  const ok = validateEdits([{ id: 'tone', amt: -1 }, { id: 'rm -rf' }, { id: 'bpm', value: 9999 }, { id: 'mute', target: 'window', value: true }, { id: 'voice', value: 10 }, null, 'x']);
  assert.deepEqual(ok.map((e) => e.id), ['tone', 'bpm', 'voice']);
  assert.ok(ok[1].value <= 200);
  assert.deepEqual(validateEdits([{ id: 'voice', value: 16 }, { id: 'voice', value: 99 }]).map((e) => e.value), [16, 17], 'cello and clarinet are valid chord voices');
});
let remoteCalls = 0;
const remote = async (text) => { remoteCalls++; return { edits: [{ id: 'space', amt: 1 }, { id: 'evil', amt: 5 }] }; };
const done = (async () => {
  const a = await interpret('darker');
  assert.ok(a.edits.length && !a.unknown.length);
  await interpret('darker', {}, { remote });
  assert.equal(remoteCalls, 0, 'remote called although local rules understood');
  const unsupported = await interpret('no minor seventh chords in the intro', {}, { remote });
  assert.equal(remoteCalls, 0, 'remote must not approximate an unsupported section voicing edit');
  assert.equal(unsupported.unsupportedHarmony.length, 1);
  const compound = await interpret('no minor sevenths in the intro, transpose one semitone upward', {}, {
    remote: async (text) => {
      assert.equal(text, 'transpose one semitone upward');
      return { edits: [{ id: 'keyStep', amt: 1 }] };
    },
  });
  assert.deepEqual(compound.edits.map((e) => [e.id, e.amt]), [['keyStep', 1]]);
  assert.equal(compound.unknown.length, 1);
  assert.deepEqual(compound.unknown, compound.unsupportedHarmony);
  const scoped = await interpret('in the intro, no minor sevenths, transpose up a semitone', {}, {
    remote: async (text) => {
      assert.equal(text, 'in the intro transpose up a semitone');
      return { edits: [{ id: 'keyStep', amt: 1 }, { id: 'section', sec: 'drop', op: 'energy', amt: 1 }] };
    },
  });
  assert.deepEqual(scoped.edits, []);
  assert.ok(scoped.unknown.includes('in the intro transpose up a semitone'));
  const split = await interpret('transpose one semitone upward, in bars 9-16, smooth out the percussion', {}, {
    remote: async (text) => {
      if (text === 'transpose one semitone upward') return { edits: [{ id: 'keyStep', amt: 1 }] };
      assert.equal(text, 'in bars 9-16 smooth out the percussion');
      return { edits: [
        { id: 'keyStep', amt: -1 },
        { id: 'section', sec: 'bars', bars: [9, 15], op: 'energy', amt: 1 },
        { id: 'section', sec: 'bars', bars: [9, 16], op: 'energy', amt: -1 },
      ] };
    },
  });
  assert.deepEqual(split.edits.map(({ src, ...e }) => e), [
    { id: 'keyStep', amt: 1 }, { id: 'section', sec: 'bars', bars: [9, 16], op: 'energy', amt: -1 },
  ]);
  assert.deepEqual(split.unknown, []);
  const b = await interpret('make it feel like velvet', {}, { remote });
  assert.equal(remoteCalls, 1);
  assert.deepEqual(b.edits.map((e) => e.id), ['space']);
  const c = await interpret('blorp');
  assert.equal(c.edits.length, 0);
})().catch((e) => { fails++; console.error('FAIL interpret\n ', e.message); });

// Submit through the real Describe form, intercepting only the DOM and remote service.
async function describeForm() {
  class NodeStub {
    children = [];
    listeners = {};
    append(...children) { this.children.push(...children); }
    replaceChildren(...children) { this.children = children; }
    addEventListener(name, cb) { this.listeners[name] = cb; }
    setAttribute() {}
  }
  const mocks = { window: {}, navigator: { onLine: true }, Node: NodeStub, document: { createElement: () => new NodeStub(), createTextNode: () => new NodeStub() } };
  const requests = [], edits = [];
  const section = (sec) => ({ id: 'section', sec, op: 'mute', tracks: ['ch'] });
  const responses = new Map([
    ['make it feel like velvet', [{ id: 'space', amt: 1 }]],
    ['more syncopation in the intro', [section('drop'), section('intro')]],
    ['smooth out the percussion in the drop', [section('intro'), section('drop')]],
  ]);
  mocks.fetch = async (url, opts) => {
    const { text } = JSON.parse(opts.body);
    requests.push([url, text]);
    return { ok: true, json: async () => ({ edits: responses.get(text) || [] }) };
  };
  const saved = Object.keys(mocks).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]);
  let state = { ...songFor('rnb'), key: 0, scale: 'major' }, depth = 0;
  const writes = [];
  try {
    for (const [k, value] of Object.entries(mocks)) Object.defineProperty(globalThis, k, { configurable: true, value });
    const form = describeBar({
      style: () => 'rnb', state: () => state, depth: () => depth, pushUndo: () => depth++,
      commit: (next) => { state = next; edits.push(next); }, track: () => {},
      song: (...args) => writes.push(args), switchGenre: (...args) => writes.push(args),
    });
    const submit = async (text) => {
      form.children[0].children[0].value = text;
      form.listeners.submit({ preventDefault() {} });
      await new Promise((resolve) => setImmediate(resolve));
    };
    const assertRequests = (...queries) => {
      assert.deepEqual(requests.splice(0), queries.map((q) => ['/api/describe', q]));
      assert.ok(queries.every((q) => q.length <= DESCRIBE_TEXT_LIMIT));
    };
    for (const text of ['more', 'less', 'again', 'too much', 'other way', 'undo', 'undo the reverb']) {
      await submit(text);
      assertRequests();
    }
    const compound = 'Make it feel like velvet, more syncopation in the intro, smooth out the percussion in the drop';
    await submit(compound);
    assertRequests('make it feel like velvet', 'more syncopation in the intro', 'smooth out the percussion in the drop');
    assert.equal(edits.length, 1);
    assert.deepEqual(state, applyEdits({ ...songFor('rnb'), key: 0, scale: 'major' }, [
      { id: 'space', amt: 1 }, section('intro'), section('drop'),
    ], { style: 'rnb' }).state);

    const withinLimit = 'in bars 9-16, smooth out the percussion, round out the bass, make the transitions more fluid, introduce some syncopation, soften the rhythm';
    await submit(withinLimit);
    assertRequests(withinLimit);
    await submit(withinLimit + ', make the percussion feel closer to the listener, use alternating accents');
    assertRequests(withinLimit, 'in bars 9-16, make the percussion feel closer to the listener, use alternating accents');
    await submit('in bars 9-16, ' + 'distant '.repeat(19) + ', add a glassy shimmer');
    assertRequests('in bars 9-16 add a glassy shimmer');

    for (const [prompt, key, scale] of [
      ['A please at 120 BPM', 9, 'major'],
      ['lock the song in D minor chords', 2, 'minor'],
      ['in the key of a minor key', 9, 'minor'],
      ['keep this track in G major', 7, 'major'],
      ['transpose the song to A', 9, 'major'],
    ]) {
      const before = edits.length;
      await submit(prompt);
      assertRequests();
      assert.equal(writes.length, 0, prompt);
      assert.equal(edits.length, before + 1, prompt);
      assert.equal(state.key, key, prompt);
      assert.equal(state.scale, scale, prompt);
      if (prompt.includes('120 BPM')) assert.equal(state.bpm, 120, prompt);
    }
  } finally {
    for (const [k, spec] of saved) if (spec) Object.defineProperty(globalThis, k, spec); else delete globalThis[k];
  }
}
await describeForm().catch((e) => { fails++; console.error('FAIL Describe form\n ', e.stack); });

// 4. Audibility: drive the real Engine + Sequencer against a recording fake AudioContext and require the scheduled audio to change.
class FakeBuffer { constructor({ length, numberOfChannels = 1, sampleRate = 48000 }) { this.length = length; this.numberOfChannels = numberOfChannels; this.sampleRate = sampleRate; this.duration = length / sampleRate; this.ch = Array.from({ length: numberOfChannels }, () => new Float32Array(length)); } getChannelData(i) { return this.ch[i]; } copyToChannel(d, i) { this.ch[i].set(d); } }
globalThis.AudioBuffer = FakeBuffer;
function fakeCtx() {
  const log = [];
  let ids = 0;
  const fmt = (v) => typeof v === 'number' ? v.toFixed(4) : v?.__id ? '#' + v.__id : typeof v === 'string' ? v : v instanceof Float32Array ? 'curve' + v.length + ':' + Array.from(v.filter((_, i) => i % 97 === 0), (x) => x.toFixed(3)).join(',') : typeof v;
  const node = (kind) => {
    const id = kind + ++ids, store = { __id: id };
    const p = new Proxy(function () {}, {
      get(_, k) {
        if (k in store) return store[k];
        if (typeof k === 'symbol') return k === Symbol.toPrimitive ? () => 0 : undefined;
        if (k === 'value' || k === 'defaultValue') return 0;
        if (k === 'then') return undefined;
        if (k === 'connect') return (dst) => { log.push(`${id}>${fmt(dst)}`); return dst; };
        if (k === 'disconnect') return () => {};
        const child = node(id + '.' + k); store[k] = child; return child;
      },
      set(_, k, v) { store[k] = v; log.push(`${id}.${String(k)}=${fmt(v)}`); return true; },
      apply(_, __, args) { log.push(`${id}(${args.map(fmt).join(',')})`); return node(id + '()'); },
    });
    return p;
  };
  const ctx = new Proxy({ currentTime: 0, sampleRate: 48000, state: 'running', destination: node('dest'),
    createBuffer: (n, length, sampleRate) => new FakeBuffer({ length, numberOfChannels: n, sampleRate }) }, {
    get(o, k) { if (k in o) return o[k]; if (typeof k === 'string' && k.startsWith('create')) return (...a) => { const n = node(k.slice(6)); log.push(`new ${n.__id}(${a.map(fmt).join(',')})`); return n; }; return undefined; },
  });
  return { ctx, log };
}
const { Engine, Sequencer, parseChain } = await import('../js/engine.js');
// The whole song, so a change that only reaches the peak (e.g. a techno pedal shift) still counts as audible.
function fingerprint(state, bars = Math.max(32, state.chainOn ? parseChain(state.chain).length : 0)) {
  const rnd = Math.random; let x = 12345; Math.random = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  try {
    const { ctx, log } = fakeCtx();
    const engine = new Engine(ctx, JSON.parse(JSON.stringify(state)), { realtime: false });
    const seq = new Sequencer(engine, engine.state || state);
    const chain = state.chainOn ? parseChain(state.chain) : [];
    for (let abs = 0, tt = 0.05; abs < bars * 16; abs++) { seq.tick(abs, tt); tt += engine.stepDur; }
    return { hash: createHash('sha1').update(log.join('\n')).digest('hex'), n: log.length, chain: chain.length };
  } finally { Math.random = rnd; }
}
const AUDIBLE = ['darker', 'brighter', 'slower', 'faster', 'more swing', 'less busy', 'busier', 'bigger drop', 'add strings', 'make it sad', 'make it happy', 'like a 3am warehouse', 'darker and slower', 'more Glasper', 'way more reverb', 'grittier', 'no hats', 'in D minor', 'up a key', 'dorian', 'more variation', 'richer chords', 'louder hats', 'heavier bass', 'more reverb', 'drier', 'cleaner', 'less swing', 'add claps'];
for (const style of ['hypnotic', 'deephouse', 'neosoul', 'boombap']) {
  const base = songFor(style);
  const before = fingerprint(base);
  t(`${style}: fingerprint is deterministic`, () => assert.equal(fingerprint(base).hash, before.hash));
  for (const text of AUDIBLE) t(`${style}: "${text}" is audible`, () => {
    const r = describe(text, base, { style, seed: 3, regenerate: (g) => songFor(g) });
    if (!r.did.length) return; // nothing to do in this style (e.g. already minor); receipt says so
    const after = fingerprint(r.state);
    assert.notEqual(after.hash, before.hash, `did "${r.did.join(', ')}" but render unchanged`);
  });
}

// Scoped edits: a per-bar note log (every Engine call the Sequencer makes, bar by bar) must change only in the
// bars the edit names, and the receipt's bars must be exactly those.
function noteLog(state) {
  const rnd = Math.random; let x = 12345; Math.random = () => ((x = (x * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  try {
    const { ctx } = fakeCtx();
    const engine = new Engine(ctx, JSON.parse(JSON.stringify(state)), { realtime: false });
    const seq = new Sequencer(engine, engine.state || state);
    const n = parseChain(state.chain).length, out = Array.from({ length: n }, () => []);
    let depth = 0, bar = 0, t0 = 0;
    const r = (v) => (typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : Array.isArray(v) ? `[${v.map(r)}]` : v && typeof v === 'object' ? (Object.keys(v).length <= 8 ? `{${Object.entries(v).map(([k, x]) => `${k}:${typeof x === 'object' ? '-' : r(x)}`)}}` : 'obj') : String(v));
    for (let o = Object.getPrototypeOf(engine); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
      for (const k of Object.getOwnPropertyNames(o)) {
        if (k === 'constructor' || Object.getOwnPropertyDescriptor(o, k).get || typeof engine[k] !== 'function' || Object.hasOwn(engine, k)) continue;
        const f = engine[k];
        engine[k] = function (...a) {
          if (depth === 0) out[bar]?.push(`${k}(${a.map((v) => (typeof v === 'number' && v > t0 - 1 && v < t0 + 30 ? `t${r(v - t0)}` : r(v))).join(',')})`);
          depth++; try { return f.apply(this, a); } finally { depth--; }
        };
      }
    }
    for (let abs = 0, tt = 0.05; abs < n * 16; abs++) { bar = Math.floor(abs / 16); if (abs % 16 === 0) t0 = tt; seq.tick(abs, tt); tt += engine.stepDur; }
    return out.map((l) => l.join('\n'));
  } finally { Math.random = rnd; }
}
const span = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
// The bars of each pass the timeline labels with one of names (neighbouring blocks with the same label are one pass).
const labelled = (chain, kind, names, labels = {}) => {
  const blocks = toSections(chain), shown = sectionNames(blocks, kind, labels), out = [];
  let at = 0;
  blocks.forEach((b, i) => {
    if (names.includes(shown[i])) {
      if (out.length && shown[i - 1] === shown[i] && out[out.length - 1].at(-1) === at - 1) out[out.length - 1].push(...span(at, at + b.bars - 1));
      else out.push(span(at, at + b.bars - 1));
    }
    at += b.bars;
  });
  return out;
};
for (const style of ['deephouse', 'hypnotic']) {
  const base = songFor(style), n = base.chain.length, log0 = noteLog(base), kind = songKind(style);
  const drops = labelled(base.chain, kind, ['DROP', 'HOOK']);
  const SCOPED = [
    ['no hats in bars 9-16', span(8, 15)],
    ['mute the kick in bar 17', [16]],
    ['make bar 17 hit harder', [16]],
    ['the last 8 bars, no kick', span(n - 8, n - 1)],
    ['strip the drums in the last 8 bars', span(n - 8, n - 1)],
    ['bass up an octave in the second drop', drops[1]],
    ['bass down an octave in the first drop', drops[0]],
    ['make the second drop bigger', drops[1]],
    ['make the chorus hit harder', drops.flat()],
    ['no hats in the last drop', drops[drops.length - 1]],
    ['strip the hats out of the breakdown', labelled(base.chain, kind, ['BREAK', 'BRIDGE']).flat()],
    ['more tension in the build', labelled(base.chain, kind, ['BUILD', 'PRE-CHORUS']).flat()],
    ['more tension in the last 4 bars', span(n - 4, n - 1)],
    ['sparser hats in bars 33-40', span(32, 39)],
    ['no kick and snare in the intro', labelled(base.chain, kind, ['INTRO']).flat()],
  ].filter(([, want]) => want.length); // song forms without a pre-chorus have no build
  for (const [text, want] of SCOPED) t(`${style}: "${text}" changes only its bars`, () => {
    const r = describe(text, base, { style, seed: 3 });
    assert.ok(r.did.length, `nothing done: ${r.skipped.join(', ')}`);
    assert.equal(r.state.chain, base.chain);
    const log1 = noteLog(r.state), moved = log1.map((l, i) => (l !== log0[i] ? i : -1)).filter((i) => i >= 0);
    const target = new Set(want);
    assert.ok(moved.length, `"${text}" is not audible`);
    // A bar's last beat leads into the next bar (fills, turnarounds), so a change may reach one bar before the target.
    assert.deepEqual(moved.filter((i) => !target.has(i) && !target.has(i + 1)), [], `changed outside the target: ${moved.join(',')}`);
    assert.ok(r.bars.every((q) => target.has(q)), `receipt bars ${r.bars} outside ${want}`);
    assert.ok(r.did.some((d) => / in | bars? |drop|chorus|breakdown|build|intro/.test(d)), r.did.join(', '));
  });
  t(`${style}: scoped edits survive save/load and undo`, () => {
    const r = describe('bass up an octave in the second drop', base, { style, seed: 3 });
    const back = sanitize(JSON.parse(JSON.stringify(r.state)));
    assert.ok(noteLog(back).every((l, i) => l === noteLog(r.state)[i]), 'save/load changed the edit');
    assert.ok(noteLog(sanitize(JSON.parse(JSON.stringify(base)))).every((l, i) => l === log0[i]), 'undo snapshot differs');
  });
  t(`${style}: a longer intro keeps the edit on the second drop`, () => {
    const a = describe('bass up an octave in the second drop', base, { style, seed: 3 }).state;
    const b = describe('longer intro', a, { style, seed: 3 }).state, plain = describe('longer intro', base, { style, seed: 3 }).state, d = b.chain.length - a.chain.length;
    assert.ok(d > 0); assert.equal(b.chain, plain.chain);
    const lb = noteLog(b), lp = noteLog(plain), moved = lb.map((l, i) => (l !== lp[i] ? i : -1)).filter((i) => i >= 0);
    const want = new Set(drops[1].map((q) => q + d));
    assert.ok(moved.length && moved.every((q) => want.has(q) || want.has(q + 1)), `moved ${moved} want ${[...want]}`);
  });
}
{
  // Describe's section words follow the timeline's labels, custom ones included.
  const club = songFor('hypnotic'), names = sectionNames(toSections(club.chain), 'club', {});
  const blockStarts = (want) => { let at = 0; return toSections(club.chain).flatMap((b, i) => { const a = at; at += b.bars; return names[i] === want ? [[a, a + b.bars - 1]] : []; }); };
  const dropBlocks = blockStarts('DROP');
  t('"the second drop" is the second block labelled DROP', () => {
    const r = describe('bass up an octave in the second drop', club, { style: 'hypnotic', seed: 3 });
    assert.deepEqual(r.bars, span(...dropBlocks[1]));
  });
  t('"the first drop" is the first DROP block, even when its pattern is C', () => {
    const r = describe('no hats in the first drop', club, { style: 'hypnotic', seed: 3 });
    assert.equal(club.chain[dropBlocks[0][0]], 'C');
    assert.deepEqual(r.bars, span(...dropBlocks[0]));
  });
  t('a FILL bar after a drop is not part of the drop', () => {
    const r = describe('make the drop hit harder', club, { style: 'hypnotic', seed: 3 });
    const fills = new Set(blockStarts('FILL').flatMap(([a, b]) => span(a, b)));
    assert.ok(r.did.length && !(r.bars || []).some((q) => fills.has(q)), `${r.bars}`);
  });
  t('no block labelled VERSE in a club song: the verse edit is skipped, not sent to the DROP', () => {
    const r = describe('no hats in the verse', club, { style: 'hypnotic', seed: 3 });
    assert.equal(r.did.length, 0);
    assert.ok(r.skipped.some((x) => /no verse/.test(x)), r.skipped.join(', '));
  });
  t('a custom label renames the section Describe edits', () => {
    const named = { ...clone(club), labels: { C: 'VERSE' } };
    const v = describe('no hats in the verse', named, { style: 'hypnotic', seed: 3 });
    const c = [...club.chain].map((ch, q) => (ch === 'C' ? q : -1)).filter((q) => q >= 0);
    assert.deepEqual(v.bars, c);
    const d = describe('bass up an octave in the first drop', named, { style: 'hypnotic', seed: 3 });
    assert.equal(club.chain[d.bars[0]], 'G');
  });
  t('a shorter drop trims each DROP block and leaves the FILL bars', () => {
    const r = describe('make the drop shorter', club, { style: 'hypnotic', seed: 3 });
    assert.ok(r.state.chain.length < club.chain.length, r.skipped.join(', '));
    const after = sectionNames(toSections(r.state.chain), 'club', {});
    assert.equal(after.filter((x) => x === 'DROP').length, names.filter((x) => x === 'DROP').length);
    assert.equal([...r.state.chain].filter((x) => x === 'D' || x === 'H').length, [...club.chain].filter((x) => x === 'D' || x === 'H').length);
  });
  const groove = songFor('deephouse'), hooks = labelled(groove.chain, 'groove', ['HOOK']);
  t('groove songs: "the second chorus" is the second HOOK pass', () => {
    const r = describe('no hats in the second chorus', groove, { style: 'deephouse', seed: 3 });
    assert.ok(r.did.length, r.skipped.join(', '));
    assert.ok(r.bars.every((q) => hooks[1].includes(q)), `${r.bars} vs ${hooks[1]}`);
  });
}
{
  const base = songFor('deephouse');
  t('bar range past the end of the song is skipped', () => { const r = describe('no hats in bars 200-210', base, { style: 'deephouse' }); assert.equal(r.did.length, 0); });
  t('a third drop that is not there is skipped', () => { const r = describe('bass up an octave in the fifth drop', base, { style: 'deephouse' }); assert.equal(r.did.length, 0); });
  t('bar edits need song mode', () => { const r = describe('no hats in bars 9-16', { ...base, chainOn: false }, { style: 'deephouse' }); assert.equal(r.did.length, 0); });
  t('"no hats in bars 9-16" reads back where', () => assert.ok(describe('no hats in bars 9-16', base, { style: 'deephouse' }).did.includes('no hats in bars 9–16')));
  t('"bass up an octave in the second drop" reads back where', () => assert.ok(describe('bass up an octave in the second drop', base, { style: 'deephouse' }).did.includes('bass up an octave in the second drop')));
  t('whole-song edits report no bars', () => assert.equal(describe('darker', base, { style: 'deephouse' }).bars, undefined));
  t('changedBars is empty for identical songs', () => assert.deepEqual(changedBars(base, clone(base)), []));
}

// Follow-ups act on the previous change.
{
  const base = songFor('hypnotic');
  const first = parse('darker and more reverb on the chords and mute the hats', { style: 'hypnotic' }).edits;
  const fu = (text) => parse(text, { style: 'hypnotic', last: first });
  const amtOf = (r, id, target) => r.edits.find((e) => e.id === id && (e.target || null) === (target || null))?.amt;
  t('follow "more" repeats the last nudges', () => { const r = fu('more'); assert.equal(r.follow, 'again'); assert.equal(amtOf(r, 'tone'), -1); assert.equal(amtOf(r, 'space', 'stab'), 1); });
  t('follow "way more" doubles', () => assert.equal(amtOf(fu('way more'), 'tone'), -2));
  t('follow "a bit more" halves', () => assert.equal(amtOf(fu('a bit more'), 'tone'), -0.5));
  for (const text of ['too much', "that's too much", 'back off', 'a bit less', 'tone it down']) t(`follow "${text}" eases off`, () => { const r = fu(text); assert.equal(r.follow, 'less'); assert.equal(amtOf(r, 'tone'), 0.5); assert.equal(amtOf(r, 'space', 'stab'), -0.5); });
  for (const text of ['no the other way', 'opposite', 'wrong way']) t(`follow "${text}" reverses`, () => { const r = fu(text); assert.equal(r.follow, 'invert'); assert.equal(amtOf(r, 'tone'), 2); assert.ok(has(r.edits, [{ id: 'mute', target: 'ch', value: false }])); });
  t('follow "undo the reverb but keep the rest"', () => { const r = fu('undo the reverb but keep the rest'); assert.deepEqual(r.edits.map((e) => e.id), ['space']); assert.equal(amtOf(r, 'space', 'stab'), -1); });
  t('follow "keep the reverb but undo the rest"', () => { const r = fu('keep the reverb but undo the rest'); assert.ok(!r.edits.some((e) => e.id === 'space')); assert.equal(amtOf(r, 'tone'), 1); assert.ok(has(r.edits, [{ id: 'mute', target: 'ch', value: false }])); });
  t('follow "undo the hats" unmutes only hats', () => assert.deepEqual(fu('undo the hats').edits.map(({ src, ...e }) => e), [{ id: 'mute', target: 'ch', value: false }]));
  t('follow "the other way" after "the other way" keeps going the corrected way', () => { const inv = fu('opposite'); const r = parse('more', { style: 'hypnotic', last: inv.next }); assert.equal(amtOf(r, 'tone'), 1); });
  t('follow undo reaches over the whole run', () => {
    const net = [{ id: 'tone', amt: -1.5 }, { id: 'space', target: 'stab', amt: 1.5 }];
    const r = parse('undo the reverb but keep the rest', { style: 'hypnotic', last: [{ id: 'space', target: 'stab', amt: 0.5 }], net });
    assert.deepEqual(r.edits.map(({ src, ...e }) => e), [{ id: 'space', target: 'stab', amt: -1.5 }]);
  });
  t('new instructions still parse normally with a previous change', () => assert.equal(fu('more swing').follow, undefined));
  t('"more" with nothing before it does nothing', () => assert.equal(parse('more', { style: 'hypnotic' }).edits.length, 0));
  t('"undo the reverb" with nothing before it never adds reverb', () => assert.ok(!parse('undo the reverb', { style: 'hypnotic' }).edits.some((e) => e.id === 'space')));
  t('follow "more" then "too much" lands between', () => {
    const a = applyEdits(base, first, { style: 'hypnotic' }).state;
    const b = applyEdits(a, fu('more').edits, { style: 'hypnotic' }).state;
    const c = applyEdits(b, parse('too much', { style: 'hypnotic', last: fu('more').next }).edits, { style: 'hypnotic' }).state;
    const tone = (s) => JSON.stringify(s.master?.tone ?? s.master?.cutoff ?? s.master);
    assert.notEqual(tone(a), tone(b)); assert.notEqual(tone(b), tone(c));
  });
}

// Section edits change one part of the arrangement (scenes 0 intro, 1 build, 2 verse, 4-5 breakdown, 6-7 drop).
{
  const base = songFor('deephouse');
  const run = (text) => describe(text, base, { style: 'deephouse', seed: 3, regenerate: (g) => songFor(g) });
  // What scene i plays the first time the chain reaches it.
  const on = (s, i, id) => patternAt(s.patterns[i], s.chain.indexOf('ABCDEFGH'[i])).steps[id].filter((v) => (typeof v === 'object' ? v.on : v)).length;
  const sec = (text) => parse(text, { style: 'deephouse' }).edits.filter((e) => e.id === 'section');
  const SECS = [
    ['no hats in the intro', { sec: 'intro', op: 'mute' }],
    ['in the breakdown, no hats', { sec: 'breakdown', op: 'mute' }],
    ['longer intro', { sec: 'intro', op: 'length', amt: 1 }],
    ['the breakdown is too long', { sec: 'breakdown', op: 'length', amt: -1 }],
    ['skip the intro', { sec: 'intro', op: 'skip' }],
    ['no intro', { sec: 'intro', op: 'skip' }],
    ['make the drop bigger', { sec: 'drop', op: 'energy', amt: 1 }],
    ['the drop should hit harder', { sec: 'drop', op: 'energy', amt: 1 }],
    ['quieter intro', { sec: 'intro', op: 'energy', amt: -1 }],
    ['strip the breakdown', { sec: 'breakdown', op: 'strip' }],
    ['add bass to the intro', { sec: 'intro', op: 'add' }],
    ['melody in the breakdown', { sec: 'breakdown', op: 'hook', value: 1 }],
    ['busier hats in the drop', { sec: 'drop', op: 'density', amt: 1 }],
    ['make it longer', { sec: 'drop', op: 'length', amt: 1 }],
  ];
  for (const [text, want] of SECS) t(`section "${text}"`, () => assert.ok(has(sec(text), [want]), JSON.stringify(sec(text))));
  for (const text of ['drop the kick', 'bigger drops', 'more groove', 'add a breakdown', 'build up', 'add chorus']) t(`"${text}" is not a section edit`, () => assert.equal(sec(text).length, 0));
  t('"no kick and snare in the intro" keeps the kick in the drop', () => {
    const r = run('no kick and snare in the intro');
    assert.equal(on(r.state, 0, 'kick'), 0); assert.ok(on(r.state, 6, 'kick') > 0); assert.ok(!r.state.mutes.kick);
  });
  t('"add bass to the intro" only touches the intro', () => {
    assert.equal(on(base, 0, 'acid'), 0);
    const r = run('add bass to the intro');
    assert.ok(on(r.state, 0, 'acid') > 0); assert.deepEqual(r.state.patterns.slice(1), base.patterns.slice(1));
    // The outro plays scene A too and keeps its bars.
    const intro = base.chain.match(/^A+/)[0].length;
    assert.deepEqual(r.bars, [...Array(intro).keys()]);
  });
  t('"longer intro" adds bars at the start only', () => {
    const r = run('longer intro');
    assert.ok(r.state.chain.length > base.chain.length); assert.ok(r.state.chain.startsWith(base.chain.match(/^A+/)[0] + 'A'));
    assert.equal(r.state.chain.replace(/^A+/, ''), base.chain.replace(/^A+/, ''));
  });
  t('"skip the intro" starts on the build', () => assert.equal(run('skip the intro').state.chain, base.chain.replace(/^A+/, '')));
  t('"get to the drop faster" shortens intro and build', () => { const r = run('get to the drop faster'); assert.ok(r.state.chain.length < base.chain.length); assert.ok(r.state.chain.indexOf('G') < base.chain.indexOf('G')); });
  t('"strip the breakdown" removes drums there only', () => {
    const r = run('strip the breakdown');
    for (const d of ['kick', 'clap', 'snare', 'ch', 'oh', 'ride', 'perc']) assert.equal(on(r.state, 4, d) + on(r.state, 5, d), 0);
    assert.deepEqual(r.state.patterns[6], base.patterns[6]);
  });
  t('"make the drop bigger" fills the drop', () => { const r = run('make the drop bigger'); assert.ok(hits(r.state) > hits(base)); assert.deepEqual(r.state.patterns.slice(0, 6), base.patterns.slice(0, 6)); });
  t('section edits skip without song mode', () => { const r = describe('longer intro', { ...base, chainOn: false }, { style: 'deephouse' }); assert.equal(r.did.length, 0); });
  t('validate scoped section edits', () => {
    const v = validateEdits([
      { id: 'section', sec: 'bars', bars: [9, 16], op: 'mute', tracks: ['ch'] }, { id: 'section', sec: 'bars', bars: [-8, -1], op: 'tension', amt: 9 },
      { id: 'section', sec: 'drop', nth: 2, op: 'octave', tracks: ['acid', 'kick'], amt: 1.4 }, { id: 'section', sec: 'drop', nth: -1, op: 'skip' },
      { id: 'section', sec: 'bars', bars: [16, 9], op: 'mute', tracks: ['ch'] }, { id: 'section', sec: 'bars', bars: [0, 4], op: 'strip' }, { id: 'section', sec: 'bars', bars: [-4, 4], op: 'strip' },
      { id: 'section', sec: 'bars', bars: [1, 999], op: 'strip' }, { id: 'section', sec: 'bars', op: 'strip' }, { id: 'section', sec: 'bars', bars: [1, 8], op: 'skip' },
      { id: 'section', sec: 'drop', nth: 12, op: 'strip' }, { id: 'section', sec: 'drop', nth: 'x', op: 'strip' }, { id: 'section', sec: 'drop', op: 'octave', tracks: ['kick'], amt: 1 },
      { id: 'section', sec: 'drop', op: 'octave', tracks: ['acid'], amt: 0 }, { id: 'section', sec: 'drop', op: 'evil' },
    ]);
    assert.deepEqual(v.map(({ src, ...e }) => e), [
      { id: 'section', sec: 'bars', op: 'mute', bars: [9, 16], tracks: ['ch'] }, { id: 'section', sec: 'bars', op: 'tension', bars: [-8, -1], amt: 3 },
      { id: 'section', sec: 'drop', op: 'octave', nth: 2, tracks: ['acid'], amt: 1 }, { id: 'section', sec: 'drop', op: 'skip', nth: -1 },
    ]);
  });
  t('validate section edits', () => {
    const v = validateEdits([{ id: 'section', sec: 'drop', op: 'energy', amt: 9 }, { id: 'section', sec: 'nowhere', op: 'skip' }, { id: 'section', sec: 'intro', op: 'mute', tracks: ['kick', 'evil'] }, { id: 'section', sec: 'intro', op: 'mute', tracks: [] }]);
    assert.deepEqual(v.map(({ src, ...e }) => e), [{ id: 'section', sec: 'drop', op: 'energy', amt: 3 }, { id: 'section', sec: 'intro', op: 'mute', tracks: ['kick'] }]);
  });
}

// Mix-aware: a measurement re-sizes level and muddy/harsh fixes.
{
  const base = songFor('deephouse');
  const m = (tracks, bands = { subShare: 0.3, lowShare: 0.2, mudShare: 0.165, harshShare: 0.0095 }) => ({ tracks, bands });
  const fix = (text, meas) => { const p = parse(text, { style: 'deephouse' }); return { p, ...mixAdjust(p.edits, meas, base) }; };
  const lvl = (edits, id) => edits.find((e) => e.id === 'level' && e.target === id);
  t('needsMix only for level and muddy/harsh', () => {
    for (const x of ['the bass is too loud', 'louder kick', 'turn the hats up', "it's muddy", 'too harsh']) assert.ok(needsMix(parse(x, { style: 'deephouse' }).edits), x);
    for (const x of ['darker', 'faster', 'no vocals', 'longer intro']) assert.ok(!needsMix(parse(x, { style: 'deephouse' }).edits), x);
  });
  t('a bass far over its usual level comes down to it', () => {
    const e = lvl(fix('the bass is too loud', m({ acid: TYPICAL.acid + 7 })).edits, 'acid');
    assert.ok(e.db <= -7.5 && e.db >= -8.5, String(e.db));
  });
  t('a bass already under its usual level moves a small step', () => assert.equal(lvl(fix('the bass is too loud', m({ acid: TYPICAL.acid - 5 })).edits, 'acid').db, -1.5));
  t('quiet hats come up to their usual level', () => assert.ok(lvl(fix('louder hats', m({ ch: TYPICAL.ch - 8 })).edits, 'ch').db >= 8.5));
  t('level fixes are bounded', () => { const e = lvl(fix('the kick is too loud', m({ kick: 40 })).edits, 'kick'); assert.ok(e.db >= -12); });
  t('mix-aware dB shows in the receipt and lands on the knob', () => {
    const r = fix('the bass is too loud', m({ acid: TYPICAL.acid + 7 }));
    const a = applyEdits(base, r.edits, { seed: 1, style: 'deephouse' });
    assert.match(a.did.join(), /quieter bass \(−\d/);
    assert.ok(Math.abs(20 * Math.log10(a.state.params.acid.level / base.params.acid.level) - lvl(r.edits, 'acid').db) < 0.1);
  });
  t('muddier mixes get a bigger muddy fix', () => {
    const tone = (x) => fix("it's muddy", m({}, { subShare: 0.3, lowShare: 0.2, mudShare: x, harshShare: 0.0095 })).edits.find((e) => e.id === 'tone').amt;
    assert.ok(tone(0.33) > tone(0.165) && tone(0.165) > tone(0.04));
    assert.match(fix("it's muddy", m({}, { subShare: 0.3, lowShare: 0.2, mudShare: 0.33, harshShare: 0.01 })).notes.join(), /low-mids measured heavy/);
  });
  t('unmeasured tracks keep the plain step', () => { const p = parse('louder vocals', { style: 'deephouse' }); assert.deepEqual(mixAdjust(p.edits, m({}), base).edits, p.edits); });
}

// Voice input: speech-engine spellings and filler, best alternative wins.
t('"base" means bass', () => { for (const x of ['more base', 'the base is too loud', 'baseline louder']) assert.equal(parse(x).edits[0]?.target, 'acid', x); });
t('heard() fixes misheard words and filler', () => {
  assert.equal(heard(['more reverb on the courts']), 'more reverb on the chords');
  assert.equal(heard(['Okay, make it 140 beats per minute.']), 'make it 140 bpm');
  assert.equal(heard(['um make it darker please']), 'make it darker');
});
t('heard() prefers an alternative the parser understands', () => assert.equal(heard(['mike it docker', 'make it darker']), 'make it darker'));
t('heard() keeps the top transcript when none parse', () => assert.equal(heard(['purple monkey', 'purple monkeys']), 'purple monkey'));

// AI fallback (/api/describe): only validated edits come back, misses are logged when allowed.
{
  const { handleDescribe, coerce, aiEnv } = await import('../api/_lib/describe-ai.js');
  const { memoryKv, summarize } = await import('../api/_lib/events.js');
  const reply = (content) => async () => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });
  const call = (text, content, { body, ...extra } = {}) => handleDescribe({ method: 'POST', body: { text, style: 'deephouse', ...body }, provider: 'openrouter', key: 'k', fetchImpl: reply(content), ...extra });
  const tests = [];
  tests.push(call('driving through tokyo at night', JSON.stringify({ edits: [{ id: 'tone', amt: 9 }, { id: 'evil', amt: 1 }, { id: 'lock', target: 'kick', value: true }, { id: 'space', amt: 1 }] })).then((r) => t('AI edits are validated and bounded', () => {
    assert.equal(r.status, 200); assert.deepEqual(r.json.edits.map(({ src, ...e }) => e), [{ id: 'tone', amt: 3 }, { id: 'space', amt: 1 }]);
  })));
  t('coerce reads {"tone": -1} shorthand', () => assert.deepEqual(validateEdits(coerce([{ tone: -1 }, { scale: 'dorian' }, { hook: 1 }])).map(({ src, ...e }) => e), [{ id: 'tone', amt: -1 }, { id: 'scale', value: 'dorian' }, { id: 'hook', value: 1 }]));
  tests.push(call('x', 'not json').then((r) => t('bad model output is a 502 with no edits', () => { assert.equal(r.status, 502); assert.deepEqual(r.json.edits, []); })));
  tests.push(handleDescribe({ method: 'POST', body: { text: 'hello' } }).then((r) => t('no key: 501, nothing called', () => assert.equal(r.status, 501))));
  t('aiEnv prefers OpenRouter', () => { assert.equal(aiEnv({ OPENROUTER_API_KEY: 'a', GEMINI_API_KEY: 'b' }).provider, 'openrouter'); assert.equal(aiEnv({ GEMINI_API_KEY: 'b' }).provider, 'gemini'); assert.equal(aiEnv({}).key, ''); });
  const kv = memoryKv();
  tests.push((async () => {
    await call('like a rainy sunday', JSON.stringify({ edits: [{ id: 'dust', amt: 1 }] }), { kv, body: { log: true } });
    await call('secret phrase', JSON.stringify({ edits: [] }), { kv, body: { log: false } });
    const s = await summarize(kv, { days: 7 });
    t('misses are logged only when allowed and show in the summary', () => { assert.equal(s.misses.length, 1); assert.equal(s.misses[0].text, 'like a rainy sunday'); assert.equal(s.misses[0].ai, 'dust'); });
    let last;
    for (let i = 0; i < 31; i++) last = await call('again', '{"edits":[]}', { kv, client: 'flood' });
    t('rate limited per client', () => assert.equal(last.status, 429));
  })());
  await Promise.all(tests);
}

await done;
if (fails) { console.error(`describe: ${fails} failing`); process.exit(1); }
console.log('describe: ok');
