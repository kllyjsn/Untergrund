import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertPrivatePath, attackSheet, augmentSheet, publishStaged, selectItems, unusedSeeds } from '../scripts/attack-margin-items.mjs';
import { privateSeed } from '../scripts/blind-pack.mjs';

assert.equal(privateSeed('123'), 123);
assert.equal(privateSeed(0), 0);
assert.equal(privateSeed(0xffffffff), 0xffffffff);
for (const value of [-1, 0x100000000, NaN, 'no', 1.5]) assert.throws(() => privateSeed(value), /Invalid seed/);
const generated = Array.from({ length: 8 }, () => privateSeed());
assert(generated.every((s) => Number.isInteger(s) && s >= 0 && s <= 0xffffffff));
assert(new Set(generated).size > 1);

const dir = mkdtempSync(join(tmpdir(), 'attack-path-'));
try {
  const pack = join(dir, 'pack');
  mkdirSync(pack);
  symlinkSync(pack, join(dir, 'alias'), 'dir');
  for (const path of [pack, join(pack, 'private'), join(dir, 'alias/private/nested')]) assert.throws(() => assertPrivatePath(path, [pack]), /outside listener/);
  assertPrivatePath(join(dir, 'pack-private'), [pack]);
  assertPrivatePath(dir, [pack]);
  const entries = [1, 2, 3].map((i) => ({ staged: join(dir, `staged-${i}`), target: join(dir, `target-${i}`) }));
  for (const entry of entries) { writeFileSync(entry.staged, 'new'); writeFileSync(entry.target, 'old'); }
  assert.throws(() => publishStaged(entries, (from, to) => {
    if (from === entries[1].staged) throw Object.assign(new Error('injected move failure'), { code: 'EXDEV' });
    renameSync(from, to);
  }), /rollback attempted/);
  for (const entry of entries) assert.equal(readFileSync(entry.target, 'utf8'), 'old');
  for (const entry of entries) if (!existsSync(entry.staged)) writeFileSync(entry.staged, 'new');
  publishStaged(entries);
  for (const entry of entries) assert.equal(readFileSync(entry.target, 'utf8'), 'new');
} finally { rmSync(dir, { recursive: true, force: true }); }

const key = { pairs: [{ renderSeed: 1 }, { renderSeed: 4 }] };
const seeds = unusedSeeds(key);
assert.equal(seeds.length, 8);
assert(seeds.every((s) => ![1, 2, 4, 11, 42].includes(s)));
assert.deepEqual(seeds, unusedSeeds(key));
assert.throws(() => unusedSeeds(key, 4));
const candidates = seeds.map((seed) => ({ seed, onsetFrame: 96000, natural: { hann: 8 }, minimumHann: -30, beat: 1.25 }));
const items = selectItems(candidates, 123);
assert.deepEqual(items, selectItems(candidates, 123));
assert.equal(new Set(items.map((p) => p.seed)).size, 5);
assert.equal(items.filter((p) => p.control).length, 1);
assert.deepEqual(items.filter((p) => !p.control).map((p) => p.targetDb).sort((a, b) => a - b), [-12, -6, 0, 3]);
assert(items.every((p) => p.control ? p.softened === null : ['first', 'second'].includes(p.softened)));
for (const values of [[], [{}], candidates.slice(0, 4), candidates.map((p) => ({ ...p, minimumHann: 0 }))]) assert.throws(() => selectItems(values, 123));
const sheet = attackSheet(items);
assert.equal(augmentSheet(augmentSheet('# Sheet\n', items), items), augmentSheet('# Sheet\n', items));
assert.equal((sheet.match(/Which interval has a distinct hook attack at bar 2 beat 1.25 of each interval: first, second, or no difference\?/g) || []).length, 5);
assert.match(sheet, /one short reason \(one line\)/);
assert(!/control|soften|target|seed/i.test(sheet));
console.log('attack-margin: pure tests passed');
