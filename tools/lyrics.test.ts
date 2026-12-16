// node --experimental-transform-types --test tools/lyrics.test.ts
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNeteaseLyric, tokenize } from '../src/lyrics/parse.ts';
import { LyricTrack } from '../src/director/lyrics.ts';
import { lineCues, wordFlight, type LineCue } from '../src/director/lyricMotion.ts';
import type { FrameCtx, SceneInit, Shot } from '../src/scenes/types.ts';
import { BlackHole } from '../src/scenes/blackhole.ts';
import { Color, Vector3 } from 'three';
import { chunksOf, LyricGates } from '../src/scenes/lyricSpace.ts';
import { audioLines, resolvedLines } from '../src/lyrics/source.ts';
import { readSongs, styleOf, timingOf } from '../src/plugin/songOptions.ts';
import { fontPreset } from '../src/render/text.ts';

test('each scene varies entrances and exits, using only the playback seed and the line time', () => {
  const lines = Array.from({length:60}, (_,i) => ({start:i*3, end:i*3+2, text:'A', words:[], timedWords:true}));
  const shots = [{scene:'core',start:0}, {scene:'ink',start:60}, {scene:'poster',start:120}] as Shot[];
  const plan = (seed:number) => lineCues(lines, shots, seed, i=>3*i+2);
  const a = plan(11);
  assert.deepEqual(a, plan(11));
  assert.notDeepEqual(a, plan(12));
  for (const key of ['enter','leave'] as const) {
    for (let i=1;i<a.length;i++) assert.notEqual(a[i][key],a[i-1][key]);
    assert.ok(a.slice(0,20).some(c=>c[key]==='scatter'));
    assert.ok(a.slice(20,40).every(c=>['wind','rise','arc','fall'].includes(c[key])));
    assert.ok(a.slice(40).every(c=>['split','rise','fall','wind'].includes(c[key])));
  }
  const track = new LyricTrack(lines);
  track.arrange(shots, 11);
  const pose = (t:number) => track.motion(track.state(0,t));
  const start = pose(.25);
  pose(6);
  assert.deepEqual(start, pose(.25));
});

test('scattered letters approach from all quadrants, hold together and separate on exit', () => {
  const cue:LineCue = {enter:'scatter',leave:'scatter',phase:.71,sign:-1,gain:1};
  for (const [age,exit] of [[0,0],[1,.65]]) {
    const positions = Array.from({length:12},(_,i)=>wordFlight(cue,i,age,exit));
    assert.equal(new Set(positions.map(v=>[Math.sign(v.x),Math.sign(v.y)].join())).size,4);
  }
  assert.deepEqual(wordFlight(cue,1,1,0), {x:0,y:0,turn:0});
  assert.deepEqual(wordFlight({...cue,gain:0},1,.05,.65), {x:0,y:0,turn:0});
});

test('a sustained line floats, clears the next line and returns to the same pose after a seek', () => {
  const line = { text:'A', start:1, end:6, timedWords:true, words:[{text:'A', start:1, end:6}], translation:'B' };
  const track = new LyricTrack([line]);
  const sample = (t: number) => track.motion(track.visible(t)[0]);
  const held = sample(2);
  assert.ok(sample(1).y < sample(1.3).y);
  assert.ok(Math.abs(held.x - sample(4).x) + Math.abs(held.y - sample(4).y) > .015);
  assert.ok(sample(7).lift > .85);
  assert.deepEqual(sample(2), held);
  for (let i = 0; i < 390; i++) {
    const st = track.visible(.5 + i/60)[0];
    const m = track.motion(st);
    assert.ok(Math.abs(m.x) < .04 && Math.abs(m.y) < .051 && m.lift <= 1);
    assert.deepEqual(track.motion(st), m);
  }
});

test('black hole keeps the near lyric arc and translation in view even at the top camera and beat zoom', () => {
  const lyrics = new LyricTrack([]);
  const init = {
    lyrics, aspect: 1.53, seed: 222,
    palette: { ink: new Color(0), paper: new Color(0xffffff), signal: new Color(0xffccff), accent: new Color(0x4737bd) },
    music: { downbeats: [], env: () => .5, visual: { progress: (t:number) => t/10, seconds: (t:number) => t } },
  } as unknown as SceneInit;
  const scene = new BlackHole(init, 'ballad');
  const band = scene.scene.children.find(c => c.userData.lyrics)!;
  try {
    for (const aspect of [9/16, 1, 1797/1175, 16/9, 21/9]) {
      scene.resize(aspect);
      for (const variant of ['edge','tilt','top']) for (const t of [0,5,10]) {
        const shot = { variant, start:0, end:10, seed:222, section:{energy:.7, label:'chorus'} } as Shot;
        scene.update({ t, shot, lyrics, music:init.music, fx:{} } as FrameCtx);
        const cam = scene.camera;
        cam.zoom = 1.15;
        cam.updateProjectionMatrix();
        band.updateMatrixWorld(true);
        const az = Math.atan2(cam.position.x,cam.position.z);
        for (const y of [0, -.34*1.25]) {
          const p = new Vector3(3*Math.sin(az),y,3*Math.cos(az)).applyMatrix4(band.matrixWorld).project(cam);
          assert.ok(Math.abs(p.x) < .15 && p.y > -.89 && p.y < -.2 && p.z < 1 && p.z > -1,
            `${variant} at ${aspect}: ${p.toArray()}`);
        }
      }
    }
  } finally { scene.dispose(); }
});

test('late audio can move several lines past their former neighbours together', () => {
  const lines = [2,5,8].map((start, i) => ({
    start, end:start+1, text:String(i), translation:String(i+3),
    words:[{start,end:start+.3,text:String(i)}], timedWords:true,
  }));
  const work = audioLines(lines, null, 16, true);
  const out = resolvedLines(lines, work, {version:2, id:1, lines: [5.2,8.2,11.2].map(anchor => ({
    // Sustain to the following cue so the outgoing and entering lines overlap.
    anchor, conf:.65, words:[[anchor,anchor+2.7] as [number,number]],
  }))}, true)!;
  assert.deepEqual(out.map(l => l.start), [5.2,8.2,11.2]);
  assert.deepEqual(out.map(l => l.words[0].start), out.map(l => l.start));
  assert.deepEqual(lines.map(l => l.start), [2,5,8]);
  assert.deepEqual(out.map(l => l.translation), ['3','4','5']);
  const track = new LyricTrack(out);
  assert.equal(track.current(5.05), null);
  assert.deepEqual(track.visible(8.05).map(l => l.index), [0,1]);
  assert.equal(track.current(8.05)?.index, 0);
  assert.equal(track.current(8.2)?.index, 1);
});

test('automatic verification leaves reliable native rows untouched, including at a fallback boundary', () => {
  const original = [4,7,10].map((start,i) => ({
    start,end:start+.5,text:String(i),words:[{start,end:start+.5,text:String(i)}], timedWords:true,
  }));
  const verify = (second: number | undefined) => resolvedLines(original, audioLines(original, null, 15, true), {
    version:2, id:1, lines:[
      {words:[[4.3,4.5]],conf:.71},
      {words:[[second ?? 7.1,(second ?? 7.1)+.4]],conf:.7,anchor:second},
      {words:[null],conf:null},
    ],
  }, true);
  assert.equal(verify(undefined), null);
  assert.equal(verify(3.5), null);
  assert.equal(verify(11), null);
  const kept = verify(5.1)!;
  assert.equal(kept[0],original[0]);
  assert.equal(kept[1].start,5.1);
  assert.equal(kept[2],original[2]);
});

test('phonetic hints follow the matching cue without replacing the display text', () => {
  const doc = {lrc:{lyric:'[00:02.00]漢字かな\n[00:05.00]テスト'},romalrc:{lyric:'[00:02.10]kanji kana\n[00:09.00]other'}};
  const original = parseNeteaseLyric(doc,10);
  const work = audioLines(original,doc,10,true);
  assert.equal(work[0].reading,'kanji kana');
  assert.equal(work[1].reading,undefined);
  assert.equal(work[0].text,original[0].text);
  assert.equal(original[0].reading,undefined);
});

test('rapid lyrics suppress large sweeps and a late syllable can move aside before fading', () => {
  const lines = [0,.08,.16,2,3].map(start => ({start,end:start+.08,text:'X',timedWords:true,words:[{text:'X',start,end:start+.08}]}));
  lines[3].words.push({text:'Y',start:2.99,end:3.1});
  lines[3].end=3.1;
  const track = new LyricTrack(lines);
  const fast = track.motion(track.state(1,.09));
  assert.ok(fast.x === 0 && fast.y === 0);
  const old = track.visible(2.99).find(s => s.index === 3)!;
  assert.equal(old.exit, 0);
  assert.ok(track.motion(old).lift > .9);
  assert.deepEqual(track.visible(2.99).map(s=>s.index), [3,4]);
});

test('song overrides are isolated, with no free-form fonts or invalid options', () => {
  const c = { style: 'ink' as const, songs: readSongs('{"1":{"style":"word","timing":"audio"},"2":{"style":"unknown","timing":3},"3":{"timing":"original"}}') };
  assert.equal(styleOf(c, 1), 'word');
  assert.equal(styleOf(c, 2), 'ink');
  assert.equal(timingOf(c, 1), 'audio');
  assert.equal(timingOf(c, 2), 'auto');
  assert.equal(timingOf(c, 3), 'original');
  assert.deepEqual(readSongs('broken'), {});
  assert.equal(fontPreset('pingfang'), 'pingfang');
  assert.equal(fontPreset('custom.ttf'), 'scene');
  assert.equal(fontPreset('constructor'), 'scene');
});

test('audio override can retime YRC using LRC anchors, retaining rejected lines and original text', () => {
  const doc = { lrc: { lyric: '[00:01]甲乙\n[00:03]丙' }, yrc: { lyric: '[1600,1300](1600,200,0)甲(1800,300,0)乙\n[3300,600](3300,600,0)丙' } };
  const original = parseNeteaseLyric(doc, 5), job = audioLines(original, doc, 5);
  assert.equal(job[0].start, 1);
  assert.ok(job.every(l => !l.timedWords));
  const found = resolvedLines(original, job, { version: 1, id: 2, lines: [
    { conf: 0.6, words: [[1.1, 1.3], [1.6, 1.8]] }, { conf: 0, words: [[3, 3.6]] },
  ] })!;
  assert.equal(found[0].words[0].start, 1.1);
  assert.equal(original[0].words[0].start, 1.6);
  assert.equal(found[1], original[1]);
  assert.equal(found[1].start, 3.3);
  assert.equal(resolvedLines(original, audioLines(original, null, 5), { version: 1, id: 2, lines: [] }), null);
});

test('keyword effects use phrase boundaries, with one burst per word', () => {
  const lines = parseNeteaseLyric({ lrc: { lyric: '[00:01]模糊 火焰 爆破\n[00:06]firewall burning blur explosion\n[00:11]火车' } }, 20);
  assert.deepEqual(lines[0].words.map(w => w.effect), ['blur', 'blur', 'heat', 'heat', 'burst', undefined]);
  assert.deepEqual(lines[1].words.map(w => w.effect), [undefined, 'heat', 'blur', 'burst']);
  assert.equal(lines[2].words[0].effect, undefined);
});

test('nine motion cues keep CJK syllables and avoid matching fragments of English words', () => {
  const names = ['ice', 'lightning', 'shatter', 'fall', 'wave', 'heartbeat', 'shake', 'dissolve', 'glitch'];
  const words = ['冰冻 闪电 破碎 坠落 水波 心跳 震动 消散 乱码', 'frozen lightning shattered falling ripple heartbeat shake dissolve glitch'];
  for (const text of words) {
    const [line] = parseNeteaseLyric({ lrc: { lyric: '[00:01]' + text } }, 13);
    assert.deepEqual([...new Set(line.words.map(w => w.effect))], names);
  }
  const [plain] = parseNeteaseLyric({ lrc: { lyric: '[00:00]nice waterfall milkshake' } }, 5);
  assert.ok(plain.words.every(w => !w.effect));
  for (const font of ['huangyou', 'mashan', 'kuaile', 'source']) assert.equal(fontPreset(font), font);
});

test('instrumental labels and stale timestamps do not fill the break', () => {
  const rows = parseNeteaseLyric({ lrc: { lyric: '[00:01]甲乙\n[00:12]*（Drop）*\n[00:16]【间奏】\n[00:20]丙丁' } }, 24);
  assert.equal(rows.length, 2);
  assert.equal(new LyricTrack(rows).visible(6).length, 0);
  const timed = parseNeteaseLyric({ yrc: { lyric: '[1000,16000](1000,200,0)甲(1200,300,0)乙\n[18000,5200](18000,5200,0)丙' } }, 24);
  const track = new LyricTrack(timed);
  assert.equal(track.visible(6).length, 0);
  assert.equal(track.visible(23).length, 1);
});

test('fast endings stay readable beside the new line and stop at a scene change', () => {
  const lines = parseNeteaseLyric({ yrc: { lyric: '[1000,1500](1000,1450,0)甲(2450,50,0)乙\n[2500,1000](2500,1000,0)丙' } }, 5);
  const track = new LyricTrack(lines);
  assert.equal(track.visible(2.45)[0].exit, 0);
  assert.deepEqual(track.visible(2.56).map(s => s.index), [0, 1]);
  assert.equal(track.visible(2.9).length, 1);
  track.sceneStart = 2.5;
  assert.deepEqual(track.visible(2.56).map(s => s.index), [1]);
});

test('English beside a Chinese noun does not break it across neon signs', () => {
  const lines = parseNeteaseLyric({ lrc: { lyric: '[00:01]OK图书馆' } }, 8);
  assert.deepEqual(chunksOf(new LyricTrack(lines)).map(c => c.words), [[0], [1, 2, 3]]);
});

const lrc = (rows: Array<[number, string]>) => rows.map(([t, s]) => {
  const m = Math.floor(t / 60), sec = (t % 60).toFixed(2).padStart(5, '0');
  return `[${String(m).padStart(2, '0')}:${sec}]${s}`;
}).join('\n');

test('words joined by a comma or full stop with no space are two words (issue #5)', () => {
  assert.deepEqual(tokenize('Thursday,October 22nd'), ['Thursday,', 'October', '22nd']);
  assert.deepEqual(tokenize('end.Start again'), ['end.', 'Start', 'again']);
  assert.deepEqual(tokenize('wait...what'), ['wait...', 'what']);
  assert.deepEqual(tokenize('Stop!Go?Now;then:here'), ['Stop!', 'Go?', 'Now;', 'then:', 'here']);
  assert.deepEqual(tokenize('Hello，world'), ['Hello，', 'world']);
});

test('marks inside a word, a number or an abbreviation do not split it', () => {
  assert.deepEqual(tokenize("don't rock'n'roll"), ["don't", "rock'n'roll"]);
  assert.deepEqual(tokenize('U.S.A. a.m. e-mail AC/DC'), ['U.S.A.', 'a.m.', 'e-mail', 'AC/DC']);
  assert.deepEqual(tokenize('1,000 at 10:30 is 3.14'), ['1,000', 'at', '10:30', 'is', '3.14']);
});

test('CJK stays a character a word, punctuation joining its neighbour', () => {
  assert.deepEqual(tokenize('你好，世界'), ['你', '好，', '世', '界']);
  assert.deepEqual(tokenize('“你”好'), ['“你”', '好']);
});

test('word-timed lyrics split joined words too, sharing the piece’s time', () => {
  const yrc = '[1000,3000](1000,800,0)Thursday,October (1800,600,0)22nd';
  const [line] = parseNeteaseLyric({ yrc: { lyric: yrc }, lrc: { lyric: '[00:01.00]Thursday,October 22nd' } }, 10);
  assert.deepEqual(line.words.map(w => w.text), ['Thursday,', 'October', '22nd']);
  assert.equal(line.words[0].start, 1);
  assert.ok(line.words[1].start > 1 && line.words[1].start < 1.8);
  assert.equal(line.words[1].end, 1.8);
  assert.equal(line.words[2].start, 1.8);
  // Pieces of one word, not parted by a space, still join; a piece ending in a comma does not join the next.
  const yrc2 = '[1000,3000](1000,300,0)Pas(1300,300,0)tell (1600,300,0)is,(1900,300,0)blue';
  const [l2] = parseNeteaseLyric({ yrc: { lyric: yrc2 } }, 10);
  assert.deepEqual(l2.words.map(w => w.text), ['Pastell', 'is,', 'blue']);
});

test('a line typed out over quick steps is one line, its words coming in as typed (issue #5)', () => {
  const lines = parseNeteaseLyric({ lrc: { lyric: lrc([[10, 'Thu'], [10.1, 'Thursday,'], [10.2, 'Thursday, Octo'], [10.3, 'Thursday, October'], [10.45, 'Thursday, October 22nd'], [12, 'Next line here']]) } }, 20);
  assert.equal(lines.length, 2);
  const [typed] = lines;
  assert.equal(typed.typed, true);
  assert.equal(typed.timedWords, false);
  assert.equal(typed.text, 'Thursday, October 22nd');
  assert.deepEqual(typed.words.map(w => w.text), ['Thursday,', 'October', '22nd']);
  assert.deepEqual(typed.words.map(w => w.start), [10, 10.2, 10.45]);
  assert.equal(typed.start, 10);
  assert.ok(typed.end > 10.45 && typed.end <= 12);
  assert.equal(lines[1].typed, undefined);
});

test('a typed line that blinks, is cut back or has its last word changed stays one line, shown at its fullest', () => {
  const blink = parseNeteaseLyric({ lrc: { lyric: lrc([[1, 'Credits roll now.'], [1.17, 'Credits roll'], [1.34, 'Credits roll now.'], [1.51, 'Credits roll'], [3, 'Done']]) } }, 10);
  assert.deepEqual(blink.map(l => l.text), ['Credits roll now.', 'Done']);
  const count = parseNeteaseLyric({ lrc: { lyric: lrc([[1, 'Thank you (x1)'], [1.17, 'Thank you (x2)'], [1.34, 'Thank you (x3)'], [3, 'Done']]) } }, 10);
  assert.deepEqual(count.map(l => l.text), ['Thank you (x3)', 'Done']);
  // The changed word is shown from when its final form is typed, not before.
  assert.deepEqual(count[0].words.map(w => w.start), [1, 1, 1.34]);
});

test('quick lines that do not type one another out, and slow ones that do, stay apart', () => {
  const quick = parseNeteaseLyric({ lrc: { lyric: lrc([[1, 'one'], [1.1, 'two'], [1.2, 'three']]) } }, 10);
  assert.equal(quick.length, 3);
  const slow = parseNeteaseLyric({ lrc: { lyric: lrc([[1, 'I love you'], [4, 'I love you more']]) } }, 10);
  assert.deepEqual(slow.map(l => l.text), ['I love you', 'I love you more']);
  assert.ok(slow.every(l => !l.typed));
  // A word chanted again and again is sung each time; a letter repeated every 0.08 s is typed.
  const chant = parseNeteaseLyric({ lrc: { lyric: lrc([[1, 'Go!'], [1.2, 'Go!'], [1.5, 'Go!'], [1.8, 'Remember me'], [2.1, 'Remember me']]) } }, 10);
  assert.equal(chant.length, 5);
  const stutter = parseNeteaseLyric({ lrc: { lyric: lrc([[1, 'I'], [1.08, 'I'], [1.16, 'I'], [1.24, "I'm here"]]) } }, 10);
  assert.deepEqual(stutter.map(l => l.text), ["I'm here"]);
});

test('lines a fraction of a second apart: the line being sung is on screen, not only lines still to come (issue #5)', () => {
  const quick = Array.from({ length: 40 }, (_, i) => ({ start: 10 + i * 0.17, end: 10 + (i + 1) * 0.17, text: `w${i}`, words: [{ text: `w${i}`, start: 10 + i * 0.17, end: 10 + (i + 1) * 0.17 }], timedWords: false }));
  const track = new LyricTrack(quick);
  for (let t = 10.5; t < 16; t += 0.01) {
    const sung = quick.findIndex((l, i) => l.start <= t + 0.005 && (quick[i + 1]?.start ?? Infinity) > t + 0.005);
    const shown = track.visible(t);
    const st = shown.find(s => s.index === sung), into = (t - quick[sung].start) / 0.17;
    // Whole through most of its span; at its very end it fades as the next comes in.
    const say = `at ${t.toFixed(2)} line ${sung} is sung, shown ${shown.map(s => `${s.index}(${s.age.toFixed(2)}, ${s.exit.toFixed(2)})`).join(' ')}`;
    assert.ok(st && st.exit < 1, say);
    if (into < 0.7) assert.equal(st.exit, 0, say);
    assert.ok(shown.every(s => s.index <= sung + 1), `at ${t.toFixed(2)} a line two ahead is shown`);
  }
});

test('a typed line stays whole until its last word has been on screen, even when that word comes just before the next line', () => {
  const lines = [
    { start: 10, end: 11.4, text: 'a b c', words: [{ text: 'a', start: 10, end: 10.8 }, { text: 'b', start: 10.8, end: 11.2 }, { text: 'c', start: 11.2, end: 11.4 }], timedWords: false, typed: true },
    { start: 11.4, end: 13, text: 'd', words: [{ text: 'd', start: 11.4, end: 13 }], timedWords: false },
  ];
  const track = new LyricTrack(lines);
  const at = (t: number) => track.visible(t).find(s => s.index === 0);
  assert.equal(at(11.25)?.exit, 0);
  assert.ok(at(11.38)!.exit > 0);
});

test('lines seconds apart keep the half-second lead and the 0.3 s exit', () => {
  const slow = [0, 3, 6].map((s, i) => ({ start: s, end: s + 2.5, text: `l${i}`, words: [], timedWords: false }));
  const track = new LyricTrack(slow);
  assert.equal(track.leadOf(1), 0.5);
  assert.equal(track.exitOf(1), 0.3);
  assert.equal(track.leaveAt(0), 3 - 0.32);
  assert.deepEqual(track.visible(2.6).map(s => s.index), [0, 1]);
});

test('ordinary lyrics are not affected', () => {
  const lines = parseNeteaseLyric({ lrc: { lyric: lrc([[1, 'I walk alone'], [5, 'Under the sky, again']]) } }, 10);
  assert.deepEqual(lines.map(l => l.words.map(w => w.text)), [['I', 'walk', 'alone'], ['Under', 'the', 'sky,', 'again']]);
});

test('words that name a colour are set in it; the same characters in other words are not', () => {
  const colored = (text: string) => {
    const [line] = parseNeteaseLyric({ lrc: { lyric: lrc([[1, text]]) } }, 10);
    return line.words.filter(w => w.color).map(w => w.text.replace(/[\p{P}]/gu, '')).join(' ');
  };
  assert.equal(colored('我看见蓝色的天'), '蓝 色');
  assert.equal(colored('深蓝的海和火红的云'), '深 蓝 火 红');
  assert.equal(colored('白云飘过 我明白了'), '白');
  assert.equal(colored('青春的青山'), '青');
  assert.equal(colored('粉丝送我粉红的花'), '粉 红');
  assert.equal(colored('金钱买不到金色的光'), '金 色');
  assert.equal(colored('Blue skies, golden hair, RED,dawn'), 'Blue golden RED');
  assert.equal(colored('Read the news, I feel blue'), 'blue');
  assert.equal(colored('真っ赤なピンクの花'), '真 っ 赤 ピ ン ク');
  assert.equal(colored('黑夜'), '');
  assert.equal(colored('是纯白色的'), '纯 白 色');
  const [line] = parseNeteaseLyric({ lrc: { lyric: lrc([[1, '蓝色 green']]) } }, 10);
  assert.ok(line.words.every(w => /^#[0-9a-f]{6}$/.test(w.color!)));
  assert.notEqual(line.words[0].color, line.words[2].color);
});

test('lyric gates can hand off to an empty foreground track after warm-up and while seeking', () => {
  const word = { text: 'A', start: 120, end: 121 };
  const lines = [{ ...word, timedWords: true, words: [word] }];
  const warm = new LyricTrack(lines), live = new LyricTrack(lines), hidden = new LyricTrack([]);
  // Only scan the index here. Visible signs need a browser canvas.
  warm.sceneStart = live.sceneStart = 122;
  for (const whole of [false, true]) {
    const gates = new LyricGates({} as ConstructorParameters<typeof LyricGates>[0], { style: 'hook', em: 1, maxW: 3, whole });
    for (const track of [warm, hidden, live, hidden, warm]) {
      gates.update(track, 122, 1, () => assert.fail('a suppressed chunk became visible'));
      gates.update(track, 119, 1, () => assert.fail('a future chunk became visible'));
      assert.equal(gates.group.children.length, 0);
    }
  }
});
