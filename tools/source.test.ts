import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { Client } from '../src/plugin/client.ts';
import { getAudio, readCachedAudio, SourceError } from '../src/plugin/source.ts';

const id = 123456789;
const client = { storage: { cacheDir: 'X:/mock' }, store: { getState: () => ({}) } } as Client;
const sample = (size: number) => Uint8Array.from({ length: size }, (_, i) => (i * 37 + 11) & 255);
const audio = sample(1027);
const index = (size: number, end = size - 1) => JSON.stringify({ size, zone: [`0 ${end}`] });

// The file name describes the original bytes, even when the copy on disk is incomplete.
function entry(original: Uint8Array, idx = '', stored = original, quality = 999) {
  const hash = createHash('md5').update(original).digest('hex');
  const base = `X:/mock/Cache/${id}-${quality}-${hash}`;
  return { base, idx, blob: new Blob([stored.map(b => b ^ 0xa3)]) };
}

function cache(t: TestContext, ...files: ReturnType<typeof entry>[]) {
  const fs = {
    exists: async (path: string) => path === 'X:/mock/Cache',
    readDir: async () => files.map(f => f.base + '.uc'),
    readFileText: async (path: string) => files.find(f => f.base + '.idx' === path)?.idx ?? '',
    readFile: async (path: string) => files.find(f => f.base + '.uc' === path)!.blob,
  };
  Object.assign(globalThis, {
    window: { APP_CONF: { domain: 'https://mock.invalid' } },
    betterncm: { fs, app: { getDataPath: async () => 'X:/profile' } },
  });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'betterncm');
    Reflect.deleteProperty(globalThis, 'window');
  });
  return fs;
}

test('a complete index accepts a matching file but never a truncated one', async t => {
  const file = entry(audio, index(audio.length));
  cache(t, file);
  assert.deepEqual(await readCachedAudio(client, id), audio.buffer);
  file.blob = file.blob.slice(0, -1);
  assert.equal(await readCachedAudio(client, id), null);
});

for (const [kind, idx] of [['missing', ''], ['malformed', '{"size":'], ['stale', index(audio.length, 511)]]) {
  test(`a complete file with a ${kind} index can be verified from its name`, async t => {
    cache(t, entry(audio, idx));
    assert.deepEqual(await readCachedAudio(client, id), audio.buffer);
  });
}

test('without an index, both truncated and same-size corrupted copies are rejected', async t => {
  const damaged = audio.slice();
  damaged[511] ^= 1;
  cache(t, entry(audio, '', damaged), entry(audio, '', audio.slice(0, -1), 320));
  assert.equal(await readCachedAudio(client, id), null);
});

test('a bad high-quality copy does not hide the complete lower-quality copy', async t => {
  const low = sample(256);
  cache(t, entry(low, index(low.length), low, 128), entry(audio, index(audio.length), audio.slice(0, -1)));
  assert.deepEqual(await readCachedAudio(client, id), low.buffer);
});

function stream(t: TestContext, trial: boolean) {
  const requests: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init?: RequestInit) => {
    requests.push(url);
    if (url.startsWith('https://mock.invalid/api/song/enhance/player/url/v1?') && init?.credentials === 'include') {
      return Response.json({ data: [{ url: 'https://stream.invalid/audio', freeTrialInfo: trial ? { start: 0, end: 30 } : null }] });
    }
    if (url === 'https://stream.invalid/audio') return new Response(audio);
    throw new Error('Unexpected request');
  });
  return requests;
}

// Let promise continuations (including fetch response bodies) run between clock advances.
function clock(t: TestContext) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'] });
  return async (ms = 0) => {
    t.mock.timers.tick(ms);
    await new Promise<void>(resolve => setImmediate(resolve));
  };
}

const stalled = () => new Promise<never>(() => {});
function stalledStream(t: TestContext) {
  const signals: AbortSignal[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, init: RequestInit) => {
    signals.push(init.signal!);
    return stalled();
  });
  return signals;
}

test('a bad local copy falls back to the authorized stream', async t => {
  clock(t);
  cache(t, entry(audio, '', audio.slice(0, -1)));
  const requests = stream(t, false);
  assert.deepEqual(await getAudio(client, id, () => false), audio.buffer);
  assert.equal(requests[1], 'https://stream.invalid/audio');
});

test('a trial URL is never downloaded, even with no usable cache', async t => {
  const tick = clock(t);
  cache(t);
  const requests = stream(t, true);
  const failed = assert.rejects(getAudio(client, id, () => false), SourceError);
  await tick();
  await tick(30_000);
  await failed;
  assert.equal(requests.length, 1);
});

test('a stalled file bridge gives the stream a chance after 1.8 seconds', async t => {
  const tick = clock(t);
  t.mock.method(cache(t), 'readDir', stalled);
  const requests = stream(t, false);
  const result = getAudio(client, id, () => false);
  await tick(1799);
  assert.equal(requests.length, 0);
  await tick(1);
  assert.deepEqual(await result, audio.buffer);
});

test('a cache completed on the next poll wins and aborts a stalled stream', async t => {
  const tick = clock(t);
  const file = entry(audio, index(audio.length), audio.slice(0, -1));
  cache(t, file);
  const signals = stalledStream(t);
  const result = getAudio(client, id, () => false);
  await tick();
  file.blob = entry(audio).blob;
  await tick(2999);
  assert.equal(signals[0].aborted, false);
  await tick(1);
  assert.deepEqual(await result, audio.buffer);
  assert.equal(signals[0].aborted, true);
});

for (const state of ['index advances', 'becomes current', 'stale index'] as const) {
  test('prefetch avoids rereading a known partial file until ' + state, async t => {
    const tick = clock(t);
    const file = entry(audio, index(audio.length, 511), audio.slice(0, 512));
    const reads = t.mock.method(cache(t, file), 'readFile');
    stalledStream(t);
    let background = true;
    const result = getAudio(client, id, () => false, undefined, () => background);
    await tick();
    await tick(3000);
    assert.equal(reads.mock.callCount(), 1);
    file.blob = entry(audio).blob;
    if (state === 'index advances') file.idx = index(audio.length);
    if (state === 'becomes current') background = false;
    await tick(state === 'stale index' ? 9000 : 3000);
    assert.deepEqual(await result, audio.buffer);
    assert.equal(reads.mock.callCount(), 2);
  });
}

test('two stalled sources fail after 30 seconds and abort the request', async t => {
  const tick = clock(t);
  t.mock.method(cache(t), 'readDir', stalled);
  const signals = stalledStream(t);
  const failed = assert.rejects(getAudio(client, id, () => false), SourceError);
  await tick(1800);
  await tick(28_199);
  assert.equal(signals[0].aborted, false);
  await tick(1);
  await failed;
  assert.equal(signals[0].aborted, true);
});

test('cancelling aborts the stream and prevents further cache reads', async t => {
  const tick = clock(t);
  const reads = t.mock.method(cache(t), 'readDir');
  const signals = stalledStream(t);
  let cancelled = false;
  const failed = assert.rejects(getAudio(client, id, () => cancelled));
  await tick();
  assert.equal(signals[0].aborted, false);
  cancelled = true;
  await tick(1000);
  await failed;
  assert.equal(signals[0].aborted, true);
  await tick(30_000);
  assert.equal(reads.mock.callCount(), 1);
});
