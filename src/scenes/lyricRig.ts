// Lyrics that ride in front of the camera. Words appear one at a time as they are sung (never a whole line at
// once) and the translation types itself out underneath. Three looks:
//   hook    — big centred display type that slams in; the sung word glows in the signal colour
//   caption — small type low in the frame
//   poem    — serif in a narrow column to one side, each word fading up slowly; for ballads
// By default a line rides the lens. In world mode (`place`) each line is a card left in the scene where the plate
// puts it, laid out in `frame` (world units), so the camera moves past it (src/scenes/lyricSpace.ts has the rest).
import { animateWord } from './wordEffects.ts';
import * as THREE from 'three';
import { lyricMesh as textMesh, textPrimer, hasCjk, VERTICAL_STEP, type Face } from '../render/text.ts';
import { norm, type LyricTrack, type LineState, type WordState } from '../director/lyrics.ts';
import type { LyricWord } from '../types.ts';
import { tokenize } from '../lyrics/parse.ts';
import type { Palette } from '../render/palette.ts';
import { wordFlight } from '../director/lyricMotion.ts';
import { spring } from '../director/spring.ts';
import { clamp01, narrowness, outExpo } from './types.ts';

export type RigStyle = 'hook' | 'caption' | 'poem';
export type Align = 'left' | 'center' | 'right';

interface Glyph {
  mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  x: number;
  y: number;
}

interface Built {
  index: number;
  /** What it was laid out for: the frame's height and width (lens: the view at DISTANCE). */
  vh: number;
  vw: number;
  root: THREE.Group;
  rise?: number;
  words: Glyph[];
  trans: Glyph[];
  /** Hook and caption: the words sharing the last word's row, the width the row may still grow by, the em height. */
  lastRow?: { words: Set<number>; room: number; h: number };
  /** Hook and caption: a soft dark bed behind the line, so it reads on a bright picture. */
  scrim?: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
}

export const scrimVertex = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
/** Darkest in the middle, fading out well before the edges (no box to see). */
export const scrimFragment = /* glsl */ `
  uniform float uAlpha; uniform vec3 uColor; varying vec2 vUv;
  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    float a = (1.0 - smoothstep(0.55, 1.0, d.x)) * (1.0 - smoothstep(0.35, 1.0, d.y));
    gl_FragColor = vec4(uColor, a * uAlpha);
  }`;

const DISTANCE = 10;
/** The lens' view height at DISTANCE for a 50° lens: the unit the words' moves are written in. */
const REF_VH = 2 * DISTANCE * Math.tan(THREE.MathUtils.degToRad(25));
const outCubic = (x: number) => 1 - Math.pow(1 - clamp01(x), 3);

/**
 * A neon tube striking (after the lit words of the user's 《游戏是你的解药吗？》): at `age` seconds since the word
 * appeared, a strike, dark, a weaker flicker, dark, then on — overshooting, and settling. All over in an eighth of
 * a second, so it reads as light coming on, not as the word being late. `n` staggers the flicker's strength.
 */
export function neon(age: number, n: number): number {
  if (age < 0) return 0;
  if (age < 0.03) return 0.95;
  if (age < 0.055) return 0.12;
  if (age < 0.085) return 0.55 + 0.25 * ((n * 0.618) % 1);
  if (age < 0.11) return 0.08;
  return 1 + 0.45 * Math.exp(-(age - 0.11) / 0.14);
}

const named = new Map<string, THREE.Color>();
/**
 * The colour a word names (LyricWord.color, src/lyrics/colors.ts), null for every other word — and on light frames,
 * where the words are dark type baked into their texture with a light halo, which a tint can't turn into a colour.
 */
export function namedColor(word: LyricWord, onLight = false): THREE.Color | null {
  if (!word.color || onLight) return null;
  return named.get(word.color) ?? named.set(word.color, new THREE.Color(word.color)).get(word.color)!;
}

/**
 * How a word looks now, as every lyric carrier draws it: sets `color`, returns how far it has come in (0..1), its
 * opacity and how much it still glows from being sung; null while it is not shown. Hook words strike like a neon
 * tube and burn in the signal colour while sung; poem words fade up slowly and only warm a little. A word that names
 * a colour is set in it, burning brighter instead of toward the signal colour while sung.
 */
export function paintWord(ws: WordState, i: number, style: RigStyle, palette: Palette, energy: number, exit: number, color: THREE.Color, onLight = false): { k: number; opacity: number; glow: number } | null {
  const lead = style === 'poem' ? 0.12 : 0.04;
  if (!(ws.age > -lead && exit < 1)) return null;
  const appear = clamp01((ws.age + lead) / (style === 'hook' ? 0.16 : style === 'poem' ? 0.6 : 0.2));
  const k = style === 'poem' ? outCubic(appear) : outExpo(appear);
  const singing = ws.progress > 0 && ws.progress < 1;
  const glow = singing ? 1 : Math.exp(-Math.max(0, ws.age - (ws.word.end - ws.word.start)) / 0.25);
  const { paper, signal } = palette, own = namedColor(ws.word, onLight);
  if (style === 'poem') {
    if (onLight) color.setRGB(1, 1, 1);
    else if (own) color.copy(own).multiplyScalar(0.93 + glow * 0.15);
    else color.copy(paper).multiplyScalar(0.93).lerp(signal, glow * 0.28);
    return { k, opacity: k * (1 - exit), glow };
  }
  if (own) color.copy(own).multiplyScalar(0.92 + glow * 0.25);
  else color.copy(paper).multiplyScalar(0.92).lerp(signal, glow * (style === 'hook' ? 1 : 0.85));
  // Display type comes on like a neon tube.
  const lit = style === 'hook' ? neon(ws.age + lead, i) : 1;
  if (style === 'hook') color.multiplyScalar((1 + glow * (0.25 + energy * 0.25)) * Math.max(0.35, lit));
  return { k, opacity: k * (1 - exit) * Math.min(1, lit), glow };
}

interface Look {
  face: Face;
  transFace: Face;
  /** Em height as a share of the visible height, CJK / Latin. */
  size: [number, number];
  transSize: number;
  /** Widest a row may get, share of the visible width. */
  maxW: number;
  px: number;
}

const LOOKS: Record<RigStyle, Look> = {
  hook: { face: 'condensed', transFace: 'bold', size: [0.078, 0.072], transSize: 0.028, maxW: 0.84, px: 200 },
  caption: { face: 'bold', transFace: 'light', size: [0.036, 0.036], transSize: 0.03, maxW: 0.8, px: 128 },
  poem: { face: 'serif', transFace: 'serifLight', size: [0.05, 0.044], transSize: 0.026, maxW: 0.46, px: 160 },
};

export class LyricRig {
  readonly group = new THREE.Group();
  /** Poem only: where the next line is set. Lines keep the alignment they were built with. */
  align: Align = 'left';
  /** Poem only: the frame behind the type is light, so set dark type on a white glow. */
  onLight = false;
  /** Lay lines out for this field of view instead of the camera's (for scenes that punch the lens on the beat). */
  layoutFov: number | null = null;
  /** Lay lines out in this frame (world units: as tall and wide as the view would be) instead of the lens' view. */
  frame: { vh: number; vw: number } | null = null;
  /**
   * World mode: each line's card stays in the scene, posed by this (the card's root starts at the origin, unturned,
   * at scale 1; the card is centred on it). Returns a fade for the line (1 when omitted).
   */
  place: ((root: THREE.Object3D, state: LineState, t: number) => number | void) | null = null;
  /** World mode: the scene's surfaces may hide the words. */
  depthTest = false;
  /**
   * World mode: moves a glyph after it has been placed (in its card's frame); `key` is the same for the same word of
   * the same line every frame (line × 1000 + word; translation characters from 500); `age` is seconds since the word
   * began (translation characters: since the line began).
   */
  warp: ((mesh: THREE.Object3D, key: number, age: number) => void) | null = null;
  /** World mode: the words can go out of focus (set before the first line is built); `blur` is a mip bias, 0 sharp. */
  focusable = false;
  readonly blur = { value: 0 };
  private soften = (shader: { uniforms: Record<string, THREE.IUniform>; fragmentShader: string }) => {
    shader.uniforms.uBlur = this.blur;
    shader.fragmentShader = 'uniform float uBlur;\n' + shader.fragmentShader.replace('#include <map_fragment>',
      '#ifdef USE_MAP\n  diffuseColor *= texture2D( map, vMapUv, uBlur );\n#endif');
  };
  private built = new Map<number, Built>();
  /** A hidden word dressed like the real ones (see textPrimer): added on the first update, once `focusable` is set. */
  private primed = false;
  private hooks: Set<string> | null = null;

  /**
   * The song's lyric voice (lyricBlock.ts, VOICES): the faces for the words and the translation, instead of the
   * style's own; set before the first line is built.
   */
  faces: { main: Face; trans: Face } | null = null;

  constructor(private palette: Palette, private style: RigStyle, private show = { main: true, translation: true }) {
    this.group.renderOrder = 10;
    this.group.userData.lyrics = true;
  }

  private visible(camera: THREE.PerspectiveCamera, aspect: number) {
    if (this.frame) return this.frame;
    const vh = 2 * DISTANCE * Math.tan(THREE.MathUtils.degToRad(this.layoutFov ?? camera.fov) / 2);
    return { vh, vw: vh * aspect };
  }

  /** Lay out rows of meshes; returns glyphs with their x/y. */
  private rows(meshes: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>[], gap: number, maxW: number, lineH: number, top: number, align: Align, anchorX: number): Glyph[] {
    const widths = meshes.map(m => m.userData.width as number);
    const rows: number[][] = [[]];
    let acc = 0;
    widths.forEach((w, i) => {
      if (acc > 0 && acc + w > maxW) { rows.push([]); acc = 0; }
      rows[rows.length - 1].push(i);
      acc += w + gap;
    });
    const out: Glyph[] = [];
    rows.forEach((row, r) => {
      const rowW = row.reduce((a, i) => a + widths[i], 0) + gap * (row.length - 1);
      let x = align === 'left' ? anchorX : align === 'right' ? anchorX - rowW : anchorX - rowW / 2;
      for (const i of row) {
        out[i] = { mesh: meshes[i], x, y: top - r * lineH };
        x += widths[i] + gap;
      }
    });
    return out;
  }

  /**
   * Poem layout: set in the margin beside a centred picture. Chinese runs vertically, top to bottom, columns
   * right to left; Latin sets as a narrow ragged column.
   */
  private buildPoem(state: LineState, vh: number, vw: number, aspect: number): Built {
    const line = state.line;
    const root = new THREE.Group();
    const cjk = hasCjk(line.text);
    const halo = this.onLight ? this.palette.css.ink : 'dark';
    const left = this.align !== 'right';
    const words: Glyph[] = [];
    const trans: Glyph[] = [];
    const place = (g: Glyph) => { this.dress(g.mesh); root.add(g.mesh); };
    if (cjk) {
      // Long lines shrink so they never need more than two columns (a Latin letter, turned, takes about half a cell).
      const cells = line.words.reduce((n, w) => n + Array.from(w.text).length * (hasCjk(w.text) ? 1 : 0.5), 0);
      const fit = Math.min(1, Math.sqrt((2 * vh * 0.62) / Math.max(1, cells * vh * 0.05 * VERTICAL_STEP)));
      const h = vh * 0.05 * fit, step = h * VERTICAL_STEP, maxH = vh * 0.62, colGap = h * 1.7;
      const x0 = left ? -vw * 0.4 : vw * 0.44;
      // y: the top of the next cell (the first cell is centred at 0.3 vh); a word may reach down to `floor`.
      const top = vh * 0.3 + step / 2, floor = vh * 0.3 - maxH - step / 2;
      let col = 0, y = top;
      line.words.forEach((w, i) => {
        const text = w.text.replace(/[，。、！？；：,.!?;:"“”'‘’（）()]/g, '');
        if (!text) return;
        // A word of several characters stacks down the column in one piece; a Latin word lies on its side, reading
        // downwards, as in vertical Chinese. Either way it takes its own length of the column, so nothing overlaps.
        const latin = !hasCjk(text);
        const mesh = latin
          ? textMesh(text, this.faces?.main ?? 'serif', h * 0.86, { center: true, px: 160, halo })
          : textMesh(text, this.faces?.main ?? 'serif', h, { center: true, px: 160, halo, vertical: Array.from(text).length > 1 });
        if (latin) mesh.rotation.z = -Math.PI / 2;
        const len = latin ? (mesh.userData.width as number) + step * 0.3 : step * Array.from(text).length;
        if (y < top && y - len < floor) { col++; y = top; }
        const g = { mesh, x: x0 - col * colGap, y: y - len / 2 };
        place(g);
        words[i] = g;
        y -= len;
      });
      // A translation (Japanese lyrics → Chinese) runs as a smaller column beside the last one.
      if (this.show.translation && line.translation) {
        const th = h * 0.52, tx = x0 - col * colGap - colGap * 0.85;
        let ty = vh * 0.3;
        for (const ch of Array.from(line.translation.replace(/\s+/g, ''))) {
          if (/[，。、！？；：,.!?;:"“”'‘’（）()]/.test(ch)) { ty -= th * 0.5; continue; }
          const mesh = textMesh(ch, this.faces?.trans ?? 'serifLight', th, { center: true, px: 96, halo });
          const g = { mesh, x: tx, y: ty };
          place(g);
          trans.push(g);
          ty -= th * 1.12;
        }
      }
    } else {
      // Latin: a narrow column; long lines shrink so they stay within four rows. A narrow frame has no margin beside
      // the picture to keep it to: the column takes more of the width there (not much more: plates set the column off
      // to one side by up to 0.3 of the width).
      const maxW = vw * Math.min(0.36, 0.24 / narrowness(aspect));
      const approx = line.text.length * vh * 0.04 * 0.5;
      const h = vh * 0.04 * Math.min(1, Math.sqrt((4 * maxW) / Math.max(1e-3, approx))), gap = h * 0.28, lineH = h * 1.3;
      const meshes = line.words.map(w => textMesh(w.text, this.faces?.main ?? 'serif', h, { px: 160, halo }));
      const anchor = left ? -vw * 0.47 : vw * 0.47;
      this.rows(meshes, gap, maxW, lineH, vh * 0.14, left ? 'left' : 'right', anchor).forEach((g, i) => { words[i] = g; place(g); });
      if (this.show.translation && line.translation) {
        const th = vh * 0.026;
        const bottom = Math.min(...words.filter(Boolean).map(w => w.y));
        const chars = hasCjk(line.translation) ? Array.from(line.translation) : tokenize(line.translation);
        const tm = chars.map(c => (c.trim() ? textMesh(c, this.faces?.trans ?? 'serifLight', th, { px: 96, halo }) : null));
        const widths = tm.map(m => (m ? (m.userData.width as number) : th * 0.35));
        for (const g of this.transRows(tm, widths, vw * 0.9, th, bottom - h * 0.9 - th, left ? 'left' : 'right', anchor)) { place(g); trans.push(g); }
      }
    }
    this.fit(words, trans, vh, vw);
    return this.finish({ index: state.index, vh, vw, root, words, trans });
  }

  /**
   * The translation in rows at most `room` wide (two, more only if a word is wider than a row), the first on `y`,
   * set from `anchorX` (its left or right edge, or its middle). On a wide frame a translation is one row; a narrow one
   * (a portrait frame) ran it off both sides.
   */
  private transRows(meshes: Array<THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial> | null>, widths: number[], room: number, th: number, y: number, align: Align, anchorX: number): Glyph[] {
    const total = widths.reduce((a, b) => a + b, 0);
    const count = Math.max(1, Math.min(2, Math.ceil(total / room - 0.02)));
    const target = total / count;
    const rows: number[][] = [[]];
    let acc = 0;
    widths.forEach((w, i) => {
      if (acc > 0 && (acc + w > room || (rows.length < count && acc + w / 2 > target))) { rows.push([]); acc = 0; }
      if (!rows[rows.length - 1].length && !meshes[i]) return; // (a space never starts a row)
      rows[rows.length - 1].push(i);
      acc += w;
    });
    const out: Glyph[] = [];
    rows.forEach((row, r) => {
      const rowW = row.reduce((a, i) => a + widths[i], 0);
      let x = align === 'left' ? anchorX : align === 'right' ? anchorX - rowW : anchorX - rowW / 2;
      for (const i of row) {
        const mesh = meshes[i];
        if (mesh) out.push({ mesh, x, y: y - r * th * 1.3 });
        x += widths[i];
      }
    });
    return out;
  }

  /**
   * Keeps a built line inside its frame (issue #4: a portrait frame cut the words off at both sides): set smaller if
   * it is wider or taller than the frame, then, riding the lens, moved in from an edge it crosses. A card in the
   * world is centred on its root afterwards (finish), so there only its size counts. Measured by the planes, whose
   * margin round the ink (the halo) keeps the words a little off the edge.
   */
  private fit(words: Glyph[], trans: Glyph[], vh: number, vw: number, lastRow?: Built['lastRow']): void {
    const all = [...words, ...trans].filter(Boolean);
    if (!all.length) return;
    const box = new THREE.Box3(), one = new THREE.Box3();
    for (const g of all) {
      g.mesh.position.set(g.x, g.y, 0);
      g.mesh.updateMatrix();
      g.mesh.geometry.computeBoundingBox();
      box.union(one.copy(g.mesh.geometry.boundingBox!).applyMatrix4(g.mesh.matrix));
    }
    const w = box.max.x - box.min.x, h = box.max.y - box.min.y;
    const s = Math.min(1, (vw * .92) / w, (vh * .9) / h);
    const lens = !this.place;
    // About the middle of the frame riding the lens (the line keeps its place in it), about its own middle as a card.
    const px = lens ? 0 : (box.min.x + box.max.x) / 2, py = lens ? 0 : (box.min.y + box.max.y) / 2;
    if (s < 1) {
      for (const g of all) {
        g.x = px + (g.x - px) * s;
        g.y = py + (g.y - py) * s;
        g.mesh.scale.multiplyScalar(s);
        g.mesh.userData.width = (g.mesh.userData.width as number) * s;
        g.mesh.userData.baseScale = g.mesh.scale.x;
      }
      if (lastRow) { lastRow.room *= s; lastRow.h *= s; }
    }
    if (!lens) return;
    const x0 = px + (box.min.x - px) * s, x1 = px + (box.max.x - px) * s, y0 = py + (box.min.y - py) * s, y1 = py + (box.max.y - py) * s;
    const dx = x0 < -vw * .46 ? -vw * .46 - x0 : x1 > vw * .46 ? vw * .46 - x1 : 0;
    const dy = y0 < -vh * .45 ? -vh * .45 - y0 : y1 > vh * .45 ? vh * .45 - y1 : 0;
    if (dx || dy) for (const g of all) { g.x += dx; g.y += dy; }
  }

  private build(state: LineState, camera: THREE.PerspectiveCamera, aspect: number): Built {
    const { vh, vw } = this.visible(camera, aspect);
    if (this.style === 'poem') return this.buildPoem(state, vh, vw, aspect);
    const look = LOOKS[this.style];
    const line = state.line;
    const root = new THREE.Group();
    const cjk = hasCjk(line.text);
    const align: Align = 'center';
    const anchorX = 0; // hook and caption lines are centred
    // A narrow frame (a portrait one) is no taller than a wide one at the same height, only narrower: the type is set
    // smaller by the square root of how much narrower (about as many pixels as on a wide screen) and may take more
    // rows, so a line takes about as much of the height as it does on a wide frame.
    const small = Math.sqrt(narrowness(aspect));
    let h = vh * look.size[cjk ? 0 : 1] * small;
    const place = (g: Glyph) => { this.dress(g.mesh); root.add(g.mesh); };

    let words: Glyph[] = [];
    let lastRow: Built['lastRow'];
    if (this.show.main) {
      // Fit: shrink the type if the line would need more than three rows (a narrow frame, its type smaller, five).
      const probe = line.words.map(w => textMesh(w.text, this.faces?.main ?? look.face, h, { px: look.px }));
      const gapOf = (hh: number) => (cjk ? hh * 0.06 : hh * 0.3);
      const total = probe.reduce((a, m) => a + (m.userData.width as number), 0) + gapOf(h) * (probe.length - 1);
      const maxW = vw * look.maxW, most = Math.round(3 / small);
      if (total > maxW * most) {
        const s = (maxW * most) / total;
        h *= s;
        probe.forEach(m => { m.scale.setScalar(s); m.userData.width = (m.userData.width as number) * s; m.userData.baseScale = s; });
      }
      const lineH = h * (cjk ? 1.34 : 1.16);
      const rowsNeeded = Math.max(1, Math.ceil(Math.min(total, maxW * most) / maxW));
      const top = this.style === 'hook' ? (lineH * (rowsNeeded - 1)) / 2 : -vh * 0.3 + lineH * (rowsNeeded - 1);
      words = this.rows(probe, gapOf(h), maxW, lineH, top, align, anchorX);
      words.forEach(place);
      const last = words[words.length - 1];
      if (last) {
        const row = new Set<number>();
        words.forEach((g, i) => { if (Math.abs(g.y - last.y) < 1e-6) row.add(i); });
        const first = words[Math.min(...row)];
        const rowW = last.x + (last.mesh.userData.width as number) - first.x;
        lastRow = { words: row, room: Math.max(0, vw * 0.94 - rowW), h };
      }
    }

    const trans: Glyph[] = [];
    if (this.show.translation && line.translation) {
      const th = vh * look.transSize * small;
      const chars = hasCjk(line.translation) ? Array.from(line.translation) : tokenize(line.translation);
      const meshes = chars.map(c => (c.trim() ? textMesh(c, this.faces?.trans ?? look.transFace, th, { px: 96 }) : null));
      const widths = meshes.map(m => (m ? (m.userData.width as number) * 0.98 : th * 0.35));
      const mainBottom = words.length ? Math.min(...words.filter(Boolean).map(w => w.y)) : 0;
      const y = this.show.main ? mainBottom - h * 0.78 - th * 1.05 : (this.style === 'hook' ? 0 : -vh * 0.36);
      for (const g of this.transRows(meshes, widths, vw * look.maxW, th, y, align, anchorX)) { place(g); trans.push(g); }
    }
    this.fit(words, trans, vh, vw, lastRow);
    // The bed behind the line: the words' extent plus a margin, darker when the cover (and so the picture) is light.
    let scrim: Built['scrim'];
    const all = [...words, ...trans].filter(Boolean);
    if (all.length) {
      const x0 = Math.min(...all.map(g => g.x)), x1 = Math.max(...all.map(g => g.x + (g.mesh.userData.width as number)));
      const y0 = Math.min(...all.map(g => g.y)) - h * 0.6, y1 = Math.max(...all.map(g => g.y)) + h * 0.6;
      const w = x1 - x0 + h * 2.4, hh = y1 - y0 + h * 1.6;
      scrim = new THREE.Mesh(new THREE.PlaneGeometry(w, hh), new THREE.ShaderMaterial({
        vertexShader: scrimVertex, fragmentShader: scrimFragment, transparent: true, depthTest: this.depthTest, depthWrite: false,
        uniforms: { uAlpha: { value: 0 }, uColor: { value: this.palette.ink.clone().multiplyScalar(0.5) } },
      }));
      scrim.position.set((x0 + x1) / 2, (y0 + y1) / 2, -0.01);
      scrim.renderOrder = 19;
      root.add(scrim);
    }
    return this.finish({ index: state.index, vh, vw, root, words, trans, lastRow, scrim });
  }

  private dress(m: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>): void {
    m.material.depthTest = this.depthTest;
    if (this.focusable) m.material.onBeforeCompile = this.soften;
    m.renderOrder = 20;
  }

  /** Adds a built line; in world mode first centres the card on its root (the plate poses the card's middle). */
  private finish(b: Built): Built {
    if (this.place) {
      const box = new THREE.Box3(), one = new THREE.Box3();
      for (const g of [...b.words, ...b.trans]) {
        if (!g) continue;
        g.mesh.position.set(g.x, g.y, 0);
        g.mesh.updateMatrix();
        g.mesh.geometry.computeBoundingBox();
        box.union(one.copy(g.mesh.geometry.boundingBox!).applyMatrix4(g.mesh.matrix));
      }
      if (!box.isEmpty()) {
        b.root.userData.lyricBounds = box.getSize(new THREE.Vector3());
        const c = box.getCenter(new THREE.Vector3());
        for (const g of [...b.words, ...b.trans]) if (g) { g.x -= c.x; g.y -= c.y; }
        b.scrim?.position.set(b.scrim.position.x - c.x, b.scrim.position.y - c.y, b.scrim.position.z);
      }
    }
    const rows = b.words.filter(Boolean).map(w => w.y);
    const unit = this.frame ? b.vh / REF_VH : 1;
    const rise = rows.length ? Math.max(...rows) - Math.min(...rows) + 1.32*unit : unit;
    // Vertical columns already occupy much of the image. Don't throw the
    // top characters out of frame as the following column starts.
    b.rise = this.style === 'poem' ? Math.min(.105*b.vh, rise) : rise;
    this.group.add(b.root);
    return b;
  }

  private drop(b: Built): void {
    this.group.remove(b.root);
    b.root.traverse(o => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } });
    this.built.delete(b.index);
  }

  update(camera: THREE.PerspectiveCamera, lyrics: LyricTrack, t: number, aspect: number, energy = 0.5): void {
    if (!this.primed) {
      this.primed = true;
      const word = textPrimer();
      this.dress(word);
      this.group.add(word);
    }
    // Ride in front of the camera (world mode: stay where the scene puts each line).
    if (this.place) { this.group.position.set(0, 0, 0); this.group.quaternion.identity(); }
    else { this.group.position.copy(camera.position); this.group.quaternion.copy(camera.quaternion); }
    this.group.updateMatrixWorld();

    // The leaving line and the entering one can both be on screen: they cross-fade.
    const states = lyrics.visible(t);
    const keep = new Set(states.map(s => s.index));
    const { vh, vw } = this.visible(camera, aspect);
    for (const b of Array.from(this.built.values())) if (!keep.has(b.index) || Math.abs(b.vh - vh) > vh * 0.01 || Math.abs(b.vw - vw) > vw * 0.01) this.drop(b);
    this.hooks ??= lyrics.hooks();
    for (const state of states) this.updateLine(state, camera, aspect, energy, t, lyrics);
  }

  private updateLine(state: LineState, camera: THREE.PerspectiveCamera, aspect: number, energy: number, t: number, lyrics: LyricTrack): void {
    const b = this.built.get(state.index) ?? this.built.set(state.index, this.build(state, camera, aspect)).get(state.index)!;
    let fade = 1;
    if (this.place) {
      b.root.position.set(0, 0, 0);
      b.root.quaternion.identity();
      b.root.scale.setScalar(1);
      fade = this.place(b.root, state, t) ?? 1;
      b.root.visible = fade > 0.002;
      if (!b.root.visible) return;
    } else b.root.position.set(0, 0, -DISTANCE);
    // The words' small moves are written for the lens; in a frame they scale with it.
    const unit = this.frame ? b.vh / REF_VH : 1;

    const { paper } = this.palette;
    const style = this.style;
    const exit = state.exit;
    // In a hook line (one that repeats), the last word gets its moment: it swells when it is sung.
    const hookLine = style === 'hook' && !!this.hooks && this.hooks.has(norm(state.line.text));
    // Move the whole card in its local plane. This keeps the shadow and the
    // translation attached even when the scene sets the card at an angle.
    const motion = lyrics.motion(state, style === 'poem');
    const gain = this.place && this.depthTest ? .48 : 1;
    b.root.translateX(motion.x * Math.min(b.vw, b.vh) * b.root.scale.x * gain);
    b.root.translateY((motion.y * b.vh * gain + motion.lift * (b.rise ?? 0)) * b.root.scale.y);
    const range = gain * (style === 'poem' ? .38 : style === 'caption' ? .66 : 1);
    const lastWord = state.words.length - 1;
    // The last word of a hook line swells as it is sung. It grows rightwards while its row slides left by half as
    // much, so the row stays centred and the word never runs over the one before it; a long word swells less.
    let lastSwell = 0, push = 0;
    const lastState = state.words[lastWord], lastGlyph = b.words[lastWord];
    if (hookLine && b.lastRow && lastState && lastGlyph) {
      const w = lastGlyph.mesh.userData.width as number;
      const most = Math.min(0.32, b.lastRow.room / w, (b.lastRow.h * 2.4) / w);
      lastSwell = most * spring(lastState.age, .34, .25);
      push = (w * lastSwell) / 2;
    }
    const c = new THREE.Color();
    state.words.forEach((ws, i) => {
      const g = b.words[i];
      if (!g) return;
      const look = paintWord(ws, i, style, this.palette, energy, exit, c, this.onLight);
      g.mesh.visible = !!look;
      if (!look) return;
      const path = wordFlight(motion.cue, i, ws.age, exit);
      const dx = path.x * Math.min(b.vw, b.vh) * range, dy = path.y * b.vh * range;
      g.mesh.rotation.z = path.turn * range;
      const k = look.k;
      const swell = i === lastWord ? lastSwell : 0;
      const s = (style === 'hook' ? 1 + (1 - k) * 0.4 : style === 'poem' ? 1 + (1 - k) * 0.05 : 1) * (1 + swell);
      const base = g.mesh.userData.baseScale ?? (g.mesh.userData.baseScale = g.mesh.scale.x);
      g.mesh.scale.setScalar(s * base);
      g.mesh.material.color.copy(c);
      g.mesh.material.opacity = look.opacity * fade;
      animateWord(g.mesh, ws, this.onLight);
      if (style === 'poem') {
        // Quiet: settles in from below and warms slightly while sung.
        g.mesh.position.set(g.x + dx, g.y + dy - (1 - k) * 0.06 * unit, 0);
        this.warp?.(g.mesh, state.index * 1000 + i, ws.age);
        return;
      }
      const lift = style === 'hook' ? 0 : (1 - k) * 0.25;
      const slide = b.lastRow?.words.has(i) ? push : 0;
      g.mesh.position.set(g.x - slide + dx, g.y - lift * unit + dy, (1 - k) * (style === 'hook' ? .8 : 0) * unit);
      this.warp?.(g.mesh, state.index * 1000 + i, ws.age);
    });
    // The bed comes up with the first word and goes with the line.
    if (b.scrim) {
      const first = state.words[0];
      const up = first ? clamp01((first.age + 0.1) / 0.25) : 1;
      b.scrim.material.uniforms.uAlpha.value = (this.palette.light ? 0.72 : 0.38) * up * (1 - exit) * fade;
    }
    const n = b.trans.length;
    const fadeLen = style === 'poem' ? 3 : 1.5;
    b.trans.forEach((g, i) => {
      const at = (i + 1) / Math.max(1, n);
      const k = clamp01((state.translationProgress - at + 1 / Math.max(1, n)) * n * (style === 'poem' ? 0.8 : fadeLen));
      g.mesh.visible = k > 0 && exit < 1;
      if (!g.mesh.visible) return;
      g.mesh.position.set(g.x, g.y - (1 - outExpo(k)) * 0.15 * unit, 0);
      if (style === 'poem' && this.onLight) g.mesh.material.color.setRGB(1, 1, 1);
      else g.mesh.material.color.copy(paper).multiplyScalar(style === 'poem' ? 0.72 : 0.8);
      g.mesh.material.opacity = outExpo(k) * (1 - exit) * 0.9 * fade;
      if (this.warp) { g.mesh.scale.setScalar(g.mesh.userData.baseScale ?? 1); this.warp(g.mesh, state.index * 1000 + 500 + i, state.age); }
    });
  }
}
