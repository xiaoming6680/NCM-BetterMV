import type { Stereo } from '../scenes/types.ts';

/** Chrome 91 runs analysis on the same thread as the frame loop. Keep sample order and rounding
 * identical across task boundaries, including when a prefetch becomes the current song. */
export interface SampleBudget {
  pause: () => Promise<void>;
  sliceMs?: number;
}

async function chunks(n: number, budget: SampleBudget, run: (from: number, to: number) => void): Promise<void> {
  const ms = budget.sliceMs ?? 4;
  let start = performance.now();
  for (let from = 0; from < n; from += 65536) {
    const to = Math.min(n, from + 65536);
    run(from, to);
    if (to < n && performance.now() - start >= ms) {
      await budget.pause();
      start = performance.now();
    }
  }
}

export async function mixChannels(channels: Float32Array[], budget: SampleBudget): Promise<Float32Array> {
  if (channels.length === 1) return channels[0];
  const mono = new Float32Array(channels[0].length), n = channels.length;
  await chunks(mono.length, budget, (a, b) => {
    for (const ch of channels) for (let i = a; i < b; i++) mono[i] += ch[i] / n;
  });
  return mono;
}

/** The pack expects unnormalised mono PCM, saturated at both ends. */
export async function packMono(mono: Float32Array, budget: SampleBudget): Promise<Int16Array<ArrayBuffer>> {
  const pcm = new Int16Array(mono.length);
  await chunks(pcm.length, budget, (a, b) => {
    for (let i = a; i < b; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(mono[i] * 32767)));
  });
  return pcm;
}

/** Normalise the two oscilloscope channels together and average pairs when downsampling. */
export async function packStereo(left: Float32Array, right: Float32Array, rate: number, step: 1 | 2, budget: SampleBudget): Promise<Stereo> {
  // A bad sample must not poison the shared peak or the other half of its downsampled pair.
  const sample = (x: number) => Number.isFinite(x) ? x : 0;
  let peak = 1e-6;
  await chunks(left.length, budget, (from, to) => {
    let top = peak;
    for (let i = from; i < to; i++) top = Math.max(top, Math.abs(sample(left[i])), Math.abs(sample(right[i])));
    peak = top;
  });
  await budget.pause();
  const n = Math.floor(left.length / step), l = new Int16Array(n), r = new Int16Array(n), k = 32767 / peak / step;
  const round = (x: number) => ((x + 32768.5) | 0) - 32768;
  await chunks(n, budget, (from, to) => {
    if (step === 1) {
      for (let i = from; i < to; i++) { l[i] = round(sample(left[i]) * k); r[i] = round(sample(right[i]) * k); }
    } else {
      for (let i = from; i < to; i++) {
        l[i] = round((sample(left[2 * i]) + sample(left[2 * i + 1])) * k);
        r[i] = round((sample(right[2 * i]) + sample(right[2 * i + 1])) * k);
      }
    }
  });
  return { rate: rate / step, left: l, right: r };
}

/** Video encoder input, padded with silence beyond the selected audio. */
export async function interleavePcm(left: Float32Array, right: Float32Array, start: number, n: number, budget: SampleBudget): Promise<Int16Array<ArrayBuffer>> {
  const out = new Int16Array(n * 2);
  const end = Math.min(n, Math.max(0, left.length - start));
  const s16 = (v: number) => (v >= 1 ? 32767 : v <= -1 ? -32768 : Math.round(v * 32767));
  await chunks(end, budget, (a, b) => {
    for (let i = a; i < b; i++) {
      out[2 * i] = s16(left[start + i]);
      out[2 * i + 1] = s16(right[start + i]);
    }
  });
  return out;
}
