// node tools/overlay-exit.mjs — point BMV_PLAYWRIGHT at playwright-core/index.mjs if needed.
import assert from 'node:assert/strict';
import { build } from 'vite';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const { chromium } = await import(pathToFileURL(process.env.BMV_PLAYWRIGHT ??
  path.resolve(import.meta.dirname, '../../NCM-BetterDownload/node_modules/playwright-core/index.mjs')).href);
const result = await build({
  configFile: false, publicDir: false, logLevel: 'error',
  build: { write: false, target: 'esnext', lib: {
    entry: path.resolve(import.meta.dirname, '../src/plugin/ui.ts'), formats: ['iife'], name: 'controls',
  } },
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.evaluate(() => { window.plugin = { getConfig: (_, value) => value }; });
  await page.addScriptTag({ content: result[0].output[0].code });
  const checks = await page.evaluate(async () => {
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const volumes = [];
    const mv = new window.controls.Overlay({
      onClose: () => mv.hide(), settings: () => document.createElement('div'),
      onVolume: v => volumes.push(v),
    });
    const root = mv.root;
    const host = document.createElement('button');
    host.style.cssText = 'position:fixed;inset:0';
    document.body.append(host);
    const clear = () => !root.isConnected && document.elementFromPoint(60, 60) === host;
    // Simulate a stale layout that keeps the MV visible despite inline display:none.
    const style = document.createElement('style');
    style.textContent = '.bmv-root { display: block !important }';
    document.head.append(style);
    mv.show();
    await wait(360);
    const other = document.createElement('div');
    other.id = 'rnp-view';
    other.innerHTML = '<div style="width:17px"></div>';
    document.body.append(other);
    const covered = () => getComputedStyle(other).visibility === 'hidden' &&
      getComputedStyle(other).contentVisibility === 'visible' && other.firstChild.offsetWidth === 17;
    const lateMount = covered();
    other.replaceWith(other.cloneNode(true));
    const replacement = document.getElementById('rnp-view');
    const replaced = getComputedStyle(replacement).visibility === 'hidden';
    // Only the isolated page sees these changes, never the client's audio device.
    const speaker = root.querySelector('.bmv-vol button');
    const iconVisible = () => {
      const svg = speaker.querySelector('svg');
      const rect = svg.getBoundingClientRect();
      return rect.width > 0 && svg.getBBox().width > 0 &&
        speaker.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    };
    mv.volume(0.28);
    speaker.click();
    const muted = volumes[0] === 0 && iconVisible();
    speaker.click();
    const unmuted = volumes[1] === 0.28 && iconVisible();
    root.querySelector('button[aria-label="退出 MV"]').click();
    const restored = getComputedStyle(replacement).visibility === 'visible';
    await wait(390);
    const click = clear();
    mv.show();
    await wait(40);
    window.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', code: 'Escape'}));
    root.getAnimations().forEach(a => a.cancel());
    await wait(390);
    const cancelled = clear();
    mv.show();
    root.animate = () => new Animation();
    mv.hide();
    await wait(390);
    const stalled = clear();
    delete root.animate;
    mv.show();
    mv.hide();
    mv.show();
    await wait(390);
    const reopened = mv.visible && root.isConnected && document.querySelectorAll('.bmv-root').length === 1;
    mv.hide();
    await wait(390);
    return {lateMount, replaced, muted, unmuted, restored, click, cancelled, stalled, reopened, finalExit: clear()};
  });
  console.log(checks);
  assert.deepEqual(errors, []);
  assert.ok(Object.values(checks).every(Boolean), 'MV must relinquish input on exit');
} finally {
  await browser.close();
}
