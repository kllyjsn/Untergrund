import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { withChrome } from '../test/chrome.mjs';
import { edgeFadeFilter, encodeBlindPair, privateSeed, random, shuffle } from './blind-pack.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const exec = (name, args, options = {}) => execFileSync(name, args, { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024, ...options });
const digest = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

export function assertPrivatePath(path, folders) {
  const canonical = (p) => existsSync(p) ? realpathSync(p) : join(canonical(dirname(p)), basename(p));
  const target = canonical(resolve(path));
  for (const folder of folders) {
    const child = relative(canonical(resolve(folder)), target);
    if (!child || (child !== '..' && !child.startsWith('..' + sep) && !child.startsWith(sep))) throw new Error('Private path must be outside listener folders');
  }
}

export function unusedSeeds(key, count = 8) {
  if (!Number.isInteger(count) || count < 5) throw new Error('Need at least five seeds');
  const used = new Set([2, 11, 42, ...key.pairs.map((p) => p.renderSeed)]), seeds = [];
  for (let seed = 1; seeds.length < count; seed++) if (!used.has(seed)) seeds.push(seed);
  return seeds;
}

export function selectItems(candidates, seed) {
  if (!Array.isArray(candidates) || candidates.some((c) => !Number.isFinite(c.natural?.hann) || !Number.isFinite(c.minimumHann))) throw new Error('Invalid candidates');
  const used = new Set(), chosen = [];
  for (const targetDb of [-12, -6, 0, 3, null]) {
    const c = candidates.filter((c) => !used.has(c.seed) && c.natural.hann >= Math.max(6, (targetDb ?? 3) + 3) && (targetDb === null || c.minimumHann <= targetDb))
      .sort((a, b) => a.natural.hann - b.natural.hann || a.seed - b.seed || a.onsetFrame - b.onsetFrame)[0];
    if (!c) throw new Error(`No independent seed with an attainable target: ${targetDb}`);
    used.add(c.seed);
    chosen.push({ ...c, targetDb, control: targetDb === null });
  }
  const rng = random(seed);
  return shuffle(chosen, rng).map((c, i) => ({ ...c, item: `Attack-${String(i + 1).padStart(2, '0')}`, softened: c.control ? null : rng() < .5 ? 'first' : 'second' }));
}

export function attackSheet(items) {
  return '\n## Hook attack items\n\nListen to each item independently. For each item, answer the question below and give one short reason (one line).\n\n' + items.map((p) => `- **${p.item}:** Which interval has a distinct hook attack at bar 2 beat ${p.beat.toFixed(2)} of each interval: first, second, or no difference? Why: __________`).join('\n') + '\n';
}

export function augmentSheet(sheet, items) {
  return sheet.split('\n## Hook attack items\n')[0].trimEnd() + '\n' + attackSheet(items);
}

export function publishStaged(entries, move = renameSync) {
  const backups = [], installed = [];
  try {
    for (const { staged, target } of entries) {
      const backup = staged + '.previous';
      if (existsSync(target)) { move(target, backup); backups.push({ target, backup }); }
      move(staged, target);
      installed.push(target);
    }
  } catch (error) {
    const failures = [error];
    for (const target of installed.reverse()) {
      try { rmSync(target, { recursive: true, force: true }); } catch (e) { failures.push(e); }
    }
    for (const { target, backup } of backups.reverse()) {
      try { move(backup, target); } catch (e) { failures.push(e); }
    }
    throw new AggregateError(failures, 'Publication failed; rollback attempted; staging retained');
  }
}

// Routed taps and scheduled onset capture follow genre-stems.mjs at 48166bf8.
async function renderStems(seed) {
  const { song, plan, render } = await import('/test/audio-quality-page.js');
  const { router, stemList } = await import('/js/stems.js');
  const s = song('deephouse', seed), p = plan(s, 8), from = p.peakBar, to = Math.min(p.bars, from + 8);
  const ids = stemList(s, p.bars), hook = ids.indexOf('hook');
  if (hook < 0) throw new Error('No routed hook');
  const frames = (t) => Math.round(t * 48000);
  const barFrames = p.barTimes.slice(from, to + 1).map((t) => frames(.05 + t - p.barTimes[from]));
  const r = router(ids), scheduled = new Set();
  const onEngine = (e) => {
    r.onEngine(e);
    const playHook = e.hook;
    e.hook = function (t, ...args) { scheduled.add(frames(t)); return playHook.call(this, t, ...args); };
  };
  let buf;
  try { buf = await render(s, from, to, { channels: 2 * ids.length, tail: .5, onContext: r.onContext, onEngine }); }
  finally { r.restore(); }
  const starts = [...scheduled].sort((a, b) => a - b);
  const end = Math.min(buf.length, Math.max(barFrames.at(-1), (starts.at(-1) ?? 0) + frames(.03)));
  const ch = Array.from({ length: buf.numberOfChannels }, (_, i) => buf.getChannelData(i));
  const pcm = new Float32Array(end * 4);
  for (let i = 0, j = 0; i < end; i++, j += 4) {
    pcm[j] = ch[2 * hook][i]; pcm[j + 1] = ch[2 * hook + 1][i];
    for (let k = 0; k < ids.length; k++) if (k !== hook) { pcm[j + 2] += ch[2 * k][i]; pcm[j + 3] += ch[2 * k + 1][i]; }
  }
  return { seed, style: 'deephouse', bars: [from, to], starts, barFrames, pcm: new Uint8Array(pcm.buffer).toBase64() };
}

function ff(args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-y', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw new Error(result.error?.message || result.stderr);
  return result.stderr;
}

function measure(file, filter = '') {
  const log = ff(['-i', file, '-af', `${filter}loudnorm=I=-16:TP=-1.5:LRA=20:print_format=json`, '-f', 'null', '-']);
  const data = JSON.parse(log.slice(log.lastIndexOf('{'), log.lastIndexOf('}') + 1));
  const lufs = Number(data.input_i), truePeakDBTP = Number(data.input_tp);
  if (![lufs, truePeakDBTP].every(Number.isFinite)) throw new Error('Invalid loudness measurement');
  return { lufs, truePeakDBTP };
}

export async function main(argv = process.argv.slice(2)) {
  const options = {};
  for (let i = 0; i < argv.length; i += 2) {
    if (!['--key', '--work-dir', '--seed'].includes(argv[i]) || !argv[i + 1]) throw new Error('Expected --key FILE --work-dir DIR [--seed INTEGER]');
    options[argv[i].slice(2)] = argv[i] === '--seed' ? argv[i + 1] : resolve(argv[i + 1]);
  }
  if (!options.key || !options['work-dir']) throw new Error('Expected --key FILE --work-dir DIR');
  const work = options['work-dir'], keyText = readFileSync(options.key, 'utf8'), key = JSON.parse(keyText);
  if (key.attackMargin) throw new Error('Attack items already exist in key');
  if (existsSync(work)) throw new Error('Use a fresh work directory');
  const out = join(ROOT, 'test/out/blind-packs', key.date), mp3 = join(out, 'blind-pilot'), flac = join(out, 'blind-pilot-lossless');
  assertPrivatePath(work, [mp3, flac]);
  assertPrivatePath(options.key, [mp3, flac]);
  for (const folder of [mp3, flac]) if (!existsSync(join(folder, 'README.md'))) throw new Error('Both format packs must exist');
  mkdirSync(work, { recursive: true }); mkdirSync(join(work, 'stems'));
  writeFileSync(join(work, 'key-before.json'), keyText);
  const files = key.pairs.flatMap((p) => [join(mp3, `Pair-${p.pair}.mp3`), join(flac, `Pair-${p.pair}.flac`)]);
  const pairHashes = Object.fromEntries(files.map((f) => [f, digest(f)]));
  writeFileSync(join(work, 'pair-hashes.json'), JSON.stringify(pairHashes, null, 2));
  const calibrationCommit = exec('git', ['rev-parse', 'pr463'], { cwd: ROOT }).trim();
  writeFileSync(join(work, 'attack-calibration.py'), exec('git', ['show', `${calibrationCommit}:scripts/attack-calibration.py`], { cwd: ROOT }));
  const engine = join(work, 'engine');
  exec('git', ['worktree', 'add', '--detach', engine, key.commit], { cwd: ROOT });
  const cwd = process.cwd(), seeds = unusedSeeds(key);
  try {
    process.chdir(engine);
    const ok = await withChrome(async (run) => {
      for (const seed of seeds) {
        const { pcm, ...meta } = await run(`(${renderStems})(${seed})`);
        writeFileSync(join(work, 'stems', `deephouse-${seed}.f32`), Buffer.from(pcm, 'base64'));
        writeFileSync(join(work, 'stems', `deephouse-${seed}.json`), JSON.stringify(meta));
        console.log(`Attack stems: seed ${seed}, bars ${meta.bars}, ${meta.starts.length} onsets`);
      }
      return true;
    });
    if (!ok) throw new Error('Chrome required');
  } finally { process.chdir(cwd); exec('git', ['worktree', 'remove', engine], { cwd: ROOT }); }
  const python = join(ROOT, 'scripts/attack-margin-audio.py');
  const candidates = JSON.parse(exec('python3', [python, 'score', work]));
  writeFileSync(join(work, 'candidates.json'), JSON.stringify(candidates, null, 2));
  const orderSeed = privateSeed(options.seed), items = selectItems(candidates, orderSeed);
  writeFileSync(join(work, 'selection.json'), JSON.stringify(items, null, 2));
  console.log(exec('python3', [python, 'prepare', work]).trim());
  const prepared = JSON.parse(readFileSync(join(work, 'prepared.json')));
  for (const p of prepared) {
    const prefix = join(work, p.item), duration = (p.endFrame - p.startFrame) / 48000;
    for (const kind of ['natural', 'treated']) {
      ff(['-f', 'f32le', '-ar', '48000', '-ac', '2', '-i', `${prefix}-${kind}-mix.f32`, '-af', edgeFadeFilter(), '-c:a', 'pcm_f32le', `${prefix}-${kind}-faded.wav`]);
    }
    const reference = measure(`${prefix}-natural-faded.wav`);
    const gainDb = Math.min(-16 - reference.lufs, -1.8 - reference.truePeakDBTP);
    p.playback = { reference, gainDb, gain: 10 ** (gainDb / 20), targetLUFS: -16, ceilingDBTP: -1.5, normalization: 'one scalar gain from faded unmodified interval, identical on both intervals' };
    for (const kind of ['natural', 'treated']) ff(['-i', `${prefix}-${kind}-faded.wav`, '-af', `volume=${gainDb}dB`, '-ar', '48000', '-c:a', 'pcm_f32le', `${prefix}-${kind}.wav`]);
    p.loudness = {};
    for (const [format, folder] of [['mp3', mp3], ['flac', flac]]) {
      const output = join(work, `${p.item}.${format}`);
      const first = p.softened === 'first' ? 'treated' : 'natural', second = p.softened === 'second' ? 'treated' : 'natural';
      encodeBlindPair(`${prefix}-${first}.wav`, `${prefix}-${second}.wav`, output, format);
      p.loudness[format] = {
        first: measure(output, `atrim=end=${duration},asetpts=PTS-STARTPTS,`),
        second: measure(output, `atrim=start=${duration + 1.56},asetpts=PTS-STARTPTS,`)
      };
      for (const level of Object.values(p.loudness[format])) assert(level.truePeakDBTP <= -1.5, `${p.item} ${format}: peak exceeds ceiling`);
      p.files ||= {};
      p.files[format] = { path: join(folder, `${p.item}.${format}`), sha256: digest(output) };
    }
    p.onset = { frameInStemRender: p.onsetFrame, frameInInterval: p.localOnsetFrame, bar: 2, beat: p.beat };
    p.achieved = p.treated;
    p.intervalSeconds = duration;
    p.silenceSeconds = 1.56;
    p.edgeFadeSeconds = .01;
    console.log(`${p.item}: seed ${p.seed}, target ${p.targetDb}, natural ${p.natural.hann.toFixed(3)}, achieved ${p.achieved.hann.toFixed(3)}, softened ${p.softened ?? 'neither (control)'}`);
  }
  for (const [file, expected] of Object.entries(pairHashes)) assert.equal(digest(file), expected, 'Existing pair changed');
  key.attackMargin = { schema: 'untergrund.attack-margin/1', commit: key.commit, orderSeed, calibrationCommit,
    calibrationPath: 'scripts/attack-calibration.py', rendererSource: '48166bf8b54728b22b4d7fc495675d072ec756dc:scripts/genre-stems.mjs',
    method: '48 kHz stereo; hook versus sum of all other pre-master stems including effects; inclusive 2–5 kHz; 1440-frame Hann/rect; nine ERB filters; PR 463 adjacent-filter contrast',
    renderedSeeds: seeds, items: prepared };
  writeFileSync(join(work, 'attack-key.json'), JSON.stringify(key.attackMargin, null, 2) + '\n');
  const stage = mkdtempSync(join(out, '.attack-stage-'));
  const keyStage = mkdtempSync(join(dirname(options.key), '.attack-stage-'));
  const publications = [];
  for (const folder of [mp3, flac]) {
    const sheet = join(folder, 'README.md');
    writeFileSync(join(work, folder === mp3 ? 'README-mp3-before.md' : 'README-flac-before.md'), readFileSync(sheet));
    const staged = join(stage, basename(folder));
    cpSync(folder, staged, { recursive: true });
    for (const p of prepared) {
      const format = folder === mp3 ? 'mp3' : 'flac';
      copyFileSync(join(work, `${p.item}.${format}`), join(staged, `${p.item}.${format}`));
    }
    writeFileSync(join(staged, 'README.md'), augmentSheet(readFileSync(sheet, 'utf8'), prepared));
    publications.push({ staged, target: folder });
  }
  for (const [folder, suffix] of [['blind-pilot', ''], ['blind-pilot-lossless', '-lossless']]) {
    const name = `blind-rating-pack-${key.date}${suffix}.zip`, staged = join(stage, name);
    exec('zip', ['-q', '-r', staged, folder], { cwd: stage });
    console.log(exec('unzip', ['-t', staged]).trim().split('\n').at(-1));
    publications.push({ staged, target: join(out, name) });
  }
  assert.equal(readFileSync(options.key, 'utf8'), keyText, 'Key changed during generation');
  const stagedKey = join(keyStage, 'key.json');
  writeFileSync(stagedKey, JSON.stringify(key, null, 2) + '\n', { flag: 'wx' });
  publications.push({ staged: stagedKey, target: options.key });
  publishStaged(publications);
  rmSync(stage, { recursive: true, force: true });
  rmSync(keyStage, { recursive: true, force: true });
  for (const [file, expected] of Object.entries(pairHashes)) assert.equal(digest(file), expected);
  console.log('Attack pack augmentation PASS: five items, both formats; existing pair hashes unchanged.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
