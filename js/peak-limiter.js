import { TRUE_PEAK_TAPS } from './loudness.js';

const loaded = new WeakMap();

export const finalPeakLookaheadFrames = sampleRate => Math.ceil(sampleRate * 0.003) + TRUE_PEAK_TAPS / 2;

export function loadFinalPeakLimiter(ctx, alignBypass) {
  if (!ctx.audioWorklet || typeof AudioWorkletNode !== 'function') return Promise.resolve(null);
  if (!loaded.has(ctx)) loaded.set(ctx, ctx.audioWorklet.addModule(new URL('./peak-limiter-worklet.js', import.meta.url)).then(() => true, () => false));
  return loaded.get(ctx).then(ok => ok ? new AudioWorkletNode(ctx, 'final-peak-limiter', {
    channelCount: 2, channelCountMode: 'explicit', numberOfOutputs: 2, outputChannelCount: [2, 1],
    processorOptions: { alignBypass },
  }) : null).catch(() => null);
}
