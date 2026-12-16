// Reproduce the octave classifier with cached Beat This! outputs. No downloads.
import fs from 'node:fs';
import { Worker, isMainThread, workerData, parentPort } from 'node:worker_threads';
import { analyze } from '../src/analysis/index.ts';
import { octaveFeatures } from '../src/analysis/octave.ts';

const output = process.argv[2] ?? 'dev/datasets/octaves.json';
const datasets = ['giantsteps-tempo', 'gtzan'];
const jobs = datasets.flatMap(name => {
  const d = 'dev/datasets/' + name;
  return fs.readdirSync(d + '/bt').filter(f => f.endsWith('.json'))
    .map(file => ({ d, id: file.slice(0, -5) }));
});
const workers = 6;
if (isMainThread) {
  const rows: Record<string, number[]> = {};
  await Promise.all(Array.from({ length: workers }, (_, i) => new Promise<void>((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: i });
    worker.on('message', ({ id, features }) => { rows[id] = features; });
    worker.on('error', reject);
    worker.on('exit', code => code ? reject(new Error('Worker exit ' + code)) : resolve());
  })));
  fs.writeFileSync(output, JSON.stringify(rows, Object.keys(rows).sort()));
  console.log(Object.keys(rows).length, 'tracks');
} else {
  for (let j = workerData; j < jobs.length; j += workers) {
    const { d, id } = jobs[j];
    const file = d + '/pcm/' + id + '.s16';
    if (!fs.existsSync(file)) continue;
    const b = fs.readFileSync(file);
    const samples = Float32Array.from(new Int16Array(b.buffer, b.byteOffset, b.byteLength / 2), x => x / 32768);
    const bt = JSON.parse(fs.readFileSync(d + '/bt/' + id + '.json', 'utf8'));
    if (d.endsWith('giantsteps-tempo')) bt.drums = JSON.parse(fs.readFileSync(d + '/drums/' + id + '.json', 'utf8'));
    const a = analyze(samples, 22050, { beatThis: bt, baselineRhythm: true });
    parentPort!.postMessage({ id, features: octaveFeatures(a, bt) });
  }
}
