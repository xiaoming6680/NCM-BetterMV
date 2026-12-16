// node --experimental-transform-types tools/eval-beat-tracking.ts
// Same artist split as train-tempo.py. No downloads, no metadata tempo hints.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { analyze } from '../src/analysis/index.ts';
import type { BeatThisInput } from '../src/analysis/beatthis.ts';

const root = 'dev/datasets/gtzan/';
type Track = { id: string; artist?: string; annotations: string[] };
const tracks: Track[] = JSON.parse(readFileSync(root + 'index.json', 'utf8'));
const jobs = tracks.filter(t => t.annotations.some(a => a.endsWith('.beats')) &&
  existsSync(root + 'bt/' + t.id + '.json') && existsSync(root + 'pcm/' + t.id + '.s16'));
const workers = 5;

function f1(ref: number[], est: number[], tolerance: number): number {
  let i = 0, j = 0, matched = 0;
  while (i < ref.length && j < est.length) {
    if (Math.abs(ref[i] - est[j]) <= tolerance + 1e-9) { matched++; i++; j++; }
    else if (ref[i] < est[j]) i++;
    else j++;
  }
  return 2 * matched / (ref.length + est.length || 1);
}

function evaluate(track: Track) {
  const { id, artist, annotations } = track;
  const hash = createHash('sha256').update((artist || id).toLowerCase()).digest();
  const test = hash.readUInt32BE(0) % 4 === 0;
  const annotation = annotations.find(a => a.endsWith('.beats'))!;
  const lines = readFileSync(root + annotation, 'utf8').trim().split(/\r?\n/).map(l => l.trim().split(/\s+/).map(Number));
  const beats = lines.map(l => l[0]), down = lines.filter(l => l[1] === 1).map(l => l[0]);
  const pcm = readFileSync(root + 'pcm/' + id + '.s16');
  const x = Float32Array.from(new Int16Array(pcm.buffer, pcm.byteOffset, pcm.length / 2), s => s / 32768);
  const beatThis: BeatThisInput = JSON.parse(readFileSync(root + 'bt/' + id + '.json', 'utf8'));
  const score = (a: Pick<BeatThisInput, 'beats' | 'downbeats'>) => [
    f1(beats, a.beats, .07), f1(beats, a.beats, .03), down.length ? f1(down, a.downbeats, .07) : NaN,
  ];
  const old = analyze(x, 22050, { beatThis, beatLevel: 'half' });
  const current = analyze(x, 22050, { beatThis });
  const times = new Set(current.beats);
  if (current.beats.some((t, i, b) => !Number.isFinite(t) || t < 0 || t > current.duration + .00005 || (i && t <= b[i - 1]))
    || current.downbeats.some(t => !times.has(t)) || current.beats.length !== current.beatInBar.length
    || current.tempo.some(v => !(Number.isFinite(v) && v > 0))) throw Error('Invalid timing for ' + id);
  return { test, fast: beats.length / current.duration * 60 >= 160, old: score(old), raw: score(beatThis), current: score(current) };
}

if (isMainThread) {
  if (!jobs.length) throw Error('No local GTZAN audio/activation pairs');
  const rows: ReturnType<typeof evaluate>[] = [];
  await Promise.all(Array.from({ length: workers }, (_, i) => new Promise<void>((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: i });
    w.on('message', r => rows.push(r));
    w.on('error', reject);
    w.on('exit', code => code ? reject(Error('Worker exit ' + code)) : resolve());
  })));
  if (rows.length !== jobs.length) throw Error('Incomplete evaluation');
  for (const [name, group] of Object.entries({ all: rows, dev: rows.filter(r => !r.test),
    test: rows.filter(r => r.test), fastTest: rows.filter(r => r.test && r.fast) })) {
    console.log(name, group.length, 'downbeat annotations', group.filter(r => Number.isFinite(r.old[2])).length);
    for (const key of ['old', 'raw', 'current'] as const) {
      console.log(key, 'F1@70, F1@30, downbeat F1@70', [0, 1, 2].map(i => {
        const v = group.map(r => r[key][i]).filter(Number.isFinite);
        return (v.reduce((a, b) => a + b, 0) / v.length).toFixed(5);
      }).join('  '));
    }
    console.log('improved/lower @70', group.filter(r => r.current[0] > r.old[0]).length,
      group.filter(r => r.current[0] < r.old[0]).length);
  }
} else {
  for (let i = workerData; i < jobs.length; i += workers) parentPort!.postMessage(evaluate(jobs[i]));
}
