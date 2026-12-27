import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixChannels, packMono, packStereo, interleavePcm } from '../src/app/samples.ts';

test('long PCM jobs yield to playback and preserve every channel, peak, rounding and odd tail', async () => {
  const n = 400003;
  const left = Float32Array.from({ length: n }, (_, i) => ((i % 811) - 400) / 380);
  const right = Float32Array.from({ length: n }, (_, i) => ((i % 617) - 309) / 340);
  let pauses = 0;
  const budget = {
    pause: async () => {
      pauses++;
    },
    sliceMs: 0,
  };
  const mono = await mixChannels([left, right], budget);
  assert.ok(pauses > 1);
  const expected = left.map((x, i) => Math.fround(x / 2) + right[i] / 2);
  assert.deepEqual(mono, expected);
  pauses = 0;
  assert.deepEqual(
    await packMono(left, budget),
    Int16Array.from(left, (x) => Math.max(-32768, Math.min(32767, Math.round(x * 32767))))
  );
  assert.ok(pauses > 1);
  const peak = left.reduce((p, x, i) => Math.max(p, Math.abs(x), Math.abs(right[i])), 1e-6);
  for (const step of [1, 2] as const) {
    pauses = 0;
    const result = await packStereo(left, right, 44100, step, budget);
    assert.equal(result.rate, 44100 / step);
    assert.ok(pauses > 1);
    for (const key of ['left', 'right'] as const) {
      const ch = key === 'left' ? left : right;
      const samples = Int16Array.from({ length: Math.floor(n / step) }, (_, i) =>
        Math.round((ch[i * step] + (step === 2 ? ch[i * step + 1] : 0)) * (32767 / peak / step))
      );
      assert.deepEqual(result[key], samples);
    }
  }
});

test('a non-finite oscilloscope sample silences only itself, before averaging and peak detection', async () => {
  const left = Float32Array.of(1, NaN, -0.5, 0.25, Infinity, -1);
  const right = Float32Array.of(0, 0.5, -Infinity, 2, -0.25, NaN);
  const budget = { pause: async () => {} };
  for (const step of [1, 2] as const) {
    const actual = await packStereo(left, right, 44100, step, budget);
    const clean = (x: number) => Number.isFinite(x) ? x : 0;
    assert.deepEqual(actual, await packStereo(left.map(clean), right.map(clean), 44100, step, budget));
  }
  assert.ok(Number.isNaN(left[1]));
  assert.equal(right[2], -Infinity);
});

test('cancelled PCM work stops before running another slice', async () => {
  let calls = 0;
  const samples = new Float32Array(500000);
  await assert.rejects(
    packMono(samples, {
      sliceMs: 0,
      pause: async () => {
        calls++;
        throw Error('cancel');
      },
    }),
    /cancel/
  );
  assert.equal(calls, 1);
});

test('video PCM keeps the selected range, channel order, clipping and silent tail', async () => {
  const left = Float32Array.of(1, -2, -0.5, 0, 0.5, 1);
  const right = Float32Array.of(1, 1.1, 0.1, -0.5, 0, -1);
  const budget = { pause: async () => {} };
  const pcm = await interleavePcm(left, right, 1, 6, budget);
  assert.deepEqual([...pcm], [-32768, 32767, -16383, 3277, 0, -16383, 16384, 0, 32767, -32768, 0, 0]);
  assert.deepEqual([...(await interleavePcm(left, left, 2, 1, budget))], [-16383, -16383]);
});
