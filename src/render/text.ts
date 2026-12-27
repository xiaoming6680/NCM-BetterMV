// Words as textures. Latin set in bundled faces (Archivo; Bodoni Moda and Cormorant Garamond for the lyric voices);
// CJK in the bundled Smiley Sans (the condensed voice's) and LXGW WenKai (Kai), otherwise whatever good system font
// the machine has. Glyphs are drawn white; materials tint them, so one texture serves every colour.
// (No Archivo Expanded any more. The user, 2026-10-13, of the film's name set in it: “好丑，以后都不要用这个字体”.)
import * as THREE from 'three';

export type Face = 'bold' | 'light' | 'serif' | 'serifLight'
  | 'condensed' | 'condensedBlack' | 'didone' | 'didoneBold' | 'garamond' | 'garamondItalic' | 'garamondLight';

const SERIF_STACK = '"Noto Serif SC", "Source Han Serif SC", "Source Han Serif", "Songti SC", "SimSun", serif';
const CJK_STACK = '"Noto Sans SC", "Source Han Sans SC", "Microsoft YaHei UI", "Microsoft YaHei", "DengXian", sans-serif';
/** Display CJK: Smiley Sans (bundled, OFL; one weight), the system sans for what it lacks. */
const SMILEY_STACK = '"BMV Smiley", "Smiley Sans", ' + CJK_STACK;
/** Kai: LXGW WenKai Lite (bundled, OFL, cut to GB2312 and kana), the system Kai for what it lacks. */
const KAI_STACK = '"BMV WenKai", "LXGW WenKai Lite", "LXGW WenKai", "KaiTi", "STKaiti", "楷体", serif';
export const LOCAL_FONTS = {
  pingfang: ['PingFang SC', 'PingFang SC Regular', '苹方 常规', '苹方-简'],
  song: ['SimSun', '宋体', 'Songti SC'],
  source: ['Source Han Sans SC', 'Source Han Sans CN', '思源黑体 CN', '思源黑体'],
};
const stack = (names: string[]) => names.map(n => '"' + n + '"').join(', ') + ', ';
export const PRESETS = {
  pingfang: stack(LOCAL_FONTS.pingfang) + stack(LOCAL_FONTS.source) + CJK_STACK,
  source: stack(LOCAL_FONTS.source) + CJK_STACK,
  smiley: SMILEY_STACK,
  wenkai: KAI_STACK,
  song: stack(LOCAL_FONTS.song) + SERIF_STACK,
  huangyou: '"BMV HuangYou", "ZCOOL QingKe HuangYou", ' + CJK_STACK,
  mashan: '"BMV MaShan", "Ma Shan Zheng", ' + KAI_STACK,
  kuaile: '"BMV KuaiLe", "ZCOOL KuaiLe", ' + CJK_STACK,
};
export type FontPreset = 'scene' | 'custom' | keyof typeof PRESETS;
export function fontPreset(id: unknown): FontPreset {
  return typeof id === 'string' && (id === 'custom' || Object.prototype.hasOwnProperty.call(PRESETS, id)) ? id as FontPreset : 'scene';
}
export const MAX_FONT_BYTES = 32 * 1024 * 1024;
export function validFontId(id: unknown): id is string {
  return typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
}

// A different family per import keeps canvas and the texture cache in sync even for two files of the same name.
// Never use a filename, font metadata or user-supplied CSS as a family name.
let customFace: FontFace | null = null;
export async function loadCustomFace(id: string, data: ArrayBuffer): Promise<FontFace> {
  if (!validFontId(id) || !data.byteLength || data.byteLength > MAX_FONT_BYTES) throw new Error('字体文件无效');
  return new FontFace('BMV-' + id, data).load();
}
export function useCustomFace(face: FontFace | null): void {
  if (face === customFace) return;
  if (face) document.fonts.add(face);
  if (customFace) document.fonts.delete(customFace);
  customFace = face;
}
/** A replaced preview may still be in use by an export until the next plan. */
export function releasePreview(face: FontFace): void {
  if (face !== customFace) document.fonts.delete(face);
}
export const customStack = (face: FontFace) => `"${face.family}", ${CJK_STACK}`;
// One player per page. The OBS page receives the same choice in its plan.
let lyricFace: FontPreset = 'scene';
export function setLyricFont(id: FontPreset): void { lyricFace = fontPreset(id); }
/**
 * The lyric voices' faces set Latin and CJK each in its own font, drawn run by run (one font string
 * would make the browser fake a bold for a face that has one weight): the Latin family, then the CJK stack and its
 * weight.
 */
const PAIRED: Partial<Record<Face, { latin: string; cjk: string; cjkWeight: number }>> = {
  condensed: { latin: '"BMV Archivo Condensed"', cjk: SMILEY_STACK, cjkWeight: 400 },
  condensedBlack: { latin: '"BMV Archivo Condensed Black"', cjk: SMILEY_STACK, cjkWeight: 400 },
  didone: { latin: '"BMV Bodoni"', cjk: SERIF_STACK, cjkWeight: 500 },
  didoneBold: { latin: '"BMV Bodoni Bold"', cjk: SERIF_STACK, cjkWeight: 700 },
  garamond: { latin: '"BMV Cormorant"', cjk: KAI_STACK, cjkWeight: 400 },
  garamondItalic: { latin: '"BMV Cormorant Italic"', cjk: KAI_STACK, cjkWeight: 400 },
  garamondLight: { latin: '"BMV Cormorant Light"', cjk: KAI_STACK, cjkWeight: 400 },
};
const LATIN: Record<Face, string> = {
  bold: '"BMV Archivo Bold"',
  light: '"BMV Archivo Light"',
  serif: SERIF_STACK,
  serifLight: SERIF_STACK,
  condensed: PAIRED.condensed!.latin, condensedBlack: PAIRED.condensedBlack!.latin, didone: PAIRED.didone!.latin, didoneBold: PAIRED.didoneBold!.latin,
  garamond: PAIRED.garamond!.latin, garamondItalic: PAIRED.garamondItalic!.latin, garamondLight: PAIRED.garamondLight!.latin,
};
const CJK_WEIGHT: Record<Face, number> = {
  bold: 700, light: 300, serif: 600, serifLight: 300,
  condensed: 700, condensedBlack: 900, didone: 500, didoneBold: 700, garamond: 400, garamondItalic: 400, garamondLight: 400,
};
const isSerif = (face: Face) => face === 'serif' || face === 'serifLight';
/** A character set in the CJK font of a paired face (kana, hanzi, hangul, CJK and full-width marks). */
const isCjkChar = (ch: string) => /[　-ヿ㐀-鿿가-힯豈-﫿＀-￯]/.test(ch);

export const hasCjk = (s: string) => /[぀-ヿ㐀-鿿豈-﫿가-힯]/.test(s);

/** Faces already in the page: loading again after a failure reads only what is missing. */
export const BUNDLED = {
  smiley: { family: 'BMV Smiley', local: 'Smiley Sans', file: 'SmileySans-Oblique.woff2' },
  wenkai: { family: 'BMV WenKai', local: 'LXGW WenKai Lite', file: 'LXGWWenKaiLite-GB.woff2' },
  huangyou: { family: 'BMV HuangYou', local: 'ZCOOL QingKe HuangYou', file: 'ZCOOLQingKeHuangYou-Regular.woff2' },
  mashan: { family: 'BMV MaShan', local: 'Ma Shan Zheng', file: 'MaShanZheng-Regular.woff2' },
  kuaile: { family: 'BMV KuaiLe', local: 'ZCOOL KuaiLe', file: 'ZCOOLKuaiLe-Regular.woff2' },
};
const facesAdded = new Set<string>();
const loadingFaces = new Map<string, Promise<void>>();
/**
 * Loads the scene fonts and the selected legacy preset, from a URL base (dev) or a file reader (the plugin, which can't use URLs). A face that
 * can't be read leaves the others in place; the first failure is thrown once the rest are done.
 */
export async function loadFonts(source: string | ((file: string) => Promise<ArrayBuffer>), selected?: FontPreset): Promise<void> {
  const faces: Array<[string, string]> = [
    ['BMV Archivo Bold', 'Archivo-w1000-700.ttf'],
    ['BMV Archivo Light', 'Archivo-w1000-300.ttf'],
    ['BMV Archivo Condensed', 'Archivo-w620-700.ttf'],
    ['BMV Archivo Condensed Black', 'Archivo-w620-900.ttf'],
    ['BMV Bodoni', 'BodoniModa-o40-500.ttf'],
    ['BMV Bodoni Bold', 'BodoniModa-o40-800.ttf'],
    ['BMV Cormorant', 'CormorantGaramond-600.ttf'],
    ['BMV Cormorant Italic', 'CormorantGaramond-Italic-600.ttf'],
    ['BMV Cormorant Light', 'CormorantGaramond-400.ttf'],
    ...Object.entries(BUNDLED).filter(([key]) => selected === undefined || key === selected || key === 'smiley' || key === 'wenkai')
      .map(([, { family, file }]): [string, string] => [family, file]),
  ];
  const results = await Promise.allSettled(faces.filter(([family]) => !facesAdded.has(family)).map(async ([family, file]) => {
    const pending = loadingFaces.get(family);
    if (pending) return pending;
    const load = async () => {
      const face = new FontFace(family, typeof source === 'string' ? `url(${source}${file})` : await source(file));
      await face.load();
      document.fonts.add(face);
      facesAdded.add(family);
    };
    const promise = load();
    loadingFaces.set(family, promise);
    try { await promise; } finally { loadingFaces.delete(family); }
  }));
  // Make sure the CJK system fonts are resolved before the first texture is drawn.
  await document.fonts.load(`700 64px ${CJK_STACK}`, '澄净');
  await document.fonts.load(`600 64px ${SERIF_STACK}`, '澄净 Clarity');
  await document.fonts.load(`400 64px ${KAI_STACK}`, '澄净');
  await document.fonts.load(`400 64px ${SMILEY_STACK}`, '澄净');
  for (const r of results) if (r.status === 'rejected') throw r.reason;
}

export interface TextTexture {
  texture: THREE.CanvasTexture;
  /** Canvas size, the font size, the text's advance width and the halo padding, all in pixels. */
  boxW: number;
  boxH: number;
  px: number;
  advance: number;
  pad: number;
}

const cache = new Map<string, TextTexture>();
let anisotropy = 4;
export function setAnisotropy(n: number) { anisotropy = n; }

/** 'dark': light type on a dark glow (tint with material.color). 'none': plain white glyphs to tint, for flat
 * graphic layouts. Otherwise a CSS colour: type drawn in that colour on a white glow, for dark type on light
 * frames — keep material.color white for these. */
export type Halo = 'dark' | 'none' | string;

/** Cell height of vertical text, in ems (one character per cell, top to bottom). */
export const VERTICAL_STEP = 1.16;

/** Imported fonts can draw far outside the advertised advance and baseline. Keep the
 * original pen position when it fits. The same bounds serve the preview and the MV. */
export function fitLyricInk(ctx: CanvasRenderingContext2D, text: string, px: number, maxWidth: number, baseline: number) {
  const m = ctx.measureText(text);
  const left = Math.max(0, m.actualBoundingBoxLeft);
  const right = Math.max(m.width, m.actualBoundingBoxRight);
  const width = left + right;
  const half = px * 0.53; // leave a gap even in the 1.12 em translation columns
  const ascent = m.actualBoundingBoxAscent, descent = m.actualBoundingBoxDescent;
  const height = ascent + descent;
  // A tiny, displaced alphabet may use only a fraction of its em. Don't enlarge punctuation.
  let target = 1, origin = baseline;
  if (height > 0 && height < px * 0.44 && (hasCjk(text) || /[A-Za-z0-9]/.test(text))) {
    // A normal lowercase x-height can also be small. Measure the alphabet together
    // so that a short letter keeps its proportions next to a capital or a descender.
    const ref = ctx.measureText(hasCjk(text) ? '星海' : 'Hg');
    const refHeight = ref.actualBoundingBoxAscent + ref.actualBoundingBoxDescent;
    if (refHeight > 0 && refHeight < px * 0.52) {
      target = Math.min(3, px * 0.82 / refHeight);
      origin = (ref.actualBoundingBoxAscent - ref.actualBoundingBoxDescent) * target / 2;
    }
  }
  const scale = Math.min(target, maxWidth / Math.max(1, width), 2 * half / Math.max(1, height));
  const y = scale === target ? Math.max(ascent * scale - half, Math.min(origin, half - descent * scale))
    : (ascent - descent) * scale / 2;
  return { text, advance: width * scale, x: left * scale, y, scale };
}

/**
 * A texture of `text` at `px` pixels per em with a soft halo baked in (see Halo). `vertical` stacks the characters
 * top to bottom, one per VERTICAL_STEP cell (for CJK set in columns).
 */
export function lyricTexture(text: string, face: Face, px = 160, halo: Halo = 'dark', vertical = false): TextTexture {
  return textTexture(text, face, px, halo, vertical, lyricFace);
}

export function textTexture(text: string, face: Face, px = 160, halo: Halo = 'dark', vertical = false, preset: FontPreset = 'scene'): TextTexture {
  // The condensed voice is set in capitals wherever it is used (CJK is unchanged by it).
  if (face === 'condensed' || face === 'condensedBlack') text = text.toUpperCase();
  if (preset === 'custom' && !customFace) preset = 'scene';
  const key = (preset === 'custom' ? customFace!.family : preset) + '|' + face + '|' + px + '|' + halo + '|' + (vertical ? 'v|' : 'h|') + text;
  const hit = cache.get(key);
  if (hit) return hit;
  const cjk = hasCjk(text);
  const pair = preset === 'scene' ? PAIRED[face] : undefined;
  const font = preset === 'custom' ? `400 ${px}px ${customStack(customFace!)}`
    : preset !== 'scene' ? `${preset === 'pingfang' ? Math.min(600, CJK_WEIGHT[face]) : 400} ${px}px ${PRESETS[preset]}`
    : isSerif(face) ? `${CJK_WEIGHT[face]} ${px}px ${SERIF_STACK}`
    : cjk && !pair ? `${CJK_WEIGHT[face]} ${px}px ${CJK_STACK}` : `${px}px ${LATIN[face]}, ${pair?.cjk ?? CJK_STACK}`;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  // A paired face: runs of Latin and of CJK, each in its own font.
  const cjkFont = pair ? `${pair.cjkWeight} ${px}px ${pair.cjk}` : font;
  const runs: Array<{ s: string; font: string; w: number }> = [];
  if (pair && !vertical) {
    for (const ch of Array.from(text)) {
      const f = isCjkChar(ch) ? cjkFont : font, last = runs[runs.length - 1];
      if (last && last.font === f) last.s += ch; else runs.push({ s: ch, font: f, w: 0 });
    }
    for (const r of runs) { ctx.font = r.font; r.w = ctx.measureText(r.s).width; }
  }
  ctx.font = font;
  const pad = Math.ceil(px * 0.3);
  const chars = Array.from(text);
  // Measure once on a texture miss. Each vertical cell has its own bounds, including
  // any missing glyph rendered by a fallback family. Never read the texture back.
  let fitted: ReturnType<typeof fitLyricInk>[] | undefined;
  if (preset === 'custom') {
    // A very tall Latin-only face shouldn't shrink the CJK glyphs supplied by the OS.
    const pieces = vertical ? chars : cjk ? text.split(/([\p{Script=Latin}0-9][\p{Script=Latin}\p{M}0-9]*)/u).filter(Boolean) : [text];
    fitted = pieces.map(s => fitLyricInk(ctx, s, px, vertical ? px : px * 1.2 * Array.from(s).length,
      px * (vertical || hasCjk(s) ? 0.36 : 0.34)));
  }
  const advance = vertical ? px : fitted ? fitted.reduce((a, r) => a + r.advance, 0)
    : runs.length ? runs.reduce((a, r) => a + r.w, 0) : ctx.measureText(text).width;
  const w = Math.ceil(advance) + pad * 2;
  const h = (vertical ? Math.ceil(px * VERTICAL_STEP * chars.length) : Math.ceil(px * 1.24)) + pad * 2;
  // A long unbroken line can exceed the GPU texture limit. Keep the logical
  // measurements for layout, reveals and particles, reducing only the bitmap.
  const raster = Math.min(1, 8192 / Math.max(w, h));
  canvas.width = Math.ceil(w * raster); canvas.height = Math.ceil(h * raster);
  const baseline = pad + px * (cjk ? 0.98 : 0.96);
  // The strokes, on this canvas or (inkPoints) on a smaller one scaled by k: a shadow's blur isn't scaled with the
  // drawing, so it is given scaled.
  const paint = (ctx: CanvasRenderingContext2D, k = 1) => {
    ctx.font = font;
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = vertical ? 'center' : 'start';
    // Vertical: each character centred in its cell (a glyph's middle sits about 0.36 em above its baseline).
    const draw = () => {
      if (fitted) {
        ctx.textAlign = 'left';
        let pen = pad;
        fitted.forEach(({ text: part, advance, x, y, scale }, i) => {
          const cx = vertical ? (w - advance) / 2 : pen;
          const cy = pad + px * (vertical ? VERTICAL_STEP * (i + 0.5) : 0.62);
          ctx.save();
          ctx.translate(cx + x, cy + y);
          ctx.scale(scale, scale);
          ctx.fillText(part, 0, 0);
          ctx.restore();
          pen += advance;
        });
        return;
      }
      if (runs.length) {
        let x = pad;
        for (const r of runs) { ctx.font = r.font; ctx.fillText(r.s, x, baseline); x += r.w; }
        return;
      }
      if (!vertical) { ctx.fillText(text, pad, baseline); return; }
      chars.forEach((ch, i) => { if (pair) ctx.font = isCjkChar(ch) ? cjkFont : font; ctx.fillText(ch, w / 2, pad + px * (VERTICAL_STEP * (i + 0.5) + 0.36)); });
    };
    // The halo is baked in: the material tint leaves black black, so it keeps words readable on busy frames.
    if (halo === 'none') {
      draw();
    } else if (halo === 'dark') {
      ctx.shadowColor = 'rgba(0,0,0,0.7)';
      ctx.shadowBlur = px * 0.22 * k;
      draw();
      ctx.shadowBlur = 0;
      draw();
    } else {
      ctx.shadowColor = 'rgba(255,255,255,0.9)';
      ctx.shadowBlur = px * 0.3 * k;
      ctx.fillStyle = halo;
      draw();
      ctx.shadowBlur = 0;
      draw();
    }
  };
  if (raster < 1) ctx.scale(canvas.width / w, canvas.height / h);
  paint(ctx, raster);
  const texture = new THREE.CanvasTexture(canvas);
  strokes.set(texture, { w, h, paint });
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = anisotropy;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  const out = { texture, boxW: w, boxH: h, px, advance, pad };
  cache.set(key, out);
  return out;
}

/**
 * A plane showing `text` with an em height of `height` world units. Pivot at the left edge of the text
 * (or its centre), vertically at the middle of the line. userData.width is the advance width for layout.
 */
export function lyricMesh(text: string, face: Face, height: number, opts?: Parameters<typeof textMesh>[3]) {
  return textMesh(text, face, height, opts, lyricFace);
}

export function textMesh(text: string, face: Face, height: number, opts: { center?: boolean; px?: number; halo?: Halo; vertical?: boolean } = {}, preset: FontPreset = 'scene'): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  const tex = textTexture(text, face, opts.px ?? 160, opts.halo ?? 'dark', opts.vertical, preset);
  const unit = height / tex.px;
  const advance = tex.advance * unit;
  const geometry = new THREE.PlaneGeometry(tex.boxW * unit, tex.boxH * unit);
  geometry.translate(opts.center ? 0 : advance / 2, 0, 0);
  const material = new THREE.MeshBasicMaterial({ map: tex.texture, transparent: true, depthWrite: false, toneMapped: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.userData.width = advance;
  return mesh;
}

/**
 * A hidden text mesh (a full stop) for where words will appear later: a plate's warm-up compiles hidden objects too, so
 * the program the words use is ready (and kept, while this holds it) before the first line is sung — made on the
 * line's first frame instead, it held that frame up 100–150 ms.
 */
export function textPrimer(): THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> {
  return primer(textMesh('.', 'bold', 0.001, { px: 16, halo: 'none' }));
}

/**
 * Hides a stand-in mesh made only to have its program compiled in the warm-up (textPrimer): also out of every bounding
 * box (an empty one: the lens focuses on the lyrics' box, and a stand-in at their group's origin moved the focus).
 */
export function primer<T extends THREE.Mesh | THREE.Points>(m: T): T {
  m.visible = false;
  m.frustumCulled = false;
  m.geometry.boundingBox = new THREE.Box3();
  m.userData.primer = true;
  return m;
}

/** How each text texture was drawn (textTexture), for inkPoints. */
const strokes = new WeakMap<THREE.Texture, { w: number; h: number; paint: (ctx: CanvasRenderingContext2D, k?: number) => void }>();

/**
 * Where a text texture's light is (the glyphs, and a light halo; red above 150), on a grid of about `samples` points,
 * as x, y pairs in 0..1 of its box. The strokes are drawn again on a canvas that small rather than read back from the
 * texture's own: reading back a large canvas the GPU drew held the page up (~180 ms as a line of lyrics crumbled).
 */
export function inkPoints(texture: THREE.Texture, samples = 9000): Float32Array | null {
  const s = strokes.get(texture);
  if (!s) return null;
  const step = Math.max(1, Math.round(Math.sqrt((s.w * s.h) / samples)));
  const cw = Math.ceil(s.w / step), ch = Math.ceil(s.h / step);
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  const ctx = c.getContext('2d')!;
  ctx.scale(1 / step, 1 / step);
  s.paint(ctx, 1 / step);
  const px = ctx.getImageData(0, 0, cw, ch).data;
  const out: number[] = [];
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (px[(y * cw + x) * 4] > 150) out.push((x * step) / s.w, (y * step) / s.h);
  return Float32Array.from(out);
}

export function disposeText(): void {
  for (const t of cache.values()) t.texture.dispose();
  cache.clear();
}
