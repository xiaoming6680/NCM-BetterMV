// Relief: the album cover rebuilt as a field of columns (colour = pixel, height = brightness), tiled forever.
// The camera flies over it at a speed set in beats, so the flight follows every tempo change; kicks send
// ripples through the field, each bar a scan line sweeps away from the camera, and the sung words stand
// at fixed points on the path so the camera flies through them (beside the line, facing the camera,
// when it tracks alongside; lying on the cover when it rises over it). The translation stands under the words.
import * as THREE from 'three';
import type { FrameCtx, MvScene, SceneInit, Shot } from './types.ts';
import { wordFlight } from '../director/lyricMotion.ts';
import { spring } from '../director/spring.ts';
import { clamp01, inOutCubic, lerp, narrowness, outExpo, rng, smooth, punch } from './types.ts';
import { lyricMesh as textMesh, hasCjk } from '../render/text.ts';
import { namedColor } from './lyricRig.ts';
import { lyricRows } from './lyricBlock.ts';
import type { LineState } from '../director/lyrics.ts';
import { Accents } from './hits.ts';
import { COLS, SpecRing, Spectrogram } from './viz.ts';

const N = 192;
const CELL = 0.36;
const W = N * CELL;
const SPEED = 2.4; // world units per beat
const RIPPLES = 8;
const RIDE = 2.0; // time ahead on the flight path before the framing correction
const NB = 64;
/** Spectrum columns on the GPU (17 s): the field ahead is the next ten seconds or so of the song. */
const RING = 1024;
/** Seconds of the song behind and ahead of the camera kept in the ring. */
const BACK = 2, AHEAD = 11;

// The field is also the song coming at the camera, as the spectrum tube is: each row of columns ahead is a moment
// still to come (the further, the later), and across it, out from the flight line, the bands run from the bass by
// the valley walls to the treble far out. The field is let down to a dim relief and lit where the song is: where a
// band will be loud its columns light up, their tops glowing; far ahead dimmer, going out behind the camera.
const vertexShader = /* glsl */ `
  attribute vec2 aCell;
  attribute vec3 aColor;
  attribute float aLum;
  uniform vec2 uOrigin;
  uniform float uHeight, uFlat, uKick, uSink, uIsland;
  uniform vec4 uRipples[${RIPPLES}];
  uniform vec3 uCam;
  uniform sampler2D tSpec;
  uniform float uNow, uNowZ, uColsPerUnit, uSpecOn;
  varying vec3 vColor, vNormal, vWorld;
  varying float vTop, vRel, vLum, vSpec, vAge, vOn;
  // Same curve as Relief.flyer(): the flight line, as x for a world z.
  float pathX(float z) {
    float b = -z / ${SPEED.toFixed(4)};
    return sin(b / 32.0 * 6.2831853) * 3.2 + sin(b / 13.0 * 6.2831853) * 0.8;
  }
  void main() {
    vec2 base = (aCell + 0.5) * ${CELL.toFixed(4)};
    vec2 rel = mod(base - uOrigin + ${(W / 2).toFixed(4)}, ${W.toFixed(4)}) - ${(W / 2).toFixed(4)};
    vec2 xz = uOrigin + rel;
    float h = mix(0.12 + pow(aLum, 1.5) * uHeight, 0.05 + aLum * 0.12, uFlat);
    float r = 0.0;
    for (int k = 0; k < ${RIPPLES}; k++) {
      vec4 rp = uRipples[k];
      if (rp.w <= 0.0) continue;
      float d = length(xz - rp.xy);
      r += exp(-pow((d - rp.z * 11.0) / 1.4, 2.0)) * exp(-rp.z * 1.8) * rp.w;
    }
    // (Ripples die down right round the camera, so a kick never heaves the field up into the lens.)
    r *= smoothstep(1.5, 4.5, length(xz - uCam.xz));
    h += r * (0.8 + uHeight * 0.25) * (1.0 - uFlat * 0.7);
    h *= 1.0 + uKick * 0.3 * aLum * (1.0 - uFlat);
    // A valley along the flight line keeps the camera clear of the columns; the walls either side stay tall.
    float off = abs(xz.x - pathX(xz.y));
    float valley = smoothstep(1.3, 4.8, off);
    // The song at this row (rows ahead of now are later) and this band (out from the flight line).
    float c = uNow + (uNowZ - xz.y) * uColsPerUnit;
    float s = texture2D(tSpec, vec2((clamp((off - 2.0) / 22.0, 0.0, 1.0) * ${(NB - 1).toFixed(1)} + 0.5) / ${NB.toFixed(1)}, (mod(c, ${RING.toFixed(1)}) + 0.5) / ${RING.toFixed(1)})).r;
    float on = uSpecOn * (1.0 - max(uIsland, uFlat));
    vSpec = smoothstep(0.55, 1.0, s) * on;
    vOn = on;
    vAge = (uNow - c) / ${COLS.toFixed(1)};
    // (Light only, no lift: standing up, the columns filled the dark sky and the frame only got lighter; and one
    // standing up into the lens filled the frame with a blur.)
    h *= mix(mix(0.2, 1.0, valley), 1.0, max(uIsland, uFlat));
    vec3 p = position;
    p.xz *= ${(CELL * 0.9).toFixed(4)};
    p.y *= h;
    float edge = max(abs(rel.x), abs(rel.y)) / ${(W / 2).toFixed(4)};
    vec3 world = vec3(xz.x + p.x, p.y - smoothstep(0.62, 1.0, edge) * uSink, xz.y + p.z);
    // Island mode: everything outside one tile drops away.
    world.y -= step(0.5, uIsland) * step(0.999, edge) * 40.0;
    vWorld = world; vNormal = normal; vColor = aColor; vLum = aLum;
    vTop = step(0.99, position.y); vRel = clamp(position.y, 0.0, 1.0);
    gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  }`;

const fragmentShader = /* glsl */ `
  uniform vec3 uFog, uSignal, uCam, uKeyColor;
  uniform float uFogDensity, uKick, uScanZ, uScan, uGlow, uRest;
  varying vec3 vColor, vNormal, vWorld;
  varying float vTop, vRel, vLum, vSpec, vAge, vOn;
  void main() {
    vec3 n = normalize(vNormal);
    float key = max(dot(n, normalize(vec3(-0.45, 0.8, 0.4))), 0.0);
    float back = pow(max(dot(n, normalize(vec3(0.6, 0.25, -0.75))), 0.0), 2.0);
    vec3 col = vColor * (0.2 + key * 0.7 * uKeyColor) + vColor * back * 0.25;
    col *= mix(0.3, 1.0, vRel) * mix(0.7, 1.0, vTop);
    // Compress the cover's brightest areas so only the signal accents reach the bloom threshold.
    col /= 1.0 + max(col.r, max(col.g, col.b)) * 0.35;
    // With the sound on, the field is let down and lit where the song is: tops glowing in their own colour, the
    // signal colour over the loudest; far ahead dimmer, behind going out. (No flare at now: here now is the whole
    // near field, and lighting it up whited the frame.)
    float lit = vAge < 0.0 ? 0.5 + 0.5 * exp(vAge * 0.4) : exp(-vAge * 0.8);
    col *= mix(1.0, uRest + (1.1 - uRest) * vSpec * lit, vOn);
    // Facade shadow below a bright cap. Strong rows catch a reflected band on the side.
    float lip = smoothstep(.78,.98,vRel) * (1. - vTop);
    col *= .64 + .36 * vTop;
    col += mix(vColor, uSignal, .62) * (vTop * .52 + lip * .85) * vSpec * vSpec * lit;
    col += uKeyColor * lip * (.05 + .09 * uKick);
    float band = exp(-pow(abs(vWorld.z - uScanZ) / .55, 2.)) * uScan;
    col += uSignal * (band * (0.6 + vTop * 1.6) + vTop * uKick * uGlow * smoothstep(0.55, 0.95, vLum) * 1.0);
    float d = length(vWorld - uCam);
    col = mix(col, uFog, 1.0 - exp(-pow(d * uFogDensity, 2.0)));
    gl_FragColor = vec4(col, 1.0);
  }`;

interface Banner {
  root: THREE.Group;
  words: Array<{ mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; x: number; y: number }>;
  trans: Array<{ mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>; x: number; y: number }>;
  /** Complete text block in its local frame, including the translation. */
  bounds: THREE.Box3;
  variant: Shot['variant'];
  from: number;
  to: number;
}

/** One crossing time in song seconds. A close following line can already be
 * visible farther down the valley while this sign passes the camera. */
export function reliefCrossing(end: number, next: number, beat: number): number {
  return end + Math.max(.27, Math.min(.56, 1.5*beat, next - end + .06));
}

/** Lay out once, using two samples of the terrain path. No current camera,
 * per-frame clock or screen-space correction enters the sign's transform. */
export function anchorReliefLine(root: THREE.Object3D, bounds: THREE.Box3, aspect: number,
    read: { pos: THREE.Vector3; fov: number }, crossing: THREE.Vector3, low: boolean) {
  const dx = read.pos.x - crossing.x, dz = read.pos.z - crossing.z;
  const halfHeight = Math.hypot(dx, dz) * Math.tan(THREE.MathUtils.degToRad(read.fov) * .5);
  const size = bounds.getSize(new THREE.Vector3());
  const scale = Math.min(1, 1.54*halfHeight*aspect / Math.max(.1, size.x), 1.14*halfHeight / Math.max(.1, size.y));
  root.position.copy(crossing);
  root.position.y += (low ? .26 : -.34) * scale;
  root.rotation.set(0, Math.atan2(dx, dz), 0);
  root.scale.setScalar(scale);
  root.updateMatrix();
  root.matrixAutoUpdate = false;
}

/** Fit a tilted sign in the moving lens, independently of the terrain. */
export class ReliefFraming {
  private view = new THREE.Matrix4();
  private box = new THREE.Box3();
  private shift = new THREE.Vector3();

  fit(camera: THREE.PerspectiveCamera, root: THREE.Object3D, bounds: THREE.Box3) {
    if (bounds.isEmpty()) return;
    // Keep a side view from turning edge-on.
    const angle = root.quaternion.angleTo(camera.quaternion), limit = Math.PI * .2;
    if (angle > limit) root.quaternion.slerp(camera.quaternion, 1 - limit/angle);
    root.updateMatrix();
    this.view.multiplyMatrices(camera.matrixWorldInverse, root.matrix);
    const { min, max } = this.box.copy(bounds).applyMatrix4(this.view);
    const y = Math.tan(THREE.MathUtils.degToRad(camera.fov) * .5), x = y * camera.aspect;
    // The director may zoom by another 15% after scene.update. Allow for
    // that accent and leave room for moving words and the transport bar.
    const depth = Math.max((max.x-min.x)/(1.48*x), (max.y-min.y)/(1.08*y), 1.5);
    // Ease into the minimum distance instead of stopping the approach in one frame.
    const margin = depth * .18, delta = max.z + depth;
    const back = delta > margin ? delta : Math.max(0, delta + margin) ** 2 / (4 * margin);
    const halfW = (back - max.z) * x * .79, halfH = (back - max.z) * y * .63;
    const dx = Math.max(-halfW - min.x, Math.min(0, halfW - max.x));
    const dy = Math.max(-halfH - min.y, Math.min(0, halfH - max.y));
    root.position.add(this.shift.set(dx, dy, -back).applyQuaternion(camera.quaternion));
  }
}

export class Relief implements MvScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.1, 400);
  private material: THREE.ShaderMaterial;
  private ripples = Array.from({ length: RIPPLES }, () => new THREE.Vector4());
  private banners = new Map<number, Banner>();
  private framing = new ReliefFraming();
  private ring: SpecRing;

  constructor(private init: SceneInit) {
    const { palette } = init;
    this.ring = new SpecRing(Spectrogram.of(init.stereo, init.music.duration + 8, NB, 30), RING);
    this.scene.background = palette.ink.clone();
    const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.index = box.index;
    geometry.setAttribute('position', box.getAttribute('position'));
    geometry.setAttribute('normal', box.getAttribute('normal'));
    const cells = new Float32Array(N * N * 2), colors = new Float32Array(N * N * 3), lums = new Float32Array(N * N);
    const src = init.coverPixels, S = init.coverSize, c = new THREE.Color();
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const k = j * N + i;
      const sx = Math.min(S - 1, Math.floor(((i + 0.5) / N) * S)), sy = Math.min(S - 1, Math.floor(((j + 0.5) / N) * S));
      const o = (sy * S + sx) * 4;
      c.setRGB(src[o] / 255, src[o + 1] / 255, src[o + 2] / 255, THREE.SRGBColorSpace);
      cells[k * 2] = i; cells[k * 2 + 1] = j;
      colors[k * 3] = c.r; colors[k * 3 + 1] = c.g; colors[k * 3 + 2] = c.b;
      lums[k] = 0.2126 * (src[o] / 255) + 0.7152 * (src[o + 1] / 255) + 0.0722 * (src[o + 2] / 255);
    }
    geometry.setAttribute('aCell', new THREE.InstancedBufferAttribute(cells, 2));
    geometry.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3));
    geometry.setAttribute('aLum', new THREE.InstancedBufferAttribute(lums, 1));
    geometry.instanceCount = N * N;
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader,
      uniforms: {
        uOrigin: { value: new THREE.Vector2() }, uHeight: { value: 2.4 }, uFlat: { value: 0 }, uKick: { value: 0 },
        uSink: { value: 5 }, uIsland: { value: 0 }, uRipples: { value: this.ripples },
        uFog: { value: palette.ink.clone() }, uSignal: { value: palette.signal.clone() }, uCam: { value: new THREE.Vector3() },
        uKeyColor: { value: palette.paper.clone() }, uFogDensity: { value: 0.045 }, uScanZ: { value: 0 }, uScan: { value: 0 }, uGlow: { value: 1 },
        tSpec: { value: this.ring.texture }, uNow: { value: 0 }, uNowZ: { value: 0 }, uColsPerUnit: { value: 1 }, uSpecOn: { value: init.stereo ? 1 : 0 },
        // The field between the sounds: a light cover let down by half (it filled the frame), a dark one hardly.
        uRest: { value: palette.light ? 0.5 : 0.8 },
      },
    });
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.resize(init.aspect);
  }

  resize(aspect: number): void {
    if (this.camera.aspect !== aspect) {
      for (const b of this.banners.values()) this.dropBanner(b);
      this.banners.clear();
    }
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  keepUp(t: number): void {
    this.ring.spec.prefetch(t, 0.8);
  }

  /** Where the flight line is at time t (camera height is added per shot). */
  private flyer(t: number, out = new THREE.Vector3()): THREE.Vector3 {
    const b = this.init.music.visual.position(t);
    return out.set(Math.sin((b / 32) * Math.PI * 2) * 3.2 + Math.sin((b / 13) * Math.PI * 2) * 0.8, 0, -b * SPEED);
  }

  /** The shot's framing at time t, before the beat's punch and the shake. */
  private pose(t: number, shot: Shot) {
    const p = this.flyer(t);
    const ahead = this.flyer(t + 0.6);
    const dir = ahead.clone().sub(p).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
    dir.normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x);
    const shotLen = Math.max(0.2, shot.end - shot.start);
    const k = clamp01((t - shot.start) / shotLen);
    const random = rng(shot.seed);
    const side = random() < 0.5 ? -1 : 1;
    let fov = 55, flat = 0, island = 0, origin = new THREE.Vector2(p.x, p.z - W * 0.22);
    const pos = new THREE.Vector3(p.x, 4.2, p.z);
    const look = new THREE.Vector3();
    // bank: flying along the line (the look rides with the camera); the others look at the line from off it.
    let bank = true;
    const lookAlong = (pitch: number) => look.copy(pos).addScaledVector(dir, Math.cos(pitch) * 10).add(new THREE.Vector3(0, Math.sin(pitch) * 10, 0));
    switch (shot.variant) {
      case 'rise': {
        // Pull up from the field to the whole cover, which settles into a flat, readable image floating in the dark.
        const from = this.flyer(shot.start);
        const tileX = (Math.floor(from.x / W) + 0.5) * W, tileZ = (Math.floor(from.z / W) + 0.5) * W;
        const e = inOutCubic(k);
        flat = smooth((k - 0.25) / 0.5);
        island = 1;
        origin = new THREE.Vector2(tileX, tileZ);
        pos.set(lerp(p.x, tileX, e), lerp(6, 56, e), lerp(p.z, tileZ, e));
        look.copy(pos).add(new THREE.Vector3(0, Math.sin(lerp(-0.45, -1.55, e)) * 10, -Math.cos(lerp(-0.45, -1.55, e)) * 10));
        fov = 45;
        bank = false;
        break;
      }
      case 'dive': {
        const e = outExpo(k * 1.6);
        pos.y = lerp(11, 3.6, e);
        lookAlong(lerp(-0.62, -0.18, e));
        fov = lerp(48, 58, e);
        break;
      }
      case 'low': {
        // Skimming the valley floor, looking slightly up at the walls.
        pos.y = 1.25;
        lookAlong(0.07);
        fov = 66;
        break;
      }
      case 'crane': {
        pos.copy(p).addScaledVector(dir, -5).setY(lerp(11, 13.5, k));
        look.copy(p).addScaledVector(dir, 9);
        fov = 50;
        bank = false;
        break;
      }
      case 'side': {
        // Tracking alongside the flight line from above one wall.
        pos.copy(p).addScaledVector(right, 7 * side).addScaledVector(dir, 2).setY(3.6);
        look.copy(p).addScaledVector(dir, 4).setY(1.4);
        fov = 46;
        bank = false;
        break;
      }
      case 'orbit': {
        const a = random() * Math.PI * 2 + k * Math.PI * 0.8 * side;
        pos.copy(p).add(new THREE.Vector3(Math.cos(a) * 6.5, 3.2, Math.sin(a) * 6.5));
        look.copy(p).addScaledVector(dir, 2).setY(1.6);
        fov = 52;
        bank = false;
        break;
      }
      default:
        lookAlong(-0.2);
    }
    return { p, pos, look, fov, flat, island, origin, bank, k };
  }

  update(ctx: FrameCtx): void {
    const { t, music, shot, palette } = ctx;
    const u = this.material.uniforms;
    const info = music.at(t);
    const energy = shot.section.energy;
    const kick = music.pulse('kick', t, 0.14);
    // How far into a section that rises into a louder one: drives the heat-up.
    const next = music.a.sections[shot.sectionIndex + 1];
    const build = next && next.energy > shot.section.energy + 0.08 && shot.section.label !== 'intro'
      ? smooth((t - shot.section.start) / Math.max(1, shot.section.end - shot.section.start)) : 0;
    u.uHeight.value = 1.6 + energy * 2.2;
    const framing = this.pose(t, shot);
    const { p, pos, look, flat, island, origin, bank, k } = framing;
    let fov = framing.fov;
    const cam = this.camera;
    // A punch on the bar's hit, the bob of the beat, and (while heating up) a widening lens and a shake.
    const beatLen = 60 / Math.max(40, info.bpm);
    fov -= punch(Accents.of(music).sinceBar(t), beatLen / 6, Math.min(0.06, 0.12 * beatLen)) * 2.5 * (0.4 + energy);
    fov += build * 12;
    pos.y += Math.sin(info.pos * Math.PI) * 0.06 + kick * 0.05;
    const shake = build * build * 0.14 + kick * build * 0.1;
    pos.x += (Math.sin(t * 37.1) + Math.sin(t * 23.3)) * shake * 0.5;
    pos.y += (Math.sin(t * 31.7) + Math.sin(t * 19.9)) * shake * 0.5;

    // (The camera flies its own path: it used to be lifted over tall columns, which the user found unnatural and had
    // taken out. The valley along the flight line and the calm round the camera still keep most columns clear.)
    u.uFlat.value = flat;
    u.uIsland.value = island;
    this.updateRipples(t, energy, build);
    // The song laid along the flight: now a few units ahead of the camera, a beat every SPEED units on from there.
    const now = t * COLS;
    this.ring.sync(Math.floor(now - BACK * COLS), Math.floor(now + AHEAD * COLS));
    u.uNow.value = now;
    u.uNowZ.value = p.z - 4;
    u.uColsPerUnit.value = (COLS * 60) / Math.max(40, music.visual.bpm(t)) / SPEED;

    cam.fov = fov;
    cam.updateProjectionMatrix();
    cam.position.copy(pos);
    cam.up.set(0, 1, 0);
    cam.lookAt(look);
    if (bank) cam.rotateZ(-(this.flyer(t + 0.35).x - this.flyer(t - 0.35).x) * 0.06);

    // Heat: the air turns towards the signal colour and the scan line goes from once a bar to every beat.
    u.uFog.value.copy(palette.ink).lerp(palette.signal, build * 0.16);
    (this.scene.background as THREE.Color).copy(palette.ink).lerp(palette.signal, build * 0.08);
    u.uKeyColor.value.copy(palette.paper).lerp(palette.signal, build * 0.45);
    u.uOrigin.value.copy(origin);
    u.uKick.value = kick;
    u.uSink.value = island ? 0 : 6;
    u.uCam.value.copy(cam.position);
    u.uFogDensity.value = shot.variant === 'rise' ? lerp(0.03, 0.006, smooth(k * 1.4)) : shot.variant === 'crane' ? 0.018 : 0.026;
    const perBeat = build > 0.45;
    const scanPhase = perBeat ? info.phase : info.barPhase;
    u.uScanZ.value = p.z - scanPhase * (perBeat ? 16 : 34);
    u.uScan.value = (1 - scanPhase) * (0.4 + energy * 0.9 + build * 0.6);
    u.uGlow.value = 0.6 + energy + build * 0.6;
    ctx.fx.bloom = 0.28 + energy * 0.22 + build * 0.15;
    ctx.fx.ca = build * build * 0.5 + kick * build * 0.4;
    // Through the closing outro the picture dims to a quarter (the closing credits stand over it).
    ctx.fx.fade = 0.75 * smooth(music.endingProgress(t));

    this.updateBanners(ctx, framing);
  }

  /** Ripples from the latest kicks, centred on the path ahead of where the camera was. */
  private updateRipples(t: number, energy: number, build: number): void {
    const hits = this.init.music.hitsBetween('kick', t - 1.5, t + 1e-3).filter(h => h[1] > 0.3).slice(-RIPPLES);
    for (let i = 0; i < RIPPLES; i++) {
      const h = hits[i];
      if (!h) { this.ripples[i].set(0, 0, 0, 0); continue; }
      const at = this.flyer(h[0] + 1.2);
      const jitter = rng(Math.floor(h[0] * 1000))();
      this.ripples[i].set(at.x + (jitter - 0.5) * 6, at.z, t - h[0], h[1] * (0.5 + energy + build * 0.5));
    }
  }

  private buildBanner(state: LineState, aspect: number, shot: Shot, anchored: boolean): Banner {
    const root = new THREE.Group();
    root.userData.lyrics = true;
    const cjk = hasCjk(state.line.text);
    // (Rows shorter on a narrow frame, a portrait one: it is set smaller to fit across, in more rows.)
    const h = cjk ? 0.78 : 0.72, gap = cjk ? h * 0.1 : h * 0.3, maxW = (anchored ? 8.3 : 10) * Math.sqrt(narrowness(aspect));
    const meshes = state.line.words.map(w => textMesh(w.text, 'condensed', h, { px: 180 }));
    const widths = meshes.map(m => m.userData.width as number);
    // Balance ordinary fly-through lines once. Keep the linear wrap for
    // very long lines (the balanced layout is limited to three rows).
    let rows: number[][] = [[]];
    let acc = 0;
    widths.forEach((w, i) => {
      if (acc > 0 && acc + w > maxW) { rows.push([]); acc = 0; }
      rows[rows.length - 1].push(i);
      acc += w + gap;
    });
    if (anchored && rows.length > 1 && rows.length <= 3) rows = lyricRows(widths, gap, maxW, state.line);
    const lineH = h * (cjk ? 1.3 : 1.14);
    const words: Banner['words'] = [];
    rows.forEach((row, r) => {
      const rowW = row.reduce((a, i) => a + widths[i], 0) + gap * (row.length - 1);
      let x = -rowW / 2;
      for (const i of row) {
        const mesh = meshes[i];
        // Wider than the valley, a banner reaches into the walls: draw it over them so no word is hidden.
        mesh.material.depthWrite = false;
        mesh.material.depthTest = false;
        mesh.renderOrder = 5;
        root.add(mesh);
        words[i] = { mesh, x, y: ((rows.length - 1) * lineH) / 2 - r * lineH };
        x += widths[i] + gap;
      }
    });
    // The translation, a smaller row under the words; two, as even as they break, when it is wider than the words may be.
    const trans: Banner['trans'] = [];
    const text = state.line.translation;
    if (text) {
      const th = 0.36, y = ((rows.length - 1) * lineH) / 2 - (rows.length - 1) * lineH - h * 0.62 - th * 0.9;
      const parts = hasCjk(text) ? Array.from(text) : text.split(/(\s+)/);
      const meshes = parts.map(p => (p.trim() ? textMesh(p, 'bold', th, { px: 112 }) : null));
      const widths = meshes.map(m => (m ? (m.userData.width as number) : th * 0.35));
      const total = widths.reduce((a, b) => a + b, 0), half = total > maxW ? total / 2 : Infinity;
      const tRows: number[][] = [[]];
      let tAcc = 0;
      widths.forEach((w, i) => {
        if (tAcc > 0 && tRows.length < 2 && tAcc + w / 2 > half) { tRows.push([]); tAcc = 0; }
        if (!tRows[tRows.length - 1].length && !meshes[i]) return;
        tRows[tRows.length - 1].push(i);
        tAcc += w;
      });
      tRows.forEach((row, r) => {
        const rowW = row.reduce((a, i) => a + widths[i], 0);
        let x = -rowW / 2;
        for (const i of row) {
          const mesh = meshes[i];
          if (mesh) {
            mesh.material.depthWrite = false;
            mesh.material.depthTest = false;
            mesh.renderOrder = 5;
            root.add(mesh);
            trans.push({ mesh, x, y: y - r * th * 1.3 });
          }
          x += widths[i];
        }
      });
    }
    const bounds = new THREE.Box3(), glyph = new THREE.Box3(), offset = new THREE.Vector3();
    for (const g of [...words, ...trans]) {
      g.mesh.geometry.computeBoundingBox();
      bounds.union(glyph.copy(g.mesh.geometry.boundingBox!).translate(offset.set(g.x, g.y, 0)));
    }
    this.scene.add(root);
    return { root, words, trans, bounds, variant: shot.variant, from: shot.start, to: shot.end };
  }

  /** Down the valley the words stand on the terrain like a gate. For side
   * views and the cover reveal keep the sign framed beside or above the path. */
  private updateBanners(ctx: FrameCtx, framing: ReturnType<Relief['pose']>): void {
    const { t, lyrics, palette, shot } = ctx;
    const live = new Set<number>();
    const variant = shot.variant;
    const random = rng(shot.seed);
    const side = random() < 0.5 ? -1 : 1;
    const lines = lyrics.lines;
    this.camera.updateMatrixWorld();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (t < line.start - .6 || t > line.end + .56) continue;
      const next = lines[i+1]?.start ?? Infinity;
      const pass = framing.bank ? reliefCrossing(line.end, next, ctx.music.visual.beatDuration(line.end)) : line.end + .3;
      if (t >= pass) continue;
      live.add(i);
      const state = lyrics.state(i, t);
      let b = this.banners.get(i);
      if (!b || b.variant !== variant || b.from !== shot.start || b.to !== shot.end) {
        if (b) this.dropBanner(b);
        b = this.buildBanner(state, ctx.aspect, shot, framing.bank);
        if (framing.bank) {
          // Size for the last part of the reading interval. After that the
          // lens is free to run past the edges and cross the text plane.
          const readAt = line.end - Math.min(.22, (line.end - line.start)*.18);
          anchorReliefLine(b.root, b.bounds, ctx.aspect, this.pose(readAt, shot), this.pose(pass, shot).pos, variant === 'low');
        }
        this.banners.set(i, b);
      }
      const rise = spring(t - line.start + .6, .61, .18);
      const drift = lyrics.motion(state);
      let fade: number;
      if (framing.bank) {
        // Only attenuate strokes at the near clip plane. Never pull the sign
        // into the lens, rescale it or steer it after the viewer.
        fade = smooth((pass - t) / Math.max(.20, Math.min(.38, pass - next + .24)));
      } else {
        if (variant === 'rise') {
          b.root.position.set(framing.origin.x, .6, framing.origin.y + 1.5);
          b.root.rotation.set(-Math.PI / 2, 0, 0);
          b.root.scale.setScalar(3.2 * Math.min(1, ctx.aspect / 1.2));
        } else {
          const tb = Math.min(t + (variant === 'side' ? RIDE * .6 : RIDE), pass);
          const at = this.flyer(tb);
          const dir = this.flyer(tb + .2).sub(this.flyer(tb - .2));
          const yaw = Math.atan2(dir.x, dir.z) + Math.PI;
          b.root.position.set(at.x, (variant === 'side' ? 2.5 : 3.9) - (1 - rise)*3, at.z);
          b.root.rotation.set(0, variant === 'side' ? yaw + side * Math.PI / 2 : yaw, 0);
          b.root.scale.setScalar(Math.min(1, ctx.aspect / 1.5));
        }
        b.root.translateX(drift.x * 4 * b.root.scale.x);
        b.root.translateY(drift.y * 5 * b.root.scale.y);
        this.framing.fit(this.camera, b.root, b.bounds);
        fade = 1 - smooth((t - line.end) / Math.max(.08, Math.min(.3, next - line.end)));
      }
      state.words.forEach((ws, wi) => {
        const g = b.words[wi];
        if (!g) return;
        const shown = ws.age > -0.05;
        g.mesh.visible = shown;
        if (!shown) return;
        const k = outExpo((ws.age + 0.05) / 0.18);
        const path = wordFlight(drift.cue, wi, ws.age, state.exit);
        g.mesh.position.set(g.x + path.x*2, g.y + (1 - k) * .4 + path.y*2, framing.bank ? 0 : (1 - k)*.6);
        const glow = ws.progress > 0 && ws.progress < 1 ? 1 : Math.exp(-Math.max(0, ws.age - (ws.word.end - ws.word.start)) / 0.3);
        const own = namedColor(ws.word);
        if (own) g.mesh.material.color.copy(own).multiplyScalar(0.9 + glow * 0.4);
        else g.mesh.material.color.copy(palette.paper).multiplyScalar(0.9).lerp(palette.signal, glow).multiplyScalar(1 + glow * 0.35);
        g.mesh.material.opacity = k * fade * rise;
      });
      const n = b.trans.length;
      b.trans.forEach((g, ci) => {
        const k = outExpo(clamp01((state.translationProgress - (ci + 1) / n + 1 / n) * n * 1.5));
        g.mesh.visible = k > 0;
        g.mesh.position.set(g.x, g.y - (1 - k) * 0.2, 0);
        g.mesh.material.color.copy(palette.paper).multiplyScalar(0.8);
        g.mesh.material.opacity = k * fade * rise * 0.9;
      });
    }
    for (const [i, b] of this.banners) {
      if (live.has(i)) continue;
      this.dropBanner(b);
      this.banners.delete(i);
    }
  }

  private dropBanner(b: Banner) {
    this.scene.remove(b.root);
    for (const g of [...b.words, ...b.trans]) if (g) { g.mesh.geometry.dispose(); g.mesh.material.dispose(); }
  }
}
