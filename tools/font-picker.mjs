// node tools/font-picker.mjs — Edge, real fonts and both settings views. Set BMV_PLAYWRIGHT if needed.
import assert from 'node:assert/strict';
import { build } from 'vite';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { readFileSync } from 'node:fs';
const { chromium } = await import(pathToFileURL(process.env.BMV_PLAYWRIGHT ??
  path.resolve(import.meta.dirname, '../../NCM-BetterDownload/node_modules/playwright-core/index.mjs')).href);
const result = await build({
  configFile: false, publicDir: false, logLevel: 'error',
  build: { write: false, target: 'chrome91', lib: {
    entry: path.resolve(import.meta.dirname, '../src/plugin/ui.ts'), formats: ['iife'], name: 'controls',
  } },
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1200, height: 720 } });
  const errors = [];
  page.setDefaultTimeout(4500);
  page.on('pageerror', e => errors.push(e.message));
  await page.evaluate(() => {
    window.files = new Map();
    window.settings = { autoUpdate: false, lyricFont: 'song' };
    window.plugin = {
      getConfig: (k, def) => settings[k] ?? def,
      setConfig(k, v) { settings[k] = v; },
    };
    window.betterncm = {
      app: { getDataPath: async () => 'Z:\\test' },
      fs: {
        readFile: async p => files.get(p) ?? new Blob(),
        exists: async () => false, mkdir: async () => true,
        writeFile: async (p, b) => { if (window.fail) return false; files.set(p, b); return true; },
        remove: async p => files.delete(p),
      },
    };
    document.body.style.cssText = 'display:flex;gap:22px;background:#888;padding:10px';
  });
  await page.addScriptTag({ content: result[0].output[0].code });
  await page.evaluate(() => {
    window.mount = () => {
      document.querySelectorAll('.bmv-set').forEach(v => v.dispatchEvent(new Event('bmv-dispose')));
      document.body.replaceChildren();
      const config = controls.loadConfig();
      for (const compact of [false, true]) {
        const host = document.createElement('div');
        host.style.cssText = 'padding:16px;border-radius:16px;height:650px;overflow:auto;' +
          (compact ? 'width:322px;background:#222;color:white' : 'width:740px;background:white;color:black');
        const panel = controls.settingsView(config, () => {}, async () => null, compact, undefined, { fonts: async () => {} });
        host.append(panel);
        document.body.append(host);
        Array.from(panel.querySelectorAll('.bmv-side-item,.is-nav')).find(e => e.textContent.includes('歌词与对齐')).click();
      }
    };
    mount();
  });
  const panel = page.locator('.is-page .bmv-font');
  const small = page.locator('.is-compact .bmv-font');
  const sample = panel.locator('.bmv-font-sample');
  const note = page.locator('.is-page .bmv-font-note');
  const saved = () => page.evaluate(() => settings.lyricFont);
  const open = async (name, buffer) => {
    const pending = page.waitForEvent('filechooser');
    await page.locator('.is-compact [data-page=lyrics] .bmv-sec-h button').filter({ hasText: /导入字体|更换字体/ }).click();
    await (await pending).setFiles({ name, mimeType: 'application/octet-stream', buffer });
    await page.waitForFunction(() => !document.querySelector('.is-page .bmv-font button').disabled);
  };
  assert.match(await panel.innerText(), /宋体/);
  await panel.locator('button').click();
  assert.equal(await saved(), 'scene');
  assert.match(await small.innerText(), /随场景变化/);
  const face = () => sample.evaluate(el => getComputedStyle(el).fontFamily);
  const name = '中文字体样张.woff2';
  const one = readFileSync('public/fonts/MaShanZheng-Regular.woff2');
  await open(name, one);
  await sample.waitFor();
  const first = await saved(), family = await face();
  assert.match(family, /BMV-[a-f0-9]{32}/);
  assert.equal(await page.evaluate(() => files.size), 1);
  assert.equal(JSON.parse(first).name, name);
  if (process.env.BMV_FONT_PREVIEW) await page.screenshot({ path: process.env.BMV_FONT_PREVIEW });
  await open('坏字体.ttf', Buffer.from('not a font'));
  assert.match(await note.textContent(), /无法加载/);
  assert.equal(await saved(), first);
  await page.evaluate(() => { window.fail = true; });
  await open(name, one);
  assert.match(await note.textContent(), /无法保存/);
  assert.equal(await saved(), first);
  await page.evaluate(() => { window.fail = false; });
  await open(name, readFileSync('public/fonts/ZCOOLKuaiLe-Regular.woff2'));
  assert.notEqual(await face(), family);
  assert.equal(await page.evaluate(() => files.size), 1);
  const replacement = await saved();
  await panel.locator('button').click();
  assert.equal(JSON.parse(await saved()).enabled, false);
  await page.evaluate(() => mount());
  assert.equal(await sample.isVisible(), false);
  await small.locator('button').click();
  await sample.waitFor();
  assert.equal(await saved(), replacement);
  await page.evaluate(() => { files.clear(); mount(); });
  await page.waitForFunction(() => document.querySelector('.is-page .bmv-font-note').textContent.includes('无法读取'));
  assert.equal(await sample.isVisible(), false);
  await open('Latin Only.ttf', readFileSync('public/fonts/BodoniModa-o40-500.ttf'));
  await sample.waitFor();
  assert.deepEqual(errors, []);
  console.log('OK: legacy settings, two views, import, failed decode/write, same-name replacement, disable, restore, missing copy, TTF');
} finally { await browser.close(); }
