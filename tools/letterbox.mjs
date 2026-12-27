// Render both the normal composition and the same camera without bars. Only the mask may differ.
import { build } from 'vite';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';

const { chromium } = await import(
  pathToFileURL(
    process.env.BMV_PLAYWRIGHT ??
      path.resolve(import.meta.dirname, '../../NCM-BetterDownload/node_modules/playwright-core/index.mjs')
  ).href
);
const entry = path.resolve(import.meta.dirname, '../src/app/player.ts');
const b = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  plugins: [
    {
      name: 'fixture',
      resolveId(id) {
        if (id.endsWith('test-entry.ts')) return entry.replaceAll('\\', '/') + '.fixture.ts';
      },
      load(id) {
        if (id.endsWith('player.ts.fixture.ts'))
          return `
    export {MvPlayer} from './player.ts';
    export {STYLES} from '../style/style.ts';
    export {CanvasTexture} from 'three';
    export {paletteFromImage} from '../render/palette.ts';
    export {localTempo} from '../analysis/index.ts';
    export {spreadWords} from '../lyrics/parse.ts';
  `;
      },
    },
  ],
  build: { write: false, target: 'chrome91', lib: { entry: 'test-entry.ts', formats: ['iife'], name: 'fixture' } },
});
const browser = await chromium.launch({
  channel: 'msedge',
  headless: true,
  args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1360, height: 1280 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.setContent('<div id="stage"></div>');
  await page.addScriptTag({ content: b[0].output[0].code });
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const { frames, badges, paintings } = await page.evaluate(() => {
    const { MvPlayer, STYLES, CanvasTexture, paletteFromImage, localTempo, spreadWords } = window.fixture;
    const box = document.querySelector('#stage');
    box.style.cssText = 'width:1280px;height:800px';
    const p = new MvPlayer(box, 1);
    p.hud.visible = false;
    const beats = Array.from({ length: 64 }, (_, i) => i * 0.5);
    const env = new Float32Array(3200).fill(0.25);
    const intro = { start: 0, end: 12, label: 'intro', energy: 0.45, group: 0, vocal: true };
    const verse = { ...intro, start: 12, end: 32, label: 'verse', group: 1 };
    const analysis = {
      version: 2,
      duration: 32,
      bpm: 120,
      meter: 4,
      beats,
      beatInBar: beats.map((_, i) => i % 4),
      meterPerBeat: beats.map(() => 4),
      tempo: localTempo(beats),
      downbeats: beats.filter((_, i) => i % 4 === 0),
      sections: [intro, verse],
      env: { fps: 100, rms: env, low: env, mid: env, high: env, onset: env },
      hits: { kick: [], snare: [], hat: [], accent: [] },
    };
    const cover = document.createElement('canvas');
    cover.width = cover.height = 128;
    const ctx = cover.getContext('2d');
    ctx.fillStyle = '#346db3';
    ctx.fillRect(0, 0, 128, 128);
    const palette = paletteFromImage(cover);
    const text = '天空中的星光';
    const lines = [{ start: 2, end: 9, text, words: spreadWords(text, 2, 9), timedWords: false }];
    const song = {
      id: 2,
      analysis,
      name: '测试标题',
      artists: ['演示'],
      duration: 32,
      lines,
      cover: new CanvasTexture(cover),
      coverPixels: ctx.getImageData(0, 0, 128, 128).data,
      coverSize: 128,
      palette,
    };
    const frames = [];
    for (const [scene, variant, w, h, t] of [
      ['ripple', 'face', 1280, 800, 6.9],
      ['cards', 'stack', 720, 1280, 2.0],
      ['cards', 'stack', 1280, 800, 2.0],
      ['ripple', 'face', 1280, 800, 8.8],
      ['ripple', 'face', 720, 1280, 6.9],
    ]) {
      box.style.cssText = 'width:' + w + 'px;height:' + h + 'px';
      p.resize();
      p.load(song, STYLES.ballad, new Set(), undefined, 'none', 0, 7, () => [
        { scene, variant, seed: 7, section: intro, sectionIndex: 0, start: 0, end: 10 },
        { scene, variant, seed: 8, section: verse, sectionIndex: 1, start: 10, end: 32 },
      ]);
      const frame = p.director.frame(t, 1 / 60, p.engine.aspect);
      const { scene: sc, fx, transition } = frame;
      const original = fx.letterbox;
      for (const k of [original, 0]) {
        p.engine.render(sc.scene, sc.camera, { ...fx, letterbox: k }, t, transition, null);
        const canvas = p.engine.renderer.domElement;
        const cut = document.createElement('canvas');
        cut.width = w > 1000 ? 760 : w;
        cut.height = w === 720 && scene === 'ripple' ? 500 : scene === 'cards' && w > 1000 ? 370 : Math.ceil(h * 0.29);
        cut.getContext('2d').drawImage(canvas, scene === 'cards' ? 0 : (cut.width - w) / 2, 0);
        const pixels = cut.getContext('2d').getImageData(0, 0, cut.width, cut.height).data;
        let ink = 0,
          first = cut.height;
        for (let i = 0; i < pixels.length; i += 4)
          if (pixels[i] > 150 && pixels[i + 1] > 150 && pixels[i + 2] > 150) {
            first = Math.min(first, Math.floor(i / 4 / cut.width));
            ink++;
          }
        frames.push({ scene, w, h, t, k, ink, first });
      }
    }
    // Exercise the WebGL badge and the encoder's HUD together, including the first cut.
    const badges = [];
    p.hud.visible = true;
    for (const [w, h] of [[720, 1280], [1080, 1920], [1920, 1080]]) {
      p.engine.fixedSize = { width: w, height: h };
      p.resize();
      p.load(song, STYLES.ballad, new Set(), undefined, 'none', 0, 7, () => [
        { scene: 'cards', variant: 'stack', seed: 7, section: intro, sectionIndex: 0, start: 0, end: 5 },
        { scene: 'ripple', variant: 'face', seed: 8, section: intro, sectionIndex: 0, start: 5, end: 32 },
      ]);
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const g = cv.getContext('2d', { willReadFrequently: true });
      for (const t of [1, 3.5, 6.5]) {
        const shot = p.frame(t, 1 / 60);
        g.drawImage(p.engine.renderer.domElement, 0, 0);
        p.hud.draw(g, w, h, 1 / 60);
        const s = h / 720;
        const lit = (x, y, width, height) => {
          const a = g.getImageData(w - x * s, y * s, width * s, height * s).data;
          let n = 0;
          for (let i = 0; i < a.length; i += 4) if (a[i] > 65 && a[i + 1] > 65 && a[i + 2] > 65) n++;
          return n;
        };
        badges.push({ w, h, t, scene: shot.scene, visible: p.director.sigil.group.visible,
          upper: lit(78, 17, 40, 21), lower: lit(78, 38, 40, 21), label: lit(155, 28, 70, 24) });
      }
    }
    // Read the actual composited ink: compare the same frame with and without
    // the inscription. Neither its translation nor the seal may enter the bars.
    const paintings = [];
    p.hud.visible = false;
    const longLine = '大风掠过群山奔向远方的小船逐渐从视线中消失';
    const poem = { ...song, lines: [{ start: 1, end: 8, text: longLine, words: spreadWords(longLine, 1, 7),
      translation: 'A small boat fades out of sight', timedWords: false }] };
    p.load(poem, STYLES.ink, new Set(), undefined, 'none', 0, 7, () => [
      { scene: 'ink', variant: 'panorama', seed: 7, section: intro, sectionIndex: 0, start: 0, end: 12 },
      { scene: 'ink', variant: 'rain', seed: 8, section: verse, sectionIndex: 1, start: 12, end: 32 },
    ]);
    for (const [w, h] of [[540, 960], [960, 540], [720, 720]]) {
      p.engine.fixedSize = { width: w, height: h };
      p.resize();
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const g = cv.getContext('2d', { willReadFrequently: true });
      // The title wash is in the overlay, drawn after the black bars.
      p.shots[0].variant = 'panorama';
      p.frame(1.5, 1 / 60);
      g.drawImage(p.engine.renderer.domElement, 0, 0);
      if (g.getImageData(w * .05, h * .92, 1, 1).data[0] > 70) throw Error('wash over lower bar');
      for (const variant of ['panorama', 'rain', 'bamboo', 'splash', 'scroll', 'bloom', 'mist']) {
        p.shots[0].variant = variant;
        const { scene, fx } = p.director.frame(6.9, 1 / 60, p.engine.aspect);
        const read = visible => {
          scene.layer.token.visible = visible;
          p.engine.render(scene.scene, scene.camera, fx, 6.9, null, null);
          g.drawImage(p.engine.renderer.domElement, 0, 0);
          return g.getImageData(0, 0, w, h).data;
        };
        const blank = read(false), pixels = read(true);
        let first = h, last = 0, top = h, bottom = 0, red = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          const y = Math.floor(i / 4 / w);
          if (blank[i] - pixels[i] > 45) {
            first = Math.min(first, y);
            last = Math.max(last, y);
          }
          if (y > .7 * h && y < .86 * h && i / 4 % w > w - .15 * h && pixels[i] > 125 && pixels[i] - pixels[i + 1] > 54) {
            red++;
            top = Math.min(top, y);
            bottom = Math.max(bottom, y);
          }
        }
        paintings.push({ w, h, variant, first, last, top, bottom, red, bars: fx.letterbox });
      }
    }
    return { frames, badges, paintings };
  });

  console.table(frames);
  console.table(badges);
  console.table(paintings);
  for (const a of paintings) {
    assert.equal(a.bars, 1);
    assert.ok(a.red > .002 * a.h ** 2 && a.bottom < .83 * a.h, 'seal missing or clipped in ' + a.variant);
    assert.ok(a.first > .128 * a.h && a.first < a.last && a.last < a.top,
      'inscription must fit between the top bar and the seal in ' + a.variant);
  }
  for (const b of badges) {
    const shown = b.w < b.h || b.scene !== 'cards';
    assert.equal(b.visible, shown, 'portrait export must include the armillary on the opening cards');
    if (shown) {
      assert.ok(b.upper > 12 && b.lower > 12, 'both halves of the armillary must be inside the HUD');
      if (b.scene === 'cards') assert.ok(b.label > 20, 'the opening badge needs its own readout');
    }
  }
  assert.deepEqual(errors, []);
  for (let i = 0; i < frames.length; i += 2) {
    const a = frames[i],
      b = frames[i + 1];
    assert.equal(a.k, 1);
    assert.ok(b.ink > 100, 'The control frame must show text');
    assert.ok(b.first > 0.128 * b.h + 2, a.scene + ' text crosses the top bar');
    assert.ok(a.ink >= b.ink * 0.98, a.scene + ' loses visible lettering under the bar');
  }
} finally {
  await browser.close();
}
