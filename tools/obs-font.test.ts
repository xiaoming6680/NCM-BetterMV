// Exercise the actual Windows helper. Never point it at the user's plugin data or OBS port.
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';

test('OBS serves only the active imported font to its own page', { skip: process.platform !== 'win32' }, async t => {
  const tmp = mkdtempSync(join(tmpdir(), 'bettermv-obs-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true, maxRetries: 3 }));
  const fonts = join(tmp, 'fonts'), exe = join(tmp, 'obs', 'bettermv-obs.exe');
  for (const dir of [fonts, join(tmp, 'obs'), join(tmp, 'plugin')]) mkdirSync(dir);
  const csc = join(process.env.WINDIR!, 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  execFileSync(csc, ['-nologo', '-optimize', '-target:winexe', '-r:System.Web.Extensions.dll', '-out:' + exe,
    join(import.meta.dirname, '../src/obs/helper/BetterMVObs.cs')], { windowsHide: true });
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const address = socket.address();
  assert.ok(address && typeof address !== 'string');
  const port = String(address.port);
  await new Promise<void>(resolve => socket.close(() => resolve()));
  const key = randomBytes(16).toString('hex'), base = 'http://127.0.0.1:' + port;
  const child = spawn(exe, ['--port', port, '--root', join(tmp, 'plugin'), '--key', key, '--watch', 'node'], { windowsHide: true });
  const exit = once(child, 'exit');
  try {
    const headers = { 'x-bmv-key': key };
    const status = async () => fetch(base + '/api/status', { headers }).then(r => r.json()).catch(() => null);
    let server;
    for (let i = 0; i < 50 && !server; i++) { await sleep(100); server = await status(); }
    assert.equal(server?.customFonts, true);
    const plan = async (customFontId: string, lyricFont = 'custom') => {
      const body = JSON.stringify({ song: { name: 'customFontId' }, plan: { lyricFont, customFontId } });
      assert.equal((await fetch(base + '/api/state', { method: 'POST', headers, body })).status, 200);
    };
    const read = (id: string, origin = base) => fetch(base + '/custom-font', { headers: { 'x-bmv-font': id, origin } });
    const a = 'a'.repeat(32), b = 'b'.repeat(32);
    writeFileSync(join(fonts, a + '.font'), 'A');
    writeFileSync(join(fonts, b + '.font'), 'B');
    assert.equal((await read(a)).status, 404);
    await plan(a);
    assert.equal((await fetch(base + '/custom-font')).status, 403);
    assert.equal((await read(a, 'https://example.org')).status, 403);
    assert.equal((await read(b)).status, 404);
    const ok = await read(a);
    assert.equal(ok.headers.get('cache-control'), 'no-store');
    assert.equal(ok.headers.get('cross-origin-resource-policy'), 'same-origin');
    assert.equal(await ok.text(), 'A');
    await plan(b);
    assert.equal((await read(a)).status, 404);
    assert.equal(await (await read(b)).text(), 'B');
    truncateSync(join(fonts, b + '.font'), 32 * 1024 * 1024 + 1);
    assert.equal((await read(b)).status, 404);
    await plan(a, 'scene');
    assert.equal((await read(a)).status, 404);
    await plan('../fonts/' + a);
    assert.equal((await read('../fonts/' + a)).status, 404);
  } finally {
    child.kill();
    await exit;
  }
});
