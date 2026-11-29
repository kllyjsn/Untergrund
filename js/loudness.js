// Loudness metering after ITU-R BS.1770-4 / EBU R128: K-weighted, gated integrated loudness (LUFS) and
// 4x-oversampled true peak (dBTP). Pure (no Web Audio), so it runs in Node tests and inside a page.

// K-weighting = high shelf (head acoustics) then RLB high-pass, derived for any sample rate
// (the same analog prototypes libebur128 and pyloudnorm use; at 48 kHz they match the tables in BS.1770).
export function kWeighting(fs) {
  let K = Math.tan((Math.PI * 1681.974450955533) / fs), Q = 0.7071752369554196;
  const Vh = 10 ** (3.999843853973347 / 20), Vb = Vh ** 0.4996667741545416;
  let a0 = 1 + K / Q + K * K;
  const shelf = { b: [(Vh + (Vb * K) / Q + K * K) / a0, (2 * (K * K - Vh)) / a0, (Vh - (Vb * K) / Q + K * K) / a0], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  K = Math.tan((Math.PI * 38.13547087602444) / fs); Q = 0.5003270373238773;
  a0 = 1 + K / Q + K * K;
  const hp = { b: [1, -2, 1], a: [(2 * (K * K - 1)) / a0, (1 - K / Q + K * K) / a0] };
  return [shelf, hp];
}

function biquad(x, { b, a }) {
  const y = new Float64Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i], o = b[0] * v + b[1] * x1 + b[2] * x2 - a[0] * y1 - a[1] * y2;
    x2 = x1; x1 = v; y2 = y1; y1 = o; y[i] = o;
  }
  return y;
}

const lufs = (z) => -0.691 + 10 * Math.log10(z);

// channels: arrays of samples (L, R, ...; surround weights are not needed here, every channel counts 1.0).
// Returns integrated loudness plus the per-block (400 ms, 75 % overlap) momentary loudness it was gated from.
export function loudness(channels, fs) {
  const [shelf, hp] = kWeighting(fs);
  const hop = Math.round(fs * 0.1), n = channels[0].length, hops = Math.floor(n / hop);
  const e = new Float64Array(hops);
  for (const ch of channels) {
    const y = biquad(biquad(ch, shelf), hp);
    for (let h = 0; h < hops; h++) { let s = 0; for (let i = h * hop, end = i + hop; i < end; i++) s += y[i] * y[i]; e[h] += s; }
  }
  const blocks = [];
  for (let j = 0; j + 4 <= hops; j++) blocks.push((e[j] + e[j + 1] + e[j + 2] + e[j + 3]) / (4 * hop));
  const mean = (zs) => zs.reduce((a, v) => a + v, 0) / zs.length;
  const abs = blocks.filter((z) => z > 0 && lufs(z) > -70);
  if (!abs.length) return { integrated: -Infinity, blocks: blocks.map(lufs) };
  const gate = lufs(mean(abs)) - 10;
  const rel = abs.filter((z) => lufs(z) > gate);
  return { integrated: lufs(mean(rel)), relativeGate: gate, blocks: blocks.map(lufs) };
}

export const integratedLoudness = (channels, fs) => loudness(channels, fs).integrated;

// 4x polyphase interpolator: Kaiser-windowed sinc cut at the original Nyquist. Phase 0 is the identity
// (sinc zeros fall on every 4th tap), so the true peak is never below the sample peak.
export const TRUE_PEAK_TAPS = 16;
const TAPS = TRUE_PEAK_TAPS, UP = 4;
export const TRUE_PEAK_PHASES = (() => {
  const N = TAPS * UP, mid = N / 2, beta = 7;
  const i0 = (x) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / 2 / k) ** 2; s += t; } return s; };
  const out = [];
  for (let p = 1; p < UP; p++) {
    const h = new Float64Array(TAPS);
    for (let k = 0; k < TAPS; k++) {
      const m = k * UP + p - mid, x = m / UP;
      const sinc = x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x);
      h[k] = sinc * (i0(beta * Math.sqrt(Math.max(0, 1 - ((k * UP + p - mid) / mid) ** 2))) / i0(beta));
    }
    const sum = h.reduce((a, v) => a + v, 0);
    out.push(h.map((v) => v / sum));
  }
  return out;
})();

export function truePeak(channels) {
  let peak = 0;
  const half = TAPS / 2;
  for (const x of channels) {
    const n = x.length;
    for (let i = 0; i < n; i++) { const a = Math.abs(x[i]); if (a > peak) peak = a; }
    for (let i = 0; i + 1 < n; i++) {
      // Between x[i] and x[i+1]; skip quiet stretches that cannot beat the running peak.
      if (Math.abs(x[i]) < peak * 0.3 && Math.abs(x[i + 1]) < peak * 0.3) continue;
      for (const h of TRUE_PEAK_PHASES) {
        let s = 0;
        for (let k = 0; k < TAPS; k++) { const j = i + half - k; if (j >= 0 && j < n) s += h[k] * x[j]; }
        const a = Math.abs(s); if (a > peak) peak = a;
      }
    }
  }
  return peak;
}

export const dbtp = (channels) => 20 * Math.log10(truePeak(channels));
export const samplePeakDb = (channels) => { let p = 0; for (const x of channels) for (let i = 0; i < x.length; i++) p = Math.max(p, Math.abs(x[i])); return 20 * Math.log10(p); };

// Whole-song feed target: -12 LUFS lets loud club genres back off their limiter/clipper instead of pushing
// quieter bands into it. Jazz-Funk and Hard Techno keep extra transient headroom at -13.
// Ambient, R&B, Lo-Fi Hip-Hop and acoustic jazz stay at -14; orchestra and solo piano keep their dynamics at -16
// (a nocturne's hammer peaks sit ~17 dB over its average, so louder would clip the piano).
// Nothing may peak above -1 dBTP.
export const LOUDNESS_TARGET = { feed: -12, transient: -13, quiet: -14, classical: -16, ceiling: -1 };
const TIER = { jazzfunk: 'transient', hardtechno: 'transient', ambient: 'quiet', rnb: 'quiet', lofihiphop: 'quiet', swing: 'quiet', modal: 'quiet', bossa: 'quiet', symphony: 'classical', concerto: 'classical', nocturne: 'classical', repertoire: 'classical' };
export const targetFor = (style) => LOUDNESS_TARGET[TIER[style] || 'feed'];

// Per-style make-up gain (dB) applied in front of the master limiter, measured with scripts/loudness.mjs.
export const MAKEUP_DB = {
  jazzfunk: 7.8,
  bossa: 8.8,
  swing: 11.5, modal: 9.5,
  hypnotic: 1.1, industrial: -0.1, acid: 2.2, dub: 1.9, peak: 1.2, hardtechno: 1.4, deephouse: 2.15, minimal: 4.7,
  ukg: 1.6, euphoric: 0.7, neosoul: 5.8, boombap: 3.7, breaks: 3.15, electro: 1.7, dnb: 1.75, trance: 1.4,
  ambient: 2.4, amapiano: 1.5, afrobeats: 0.8, reggaeton: 1.8, bailefunk: 2.5, trap: 1.4, drill: 3.3,
  jerseyclub: 1.5, hyperpop: 0.5, symphony: 6.5, concerto: 5.3, nocturne: 11.9, repertoire: 3.6,
  pop: 3.2, rnb: 4.4, rock: 2.8, folk: 3.9, country: 2.15,
  lofihiphop: 4.6, gfunk: 3.4, phonk: 3.7, electrohiphop: 3.65,
};
// REPERTOIRE masterworks differ from one another by several LU: a per-score trim (dB) on top of the style's make-up
// lands each on -16 LUFS. Measured on the whole score with node scripts/loudness.mjs --pieces.
export const PIECE_TRIM_DB = {
  'bach-prelude-c': 3.3, 'beethoven-fur-elise': 0.8, 'beethoven-pathetique-1': 0.4, 'beethoven-pathetique-2': 0,
  'chopin-prelude-4': 0.7, 'chopin-prelude-7': -2.3, 'chopin-prelude-15': -0.3, 'chopin-prelude-20': 1.5,
  'chopin-fantaisie-impromptu': -1.4, 'chopin-etude-10-1': -1.8, 'chopin-etude-10-12': -3.9, 'chopin-waltz-64-1': -1.7,
  'satie-gymnopedie-1': 2.7, 'schubert-impromptu-899-2': -0.5, 'schubert-impromptu-899-3': 2.1, 'schubert-impromptu-935-2': 1,
  'mozart-nachtmusik-1': 8.6, 'haydn-emperor': 9.5, 'mozart-k387-1': 9.7, 'beethoven-op18-1': 7.2, 'schubert-death-and-the-maiden': 8.7,
};
export const makeupGain = (style, piece) => 10 ** (((MAKEUP_DB[style] || 0) + (PIECE_TRIM_DB[piece] || 0)) / 20);
