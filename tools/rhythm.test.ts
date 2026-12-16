// node --experimental-transform-types --test tools/rhythm.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onePace, steadyGrid, usableBeatThis, type BeatThisInput } from '../src/analysis/beatthis.ts';
import { analyze, localTempo } from '../src/analysis/index.ts';
import { modelDrums, mergeSnares } from '../src/analysis/drums.ts';
import { recoverBackbeat } from '../src/analysis/drums.ts';
import { calibratedTempo } from '../src/analysis/octave.ts';
import { rapidCuts, rapidShots } from '../src/director/rapid.ts';
import { musicCues } from '../src/director/musicCues.ts';
import { Music } from '../src/director/music.ts';
import { spring, springTap } from '../src/director/spring.ts';
import { crystalCues, crystalOpening } from '../src/director/crystal.ts';
import { Flight } from '../src/scenes/fractal.ts';
import { lyricRows } from '../src/scenes/lyricBlock.ts';
import { anchorReliefLine, reliefCrossing, ReliefFraming } from '../src/scenes/relief.ts';
import { Box3, Group, PerspectiveCamera, Vector3 } from 'three';
import { sceneHints, placeMotifs } from '../src/director/direction.ts';
import type { SceneId, Shot } from '../src/scenes/types.ts';
import { cutTimes, planShots } from '../src/director/director.ts';
import { PULSE } from '../src/style/style.ts';
import type { Analysis } from '../src/types.ts';

const near = (a: number, b: number, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
test('relief keeps a tilted bilingual line in view for a side shot, including the final accent zoom', () => {
  const fit = new ReliefFraming();
  const bounds = new Box3(new Vector3(-5.2, -2.3, 0), new Vector3(5.2, 1.2, 0));
  for (const aspect of [1797/1175, 9/16, 21/9]) {
    const camera = new PerspectiveCamera(46, aspect, .1, 400);
    camera.position.set(-3, 5, 16);
    camera.rotation.set(-.22, .35, -.12);
    camera.updateMatrixWorld();
    const before = camera.matrixWorld.clone();
    const sign = new Group();
    for (const d of [15, 7, 3, .3, -1]) {
      sign.position.set(2, .6, -d).applyMatrix4(before);
      sign.rotation.set(0, -.33, 0);
      fit.fit(camera, sign, bounds);
      assert.deepEqual(camera.matrixWorld, before);
      camera.zoom = 1.15;
      camera.updateProjectionMatrix();
      sign.updateMatrixWorld();
      for (const x of [bounds.min.x,bounds.max.x]) for (const y of [bounds.min.y,bounds.max.y]) {
        const point = new Vector3(x,y,0).applyMatrix4(sign.matrixWorld).project(camera);
        assert.ok(Math.abs(point.x)<.91 && Math.abs(point.y)<.73 && Math.abs(point.z)<1);
      }
      camera.zoom = 1;
      camera.updateProjectionMatrix();
    }
  }
});

test('relief balances a short final word with its neighbours without changing word order', () => {
  const words = ['A', 'B', 'C', 'D'].map((text, i) => ({text, start: i, end: i + 1}));
  const line = {start: 0, end: 4, timedWords: true, text: 'A B C D', words};
  assert.deepEqual(lyricRows([3,2,2,1], .2, 7.5, line), [[0,1],[2,3]]);
  assert.deepEqual(lyricRows([3,2,2,1], .2, 10, line), [[0,1,2,3]]);
});

test('relief anchors the text in the valley and the camera crosses its plane', () => {
  const read = { pos: new Vector3(1, 4.2, 5), fov: 55 }, crossing = new Vector3(0, 4.2, 0);
  const bounds = new Box3(new Vector3(-5,-2,0), new Vector3(5,1,0));
  for (const aspect of [1797/1175, 9/16, 21/9]) {
    const camera = new PerspectiveCamera(read.fov, aspect);
    const sign = new Group();
    anchorReliefLine(sign, bounds, aspect, read, crossing, false);
    assert.equal(sign.matrixAutoUpdate, false);
    const fixed = sign.matrix.clone();
    const normal = new Vector3(0,0,1).applyQuaternion(sign.quaternion);
    const width = sign.scale.x * 10;
    assert.ok(width > 0 && width <= 10);
    let previous = Infinity;
    for (let frame = -120; frame <= 10; frame++) {
      camera.position.lerpVectors(crossing, read.pos, -frame/60);
      camera.updateMatrixWorld();
      sign.updateMatrixWorld();
      assert.deepEqual(sign.matrixWorld, fixed);
      const distance = camera.position.clone().sub(sign.position).dot(normal);
      assert.ok(distance < previous);
      if (frame === 0) near(distance, 0);
      if (frame === -60 || frame === -5) {
        const ratio = width / (2 * distance * aspect * Math.tan(read.fov * Math.PI / 360));
        assert.ok(frame === -60 ? ratio < .8 : ratio > 1);
      }
      previous = distance;
    }
    assert.ok(previous < 0);
    const seek = new Group();
    anchorReliefLine(seek, bounds, aspect, read, crossing, false);
    assert.deepEqual(seek.matrix, fixed);
  }
});

test('relief chooses a fixed point after the line using the local beat and the gap', () => {
  const pass = (gap: number, beat = 60/174) => reliefCrossing(3, 3 + gap, beat);
  near(pass(.4), 3.46);
  near(pass(0), 3.27);
  near(pass(-.2), 3.27);
  near(pass(Infinity), 3 + 1.5 * 60/174);
  near(pass(Infinity, 1), 3.56);
  assert.ok(pass(.1) < pass(.4) && pass(.4) < pass(1));
});

test('relief leaves distant lyrics anchored and ignores empty lines', () => {
  const fit = new ReliefFraming(), camera = new PerspectiveCamera(55, 16/9), sign = new Group();
  sign.position.set(1, .5, -18);
  const start = sign.position.clone();
  fit.fit(camera, sign, new Box3());
  assert.deepEqual(sign.position, start);
  fit.fit(camera, sign, new Box3(new Vector3(-3,-1,0),new Vector3(3,1,0)));
  assert.deepEqual(sign.position, start);
});

test('spring goals can change during flight without a velocity discontinuity', () => {
  const dt = .000001;
  for (const bounce of [0, .25, .45]) {
    const motion = (t: number) => springTap(t, 1, bounce);
    const before = (motion(.23) - motion(.23-dt)) / dt;
    const after = (motion(.23+dt) - motion(.23)) / dt;
    near(before, after, .001);
    assert.ok(before > 0);
    assert.equal(motion(-.01), 0);
    assert.equal(motion(2.24), 0);
    assert.equal(spring(2, 1, bounce), 1);
  }
  assert.ok(spring(.6, 1, .4) > 1);
  assert.ok(spring(.6, 1) < 1);
});

test('drum tails overlap, settle, and are identical after seeking', () => {
  const a = fixture([0,.5,1,1.5,2]);
  a.hits.kick = [[.4,.9],[.48,.7]];
  const m = new Music(a), before = m.recoil('kick', .48);
  assert.ok(before > .5 && before < 1);
  assert.equal(m.recoil('kick', 2), 0);
  assert.equal(m.recoil('kick', .48), before);
  near(m.recoil('kick', .480001), before, .0001);
  assert.equal(m.recoil('snare', .48), 0);
});

test('a drum roll cannot chatter the crystal open, a break opens it once and it seals', () => {
  const a = fixture(Array.from({length:48},(_,i)=>i*.375));
  a.hits.kick = Array.from({length:32},(_,i)=>[i*.1875,.78]);
  assert.deepEqual([...crystalCues(new Music(a))], []);
  a.hits.kick.push([8,.97],[8.2,1],[8.4,.9],[8.6,.89]);
  const cues = crystalCues(new Music(a));
  assert.deepEqual([...cues], [8]);
  assert.equal(crystalOpening(cues, 8), 0);
  assert.ok(crystalOpening(cues, 8.51) > .99);
  assert.equal(crystalOpening(cues, 11), 0);
  for (let i=0; i<300; i++) {
    const value = crystalOpening(cues, 8+i/100);
    assert.ok(value >= 0 && value < 1.02);
  }
  a.hits.kick = [[0,.7],[.375,.93],[3,.94]];
  assert.deepEqual([...crystalCues(new Music(a))], [.375]);
  a.hits.kick = [];
  assert.equal(crystalOpening(crystalCues(new Music(a)), 2), 0);
});

function prediction(beats: number[]): BeatThisInput {
  return { beats, downbeats: [], fps: 50, beatProb: new Float32Array(0), downProb: new Float32Array(0) };
}
function fixture(beats: number[], grouping: number[] = beats.map(() => 4)): Analysis {
  let phase = 0;
  const inBar = grouping.map((m, i) => { if (i && m !== grouping[i - 1]) phase = 0; const p = phase; phase = (phase + 1) % m; return p; });
  const duration = beats[beats.length - 1] + (beats[1] - beats[0]);
  return { version: 2, duration, bpm: 120, meter: 4, beats, beatInBar: inBar, meterPerBeat: grouping,
    tempo: localTempo(beats), downbeats: beats.filter((_, i) => inBar[i] === 0),
    sections: [{ start: 0, end: duration, label: 'drop', energy: 0.8, group: 0, vocal: false }],
    env: { fps: 100, rms: new Float32Array(0), low: new Float32Array(0), mid: new Float32Array(0), high: new Float32Array(0), onset: new Float32Array(0) },
    hits: { kick: [], snare: [], hat: [], accent: [] } };
}

test('a build rising into a drop speeds up: its last four bars a shot each, its last two on every beat', () => {
  // 120 BPM in 4/4: a bar is 2 s.
  const m = new Music(fixture(Array.from({ length: 200 }, (_, i) => i * 0.5)));
  const build = { start: 0, end: 24, label: 'build' as const, energy: 0.5, group: 0, vocal: false };
  const drop = { ...build, start: 24, end: 40, label: 'drop' as const, energy: 0.9 };
  const { cuts, rush } = cutTimes(m, PULSE, build, drop);
  near(rush, 20);
  for (const t of [4, 8, 12, 16, 18, 20, 20.5, 21, 22, 23.5]) assert.ok(cuts.some(c => Math.abs(c - t) < 0.06), `no cut at ${t}: ${cuts}`);
});

const grid = (n: number, period: number, t0 = 0) => Array.from({ length: n }, (_, i) => t0 + i * period);
let jitterSeed = 5;
const jitter = (ms: number) => { jitterSeed = (1664525 * jitterSeed + 1013904223) >>> 0; return (jitterSeed / 4294967296 - 0.5) * 2 * ms / 1000; };

test('a produced song becomes one exact grid: stray half-beats, a slow drift and frame steps go', () => {
  const period = 60 / 112.5, exact = grid(300, period, 0.3);
  const beats = exact.map(t => t + jitter(15));
  // Beat This! double-timing a few beats (onePace left two of them) and drifting 80 ms round a break.
  beats.push(exact[50] + period / 2, exact[53] + period / 2);
  for (let i = 140; i < 150; i++) beats[i] += 0.08 * Math.sin(Math.PI * (i - 140) / 10);
  const out = steadyGrid(beats.sort((p, q) => p - q));
  assert.equal(out.length, exact.length);
  out.forEach((t, i) => near(t, exact[i], 0.004));
});

test('a half-time passage on the grid keeps every other beat; a played, drifting tempo stays as it is', () => {
  const period = 0.5, full = grid(200, period);
  const beats = full.filter((t, i) => i < 80 || i >= 140 || i % 2 === 0);
  const out = steadyGrid(beats);
  assert.equal(out.length, beats.length);
  // Played: the tempo wanders ±3 % over a few bars.
  const played: number[] = [0];
  for (let i = 1; i < 200; i++) played.push(played[i - 1] + 0.5 * (1 + 0.03 * Math.sin(i / 6)));
  assert.deepEqual(steadyGrid(played), played);
});

test('two locked stretches join over a gap only when its beats are about one per grid point', () => {
  const period = 0.5, a = grid(60, period), b = grid(60, period, 40);
  const off = grid(19, period, 30.25 + 0.06).map(t => t + 0.08); // drifted beats, one per grid point
  near(steadyGrid([...a, ...off, ...b]).filter(t => t > 30 && t < 40).length, 19, 0);
  const sparse = grid(5, 2, 31); // a few beats in a 10 s gap: no join, they stay
  assert.deepEqual(steadyGrid([...a, ...sparse, ...b]).filter(t => t > 30 && t < 40), sparse);
});

test('onePace and the grid fold a double-time stretch back to the pace of the song', () => {
  const beats = [...grid(40, 0.5), ...grid(24, 0.25, 20), ...grid(40, 0.5, 26)];
  // (onePace alone leaves a beat or two of the burst at each end: the grid takes them out.)
  const out = steadyGrid(onePace(beats, new Float32Array(0), 50, 120));
  out.slice(1).forEach((t, i) => near(t - out[i], 0.5, 1e-9));
  assert.ok(usableBeatThis(prediction(beats)));
});

test('bar phase counts beats, with a tempo change inside the bar', () => {
  const music = new Music(fixture([0, 0.5, 1, 1.25, 1.5, 1.75]));
  near(music.at(1).barPhase, 0.5); // Two of four pulses, despite a tempo change inside the bar.
});

test('a loud section with nothing louder after it cuts every two bars', () => {
  const m = new Music(fixture(Array.from({ length: 200 }, (_, i) => i * 0.5)));
  const chorus = { start: 0, end: 32, label: 'chorus' as const, energy: 0.9, group: 0, vocal: false };
  const { cuts, rush } = cutTimes(m, PULSE, chorus, undefined);
  assert.equal(rush, Infinity);
  cuts.slice(1).forEach((t, i) => near(t - cuts[i], 4, 0.06));
});

test('model events are sanitized and survive missing beat predictions', () => {
  const input = { kick: [[1, 0.5], [1.01, 0.9], [1.07, 2], [-1, 1], [NaN, 1]], snare: [], hat: [] };
  const drums = modelDrums(input as any, 2)!;
  assert.deepEqual(drums.kick, [[1.01, 0.9], [1.07, 1]]);
  assert.equal(modelDrums({ kick: [] } as any, 2), null);
  const result = analyze(new Float32Array(44100), 22050, { beatThis: { ...prediction([]), drums } });
  assert.deepEqual(result.hits.kick, drums.kick);
  assert.equal(result.drumSource, 'hybrid');
  assert.ok(result.beats.length > 0);
  assert.deepEqual(mergeSnares([[1, 0.8]], [[1.02, 0.6], [1.06, 0.5]]), [[1, 0.8], [1.06, 0.5]]);
});

test('musical time is invertible; visual time stays continuous through tempo and odd-meter changes', () => {
  const beats = Array.from({ length: 40 }, (_, i) => i < 8 ? i * 0.5 : 4 + (i - 8) * 0.25);
  const music = new Music(fixture(beats, beats.map((_, i) => i < 8 ? 4 : 7)));
  for (let t = -0.4; t < music.duration; t += 0.037) near(music.timeOfBeat(music.beatPos(t)), t);
  near(music.barDuration(4), 1.75);
  assert.equal(music.at(4).meter, 7);
  assert.equal(music.at(4).inBar, 0);
  assert.equal(music.at(4).bpm, 240);
  assert.equal(music.visual.bpm(4), 240);
  near(music.visual.position(5) - music.visual.position(4), 4);
  near(music.visual.position(4 + 1e-7), music.visual.position(4 - 1e-7), 1e-5);
  const later = music.visual.position(9);
  music.visual.position(2); // seek backwards and replay
  near(music.visual.position(9), later);
  assert.deepEqual(music.a.beats, beats);
});

test('old analyses and empty audio retain valid timing', () => {
  const old = fixture(Array.from({ length: 20 }, (_, i) => 0.1 + i * 0.5));
  delete old.meterPerBeat;
  const music = new Music(old);
  assert.equal(music.meterAt(3), 4);
  near(music.barDuration(3), 2);
  assert.equal(music.at(0).bar, -1);
  const silent = analyze(new Float32Array(22050), 22050);
  assert.ok(silent.beats.every(Number.isFinite));
  for (const hits of Object.values(silent.hits)) assert.equal(hits.length, 0);
});

test('flight and normal cuts count the named pulse once on a half-time grid', () => {
  const track = (bpm: number) => {
    const a = fixture(grid(100, 60 / bpm));
    a.bpm = bpm;
    a.namedBpm = 180;
    return new Music(a);
  };
  const slow = track(90), fast = track(180);
  const a = new Flight(slow, false), b = new Flight(fast, false);
  for (const t of [0, .02, 3.5, 12, 1.1]) {
    near(slow.visual.position(t), t * 3);
    near(slow.visual.position(t), fast.visual.position(t));
    near(slow.visual.beatDuration(t), 1 / 3);
    near(a.at(t), b.at(t));
  }
  const s = { ...slow.a.sections[0], end: 16, label: 'chorus' as const };
  assert.deepEqual(cutTimes(slow, PULSE, s, undefined), cutTimes(fast, PULSE, s, undefined));
});

test('camera crosses every anchor with continuous velocity and follows local tempo after a seek', () => {
  const m = new Music(fixture([...grid(8, .5), ...grid(18, .25, 4)])), v = m.visual;
  near(v.progress(4, 0, 6), .5);
  const h = 1e-6;
  m.beats.forEach((t, i) => {
    near(v.position(t), i);
    near((v.position(t + h) - v.position(t)) / h, (v.position(t) - v.position(t - h)) / h, .0001);
  });
  const flight = new Flight(m, false);
  near(flight.speedAt(6) / flight.speedAt(1), 2);
  near(v.position(2), 4);
});

test('model drums do not depend on the beat grid', () => {
  const drums = { kick: [[0.5, 0.9], [1, 0.8], [1.5, 0.9]], snare: [[0.75, 0.7]], hat: [] } as BeatThisInput['drums'];
  const slow = analyze(new Float32Array(22050 * 4), 22050, { beatThis: { ...prediction(grid(8, 0.5)), drums } });
  const fast = analyze(new Float32Array(22050 * 4), 22050, { beatThis: { ...prediction(grid(15, 0.25, 0.13)), drums } });
  assert.deepEqual(slow.hits.kick, fast.hits.kick);
  assert.deepEqual(slow.hits.kick, drums!.kick);
});

test('fast shots use the displayed tempo only on steady, drum-led peaks', () => {
  const a = fixture(Array.from({ length: 16 }, (_, i) => i * 60 / 87));
  a.bpm = 87; a.namedBpm = 174;
  const s = a.sections[0];
  assert.equal(rapidCuts(new Music(a), PULSE, s), null);
  a.hits.kick = a.beats.map(t => [t, .9]);
  const m = new Music(a), cuts = rapidCuts(m, PULSE, s)!;
  assert.ok(cuts.length >= 16);
  assert.ok(cuts.slice(1).every((t, i) => t - cuts[i] >= .235));
  assert.ok(cuts.slice(1).some((t, i) => t - cuts[i] < .4));
  assert.equal(rapidCuts(m, PULSE, { ...s, label: 'intro' }), null);
  assert.equal(rapidCuts(m, PULSE, { ...s, energy: .3 }), null);
  const shots = rapidShots(cuts, s, 0, 1, [], new Set(['core']));
  assert.ok(shots.length && shots.every(x => x.scene === 'rail'));
  assert.deepEqual(shots, rapidShots(cuts, s, 0, 1, [], new Set(['core'])));
  a.namedBpm = 87;
  assert.equal(rapidCuts(new Music(a), PULSE, s), null);
});

test('music foreground leaves rests clear and follows the instrument after a seek', () => {
  const a = fixture(Array.from({ length: 16 }, (_, i) => i * .5));
  a.env.low = a.env.rms = new Float32Array([.97]);
  a.hits.kick = [[2, 1]];
  a.hits.snare = [[3, 1]];
  const m = new Music(a), s = a.sections[0];
  const none = { beats: 0, spectrum: 0, wave: 0 };
  assert.deepEqual(musicCues(m, s, 2.04), { ...none, beats: 1, spectrum: 1 });
  assert.deepEqual(musicCues(m, s, 3.04), { ...none, beats: 1, wave: 1 });
  assert.deepEqual(musicCues(m, s, 5), none);
  assert.deepEqual(musicCues(m, s, .4), none);
  assert.deepEqual(musicCues(m, { ...s, label: 'break' }, 2.04), none);
  a.env.rms.fill(0);
  assert.deepEqual(musicCues(m, s, 2.04), none);
});

test('backbeat rescue requires four real strong onsets, does not invent or double a snare', () => {
  const hits: Analysis['hits']['snare'] = [[1,.85],[1.7,.7],[2.4,.8],[3.1,.7],[4.6,.8]];
  assert.deepEqual(recoverBackbeat([], hits.slice(0,3)), []);
  assert.deepEqual(recoverBackbeat([[1,.85]], hits), hits.slice(0,4));
  hits[1][1] = .2;
  assert.deepEqual(recoverBackbeat([], hits), []);
});

test('octave calibration leaves an unsupported estimate and an already fast grid alone', () => {
  const a = fixture(Array.from({ length: 16 }, (_, i) => i * .7));
  a.bpm = 86; a.namedBpm = 172;
  assert.equal(calibratedTempo(a, prediction([])), 172);
  a.bpm = 170; a.namedBpm = 170;
  assert.equal(calibratedTempo(a, prediction(a.beats)), 170);
});

test('auto picks a compatible entrance without moving the original cuts or touching manual playback', () => {
  const a = fixture(Array.from({ length: 96 }, (_, i) => i * 60 / 87));
  a.bpm = 87; a.namedBpm = 174;
  a.hits.kick = a.beats.map(t => [t, .9]);
  const m = new Music(a), traits = { graphic: true, lyrics: false };
  const off = new Set(['crystal', 'canvas', 'shatter', 'city']);
  const manual = planShots(m, PULSE, 12, traits, off);
  const auto = (genres: string[]) => planShots(m, PULSE, 12, traits, off, { genres, lines: [] });
  const rock = auto(['摇滚']), mix = auto(['电子', '国风']);
  assert.ok(['core', 'rail'].includes(manual[0].scene));
  assert.equal(rock[0].scene, 'pillars');
  assert.ok(['kaleido', 'orb', 'ripple'].includes(mix[0].scene));
  assert.deepEqual(manual, planShots(m, PULSE, 12, traits, off));
  assert.deepEqual(rock, auto(['摇滚']));
  for (const shots of [rock, mix, auto([])]) {
    assert.ok(shots.every(sh => !off.has(sh.scene)));
    assert.deepEqual(shots.map(s => [s.start, s.end, s.seed]), manual.map(s => [s.start, s.end, s.seed]));
    assert.ok(shots.slice(0, 4).every(s => s.scene === shots[0].scene && s.run?.end === shots[3].end));
  }
});

test('motifs recur only within eligible sections, carrying their own camera and seed', () => {
  const a = fixture(Array.from({ length: 72 }, (_, i) => i / 2));
  const first = { ...a.sections[0], start: 4, end: 16 }, second = { ...first, start: 16, end: 28 };
  const ids: SceneId[] = ['cards', 'rings', 'orb', 'canvas', 'ripple', 'orb', 'city', 'crystal'];
  const shots = ids.map((scene, i): Shot => ({ scene, variant: 'camera' + i, seed: i, section: i < 4 ? first : second,
    sectionIndex: i < 4 ? 0 : 1, start: 4 * i, end: 4 * i + 4 }));
  const old = shots.slice();
  placeMotifs(shots, new Map([[first, ['orb']], [second, ['city', 'orb']]]));
  assert.deepEqual(shots.map(s => s.seed), [0, 2, 1, 3, 5, 4, 6, 7]);
  assert.deepEqual(shots.map(s => s.variant), shots.map(s => 'camera' + s.seed));
  assert.deepEqual(shots.map(s => s.start), old.map(s => s.start));
  for (const i of [0, 3, 7]) assert.equal(shots[i], old[i]);
  const run = { start: 4, end: 16 };
  old[2] = { ...old[2], run };
  placeMotifs(old, new Map([[first, ['orb']]]));
  assert.equal(old[1].scene, 'rings');
  assert.equal(old[2].run, run);
});

test('a genre alone does not force drum-led entrances during rests or the outro', () => {
  const a = fixture(Array.from({ length: 64 }, (_, i) => i / 2));
  const s = a.sections[0], input = { genres: ['Rock'], lines: [] };
  assert.deepEqual(sceneHints(new Music(a), 'pulse', input).get(s), []);
  a.hits.kick = a.beats.map(t => [t, .86]);
  assert.equal(sceneHints(new Music(a), 'pulse', input).get(s)?.[0], 'pillars');
  s.energy = .02;
  assert.deepEqual(sceneHints(new Music(a), 'pulse', input).get(s), []);
  s.energy = .9; s.label = 'outro';
  assert.deepEqual(sceneHints(new Music(a), 'pulse', input).get(s), []);
});

test('auto stages a contrast once at a real bass return, with drum cuts and deliberate holds', () => {
  const beat = 60/174;
  const a = fixture(grid(80, beat));
  a.bpm = a.namedBpm = 174;
  const lift = beat*16;
  const sec = a.sections[0];
  a.sections = [
    { ...sec, label: 'build', end: lift, energy: .48 },
    { ...sec, start: lift, end: beat*48, energy: .95 },
    { ...sec, label: 'verse', start: beat*48, energy: .52 },
  ];
  a.hits.kick = a.beats.map(t => [t,.88]);
  a.hits.snare = [[lift,.79]];
  a.env.low = new Float32Array(Math.ceil(a.duration*a.env.fps)).fill(.78);
  const arrange = (off: string[] = [], genres = ['电子'], auto = true) =>
    planShots(new Music(a), PULSE, 12, { graphic: false, lyrics: false }, new Set(['canvas', ...off]),
      auto ? { genres, lines: [] } : undefined);
  const has = (shots: ReturnType<typeof arrange>) => shots.some(s => s.variant === 'release');
  const flat = arrange();
  assert.ok(!has(flat));
  a.env.low.fill(.03,Math.floor((lift-.45)*100),Math.floor(lift*100));
  const shots = arrange();
  assert.deepEqual(shots, arrange());
  const index = shots.findIndex(s => s.variant === 'release');
  assert.ok(index >= 2);
  assert.equal(shots[index-1].variant,'fold');
  near(shots[index].start, lift, .001);
  assert.ok(shots[index].end-lift >= 7*beat);
  const out = shots.findIndex(s => s.variant === 'depart');
  assert.ok(out > index + 3);
  for (const s of shots.slice(index,out+1)) {
    assert.ok(a.hits.kick.some(([at]) => Math.abs(at-s.start) < .001));
    assert.ok(s.end-s.start >= .235);
  }
  assert.ok(shots[out].end-shots[out].start >= 7*beat);
  shots.slice(1).forEach((s,i) => near(shots[i].end,s.start,.001));
  assert.deepEqual(shots.filter(s => s.sectionIndex === 2), flat.filter(s => s.sectionIndex === 2));
  assert.ok(!has(arrange(['core'])));
  assert.ok(!has(arrange(['rail'])));
  assert.ok(!has(arrange([],['国风'])));
  assert.ok(!has(arrange([],[],false)));
  a.hits.snare = [];
  assert.ok(!has(arrange()));
});
