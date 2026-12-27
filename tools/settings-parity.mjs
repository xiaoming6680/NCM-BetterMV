// node tools/settings-parity.mjs — both settings surfaces with one persistent BetterNCM view.
import assert from 'node:assert/strict';
import { build } from 'vite';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const { chromium } = await import(
  pathToFileURL(
    process.env.BMV_PLAYWRIGHT ??
      path.resolve(import.meta.dirname, '../../NCM-BetterDownload/node_modules/playwright-core/index.mjs')
  ).href
);
const result = await build({
  configFile: false,
  publicDir: false,
  logLevel: 'error',
  build: {
    write: false,
    target: 'esnext',
    lib: {
      entry: path.resolve(import.meta.dirname, '../src/plugin/ui.ts'),
      formats: ['iife'],
      name: 'controls',
    },
  },
});
const browser = await chromium.launch({ channel: 'msedge', headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.evaluate(() => {
    window.plugin = { getConfig: (_, value) => value };
  });
  await page.addScriptTag({ content: result[0].output[0].code });
  const checks = await page.evaluate(async () => {
    const { controls: ui } = window;
    window.plugin.setConfig = () => {};
    let track,
      rerolls = 0,
      reads = 0;
    const config = ui.loadConfig();
    config.autoUpdate = false;
    const preview = async () => {
      reads++;
      return null;
    };
    const view = ui.settingsView(
      config,
      () => {},
      preview,
      false,
      undefined,
      { reroll: () => rerolls++ },
      {
        currentSong: () => track,
        device: () => 'Test device',
      }
    );
    document.body.append(view);
    const update = () => view.dispatchEvent(new Event('bmv-sync'));
    const start = view.querySelector('[data-page=start]');
    const rows = (host, name) =>
      [...host.querySelectorAll('.bmv-row')].filter((r) => r.querySelector('.bmv-row-label')?.textContent === name);
    const control = (name, value) =>
      rows(start, name)[0] && [...rows(start, name)[0].querySelectorAll('button')].find((b) => b.textContent === value);
    const empty = !start.querySelector('.bmv-song-settings .bmv-segc');
    const initialReads = reads;
    track = { id: 42, name: '第一首' };
    update();
    const ready = ['重新编排', '本曲风格', '逐字时间', '歌词延迟', '画质', '默认风格', '画面延迟'].every(
      (k) => rows(start, k).length === 1
    );
    if (!ready) return { empty, ready, initialReads };
    control('本曲风格', '律动').click();
    control('逐字时间', '网易云').click();
    rows(start, '歌词延迟')[0].querySelector('[aria-label="歌词推后 50 ms"]').click();
    rows(start, '重新编排')[0].querySelector('button').click();
    const compact = ui.settingsView(config, () => {}, preview, true, track, { reroll: () => rerolls++ });
    const home = compact.querySelector('[data-page=home]');
    const parity = [...home.querySelectorAll('.bmv-row:not(.is-nav) .bmv-row-label')].every(
      (label) => rows(start, label.textContent).length === 1
    );
    const saved = home.querySelector('.bmv-stepper input')?.value === '+50';
    compact.dispatchEvent(new Event('bmv-dispose'));
    const first =
      config.songs[42]?.style === 'pulse' && config.songs[42].timing === 'original' && config.lyricDelays[42] === 50;
    const same = [...view.querySelectorAll('[data-page=lyrics] .bmv-stepper input')].some((e) => e.value === '+50');
    track = { id: 43, name: '另一首' };
    update();
    const switched =
      start.textContent.includes(track.name) && control('本曲风格', '跟随').getAttribute('aria-pressed') === 'true';
    control('逐字时间', '音频对齐').click();
    const independent =
      config.songs[43]?.timing === 'audio' && config.songs[42].timing === 'original' && !config.lyricDelays[43];
    track = undefined;
    update();
    const cleared = !start.textContent.includes('另一首') && !rows(start, '歌词延迟').length;
    const lazy = initialReads <= 4;
    const go = (name) => [...view.querySelectorAll('.bmv-side-item')].find((b) => b.textContent === name).click();
    go('场景');
    const once = reads;
    go('画风');
    const both = reads;
    go('场景');
    const reread = reads;
    const [a, b] = view.querySelectorAll('[data-page=scenes] .bmv-tile');
    a.click();
    // Apply from the other panel using the same settings object.
    const other = ui.settingsView(config, () => update(), preview, true, track);
    other.querySelectorAll('[data-page=scenes] .bmv-tile')[1].click();
    other.querySelector('.bmv-apply .is-primary').click();
    const merged = a.getAttribute('aria-pressed') === 'false' && b.getAttribute('aria-pressed') === 'false';
    other.dispatchEvent(new Event('bmv-dispose'));
    view.remove();
    return {
      empty,
      ready,
      parity,
      saved,
      merged,
      first,
      same,
      switched,
      independent,
      cleared,
      onceOnly: rerolls === 1,
      lazy,
      loaded: once > initialReads && both > once && both === reread,
    };
  });
  console.log(checks);
  assert.deepEqual(errors, []);
  assert.ok(
    Object.values(checks).every((x) => x === true),
    'BetterNCM settings should follow the current song and load only visible previews'
  );
} finally {
  await browser.close();
}
