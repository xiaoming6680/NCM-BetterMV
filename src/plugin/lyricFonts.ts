import { releasePreview, fontPreset, loadCustomFace, MAX_FONT_BYTES, validFontId, type FontPreset } from '../render/text.ts';

// Keep a previously selected v1.2 font until the user changes it.
export const FONT_NAMES = {
  scene: '随场景', smiley: '得意黑', wenkai: '文楷', huangyou: '庆科黄油',
  mashan: '马善政', kuaile: '站酷快乐', pingfang: '苹方', song: '宋体', source: '思源黑体',
};
type Legacy = keyof typeof FONT_NAMES;
interface SavedFont { id: string; name: string; size: number; enabled: boolean }
const filename = (name: string) => name.split(/[\\/]/).pop()!.replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '').slice(-255);

export function readFontSetting(value: unknown): Legacy | SavedFont {
  if (typeof value === 'string' && value.startsWith('{')) {
    try {
      const f = JSON.parse(value);
      if (validFontId(f.id) && typeof f.name === 'string' && Number.isInteger(f.size) && f.size > 0 && f.size <= MAX_FONT_BYTES) {
        return { id: f.id, name: filename(f.name), size: f.size, enabled: f.enabled === true };
      }
    } catch { /* a broken setting falls back to the scene */ }
  }
  const preset = fontPreset(value);
  return preset === 'custom' ? 'scene' : preset;
}

export const FONT_ACCEPT = '.ttf,.otf,.woff,.woff2';
export function fileProblem(file: Pick<File, 'name' | 'size'>): string {
  if (!/\.(ttf|otf|woff2?)$/i.test(file.name)) return '请选择 TTF、OTF、WOFF 或 WOFF2 字体文件';
  if (!file.size) return '字体文件是空的，请重新选择';
  if (file.size > MAX_FONT_BYTES) return '字体文件过大，请选择不超过 32 MB 的文件';
  return '';
}

async function fontDir(create = false): Promise<string> {
  const root = (await betterncm.app.getDataPath()).replace(/[\\/]+$/, '') + '\\BetterMV';
  const dir = root + '\\fonts';
  if (create) {
    for (const folder of [root, dir]) if (!await betterncm.fs.exists(folder)) await betterncm.fs.mkdir(folder);
  }
  return dir;
}
const pathFor = (dir: string, id: string) => dir + '\\' + id + '.font';

async function bounded<T>(p: Promise<T>): Promise<T> {
  let timer = 0;
  try {
    return await Promise.race([p, new Promise<never>((_, reject) => {
      timer = window.setTimeout(() => reject(new Error('字体读取超时')), 15000);
    })]);
  } finally { clearTimeout(timer); }
}

/** One instance shared by the plugin page and the MV panel. The rendering plan keeps its own
 * reference to the loaded face so switching settings mid-export never changes a running export. */
export class LyricFonts {
  private choice: Legacy | SavedFont = readFontSetting(plugin.getConfig('lyricFont', 'scene'));
  private loading?: Promise<void>;
  private listeners = new Set<() => void>();
  face: FontFace | null = null;
  busy = false;
  error = '';

  get file(): SavedFont | null { return typeof this.choice === 'string' ? null : this.choice; }
  get preset(): FontPreset {
    return typeof this.choice === 'string' ? this.choice : this.choice.enabled && this.face ? 'custom' : 'scene';
  }
  get activeId(): string | undefined { return this.preset === 'custom' ? this.file?.id : undefined; }
  watch(fn: () => void) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private notify() { this.listeners.forEach(fn => fn()); }

  private async change(task: () => Promise<void>, failure: string) {
    this.error = '';
    this.busy = true;
    this.notify();
    try { await task(); }
    catch { this.error = failure; }
    finally { this.busy = false; this.notify(); }
  }

  /** Lazy: just starting the plugin or staying on scene fonts costs no file reads. */
  restore(): Promise<void> {
    const f = this.file;
    if (this.loading) return this.loading;
    if (this.busy || !f?.enabled || this.face) return Promise.resolve();
    this.loading = this.change(async () => {
      const face = await bounded((async () => {
        const blob = await betterncm.fs.readFile(pathFor(await fontDir(), f.id));
        if (blob.size !== f.size) throw new Error('字体文件不完整');
        return loadCustomFace(f.id, await blob.arrayBuffer());
      })());
      document.fonts.add(face);
      this.face = face;
    }, '无法读取已保存的字体，已随场景显示。请重新导入。').finally(() => { this.loading = undefined; });
    return this.loading;
  }

  toggle() {
    if (this.busy) return;
    const file = this.file;
    const next = file ? { ...file, enabled: !file.enabled } : 'scene';
    try {
      plugin.setConfig('lyricFont', typeof next === 'string' ? next : JSON.stringify(next));
      this.choice = next;
      this.error = '';
    } catch { this.error = '无法保存字体设置，请重试'; }
    this.notify();
    void this.restore();
  }

  async importFile(file: File) {
    if (this.busy) return;
    this.error = fileProblem(file);
    if (this.error) { this.notify(); return; }
    await this.change(async () => {
      const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
      let face: FontFace, data: ArrayBuffer;
      try {
        data = await bounded(file.arrayBuffer());
        face = await bounded(loadCustomFace(id, data));
      } catch { this.error = '无法加载这个字体，请换一个完整的字体文件'; return; }

      // Validate first, then write a fresh copy. Only switch settings after reading it back.
      const dir = await bounded(fontDir(true));
      const path = pathFor(dir, id);
      const next = { id, name: filename(file.name), size: file.size, enabled: true };
      try {
        if (!await bounded(betterncm.fs.writeFile(path, new Blob([data])))) throw new Error('写入失败');
        const saved = await bounded(betterncm.fs.readFile(path));
        if (saved.size !== file.size) throw new Error('文件不完整');
        document.fonts.add(face);
        plugin.setConfig('lyricFont', JSON.stringify(next));
      } catch (e) {
        document.fonts.delete(face);
        void betterncm.fs.remove(path).catch(() => {});
        throw e;
      }
      const old = this.file;
      this.choice = next;
      if (this.face) releasePreview(this.face);
      this.face = face;
      // Only our previous private copy. The original file is never touched.
      if (old) void betterncm.fs.remove(pathFor(dir, old.id)).catch(() => {});
    }, '无法保存字体，请检查 BetterNCM 数据目录的可用空间和写入权限');
  }
}
