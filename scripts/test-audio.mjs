// node scripts/test-audio.mjs [--shard k/n]: `npm run test:audio` split across CI jobs. test/audio-quality.mjs takes the
// shard itself (its Chrome blocks go round-robin); every other test:audio command runs whole on one shard, round-robin.
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';

const SPLIT = new Set(['node test/audio-quality.mjs']);
export const plan = (commands, k, n) => {
  let i = 0;
  return commands.flatMap((c) => (SPLIT.has(c) ? [`${c} --shard ${k}/${n}`] : i++ % n === k - 1 ? [c] : []));
};

if (import.meta.url === `file://${process.argv[1]}`) {
  const at = process.argv.indexOf('--shard'), [k, n] = (at > 0 ? process.argv[at + 1] : '1/1').split('/').map(Number);
  if (!(n >= 1 && k >= 1 && k <= n)) throw new Error('--shard k/n with 1 <= k <= n');
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const c of plan(scripts['test:audio'].split(' && '), k, n)) {
    console.log(`> ${c}`);
    execSync(c, { stdio: 'inherit' });
  }
}
