import { TRUE_PEAK_TAPS } from './loudness.js';

const loaded = new WeakMap();

export const finalPeakLookaheadFrames = sampleRate => Math.ceil(sampleRate * 0.003) + TRUE_PEAK_TAPS / 2;

export function loadFinalPeakLimiter(ctx, fixedLatency = false) {
  if (!ctx.audioWorklet || typeof AudioWorkletNode !== 'function') return null;
  let entry = loaded.get(ctx);
  if (!entry) {
    entry = { ready: false };
    entry.loaded = ctx.audioWorklet.addModule(new URL('./peak-limiter-worklet.js', import.meta.url))
      .then(() => { entry.ready = true; }, () => {});
    loaded.set(ctx, entry);
  }
  const create = () => {
    if (!entry.ready) return null;
    try {
      return new AudioWorkletNode(ctx, 'final-peak-limiter', {
        channelCount: 2, channelCountMode: 'explicit', numberOfOutputs: 2, outputChannelCount: [2, 1],
      });
    } catch { return null; }
  };
  return fixedLatency || entry.ready ? create() : entry.loaded.then(create);
}
