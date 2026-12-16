import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/analysis/index.ts';
import type { BeatThisInput } from '../src/analysis/beatthis.ts';
import { Music } from '../src/director/music.ts';
import { decodePeaks } from '../src/analysis/beatPath.ts';

function prediction(beats: number[], group = 4, first = 0): BeatThisInput {
  const fps = 50, n = Math.ceil((beats[beats.length - 1] + .3) * fps);
  const beatProb = new Float32Array(n), downProb = new Float32Array(n);
  const downbeats = beats.filter((_, i) => i % group === first);
  for (const t of beats) beatProb[Math.round(t * fps)] = .99;
  for (const t of downbeats) downProb[Math.round(t * fps)] = .94;
  return { fps, beats, downbeats, beatProb, downProb };
}

function run(bt: BeatThisInput, bpmHint?: number, beatLevel?: 'half' | 'full') {
  const rate = 22050, x = new Float32Array(Math.ceil(bt.beatProb.length / bt.fps * rate));
  for (const t of bt.beats) x[Math.round(t * rate)] = .8;
  return analyze(x, rate, { beatThis: bt, bpmHint, beatLevel });
}

test('fast musical beats, bar position and camera all run at full tempo', () => {
  const times = Array.from({ length: 96 }, (_, i) => .2 + i * 60 / 174);
  const bt = prediction(times, 4, 2);
  const a = run(bt), m = new Music(a);
  assert.equal(a.beats.length, 96);
  assert.equal(a.downbeats.length, 24);
  assert.deepEqual(a.downbeats, a.beats.filter((_, i) => i % 4 === 2));
  assert.ok(Math.abs(a.bpm - 174) < .1 && Math.abs(a.namedBpm! - 174) < .1);
  assert.ok(a.beats.every((t, i) => Math.abs(t - times[i]) < .005));
  assert.ok(Math.abs(m.visual.bpm(8) - 174) < .1);
  assert.ok(Math.abs(m.visual.position(11) - m.visual.position(1) - 29) < .002);
  assert.equal(run(bt, undefined, 'half').beats.length, 48);
});

test('a weak peak between two regular runs survives, a false offbeat does not', () => {
  const times = Array.from({ length: 36 }, (_, i) => .2 + i * .5);
  const bt = prediction(times);
  const probabilities = Array.from(bt.beatProb);
  probabilities[510] = .29;
  probabilities[622] = .78;
  bt.beatProb = probabilities;
  bt.beats = times.filter((_, i) => i !== 20).concat(12.44).sort((a, b) => a - b);
  const path = decodePeaks(bt);
  assert.equal(path.length, times.length);
  assert.ok(path.every((t, i) => Math.abs(t - times[i]) < .001));
  const a = run(bt);
  assert.equal(a.beats.length, times.length);
  assert.ok(a.beats.every((t, i) => Math.abs(t - times[i]) < .006));
});

test('a slow waltz keeps three beats per bar and ignores an unrelated tempo hint', () => {
  const times = Array.from({ length: 48 }, (_, i) => .12 + i * .8);
  const a = run(prediction(times, 3, 1), 193);
  assert.equal(a.beats.length, times.length);
  assert.equal(a.meter, 3);
  assert.deepEqual(a.downbeats, a.beats.filter((_, i) => i % 3 === 1));
  assert.ok(Math.abs(a.bpm - 75) < .1);
  assert.ok(Math.abs(new Music(a).visual.bpm(8) - 75) < .1);
});

test('an isolated double-time fill does not change the pulse of a 120 BPM song', () => {
  const regular = Array.from({ length: 120 }, (_, i) => .3 + i * .5);
  const bt = prediction(regular.flatMap((t, i) => i >= 50 && i < 56 ? [t, t + .25] : [t]));
  const a = run(bt, 120);
  assert.ok(Math.abs(a.bpm - 120) < .1);
  assert.ok(a.beats.every((t, i) => !i || Math.abs(t - a.beats[i - 1] - .5) < .03));
});

test('long double-time passages return to normal without being flattened like a fill', () => {
  const times = Array.from({ length: 120 }, (_, i) => .2 + i * .6)
    .flatMap((t, i) => (i >= 32 && i < 64) || (i >= 88 && i < 112) ? [t, t + .3] : [t]);
  const a = run(prediction(times));
  const m = new Music(a);
  for (const [t, expected] of [[6, 100], [27, 200], [45, 100], [58, 200], [69, 100]]) {
    assert.ok(Math.abs(m.visual.bpm(t) - expected) < 1, `at ${t}s got ${m.visual.bpm(t)} BPM`);
  }
  assert.ok(Math.abs(m.visual.position(64) - m.visual.position(55) - 30) < .05);
});
