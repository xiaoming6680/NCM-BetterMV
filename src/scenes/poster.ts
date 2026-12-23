// Poster: Swiss-style typographic plates, like the paper plates of the user's 《△ 三角》. The line being sung is set
// huge on a 12-column grid next to a block in the signal colour, the cover cropped into a shape, hairline rules
// and small labels. Three layouts (stack / slab / split); paper or ink ground per shot. Words slide up out of
// their baseline as they are sung and the word being sung sits on a colour bar; every downbeat the block holds,
// then snaps to its next place on the grid; a marker ticks along the rule on each beat.
import { wordFlight } from '../director/lyricMotion.ts';
import * as THREE from 'three';
import type { FrameCtx, MvScene, SceneInit, Shot } from './types.ts';
import { clamp01, lerp, narrowness, outExpo, rng, snap } from './types.ts';
import { lyricMesh, textMesh, hasCjk, type Face } from '../render/text.ts';
import { VOICES, voiceFor } from './lyricBlock.ts';
import type { LineState } from '../director/lyrics.ts';
import type { SectionLabel } from '../types.ts';
import { Accents } from './hits.ts';
import { lastIndex } from '../director/music.ts';

const H = 9; // page height in world units
const FOV = 22;
const DIST = H / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2));
const LABELS: Record<SectionLabel, string> = { intro: '前奏', verse: '主歌', pre: '预副歌', chorus: '副歌', drop: '高潮', build: '铺垫', break: '间奏', bridge: '桥段', outro: '尾奏' };

type Mesh = THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
interface Word { mesh: Mesh; bar: Mesh; x: number; y: number; w: number; h: number }
interface Line { index: number; root: THREE.Group; words: Word[]; trans: Mesh[] }

/**
 * A translation in two rows: broken at the space or mark nearest its middle (in its middle third), else at the middle.
 */
function halves(text: string): [string, string] {
  const chars = Array.from(text), n = chars.length;
  let at = Math.round(n / 2), best = Infinity;
  for (let i = Math.ceil(n * 0.3); i <= Math.floor(n * 0.7); i++) {
    if (!/[\s\p{P}]/u.test(chars[i - 1] + chars[i])) continue;
    const d = Math.abs(i - n / 2);
    if (d < best) { best = d; at = /\p{P}/u.test(chars[i]) && !/\s/.test(chars[i]) ? i + 1 : i; }
  }
  return [chars.slice(0, at).join('').trim(), chars.slice(at).join('').trim()];
}

const flat = (color: THREE.Color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, toneMapped: false, depthWrite: false });

export class Poster implements MvScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.1, 200);
  private page = new THREE.Group();
  private shot: Shot | null = null;
  private lines = new Map<number, Line>();
  private block: Mesh | null = null;
  private blockSpots: THREE.Vector2[] = [];
  private tick: Mesh | null = null;
  private counter: Mesh | null = null;
  private counterBar = -1;
  private fg = new THREE.Color();
  private bg = new THREE.Color();
  private sig = new THREE.Color();
  private W = 16;

  constructor(private init: SceneInit, private look: 'pulse' | 'ballad' = 'pulse') {
    this.scene.add(this.page);
    this.resize(init.aspect);
  }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    if (Math.abs(this.W - H * aspect) > 0.01) { this.W = H * aspect; this.shot = null; }
  }

  private clear(): void {
    for (const l of this.lines.values()) this.dropLine(l);
    this.lines.clear();
    this.page.traverse(o => { const m = o as Mesh; if (m.isMesh) { m.geometry.dispose(); m.material.dispose(); } });
    this.page.clear();
    this.block = this.tick = this.counter = null;
    this.counterBar = -1;
  }

  private rect(w: number, h: number, mat: THREE.MeshBasicMaterial, x: number, y: number, z = 0): Mesh {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    m.position.set(x, y, z);
    this.page.add(m);
    return m;
  }

  /** The cover inside a shape: 'rect' (w × h crop from the middle), 'circle' or 'tri' (apex up). */
  private coverShape(kind: 'rect' | 'circle' | 'tri', w: number, h: number, x: number, y: number, z: number): Mesh {
    const geo = kind === 'circle' ? new THREE.CircleGeometry(w / 2, 96) : kind === 'tri' ? new THREE.CircleGeometry(w / 2, 3, Math.PI / 2) : new THREE.PlaneGeometry(w, h);
    // UVs: map the shape's bounding box onto a centred crop of the square cover.
    geo.computeBoundingBox();
    const bb = geo.boundingBox!, pos = geo.getAttribute('position'), uv = geo.getAttribute('uv');
    const span = Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y);
    for (let i = 0; i < pos.count; i++) {
      uv.setXY(i, 0.5 + (pos.getX(i) - (bb.min.x + bb.max.x) / 2) / span, 0.5 + (pos.getY(i) - (bb.min.y + bb.max.y) / 2) / span);
    }
    uv.needsUpdate = true;
    const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: this.init.cover, toneMapped: false }));
    m.position.set(x, y, z);
    this.page.add(m);
    return m as Mesh;
  }

  private label(text: string, h: number, x: number, y: number, align: 'left' | 'right', opacity = 0.75): Mesh {
    const m = textMesh(text, 'bold', h, { px: 72, halo: 'none' }) as unknown as Mesh;
    m.material.color.copy(this.fg);
    m.material.opacity = opacity;
    m.material.toneMapped = false;
    m.position.set(align === 'left' ? x : x - (m.userData.width as number), y, 0.05);
    this.page.add(m);
    return m;
  }

  /** Static elements of a layout; the words come per line. */
  private build(shot: Shot): void {
    this.clear();
    const { palette } = this.init;
    const random = rng(shot.seed);
    const W = this.W, M = H * 0.07; // page width, margin
    const inkGround = this.look === 'ballad' ? random() < 0.3 : random() < 0.5;
    this.bg.copy(inkGround ? palette.ink : palette.paper);
    this.fg.copy(inkGround ? palette.paper : palette.ink);
    this.scene.background = this.bg.clone();
    // 12-column grid, faint.
    const hair = flat(this.fg, 0.07);
    for (let c = 0; c <= 12; c++) this.rect(0.012, H, hair, -W / 2 + M + ((W - 2 * M) * c) / 12, 0, -0.5);
    for (let r = 0; r <= 6; r++) this.rect(W, 0.012, hair, 0, -H / 2 + M + ((H - 2 * M) * r) / 6, -0.5);
    // The signal colour for blocks and bars — unless it is as light as the ground (a black-and-white cover's white
    // on paper), then halfway to ink so it still shows.
    const lum = (c: THREE.Color) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
    this.sig.copy(palette.signal);
    if (Math.abs(lum(this.sig) - lum(this.bg)) < 0.2) this.sig.lerp(palette.ink, 0.5);
    // A narrow (portrait) page has no room beside the words for the circle: it lies under them, so it is set smaller
    // and kept off the type's lightness (a grey cover's white circle swallowed white words).
    const narrow = narrowness(W / H);
    // A near-monochrome print gets one spot ink, distinct from its lettering.
    if (Math.abs(lum(this.sig) - lum(this.fg)) < .13 && this.look === 'pulse')
      this.sig.lerp(new THREE.Color('#fa603a'), .85);
    if (narrow < 1 && Math.abs(lum(this.sig) - lum(this.fg)) < 0.3) this.sig.lerp(this.bg, 0.6);
    const sig = flat(this.sig);
    const variant = shot.variant;
    if (variant === 'slab') {
      this.block = this.rect(W * 1.2, H * 0.26, sig, 0, 0, -0.3);
      this.blockSpots = [new THREE.Vector2(0, 0), new THREE.Vector2(0, H * 0.06), new THREE.Vector2(0, -H * 0.06)];
      this.coverShape('tri', H * 0.36, H * 0.36, -W / 2 + M + H * 0.2, H / 2 - M - H * 0.17, -0.2);
    } else if (variant === 'split') {
      this.coverShape('rect', W * 0.38, H, -W / 2 + W * 0.19, 0, -0.2);
      this.block = this.rect(H * 0.12, H * 0.12, sig, -W / 2 + W * 0.38, H / 2 - M - H * 0.06, 0.1);
      this.blockSpots = [new THREE.Vector2(-W / 2 + W * 0.38, H / 2 - M - H * 0.06), new THREE.Vector2(-W / 2 + W * 0.38, -H / 2 + M + H * 0.06)];
    } else {
      const R = H * 0.34 * (0.55 + 0.45 * narrow);
      this.block = new THREE.Mesh(new THREE.CircleGeometry(R, 128), sig) as unknown as Mesh;
      this.page.add(this.block);
      this.blockSpots = [new THREE.Vector2(W / 2 - R * .55, -H * .018), new THREE.Vector2(W / 2 - R * .9, H * .047), new THREE.Vector2(W / 2 - R * .35, -H * .105)];
      const size = H * (.22 + .21 * narrow);
      const cx = W / 2 - M - Math.min(H * .52, W * .24);
      this.coverShape(random() < .5 ? 'rect' : 'circle', size, size, cx, -H * .18, -.12);
    }
    if (this.block) this.block.position.set(this.blockSpots[0].x, this.blockSpots[0].y, this.block.position.z || -0.3);
    // Rule along the bottom with a beat marker, and the labels.
    const rule = flat(this.fg, 0.5);
    this.rect(W - 2 * M, 0.02, rule, 0, -H / 2 + M * 0.8, 0.02);
    this.tick = this.rect(H * 0.03, H * 0.03, flat(this.sig), -W / 2 + M, -H / 2 + M * 0.8, 0.03);
    // Share the bottom rule with the counter, clear of the upper-right HUD.
    this.label(`${LABELS[shot.section.label]}\u3000${Math.round(this.init.music.shownBpm(shot.start + 0.01))} BPM`, H * 0.028, W / 2 - M, -H / 2 + M * 0.35, 'right');
  }

  private layoutLine(state: LineState): Line {
    const shot = this.shot!;
    const W = this.W, M = H * 0.07;
    const root = new THREE.Group();
    root.userData.lyrics = true;
    const line = state.line;
    const cjk = hasCjk(line.text);
    const words: Word[] = [];
    const variant = shot.variant;
    // The words in the song's lyric voice (lyricBlock.ts VOICES): pulse and rap in its condensed capitals, a ballad in
    // its serif.
    const face: Face = this.look === 'ballad' ? VOICES[voiceFor('ballad', this.init.seed)].faces[0] : 'condensed';
    const mk = (text: string, h: number) => {
      const m = lyricMesh(text, face, h, { px: 200, halo: 'none' }) as unknown as Mesh;
      m.material.toneMapped = false;
      return m;
    };
    let x0: number, y0: number, maxW: number, h: number, align: 'left' | 'right' = 'left';
    if (variant === 'slab') { x0 = -W / 2 + M; y0 = H * 0.01; maxW = W - 2 * M; h = H * 0.13; }
    else if (variant === 'split') { x0 = W / 2 - M; y0 = H * 0.28; maxW = W * 0.52; h = H * 0.12; align = 'right'; }
    else { x0 = -W / 2 + M; y0 = H / 2 - M - H * 0.08; maxW = W * 0.55; h = H * 0.12; }
    // Fit: shrink until the line takes at most four rows.
    const probe = line.words.map(w => mk(w.text, h));
    const gap = cjk ? h * 0.08 : h * 0.3;
    let total = probe.reduce((a, m) => a + (m.userData.width as number), 0) + gap * (probe.length - 1);
    // On the slab the line runs as one row inside the bar (knocked-out type only reads on the bar). A single word
    // wider than the column shrinks the line too, or it would run into the cover and the block.
    const rowsMax = variant === 'slab' ? 1 : 4;
    const widest = Math.max(1e-3, ...probe.map(m => m.userData.width as number));
    const scale = Math.min(total > maxW * rowsMax * 0.98 ? (maxW * rowsMax * 0.98) / total : 1, (maxW * 0.98) / widest);
    h *= scale;
    probe.forEach(m => { m.scale.setScalar(scale); m.userData.width = (m.userData.width as number) * scale; });
    total *= scale;
    // Stack keeps each Latin word on its own row when it fits: the poster look.
    const stack = variant === 'stack' && !cjk && probe.length <= 5;
    const rows: number[][] = [[]];
    let acc = 0;
    probe.forEach((m, i) => {
      const w = m.userData.width as number;
      if (acc > 0 && variant !== 'slab' && (stack || acc + w > maxW)) { rows.push([]); acc = 0; }
      rows[rows.length - 1].push(i);
      acc += w + gap * scale;
    });
    const lineH = h * (cjk ? 1.2 : 1.02);
    if (variant === 'slab') y0 = ((rows.length - 1) * lineH) / 2;
    // A word that names a colour sits on a bar of that colour while sung (the type keeps the print's two inks).
    const barMat = (i: number) => {
      const mat = flat(line.words[i].color ? new THREE.Color(line.words[i].color) : this.sig);
      mat.transparent = true;
      return mat;
    };
    rows.forEach((row, r) => {
      const rowW = row.reduce((a, i) => a + (probe[i].userData.width as number), 0) + gap * scale * (row.length - 1);
      let x = align === 'left' ? x0 : x0 - rowW;
      for (const i of row) {
        const m = probe[i], w = m.userData.width as number;
        const y = y0 - r * lineH;
        const bar = new THREE.Mesh(new THREE.PlaneGeometry(1, h * 0.92), barMat(i)) as unknown as Mesh;
        bar.geometry.translate(0.5, 0, 0);
        bar.position.set(x - h * 0.06, y, 0.1);
        bar.scale.x = 0.0001;
        root.add(bar, m);
        words.push({ mesh: m, bar, x, y, w, h });
        x += w + gap * scale;
      }
    });
    // The translation under the words, in one row as wide as the page allows (in the split layout, up to the cover):
    // two rows when it is wider (a narrow, portrait page ran it off the side), smaller if it still is.
    const trans: Mesh[] = [];
    if (line.translation) {
      const th = H * 0.034, room = variant === 'split' ? W * 0.62 - M : W - 2 * M;
      const mkT = (text: string) => {
        const m = lyricMesh(text, 'bold', th, { px: 96, halo: 'none' }) as unknown as Mesh;
        m.material.toneMapped = false;
        return m;
      };
      const text = line.translation.trim();
      const one = mkT(text);
      if ((one.userData.width as number) <= room) trans.push(one);
      else {
        one.geometry.dispose();
        one.material.dispose();
        for (const part of halves(text)) if (part) trans.push(mkT(part));
      }
      const fit = Math.min(1, room / Math.max(1e-3, ...trans.map(m => m.userData.width as number)));
      const top = variant === 'slab' ? -H * 0.2 : y0 - (rows.length - 1) * lineH - h * 0.9;
      trans.forEach((m, r) => {
        m.scale.setScalar(fit);
        const tw = (m.userData.width as number) * fit;
        m.position.set(align === 'left' ? x0 : x0 - tw, top - r * th * fit * 1.35, 0.12);
        root.add(m);
      });
    }
    this.page.add(root);
    return { index: state.index, root, words, trans };
  }

  private dropLine(l: Line): void {
    this.page.remove(l.root);
    l.root.traverse(o => { const m = o as Mesh; if (m.isMesh) { m.geometry.dispose(); m.material.dispose(); } });
  }

  update(ctx: FrameCtx): void {
    const { t, music, shot, palette } = ctx;
    if (this.shot !== shot) { this.shot = shot; this.build(shot); }
    const info = music.at(t);
    const since = t - shot.start;
    const W = this.W, M = H * 0.07;
    const onSlab = shot.variant === 'slab';

    // Entrance: the page settles in over half a second.
    const enter = outExpo(clamp01(since / 0.5));
    this.page.position.set(0, (1 - enter) * -0.6, 0);

    // The block holds, then snaps to its next spot on each bar's hit (a bar that starts on no drum leaves it where it
    // is; it used to move on the bare downbeat), and bumps on the kicks (ballads half as much).
    if (this.block && this.blockSpots.length) {
      const spots = this.blockSpots, n = spots.length, bars = Accents.of(music).barHits(), i = lastIndex(bars, t);
      const a = spots[(i + 1 + n) % n], b = spots[(i + n) % n];
      const e = i < 0 ? 1 : snap((t - bars[i]) / (0.12 * music.barDuration(bars[i])));
      const kick = (this.look === 'ballad' ? 0.5 : 1) * music.pulse('kick', t, 0.1);
      this.block.position.x = lerp(b.x, a.x, e);
      this.block.position.y = lerp(b.y, a.y, e);
      this.block.scale.setScalar((onSlab ? 1 : 1 + kick * 0.06) * (0.2 + 0.8 * enter));
    }
    // A marker ticks along the rule, one step per beat across the bar.
    if (this.tick) {
      const steps = info.meter;
      const step = Math.floor(info.inBar) % steps;
      const travel = outExpo(clamp01((info.inBar % 1) / .18));
      this.tick.position.x = -W / 2 + M + (W - 2 * M) * (step + .5 - .35 * (1 - travel)) / steps;
      this.tick.scale.x = 1 + (1 - travel) * 3;
    }
    // Bar counter, bottom left, like the counter of 《三角》.
    if (info.bar !== this.counterBar) {
      if (this.counter) { this.page.remove(this.counter); this.counter.geometry.dispose(); this.counter.material.dispose(); }
      this.counterBar = info.bar;
      this.counter = this.label(`${this.look === 'ballad' ? '○' : '△'} ${String(info.bar + 1).padStart(3, '0')}`, H * 0.03, -W / 2 + M, -H / 2 + M * 0.35, 'left', 0.85);
    }

    // Lines: the leaving one fades, the entering one builds word by word.
    const states = ctx.lyrics.visible(t);
    const keep = new Set(states.map(s => s.index));
    for (const [i, l] of Array.from(this.lines)) if (!keep.has(i)) { this.dropLine(l); this.lines.delete(i); }
    for (const st of states) {
      const l = this.lines.get(st.index) ?? this.lines.set(st.index, this.layoutLine(st)).get(st.index)!;
      // Keep the final syllable legible until the fade. A short lift keeps the
      // top row on the page even when two singers overlap.
      const fade = (1 - st.exit) * (1 - st.exit);
      const drift = ctx.lyrics.motion(st, this.look === 'ballad');
      l.root.position.x = drift.x * Math.min(W, H) * .5;
      l.root.position.y = (drift.lift * .046 + drift.y * .6) * H;
      st.words.forEach((ws, i) => {
        const w = l.words[i];
        if (!w) return;
        const k = outExpo(clamp01((ws.age + 0.05) / 0.22));
        w.mesh.visible = ws.age > -0.05 && fade > 0;
        const path = wordFlight(drift.cue, i, ws.age, st.exit);
        const x = w.x + path.x*Math.min(W,H)*.48, y = w.y + path.y*H*.48;
        w.mesh.position.set(x, y - (1 - k) * w.h * .5, .2);
        w.bar.position.set(x - w.h*.06, y, .1);
        const singing = ws.progress > 0 && ws.progress < 1 || (ws.age >= 0 && ws.age < 0.12);
        // Colour bar under the sung word; on the slab the words knock out to the ground colour.
        w.bar.scale.x = singing ? Math.max(0.0001, (w.w + w.h * 0.12) * outExpo(clamp01(ws.age / 0.12))) : 0.0001;
        w.bar.visible = singing && !onSlab;
        w.bar.material.opacity = fade * k;
        const base = onSlab ? this.bg : this.fg;
        w.mesh.material.color.copy(singing && !onSlab ? this.bg : base);
        if (singing && onSlab) w.mesh.material.color.copy(palette.paper);
        w.mesh.material.opacity = k * fade;
      });
      for (const m of l.trans) {
        m.material.color.copy(this.fg);
        m.material.opacity = clamp01(st.translationProgress * 3) * 0.75 * fade;
      }
    }

    // A slow parallax drift.
    const random = rng(shot.seed);
    const sx = random() < 0.5 ? -1 : 1;
    const k = clamp01(since / Math.max(0.5, shot.end - shot.start));
    this.camera.position.set(sx * lerp(0.25, -0.25, k), lerp(0.12, -0.12, k), DIST);
    this.camera.lookAt(0, 0, 0);
    this.camera.updateMatrixWorld();
    ctx.fx.bloom = 0.05;
    ctx.fx.vignette = 0.12;
    ctx.fx.grain = 0.03;
  }
}
