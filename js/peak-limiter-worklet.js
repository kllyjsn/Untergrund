import { TRUE_PEAK_TAPS as TAPS, TRUE_PEAK_PHASES as PHASES } from './loudness.js';
import { finalPeakLookaheadFrames } from './peak-limiter.js';

const CEILING = 10 ** (-1.23 / 20);
const QUIET = CEILING / Math.max(...PHASES.map(h => h.reduce((s, x) => s + Math.abs(x), 0)));
const HALF = TAPS / 2;

class FinalPeakLimiter extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: 'enable', defaultValue: 0, minValue: 0, maxValue: 1 }]; }

  constructor() {
    super();
    this.port.onmessage = ({ data }) => { if (data === 'retire') this.retired = true; };
    this.delay = finalPeakLookaheadFrames(sampleRate);
    const size = 2 ** Math.ceil(Math.log2(this.delay + 2 * TAPS));
    this.mask = size - 1;
    this.samples = [new Float32Array(size), new Float32Array(size)];
    this.peaks = new Float64Array(size);
    this.gains = new Float64Array(size);
    this.frame = this.first = this.end = 0;
    this.gain = 1;
    this.mix = 0;
    this.attack = 1 - Math.exp(-1 / (sampleRate * 0.00025));
    this.release = 1 - Math.exp(-1 / (sampleRate * 0.025));
  }

  detect(frame) {
    const mask = this.mask, center = frame - HALF;
    let peak = 0;
    for (const samples of this.samples) {
      let largest = 0;
      for (let k = 0; k < TAPS; k++) largest = Math.max(largest, Math.abs(samples[(frame - k) & mask]));
      if (largest <= QUIET) continue;
      peak = Math.max(peak, Math.abs(samples[center & mask]));
      for (const h of PHASES) {
        let x = 0;
        for (let k = 0; k < TAPS; k++) x += samples[(frame - k) & mask] * h[k];
        peak = Math.max(peak, Math.abs(x));
      }
    }
    return peak > CEILING ? CEILING / peak : 1;
  }

  process([input], [output, [trace]], { enable }) {
    if (this.retired) return false;
    const { delay, mask, samples, peaks, gains } = this;
    for (let i = 0; i < output[0].length; i++) {
      const frame = this.frame++, index = frame & mask;
      const mode = enable.length === 1 ? enable[0] : enable[i], enabled = mode > 0.5;
      for (let c = 0; c < samples.length; c++) samples[c][index] = (input[c] ?? input[0])?.[i] ?? 0;
      if (enabled || this.mix) {
        const gain = this.detect(frame);
        while (this.first < this.end && peaks[this.first & mask] < frame - delay - HALF) this.first++;
        while (this.end > this.first && gains[(this.end - 1) & mask] >= gain) this.end--;
        peaks[this.end & mask] = frame - HALF;
        gains[this.end++ & mask] = gain;
        const target = gains[this.first & mask];
        this.gain += (target - this.gain) * (target < this.gain ? this.attack : this.release);
        this.mix = enabled ? Math.min(1, this.mix + 1 / delay) : Math.max(0, this.mix - 1 / delay);
      } else {
        this.first = this.end = 0;
        this.gain = 1;
      }
      const aligned = mode >= 0.5;
      this.delayBlend = !frame ? (aligned ? delay : 0)
        : aligned ? Math.min(delay, this.delayBlend + 1) : Math.max(0, this.delayBlend - 1);
      const gain = 1 + this.mix * (this.gain - 1), delayed = (frame - delay) & mask;
      const blend = this.delayBlend / delay;
      const fading = blend > 0 && blend < 1, angle = blend * Math.PI / 2;
      const dry = fading ? Math.cos(angle) : 1 - blend, wet = fading ? Math.sin(angle) : blend;
      for (let c = 0; c < output.length; c++) {
        const s = samples[c];
        output[c][i] = (fading ? s[index] * dry + s[delayed] * wet
          : blend ? s[delayed] : s[index]) * gain;
      }
      trace[i] = gain;
    }
    return true;
  }
}

registerProcessor('final-peak-limiter', FinalPeakLimiter);
