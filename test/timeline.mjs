import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { STYLES, songChain, sanitize, defaultState, applySongPlan, freshSong } from '../js/state.js';
import { gridSteps, editGridStep, patternAt } from '../js/scope.js';
import { encodeSong, decodeSong } from '../js/share-code.js';
import {
  toSections, toChain, toChainEntries, totalBars, starts, locate, sectionNames, cleanLabels, move, resize, duplicate, remove,
  setPattern, append, dropIndex, loopSkip, MAX_BARS,
} from '../js/timeline.js';
import { cleanChainEntries, identifyChainEntries, editChainEntries, setChain } from '../js/chain.js';
import { SCALES } from '../js/params.js';

{
  const state = freshSong('neosoul', 960733779), sections = () => toSections(state.chain);
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../js/timeline-ui.js', import.meta.url), 'utf8');
  const declarations = ['selectPattern', 'selectedGridPosition', 'gridPosition', 'beforeTimelineEdit', 'afterTimelineEdit', 'stepTarget', 'applyStep']
    .map(name => main.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))[0]);
  declarations.push(ui.match(/function tap\(i\) \{[\s\S]*?\n  }/)[0]);
  declarations.push(ui.match(/function commit\(next, kind\) \{[\s\S]*?\n  }/)[0]);
  const o = { state: () => state, playing: () => false, current: () => state.current, track() {} };
  let displayed;
  const ctx = { state, o, sections, starts, toChain, toChainEntries, setChain, cache: null,
    sel: 0, playing: false, render() {}, build() {}, persist() {},
    gridSteps, editGridStep, pushUndo() {}, renderRow() {}, renderPatterns() {}, reviseRoomHits() {},
    renderAllRows() { displayed = gridSteps(ctx.pat(), 'snare', true, ctx.gridPosition())[14]; },
    document: { querySelector: () => null }, selectedGridSection: null, pat: () => state.patterns[state.current] };
  runInNewContext(declarations.join('\n'), ctx);
  o.select = ctx.selectPattern;
  o.before = ctx.beforeTimelineEdit;
  o.after = ctx.afterTimelineEdit;
  const pickup = sections().findIndex(s => s.p === 3), later = sections().findIndex((s, i) => i > pickup && s.p === 3);
  ctx.tap(pickup);
  const p = ctx.pat(), step = 14;
  assert.equal(ctx.gridPosition(), starts(sections())[pickup]);
  const original = gridSteps(p, 'snare', true, ctx.gridPosition())[step];
  ctx.tap(later);
  assert.equal(ctx.gridPosition(), starts(sections())[later], 'the stopped grid follows the selected block even if its letter is unchanged');
  assert.notEqual(gridSteps(p, 'snare', true, ctx.gridPosition())[step], original);
  ctx.commit(resize(sections(), later, sections()[later].bars + 1), 'length');
  assert.equal(ctx.gridPosition(), starts(sections())[later], 'the selected block stays active after resize');
  assert.equal(displayed, 2, 'the grid refreshes using the resized selection');
  ctx.applyStep('snare', step, ctx.stepTarget('snare', step, {}));
  assert.equal(gridSteps(p, 'snare', true, ctx.gridPosition())[step], 0);
  assert.equal(patternAt(p, starts(sections())[pickup]).steps.snare[step], original);
  ctx.selectPattern(3);
  assert.equal(ctx.gridPosition(), null);
}

{
  const main = readFileSync(new URL('../js/main.js', import.meta.url), 'utf8');
  const timeline = readFileSync(new URL('../js/timeline-ui.js', import.meta.url), 'utf8');
  const declarations = ['selectPattern', 'selectedGridPosition', 'gridPosition', 'beforeTimelineEdit', 'afterTimelineEdit',
    'applyStep', 'renderAllRows', 'buildRoll', 'renderRoll']
    .map(name => main.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n}`))[0]);
  for (const name of ['tap', 'follow', 'edit', 'commit']) declarations.push(timeline.match(new RegExp(`function ${name}\\([\\s\\S]*?\\n  }`))[0]);
  declarations.push(main.match(/const chainInput = h\('input', \{ class: 'chain',[\s\S]*?\n    } \}\);/)[0], 'this.chainInput = chainInput;');
  const h = (_tag, props, ...kids) => {
    const classes = new Set();
    return { props, children: kids.flat(), append(...items) { this.children.push(...items); },
      classList: { toggle: (name, on) => on ? classes.add(name) : classes.delete(name), contains: name => classes.has(name) } };
  };
  const results = {};
  for (const action of ['chain input', 'delete pickup']) {
    const state = freshSong('neosoul', 960733779);
    state.chainEntries = [...state.chain].map((letter, id) => ({ p: letter.charCodeAt(0) - 65, id }));
    const sections = () => toSections(state.chain, state.chainEntries);
    const o = { state: () => state, playing: () => false, current: () => state.current, track() {} };
    const ctx = { state, o, sections, starts, toChain, toChainEntries, setChain, remove, cache: null,
      sel: 0, loopAt: null, playing: false, selectedGridSection: null, pat: () => state.patterns[state.current],
      ui: {}, h, SCALES, STEPS: 16, TRACK_IDS: ['acid'], noteName: String, timeline: { refresh() {} },
      gridSteps, editGridStep, document: { querySelector: () => null },
      render() {}, renderRow() {}, renderPatterns() {}, persist() {}, pushUndo() {}, touched() {}, reviseRoomHits() {}, auditionNote() {},
      build() { ctx.buildRoll(); ctx.renderRoll(); } };
    runInNewContext(declarations.join('\n'), ctx);
    Object.assign(o, { select: ctx.selectPattern, before: ctx.beforeTimelineEdit, after: ctx.afterTimelineEdit });
    const pickup = sections().findIndex(s => s.p === 3);
    const later = sections().findIndex((s, i) => i > pickup && s.p === 3);
    const shownPitch = () => ctx.ui.roll.notes.find((_, row) => ctx.ui.rollCols[8].children[row].classList.contains('on'));
    if (action === 'chain input') {
      ctx.tap(later);
      assert.equal(shownPitch(), 10);
      const value = state.chain + 'A';
      ctx.chainInput.props.oninput({ target: { value, selectionStart: value.length } });
      assert.equal(ctx.gridPosition(), null);
    } else {
      ctx.tap(pickup);
      assert.equal(shownPitch(), 7);
      ctx.edit('delete', pickup);
      assert.equal(ctx.pat().at?.some(t => t.grid) || false, false);
    }
    const pitch = shownPitch();
    ctx.ui.rollCols[8].children[ctx.ui.roll.notes.indexOf(pitch)].props.onpointerdown({ preventDefault() {} });
    const note = gridSteps(ctx.pat(), 'acid', true, ctx.gridPosition())[8];
    results[action] = { pitch, onAfterClick: note.on };
  }
  assert.deepEqual(results, {
    'chain input': { pitch: 7, onAfterClick: false },
    'delete pickup': { pitch: 10, onAfterClick: false },
  }, 'chain edits refresh the piano roll so the lit pitch toggles off');
}

{
  const entries = [{ p: 6, sec: 0, id: 0 }, { p: 6, sec: 0, id: 1 }, { p: 6, sec: 1, id: 2 }, { p: 6, sec: 1, id: 3 }];
  const sections = toSections('GGGG', entries);
  assert.deepEqual(sections, [{ p: 6, bars: 2, sec: 0, ids: [0, 1] }, { p: 6, bars: 2, sec: 1, ids: [2, 3] }], 'same-slot sections stay distinct');
  assert.deepEqual(toChainEntries(sections), entries);
  const resized = resize(sections, 0, 3);
  assert.deepEqual(toChainEntries(resized).map(e => e.sec), [0, 0, 0, 1, 1]);
  const moved = move(sections, 0, 1);
  assert.deepEqual(toChainEntries(moved).map(e => e.sec), [1, 1, 0, 0]);
  assert.deepEqual(toChainEntries(setPattern(sections, 0, 2)).map(e => e.sec), [0, 0, 1, 1]);
  assert.deepEqual(toChainEntries(duplicate(sections, 0)).map(e => e.sec), [0, 0, 0, 0, 1, 1]);
  const duplicated = toChainEntries(duplicate(sections, 0));
  assert.equal(new Set(duplicated.map(e => e.id)).size, duplicated.length, 'duplicated bars receive distinct identities');
  assert.deepEqual(toChainEntries(append(sections, 3, 2)).slice(-2).map(e => e.id), [4, 5], 'appended bars receive fresh identities');
  const st = { chain: 'GGGG', chainEntries: entries, patterns: [] };
  setChain(st, toChain(moved), toChainEntries(moved));
  assert.deepEqual(st.chainEntries.map(e => e.sec), [1, 1, 0, 0], 'an identical-letter chain can still move section identities');
  assert.deepEqual(editChainEntries('GGGG', 'GGGGG', entries, 2).map(e => e.sec), [0, 0, 0, 1, 1], 'text edits use the caret within identical runs');
  assert.deepEqual(editChainEntries('GGGG', 'GGGGG', entries, 2).map(e => e.id), [0, 1, 4, 2, 3], 'text insertion preserves existing ids and allocates a new id');
  assert.deepEqual(editChainEntries('GG', 'GGGG', entries.slice(0, 2), 0).map(e => e.id), [2, 3, 0, 1], 'prepending bars retains the original bar identities after the insertion');
  assert.deepEqual(editChainEntries('GGGG', 'GGG', entries, 1).map(e => e.sec), [0, 1, 1]);
  assert.deepEqual(cleanChainEntries('', []), []);
  assert.deepEqual(identifyChainEntries('', []), []);
  assert.equal(identifyChainEntries('G', null), null);
  assert.deepEqual(editChainEntries('GGGG', '', entries), []);
  assert.deepEqual(toChainEntries([]), []);
  assert.equal(cleanChainEntries('G', null), null);
  assert.equal(cleanChainEntries('G', []), null);
  assert.equal(cleanChainEntries('G', [{ p: 2, sec: 0 }]), null);
  assert.equal(cleanChainEntries('Z', [{ p: 25, sec: 0 }]), null);
  assert.equal(editChainEntries('G', null, [{ p: 6, sec: 0 }]), null);
  assert.equal(editChainEntries('G', 'Z', [{ p: 6, sec: 0 }]), null);
  const plain = { chain: 'A', patterns: [] };
  setChain(plain, 'AA');
  assert.equal('chainEntries' in plain, false, 'editing a legacy chain does not manufacture section tags');
  setChain(st, '', []);
  assert.deepEqual(st.chainEntries, []);
  for (const sec of [-1, 128, NaN, Infinity, '1', null]) assert.deepEqual(cleanChainEntries('G', [{ p: 6, sec }]), [{ p: 6 }]);
  for (const id of [-1, 0.5, NaN, Infinity, '1', null]) assert.deepEqual(cleanChainEntries('G', [{ p: 6, sec: 0, id }]), [{ p: 6, sec: 0 }]);
  assert.deepEqual(identifyChainEntries('GG', [{ p: 6, sec: 0, id: 8 }, { p: 6, sec: 0, id: 8 }]), [{ p: 6, sec: 0, id: 8 }, { p: 6, sec: 0, id: 0 }], 'duplicate imported ids are repaired without aliasing bars');
  assert.deepEqual(identifyChainEntries('GG', [{ p: 6 }, { p: 6 }]), [{ p: 6 }, { p: 6 }], 'untagged metadata keeps legacy behavior');
  assert.equal('chainEntries' in sanitize(defaultState()), false, 'untagged legacy/generated projects stay untagged');
  const project = defaultState();
  Object.assign(project, { chain: 'GGGG', chainEntries: entries });
  assert.deepEqual(sanitize(project).chainEntries, entries);
  assert.equal('chainEntries' in sanitize({ ...project, chain: 'A' }), false, 'stale entry metadata is not applied to a different chain');
  const shared = await decodeSong(await encodeSong({ title: 'Sections', artist: 'A', style: 'hypnotic', state: project }));
  assert.deepEqual(shared.state.chainEntries, entries, 'share links retain section identity');
  applySongPlan(project, 'hypnotic', 42);
  assert.equal('chainEntries' in project, false, 'a newly generated arrangement does not inherit old section tags');
}

{
  const entries = [{ p: 2, sec: 0 }, { p: 2, sec: 0 }, { p: 2, sec: 1 }, { p: 2, sec: 1 }];
  const state = { ...defaultState(), chain: 'CCCC', chainEntries: entries };
  state.patterns[2].at = [{ b: [1, 1], hm: 2 }, { b: [2, 3], hm: 0 }];
  const sections = toSections(state.chain, entries), longer = resize(sections, 0, 3);
  setChain(state, toChain(longer), toChainEntries(longer));
  assert.deepEqual(state.patterns[2].at, [{ b: [1, 1], hm: 2 }, { b: [3, 4], hm: 0 }], 'resizing the first same-letter verse moves the second verse takes');
  const shorter = resize(toSections(state.chain, state.chainEntries), 0, 1);
  setChain(state, toChain(shorter), toChainEntries(shorter));
  assert.deepEqual(state.patterns[2].at, [{ b: [1, 2], hm: 0 }], 'deleted first-verse bars do not leak takes into the next verse');
  const swapped = move(toSections(state.chain, state.chainEntries), 0, 1);
  setChain(state, toChain(swapped), toChainEntries(swapped));
  assert.deepEqual(state.patterns[2].at, [{ b: [0, 1], hm: 0 }], 'takes follow section identity even when the chain letters are unchanged');
  setChain(state, '', []);
  assert(!state.patterns[2].at, 'removing all bars removes their takes');
  const legacy = { ...defaultState(), chain: 'AACCGG' };
  legacy.patterns[2].at = [{ b: [2, 3], hm: 0 }];
  setChain(legacy, 'AAAACCGG');
  assert.deepEqual(legacy.patterns[2].at, [{ b: [4, 5], hm: 0 }], 'untagged chains retain letter-run remapping');
  const fill = { ...defaultState(), chain: 'CCDCC', chainEntries: [{ p: 2, sec: 0 }, { p: 2, sec: 0 }, { p: 3, sec: 0 }, { p: 2, sec: 1 }, { p: 2, sec: 1 }] };
  fill.patterns[3].at = [{ b: [2, 2], hm: 0 }];
  fill.patterns[2].at = [{ b: [3, 4], hm: 2 }];
  const withLongerVerse = resize(toSections(fill.chain, fill.chainEntries), 0, 3);
  setChain(fill, toChain(withLongerVerse), toChainEntries(withLongerVerse));
  assert.deepEqual(fill.patterns[3].at, [{ b: [3, 3], hm: 0 }], 'fill-slot takes follow their run within the same tagged section');
  assert.deepEqual(fill.patterns[2].at, [{ b: [4, 5], hm: 2 }], 'the following verse remains independently anchored');
  const rearranged = move(toSections(fill.chain, fill.chainEntries), 1, 2);
  const fillId = fill.chainEntries[3].id;
  setChain(fill, toChain(rearranged), toChainEntries(rearranged));
  assert.equal(fill.chainEntries[5].id, fillId, 'dragging the fill preserves its identity when its section tag reappears');
  assert.deepEqual(fill.patterns[3].at, [{ b: [5, 5], hm: 0 }], 'fill edits survive moving past another tagged section');
  const savedFill = sanitize(JSON.parse(JSON.stringify(fill)));
  assert.deepEqual(savedFill.chainEntries, fill.chainEntries, 'stable identities survive save/load');
  assert.deepEqual(savedFill.patterns[3].at, fill.patterns[3].at);
  const multiple = { ...defaultState(), chain: 'CDCDCC', chainEntries: [0, 0, 0, 0, 1, 1].map((sec, i) => ({ p: 'CDCDCC'.charCodeAt(i) - 65, sec })) };
  multiple.patterns[3].at = [{ b: [1, 1], hm: 0 }, { b: [3, 3], hm: 2 }];
  const reversedFills = move(toSections(multiple.chain, multiple.chainEntries), 1, 4);
  setChain(multiple, toChain(reversedFills), toChainEntries(reversedFills));
  assert.deepEqual(multiple.patterns[3].at, [{ b: [2, 2], hm: 2 }, { b: [5, 5], hm: 0 }], 'two fills with the same section tag keep independent takes when their order reverses');
  const replaced = { ...defaultState(), chain: 'CC', chainEntries: [{ p: 2, sec: 0, id: 0 }, { p: 2, sec: 0, id: 1 }] };
  replaced.patterns[2].at = [{ b: [1, 1], hm: 0 }];
  setChain(replaced, 'CD');
  assert(!replaced.patterns[2].at, 'replacement bars do not inherit removed bar identities or takes');
}

// Chain ⇄ sections is lossless for every generated song form.
{
  const seen = new Set();
  for (const style of Object.keys(STYLES)) for (let k = 0; k < 40; k++) seen.add(songChain(style, (k * 2654435761) | 0));
  assert(seen.size > 5, 'several song forms');
  for (const chain of seen) {
    const s = toSections(chain);
    assert.equal(toChain(s), chain, `round trip ${chain}`);
    assert.equal(totalBars(s), chain.length);
    for (let k = 1; k < s.length; k++) assert.notEqual(s[k].p, s[k - 1].p, 'runs are merged');
  }
  assert.deepEqual(toSections('aab-c?c'), [{ p: 0, bars: 2 }, { p: 1, bars: 1 }, { p: 2, bars: 2 }], 'same cleaning as sanitize()');
  assert.deepEqual(toSections(''), []);
  assert.equal(toChain(toSections('A'.repeat(300))).length, MAX_BARS, 'capped like sanitize()');
}

// Positions and the playhead.
{
  const s = toSections('AABBCCCD');
  assert.deepEqual(starts(s), [0, 2, 4, 7]);
  assert.deepEqual(locate(s, 0), { index: 0, offset: 0 });
  assert.deepEqual(locate(s, 5), { index: 2, offset: 1 });
  assert.deepEqual(locate(s, 7), { index: 3, offset: 0 });
  assert.deepEqual(locate(s, 8 + 3), { index: 1, offset: 1 }, 'the song loops');
  assert.equal(locate([], 3).index, -1);
}

// Names follow arrangement() roles, a quiet ending is the outro, renames win per pattern.
{
  const s = toSections('AABBCCCDEEFDGGGHBBAA');
  assert.deepEqual(sectionNames(s), ['INTRO', 'BUILD', 'DROP', 'FILL', 'BREAK', 'BREAK', 'FILL', 'DROP', 'FILL', 'OUTRO', 'OUTRO']);
  assert.deepEqual(sectionNames(toSections('AABBAA')), ['INTRO', 'BUILD', 'INTRO'], 'no outro before the song opens up');
  assert.deepEqual(sectionNames(toSections('AACCCC'), 'groove'), ['INTRO', 'VERSE']);
  assert.deepEqual(sectionNames(toSections('AACCAA'), 'club', { C: 'PEAK TIME' }), ['INTRO', 'PEAK TIME', 'OUTRO']);
  assert.deepEqual(cleanLabels({ A: '  my\nintro  ', Z: 'x', B: '', C: 'a very long section name' }), { A: 'MY INTRO', C: 'A VERY LONG SECT' });
  assert.equal(cleanLabels({ B: '   ' }), null);
  assert.equal(cleanLabels('nope'), null);
}

// Edits.
{
  const s = toSections('AABBCCCD');
  assert.equal(toChain(move(s, 2, 0)), 'CCCAABBD', 'drag to front');
  assert.equal(toChain(move(s, 0, 9)), 'BBCCCDAA', 'drag past the end');
  assert.equal(toChain(resize(s, 1, 4)), 'AABBBBCCCD', 'lengthen');
  assert.equal(toChain(resize(s, 2, 0)), 'AABBCD', 'at least one bar');
  assert.equal(toChain(duplicate(s, 1)), 'AABBBBCCCD');
  assert.equal(duplicate(s, 1).length, 5, 'a duplicate is its own block until reload');
  assert.equal(toChain(remove(s, 2)), 'AABBD');
  assert.equal(remove(toSections('AAAA'), 0).length, 1, 'never empty');
  assert.equal(toChain(setPattern(s, 3, 7)), 'AABBCCCH');
  assert.equal(toChain(setPattern(s, 3, 9)), 'AABBCCCD', 'only A–H');
  assert.equal(toChain(append(s, 6)), 'AABBCCCDGGGG');
  assert.deepEqual(s, toSections('AABBCCCD'), 'edits never mutate');
  const full = toSections('A'.repeat(120) + 'BBBBBBBB');
  assert.equal(totalBars(resize(full, 1, 50)), MAX_BARS, 'lengthen stops at the cap');
  assert.equal(totalBars(duplicate(full, 1)), MAX_BARS);
  assert.equal(totalBars(append(full, 2)), MAX_BARS);
  // dropIndex: centre of the dragged block, in bars.
  assert.equal(dropIndex(s, 2, 0.5), 0);
  assert.equal(dropIndex(s, 2, 1.5), 1);
  assert.equal(dropIndex(s, 0, 3), 1);
  assert.equal(dropIndex(s, 0, 6), 3);
  assert.equal(dropIndex(s, 0, 99), 3);
}

// Section loop skips forward to the loop start whenever the next bar leaves it.
{
  const s = toSections('AABBCCCD'); // C = bars 4..6
  const loop = { first: 2, last: 2 };
  assert.equal(loopSkip(s, loop, 4), 0);
  assert.equal(loopSkip(s, loop, 6), 0);
  assert.equal(loopSkip(s, loop, 7), 5, 'D → next C');
  assert.equal(loopSkip(s, loop, 0), 4, 'from the top');
  assert.equal(loopSkip(s, loop, 8 + 7), 5, 'later passes');
  assert.equal(loopSkip(s, { first: 3, last: 3 }, 8), 7, 'a loop on the last block');
  assert.equal(loopSkip(s, { first: 1, last: 2 }, 7), 3, 'a span of sections');
  assert.equal(loopSkip(s, null, 7), 0);
  assert.equal(loopSkip(s, { first: 9, last: 9 }, 7), 0, 'stale loop is ignored');
}

// Projects and share links keep the chain and the renames; junk is dropped; old saves are untouched.
{
  const st = defaultState();
  st.chain = toChain(move(toSections(st.chain), 0, 3));
  st.chainOn = true;
  st.labels = { A: 'Warm up', G: 'peak', X: 'nope', B: 42 };
  const back = sanitize(JSON.parse(JSON.stringify(st)));
  assert.equal(back.chain, st.chain);
  assert.deepEqual(back.labels, { A: 'WARM UP', B: '42', G: 'PEAK' });
  const old = defaultState();
  assert.equal('labels' in sanitize(JSON.parse(JSON.stringify(old))), false, 'no labels field unless renamed');
  const code = await encodeSong({ title: 'T', artist: 'A', style: 'hypnotic', state: back });
  const got = await decodeSong(code);
  assert.equal(got.state.chain, st.chain, 'share link keeps the arrangement');
  assert.deepEqual(got.state.labels, back.labels, 'share link keeps section names');
}

console.log('timeline ok');
