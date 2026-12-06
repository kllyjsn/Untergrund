import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { baseStyle, isStyle, fixedBar, forcesRiff, blockNull, acquirePackLock, halfScript, REPRODUCE_DB, baseSelection, detectStyles, hash, random, shuffle, main, seedOverrides, parseMergedPR, excerptWithFrom, checkBarWindow, selectStyles, edgeFadeFilter, baselineOverrides, planPairs, pcmDifference, assertNullMatches, selectExcerptWindow, ratingSheet } from '../scripts/blind-pack.mjs';

const songWindow = { sections: [['i', 8], ['v', 16], ['c', 8], ['v', 16], ['c', 16]], bars: 64, peakBar: 48 };
assert.deepEqual(selectExcerptWindow(songWindow), { barWindow: [24, 32], method: 'section', section: { role: 'chorus', label: 'chorus', from: 24, to: 32 } });
assert.deepEqual(selectExcerptWindow({ chain: 'AAAAAAAAGGGGGGGHCCCCCCCC', bars: 24, peakBar: 0 }).barWindow, [8, 16]);
assert.equal(selectExcerptWindow({ chain: 'GGGGGGGGCCCCCCCC', patterns: Array.from({ length: 8 }, () => ({ sec: 'chorus' })), labels: { G: 'HEAD' }, bars: 16, peakBar: 8 }).section.label, 'HEAD');
assert.deepEqual(selectExcerptWindow({ chain: 'AAAAAAAACCCCCCCC', labels: { C: 'HOOK' }, bars: 16, peakBar: 0 }).barWindow, [8, 16]);
assert.deepEqual(selectExcerptWindow({ chain: 'AAAAAAAA', bars: 8, peakBar: 0 }), { barWindow: [0, 8], method: 'peak', section: null, fallbackReason: 'no-hook-drop-section' });
assert.equal(selectExcerptWindow({ sections: [], bars: 16, peakBar: 8 }).method, 'peak');
for (const metadata of [{ bars: 7, peakBar: 0 }, { bars: 8, peakBar: 1 }, { bars: 8, peakBar: NaN }, { sections: [['c', 4]], bars: 16 }, { sections: [['c', -1]], bars: 16 }, { chain: 'Z', bars: 16 }]) assert.throws(() => selectExcerptWindow(metadata));
const sheet = ratingSheet([{ pair: '01', kind: 'null', style: 'electrohiphop' }]);
assert.match(sheet, /For every pair, write one short reason \(one line\) in the Why column/);
assert.match(sheet, /\| 01 \| \| \| \|/);
assert.doesNotMatch(sheet, /null|control|electrohiphop/);
assert.doesNotMatch(ratingSheet([]), /\| 01 \|/);

assert.deepEqual(seedOverrides(), {});
assert.deepEqual(seedOverrides('afrobeats:0,hyperpop:4294967295'), { afrobeats: 0, hyperpop: 4294967295 });
for (const value of ['unknown:1', 'dnb:', 'dnb:1.5', 'dnb:-1', 'dnb:4294967296', 'dnb:NaN', 'dnb:1:2', 'dnb:1,dnb:2']) assert.throws(() => seedOverrides(value), /Invalid genre seed/);

const input = ['minimal', 'drill', 'hardtechno', 'trap'];
assert.deepEqual(baselineOverrides(), {});
assert.deepEqual(baselineOverrides('swing:abcdef0,deephouse:1234567'), { swing: 'abcdef0', deephouse: '1234567' });
for (const value of ['swing:', 'unknown:abcdef0', 'swing:main', 'swing:abcdef0,swing:1234567', 'swing:abcdef0:extra']) assert.throws(() => baselineOverrides(value), /Invalid baseline/);
assert.deepEqual(selectStyles(['trap'], [], 2, ['swing', 'modal', 'bossa']), { selected: ['swing', 'modal'], dropped: ['bossa'] });
assert.throws(() => selectStyles([], [], 1, []), /empty/);
const planWithCoin = (coin) => planPairs(['swing', 'deephouse'], 42, { swing: 7 }, 'base', 'head', { swing: 'intro' }, true, undefined, coin);
const coins = (flip = 0) => { let n = 0; return () => (Math.floor(n++ / 2) % 2) ^ flip; };
const planned = planWithCoin(coins());
assert.deepEqual(planned, planWithCoin(coins()));
const stripSides = ({ first, second, ...rest }) => rest;
const reversed = planWithCoin(coins(1));
assert.deepEqual(planned.map(stripSides), reversed.map(stripSides));
assert(planned.every((p, i) => p.first !== reversed[i].first));
assert.equal(planned.length, 3);
const control = planned.find((p) => p.kind === 'null');
assert.equal(control.nullCommit, 'head');
assert.deepEqual(control.commits, { original: 'head', revised: 'head' });
assert(!planned.some((p) => p.kind !== 'null' && p.style === control.style));
for (let seed = 0; seed < 100; seed++) {
  const pairs = planPairs(['swing', 'deephouse'], seed, {}, 'base', 'head', {}, true, ['swing', 'modal', 'deephouse', 'phonk']);
  assert(!pairs.some((p) => p.kind !== 'null' && p.style === pairs.find((p) => p.kind === 'null').style));
}
assert.equal(planPairs(['swing', 'modal'], 42, { electrohiphop: 7 }, 'base', 'head', {}, true, ['electrohiphop']).find((p) => p.kind === 'null').renderSeed, 7);
assert.throws(() => planPairs(['swing'], 42, {}, 'base', 'head', {}, true, []), /outside/);
assert.throws(() => planPairs(['swing'], 42, {}, 'base', 'head', {}, true, ['swing']), /outside/);
assert.throws(() => planPairs(['swing'], 42, {}, 'base', 'head', {}, true, ['unknown']), /Unknown null genre/);
assert.equal(planned.find((p) => p.style === 'swing' && p.kind !== 'null').baselineCommit, 'intro');
assert.equal(planned.find((p) => p.style === 'deephouse' && p.kind !== 'null').baselineCommit, 'base');
assert.throws(() => planPairs(['swing'], 42, {}, 'base', 'head'), /at least two comparison pairs/);
assert.throws(() => planPairs([], 42, {}, 'base', 'head'), /empty/);
assert.equal(pcmDifference([1, 2], [1, 2]).different, false);
assert.equal(pcmDifference([1, 2], [2, 4]).different, false);
assert.equal(pcmDifference([1, 2], [1.0001, 2]).different, false);
assert.equal(pcmDifference([1, 2], [2, 1]).different, true);
assert.equal(assertNullMatches(pcmDifference([1, 2], [1, 2]), 'trap').different, false);
assert.throws(() => assertNullMatches(pcmDifference([1, 2], [2, 1]), 'trap'), /Null control renders differ/);
assert.equal(pcmDifference([1], [1, 1]).different, true);
for (const [a, b] of [[[], [1]], [[0], [0]], [[NaN], [1]], [[1], [Infinity]]]) assert.throws(() => pcmDifference(a, b));
assert.throws(() => pcmDifference([1], [1], -1), /Invalid/);
assert.deepEqual(selectStyles(['acid', 'pop', 'minimal'], ['pop', 'hypnotic'], 6), { selected: [...input, 'pop', 'hypnotic'], dropped: ['acid'] });
assert.deepEqual(selectStyles([]), { selected: input, dropped: [] });
assert.deepEqual(selectStyles(['acid'], [], 4), { selected: input, dropped: ['acid'] });
for (const max of [0, 3, 4.5, NaN]) assert.throws(() => selectStyles([], [], max), /max-pairs/);
assert.throws(() => selectStyles(['unknown']), /Unknown genre/);
assert.equal(edgeFadeFilter(), 'afade=t=in:d=0.01,areverse,asetpts=N/SR/TB,afade=t=in:d=0.01,areverse,asetpts=N/SR/TB');
for (const duration of [0, -1, NaN, Infinity]) assert.throws(() => edgeFadeFilter(duration), /Fade duration/);
const fadeDir = mkdtempSync(join(tmpdir(), 'blind-pack-fade-'));
try {
  for (const frames of [4200, 4800]) {
    const wav = join(fadeDir, 'constant.wav');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc=0.5:s=48000:d=${frames / 48000}`, '-ac', '2', '-c:a', 'pcm_s16le', wav]);
    const decode = (filter) => execFileSync('ffmpeg', ['-v', 'error', '-i', wav, ...(filter ? ['-af', filter] : []), '-f', 'f32le', 'pipe:1']);
    const raw = decode(), faded = decode(edgeFadeFilter());
    assert.equal(faded.length, raw.length, 'fades preserve sample count');
    for (let n = 0; n < frames; n++) {
      const expected = Math.min(1, n / 480, (frames - 1 - n) / 480);
      for (let ch = 0; ch < 2; ch++) {
        const at = (n * 2 + ch) * 4;
        const gain = faded.readFloatLE(at) / raw.readFloatLE(at);
        assert.ok(Math.abs(gain - expected) < 0.004, `fade gain at frame ${n}/${frames}: ${gain} vs ${expected}`);
      }
    }
  }
} finally { rmSync(fadeDir, { recursive: true, force: true }); }
assert.deepEqual(checkBarWindow([63, 71]), [63, 71]);
assert.deepEqual(checkBarWindow([63, 71], [63, 71]), [63, 71]);
assert.throws(() => checkBarWindow([32, 40], [63, 71]), /window mismatch/);
assert.throws(() => checkBarWindow([]), /window mismatch/);
assert.throws(() => checkBarWindow([0, 7]), /window mismatch/);
const legacyExcerpt = "export async function excerpt(style, seed, { kind = 'peak', bars = 8 } = {}) { const [a, b, tail] = kind === 'ending' ? ending : peak; }";
const explicitExcerpt = excerptWithFrom(legacyExcerpt);
assert(explicitExcerpt.includes('from = null'));
assert(explicitExcerpt.includes('from + bars'));
assert.equal(excerptWithFrom(explicitExcerpt), explicitExcerpt);
assert.throws(() => excerptWithFrom(''), /Cannot add explicit/);
assert.deepEqual(parseMergedPR('Merge pull request #241 from owner/minimal\n\nNotch Minimal chord harmonics\n'), { number: 241, title: 'Notch Minimal chord harmonics' });
assert.deepEqual(parseMergedPR("Notch Minimal's chord harmonics (#241)\n\nSquash commit details"), { number: 241, title: "Notch Minimal's chord harmonics" });
assert.equal(parseMergedPR(''), null);
assert.equal(parseMergedPR('Mention #241 without a merge suffix'), null);
assert.equal(parseMergedPR('Maintenance\n\nMerge pull request #241'), null);
const previous = { commit: 'recorded-head', generatedAt: '2026-11-19T05:44:25.978Z' };
assert.deepEqual(baseSelection({}, previous), { ref: 'recorded-head', sinceTime: null });
assert.deepEqual(baseSelection({ base: 'explicit' }, previous), { ref: 'explicit', sinceTime: null });
assert.deepEqual(baseSelection({ since: '2026-11-18T00:00:00Z' }, previous), { ref: null, sinceTime: '2026-11-18T00:00:00Z' });
assert.deepEqual(baseSelection({}, null, Date.parse('2026-11-19T00:00:00Z')), { ref: null, sinceTime: '2026-11-18T00:00:00.000Z' });
assert.throws(() => baseSelection({}, {}), /lacks its head commit/);
assert.deepEqual(shuffle(input, random(42)), shuffle(input, random(42)));
assert.deepEqual(input, ['minimal', 'drill', 'hardtechno', 'trap']);
assert.deepEqual(shuffle([], random(42)), []);
assert.notEqual(hash('42:drill'), hash('42:trap'));
assert.deepEqual(detectStyles('Fix Hard Techno transients /devin/minimal-balance'), ['hardtechno', 'minimal']);
assert.deepEqual(detectStyles('Balance', "+ if (style === 'drill') gain = 1;\n- if ('trap' === style) gain = 2;"), ['trap', 'drill']);
assert.deepEqual(detectStyles('Housekeeping', " context style === 'drill'\n+const unrelated = 1;"), []);
assert.deepEqual(detectStyles(''), []);
for (const path of ['test/jukebox.mjs', 'docs/example.js', 'research/example.js', 'notes.md']) {
  assert.deepEqual(detectStyles('Maintenance', `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n+const fixture = { style: 'amapiano' };`), []);
}
assert.deepEqual(detectStyles('Maintenance', "diff --git a/test/x.js b/test/x.js\n--- a/test/x.js\n+++ b/test/x.js\n+const fixture = { style: 'acid' };\ndiff --git a/js/x.js b/js/x.js\n--- a/js/x.js\n+++ b/js/x.js\n+if (style === 'drill') play();"), ['drill']);
assert.deepEqual(detectStyles('Maintenance', "+const mode = 'acid';\n+const style = config.style;"), []);
assert.equal(baseStyle('ukg~dk~f32'), 'ukg');
assert(isStyle('ukg~dk~f32') && isStyle('deephouse') && !isStyle('nope~dk') && !isStyle('ukg~') && !isStyle(''));
assert.equal(fixedBar('ukg~dk~f32'), 32);
assert.equal(fixedBar('ukg~dk'), null);
assert(forcesRiff('ukg~dk~f32') && forcesRiff('ukg~dk') && !forcesRiff('ukg~dkx') && !forcesRiff('ukg'));
assert.deepEqual(seedOverrides('ukg~dk~f32:9359'), { 'ukg~dk~f32': 9359 });
assert.equal(planPairs(['ukg~dk~f32', 'deephouse'], 1, {}, 'b', 'h', {}, false, undefined, undefined, 48)[0].bars, 48);
assert.equal(planPairs(['ukg~dk~f32', 'deephouse'], 1, {}, 'b', 'h').find((p) => p.style === 'ukg~dk~f32').genre, 'UK GARAGE');
assert.deepEqual(checkBarWindow([32, 80], [32, 80], 48), [32, 80]);
assert.throws(() => checkBarWindow([32, 80]), /window mismatch/);
const forced = halfScript({ style: 'ukg~dk~f32', renderSeed: 9359, barWindow: [32, 80] }, 48);
assert(forced.includes("pt.at || []") && forced.includes("h.v = 'deepkeys'") && forced.includes('"from":32'), 'a forced riff reaches section-variant hooks');
assert(halfScript({ style: 'ukg', renderSeed: 1 }, 8).includes('if (!false) return { ...(await q.excerpt("ukg", 1,'), 'plain styles render the excerpt');
const tone = Float32Array.from({ length: 4 * 48000 * 2 }, (_, i) => Math.sin(i / 7));
assert.equal(blockNull(tone, tone.slice()).worstDb, -Infinity);
const bumped = tone.slice(); bumped[3 * 48000 * 2] += 0.5;
const bump = blockNull(tone, bumped);
assert(bump.worstDb > REPRODUCE_DB && bump.atSeconds === 2, 'one changed sample fails its 2 s block');
const faint = tone.map((x) => x * (1 + 1e-4));
assert(blockNull(tone, faint).worstDb < REPRODUCE_DB, 'float-level drift passes');
assert(blockNull(tone, tone.subarray(0, 100)).lengthMismatch);
const lockFile = join(mkdtempSync(join(tmpdir(), 'blind-pack-lock-')), 'lock');
const release = acquirePackLock(lockFile);
assert.throws(() => acquirePackLock(lockFile), /Another blind pack/);
release();
acquirePackLock(lockFile)();
execFileSync('sh', ['-c', `echo 999999999 > ${lockFile}`]);
assert.throws(() => acquirePackLock(lockFile), /Stale blind pack lock from pid 999999999/);
assert.throws(() => acquirePackLock(lockFile), /Stale/, 'a stale lock stays failed closed');
rmSync(lockFile);
// Three runs at once: exactly one takes a free lock, and none takes a stale one.
const race = (file) => {
  const child = `import('${new URL('../scripts/blind-pack.mjs', import.meta.url).href}').then(async (m) => { let r; try { const release = m.acquirePackLock(${JSON.stringify(file)}); await new Promise((d) => setTimeout(d, 1500)); release(); r = 'got'; } catch (e) { r = /Stale/.test(e.message) ? 'stale' : 'busy'; } console.log(r); })`;
  return Promise.all([0, 1, 2].map(() => new Promise((done) => { let out = ''; const c = spawn(process.execPath, ['--input-type=module', '-e', child]); c.stdout.on('data', (d) => { out += d; }); c.on('close', () => done(out.trim())); })));
};
assert.deepEqual((await race(lockFile)).sort(), ['busy', 'busy', 'got']);
writeFileSync(lockFile, '999999999');
assert.deepEqual(await race(lockFile), ['stale', 'stale', 'stale']);
await assert.rejects(main(['--seed', 'NaN']), /Seed must/);
await assert.rejects(main(['--bars', '0']), /Invalid bars/);
await assert.rejects(main(['--unknown', 'x']), /Invalid option/);
console.log('blind-pack: pure tests passed');
