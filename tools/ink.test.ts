import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planShots } from '../src/director/director.ts';
import { Music } from '../src/director/music.ts';
import { SCENES } from '../src/scenes/catalog.ts';
import { INK, BALLAD, PULSE, WORD } from '../src/style/style.ts';
import type { SectionLabel } from '../src/types.ts';

const views = ['panorama', 'rain', 'bamboo', 'splash', 'scroll', 'bloom', 'mist'];
const onlyInk = new Set(SCENES.filter(s => s.id !== 'ink').map(s => s.id));
const song = { graphic: false, lyrics: true };

/** 120 BPM in 4/4. Give each section a precise number of bars. */
function score(...parts: [SectionLabel, number][]) {
  let duration = 0;
  const sections = parts.map(([label, bars], group) => {
    const start = duration;
    duration += 2 * bars;
    return { label, group, start, end: duration, energy: label === 'chorus' ? .82 : .45, vocal: true };
  });
  const beats = Array.from({ length: duration * 2 }, (_, i) => i * .5);
  const empty = new Float32Array(0);
  return new Music({
    version: 2, duration, bpm: 120, meter: 4, beats, sections, tempo: beats.map(() => 120),
    beatInBar: beats.map((_, i) => i % 4), downbeats: beats.filter((_, i) => i % 4 === 0),
    env: { fps: 100, rms: empty, low: empty, mid: empty, high: empty, onset: empty },
    hits: { kick: [], snare: [], hat: [], accent: [] },
  });
}

function checkRotation(variants: string[]) {
  for (let i = 0; i < variants.length; i++) {
    assert.ok(views.includes(variants[i]));
    if (i) assert.notEqual(variants[i], variants[i - 1]);
  }
  for (let i = 0; i < variants.length; i += views.length) {
    const round = variants.slice(i, i + views.length);
    assert.equal(new Set(round).size, round.length);
  }
}

test('only watercolour: rotate all seven paintings even in a single section, with deterministic retakes', () => {
  const m = score(['verse', 64]);
  const plans = new Set<string>();
  for (let seed = 1; seed <= 24; seed++) {
    const shots = planShots(m, INK, seed, song, onlyInk);
    assert.deepEqual(shots, planShots(m, INK, seed, song, onlyInk));
    assert.equal(shots.length, 16);
    assert.ok(shots.every(s => s.scene === 'ink' && s.end - s.start === 8));
    const variants = shots.map(s => s.variant);
    checkRotation(variants);
    plans.add(variants.join(','));
  }
  assert.ok(plans.size > 1);
});

test('an opening card replacing the intro leaves the verse and first chorus their own paintings', () => {
  const m = score(['intro', 2], ['verse', 4], ['pre', 4], ['chorus', 2]);
  const off = new Set(onlyInk);
  off.delete('cards');
  for (let seed = 1; seed <= 24; seed++) {
    const shots = planShots(m, INK, seed, song, off);
    assert.deepEqual(shots.map(s => s.scene), ['cards', 'ink', 'ink', 'ink']);
    assert.ok(['rain', 'bamboo'].includes(shots[1].variant));
    assert.equal(shots[3].variant, 'splash');
    checkRotation(shots.slice(1).map(s => s.variant));
  }
});

test('automatic direction and a canvas finale count only visible paintings; disabling watercolour stays effective', () => {
  const m = score(['intro', 4], ['verse', 20], ['chorus', 12], ['bridge', 16], ['verse', 20],
    ['chorus', 12], ['break', 20], ['drop', 12], ['outro', 8]);
  const auto = { genres: ['国风'], lines: [] };
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const cuts = planShots(m, INK, seed, song, new Set(), auto);
    assert.ok(cuts.some(s => s.scene === 'ridges') && cuts.some(s => s.scene === 'clouds'));
    const variants = cuts.filter(s => s.scene === 'ink').map(s => s.variant);
    assert.ok(variants.length >= 7);
    checkRotation(variants);
    const off = planShots(m, INK, seed, song, new Set(['ink']), auto);
    assert.ok(off.every(s => s.scene !== 'ink'));
  }
});

test('other styles borrow the same rotation only when their own scenes are disabled', () => {
  const m = score(['verse', 16], ['chorus', 8], ['verse', 8]);
  for (const style of [PULSE, BALLAD, WORD]) {
    assert.ok(planShots(m, style, 21, song).every(s => s.scene !== 'ink'));
    const borrowed = planShots(m, style, 21, song, onlyInk);
    assert.ok(borrowed.length >= 7 && borrowed.every(s => s.scene === 'ink'));
    checkRotation(borrowed.map(s => s.variant));
  }
});
