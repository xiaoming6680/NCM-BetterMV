import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { InstancedBufferGeometry, Mesh, Points } from 'three';
import { PlaybackMeter, rendererName } from '../src/plugin/performance.ts';
import { prepareTowers, Towers } from '../src/scenes/cityTowers.ts';

test('the context identifies the render device, including software fallback and hidden models', () => {
  const device = (raw: string) => rendererName({
    getExtension: () => raw ? { UNMASKED_RENDERER_WEBGL: 123 } : null,
    getParameter: () => raw,
  } as unknown as WebGLRenderingContext);
  assert.equal(device('ANGLE (NVIDIA, NVIDIA GeForce RTX 5070 Ti Laptop GPU Direct3D11 vs_5_0 ps_5_0, D3D11-32.0.15.8180)'), 'GeForce RTX 5070 Ti Laptop');
  assert.match(device('ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11, D3D11)'), /Intel Iris Xe/);
  assert.match(device('ANGLE (Google, Vulkan SwiftShader Device, Vulkan)'), /软件渲染/);
  assert.equal(device(''), '');
});

test('slow page and slow drawing are distinguished and the last incident survives recovery', () => {
  const meter = new PlaybackMeter();
  for (let t = 0; t <= 2000; t += 10) {
    if (t % 100 === 0) meter.gpu(0.88);
    if (t % 250 === 0) meter.progress(t);
    meter.tick(t, t % 100 ? null : 2, 0, 'test', true, '播放中');
    if (t < 2000) assert.equal(meter.incident, null);
  }
  const incident = meter.incident!;
  assert.deepEqual(meter.current, { state: '播放中', page: 100, drawn: 10, gap: 10, drawGap: 100, progressGap: 250, cpuMs: 2, gpuMs: 0.9, cap: 0, ahead: true, device: 'test' });
  assert.ok(incident.at > 0);
  for (let t = 2010; t <= 3000; t += 10) meter.tick(t, t % 40 ? null : 1, 0, 'test', false, '播放中');
  assert.equal(meter.incident?.drawn, 10);
  for (let t = 3010; t <= 4200; t += 10) meter.tick(t, 1, 0, 'test', false, '播放中');
  assert.equal(meter.current?.drawn, 100);
  meter.reset();
  assert.equal(meter.current, null);
  assert.equal(meter.incident, incident);
  for (let t = 0; t <= 2000; t += 100) meter.tick(t, 1, 0, 'other', false, '已暂停');
  assert.equal(meter.incident?.device, 'other');
  assert.equal(meter.incident?.gap, 100);
  assert.equal(meter.incident?.gpuMs, null);
});

test('pause, intentional cap, one-off stall and time spent hidden do not trigger a warning', () => {
  const meter = new PlaybackMeter();
  for (let i = 0; i <= 360; i++) meter.tick(i * 10, null, 0, 'test', false, '已暂停');
  for (let i = 0; i <= 360; i++) meter.tick(4000 + i * 10, i % 3 ? null : 1, 30, 'test', false, '播放中');
  meter.reset();
  meter.tick(18500, 1, 0, 'test', false, '播放中');
  meter.tick(19700, 1, 0, 'test', false, '播放中');
  for (let t = 19710; t <= 22000; t += 10) meter.tick(t, 1, 0, 'test', false, '播放中');
  assert.equal(meter.incident, null);
});

test('interrupted city preparation never publishes unfinished geometry', () => {
  const incomplete = prepareTowers();
  incomplete.next();
  incomplete.return();
  for (const _ of prepareTowers()) { /* normal load */ }
  const [towers, lights] = new Towers('', {}).group.children;
  assert.equal(((towers as Mesh).geometry as InstancedBufferGeometry).instanceCount, 21327);
  assert.equal((lights as Points).geometry.getAttribute('position').count, 13096);
  assert.equal(prepareTowers().next().done, true);
});

test('repeated frame stalls are recorded even with a high average, delayed progress alone is harmless', () => {
  const meter = new PlaybackMeter();
  for (let t = 0; t <= 4000; t += 5) {
    if (t % 270 === 0) meter.progress(t);
    const skip = t >= 2000 && t % 1000 >= 500 && t % 1000 < 600;
    meter.tick(t, skip ? null : 1, 0, 'test', false, '播放中');
    if (t < 4000) assert.equal(meter.incident, null);
  }
  const sample = meter.incident!;
  assert.equal(sample.drawn, 180);
  assert.equal(sample.gap, 5);
  assert.equal(sample.drawGap, 105);
  assert.equal(sample.progressGap, 270);
});

test('a dropped frame retries, consecutive failures stop, and reopening keeps a safe diagnosis', () => {
  const meter = new PlaybackMeter();
  const fail = () => meter.retryFrame(new TypeError('private detail'), 122.4, 'tunnel');
  assert.ok(fail());
  meter.frameReady();
  assert.ok(fail());
  meter.reset(); // visibility change
  assert.ok(fail());
  assert.equal(fail(), false);
  const record = meter.fault!;
  assert.equal(record.type, 'TypeError');
  assert.equal(record.scene, 'tunnel');
  assert.equal(record.time, 122.4);
  assert.equal(record.count, 3);
  assert.ok(!JSON.stringify(record).includes('private'));
  meter.frameReady();
  assert.equal(meter.fault, record);
  assert.ok(fail());
  assert.equal(meter.fault!.count, 1);
});
