import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ProgressClock } from '../src/plugin/clock.ts';

function playback(t: import('node:test').TestContext) {
  let ms = 0;
  t.mock.method(performance, 'now', () => ms);
  const clock = new ProgressClock();
  const report = (at: number, position: number, id = '42_a') => {
    ms = at;
    clock.onProgress(id, position / 1000);
  };
  const read = (at: number) => {
    ms = at;
    return Math.round(clock.time() * 1000);
  };
  return { clock, report, read };
}

test('queued progress cannot stop or rewind a moving picture, even during the burst', t => {
  for (const count of [9, 20, 34]) {
    const { clock, report, read } = playback(t);
    for (let i = 0; i <= 10; i++) report(i * 30, i * 30);
    let start = 300;
    for (let batch = 0; batch < 12; batch++) {
      const end = start + count * 30;
      assert.equal(read(end - 1), end + 4);
      assert.equal(clock.playing, true);
      for (let i = 1; i <= count; i++) {
        report(end, start + i * 30);
        assert.equal(read(end), end + 5);
      }
      start = end;
    }
  }
});

test('start in a burst, then keep phase under jitter without losing the output delay', t => {
  const { report, read, clock } = playback(t);
  clock.offset = 0.2;
  for (let n = 1; n <= 30; n++) {
    for (let i = 0; i < 9; i++) report(n * 270 + i, n * 270 - (8 - i) * 30);
    assert.ok(Math.abs(read(n * 270 + 10) - n * 270 - 15) < 25);
  }
  assert.ok(Math.abs(clock.time() - clock.now() - 0.2) < 1e-6);
});

test('seek, track change, pause and resume take precedence over extrapolation', t => {
  const { report, read, clock } = playback(t);
  for (let i = 0; i <= 10; i++) report(i * 30, 5000 + i * 30);
  report(530, 2000);
  assert.equal(read(530), 2005);
  report(560, 40000);
  assert.equal(read(560), 40005);
  clock.seek(10);
  assert.equal(read(560), 10000);
  report(600, 20, '99_b');
  assert.equal(clock.songId, 99);
  assert.equal(read(600), 25);
  clock.onState('', '', 0);
  for (let i = 1; i <= 24; i++) report(605, 20 + i * 30, '99_b');
  assert.equal(clock.playing, false);
  clock.seek(22);
  assert.equal(read(4000), 22000);
  clock.resume();
  report(4040, 22040, '99_b');
  assert.equal(read(4100), 22105);
});

test('no updates, repeated positions and genuinely delayed playback cannot run away', t => {
  const { report, read, clock } = playback(t);
  assert.equal(read(100), 0);
  report(200, 1000);
  assert.ok(read(500) <= 1205);
  for (let i = 1; i <= 12; i++) report(500 + i * 30, 1300 + i * 30);
  const stopped = read(2250);
  assert.ok(stopped <= 2915);
  assert.equal(read(4250), stopped);
  assert.equal(clock.playing, false);
  report(4300, 1700);
  for (let i = 1; i <= 50; i++) report(4300 + i * 30, 1700);
  assert.ok(read(5800) <= 1905);
  assert.equal(clock.playing, false);
  for (let i = 1; i <= 20; i++) report(5800 + i * 30, 1700 + i * 30);
  for (let i = 1; i <= 55; i++) report(6800 + i * 30, 2300 + i * 30);
  assert.ok(Math.abs(read(8450) - 3955) < 15);
});

test('a long first batch must catch up before settling into normal smoothing', t => {
  const { report, read } = playback(t);
  for (let i = 0; i <= 15; i++) report(450 + i * 6, i * 30);
  assert.ok(Math.abs(read(540) - 455) < 20);
  report(600, 510);
  assert.ok(Math.abs(read(610) - 525) < 20);
});

test('a burst arriving late after pause is not a resumed stream', t => {
  const { report, read, clock } = playback(t);
  for (let i = 0; i <= 10; i++) report(i * 30, i * 30);
  clock.onState('', '', 0);
  for (let i = 1; i <= 25; i++) report(1030 + i, 300 + i * 30);
  assert.equal(read(1200), 305);
  assert.equal(clock.playing, false);
  // If PlayState is missing, a sustained stream must still be able to recover.
  for (let i = 1; i <= 24; i++) report(1200 + i * 30, 1200 + i * 30);
  assert.equal(clock.playing, true);
  assert.ok(Math.abs(read(1920) - 1925) < 10);
});
