import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFontSetting, fileProblem } from '../src/plugin/lyricFonts.ts';
import { MAX_FONT_BYTES, validFontId } from '../src/render/text.ts';

test('migrate previous lyric fonts without accepting arbitrary paths or CSS', () => {
  for (const name of ['scene', 'wenkai', 'smiley', 'huangyou', 'mashan', 'kuaile', 'pingfang', 'song', 'source'])
    assert.equal(readFontSetting(name), name);
  const good = { id: 'ab12'.repeat(8), name: '测试 字体.ttf', size: 101, enabled: true };
  assert.deepEqual(readFontSetting(JSON.stringify(good)), good);
  assert.deepEqual(readFontSetting(JSON.stringify({ ...good, name: 'C:\\font\\' + good.name })), good);
  for (const bad of [{ id: '../' + good.id }, { id: '' }, { id: good.id + '\n' }, { size: MAX_FONT_BYTES + 1 }, { size: 0 }, { name: 0 }])
    assert.equal(readFontSetting(JSON.stringify({ ...good, ...bad })), 'scene');
  for (const value of ['custom', 'url(foo)', 'constructor', '{}', '{', null, 1, good]) assert.equal(readFontSetting(value), 'scene');
  assert.equal(validFontId(good.id), true);
  assert.equal(validFontId([good.id]), false);
});

test('reject archives, empty files and oversized files before reading', () => {
  for (const ext of ['ttf', 'otf', 'WOFF', 'woff2']) assert.equal(fileProblem({ name: '样张.' + ext, size: MAX_FONT_BYTES }), '');
  for (const name of ['.zip', 'font.ttf.exe', 'font.ttc', 'untitled']) assert.ok(fileProblem({ name, size: 1 }));
  for (const size of [0, MAX_FONT_BYTES + 1]) assert.ok(fileProblem({ name: '样张.ttf', size }));
});
