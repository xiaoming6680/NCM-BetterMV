// Shatter: the album cover as a wall of triangles. In a chorus every downbeat sends a flip wave across it
// (each triangle turns over, showing its signal-coloured back); on a drop the wall bursts and the camera
// flies through the swarm, which throbs on the kicks and sparkles on the hats.
// The words are printed on the wall (a LyricLayer sampled by the wall's shader): they turn over with the triangles
// they are printed on; when the wall bursts, the shards carrying them stay where they were, so the line hangs whole
// in the swarm.
import * as THREE from 'three';
import type { FrameCtx, MvScene, SceneInit } from './types.ts';
import { clamp01, inOutCubic, lerp, outExpo, rng, smooth, punch } from './types.ts';
import { Accents } from './hits.ts';
import { LyricLayer } from './lyricSpace.ts';
import { voiceFaces } from './lyricBlock.ts';
import { COLS, SpecRing, Spectrogram } from './viz.ts';

const M = 48;
const SIZE = 16;
const NB = 64;
const RING = 256;
/** Seconds of the song from the wall's middle out to its corners. */
const SPAN = 2.2;

// The standing wall carries the sound too: out from its middle a shard is further back in time (each sound runs out
// across the wall as a wave), round the middle the bands run from the bass at the bottom to the treble at the top.
// Where the wave is loud the shards stand out from the wall, their rims burning; at rest the wall is a shade down, so
// a light cover no longer fills the frame flat.
const vertexShader = /* glsl */ `
  attribute vec3 aCenter;
  attribute vec4 aRand;
  attribute vec2 aCell;
  attribute vec3 aBary;
  uniform float uExplode, uTime, uFlip, uKick, uSpin, uShake, uPattern, uHoldTilt, uHoldYaw;
  uniform sampler2D uLyric, tSpec;
  uniform vec4 uLyricRect;
  uniform float uLyricOn, uNow, uSpecOn;
  varying vec2 vUv;
  varying float vLift;
  // How much type is printed at a point of the wall (the glyphs' light, not their dark bed).
  float ink(vec2 wall) {
    vec2 q = (wall - uLyricRect.xy) / uLyricRect.zw + 0.5;
    if (uLyricOn < 0.5 || q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0) return 0.0;
    return dot(texture2D(uLyric, q).rgb, vec3(0.2126, 0.7152, 0.0722));
  }
  varying vec3 vBary;
  varying float vRand, vHeld;
  mat3 rot(vec3 axis, float a) {
    axis = normalize(axis);
    float s = sin(a), c = cos(a), oc = 1.0 - c;
    return mat3(oc*axis.x*axis.x + c, oc*axis.x*axis.y + axis.z*s, oc*axis.z*axis.x - axis.y*s,
                oc*axis.x*axis.y - axis.z*s, oc*axis.y*axis.y + c, oc*axis.y*axis.z + axis.x*s,
                oc*axis.z*axis.x + axis.y*s, oc*axis.y*axis.z - axis.x*s, oc*axis.z*axis.z + c);
  }
  void main() {
    vec3 local = position;
    // Flip wave: one full turn as the front passes. The front's shape changes bar to bar.
    float key;
    vec3 axis = vec3(1.0, 0.25 * (aRand.x - 0.5), 0.0);
    if (uPattern < 0.5) key = (aCell.x + 1.0 - aCell.y) * 0.5;                      // diagonal
    else if (uPattern < 1.5) key = length(aCell - 0.5) * 1.35;                        // from the centre
    else if (uPattern < 2.5) { key = aCell.x; axis = vec3(0.0, 1.0, 0.0); }           // left to right
    else if (uPattern < 3.5) key = 1.0 - aCell.y;                                     // top to bottom
    else if (uPattern < 4.5) key = mod(floor(aCell.x * 8.0) + floor(aCell.y * 8.0), 2.0) * 0.45 + aRand.w * 0.1; // checker
    else key = aRand.w * 0.85;                                                        // scattered
    float f = clamp((uFlip - key) / 0.2, 0.0, 1.0);
    local = rot(axis, (1.0 - cos(f * 3.14159265)) * 3.14159265) * local;
    // The shards carrying the words stay in the wall when it bursts, so the line hangs in the middle of the swarm.
    // Sampled at points fixed per triangle (not per vertex): a triangle held at one corner and flung at the others
    // stretched into a long sliver from the words out into the swarm.
    const float r = ${(SIZE / M * 0.3).toFixed(3)};
    float held = smoothstep(0.08, 0.25, max(max(ink(aCenter.xy), max(ink(aCenter.xy + vec2(r, 0.0)), ink(aCenter.xy - vec2(r, 0.0)))),
      max(ink(aCenter.xy + vec2(0.0, r)), ink(aCenter.xy - vec2(0.0, r)))));
    float e = uExplode * (1.0 - held);
    vec3 dir = normalize(vec3(aRand.x - 0.5, aRand.y - 0.5, aRand.z * 0.9 + 0.15));
    vec3 pc = aCenter + dir * e * (5.0 + aRand.w * 24.0);
    // The sound's wave across the standing wall (per shard: read at its centre), not on the shards holding the words.
    float r0 = length(aCenter.xy);
    float x = (acos(clamp(-aCenter.y / max(r0, 1e-3), -1.0, 1.0)) / 3.14159265 * ${(NB - 1).toFixed(1)} + 0.5) / ${NB.toFixed(1)};
    float c = uNow - r0 / ${(SIZE * 0.7071).toFixed(3)} * ${(SPAN * COLS).toFixed(1)};
    #define SPEC(dc) texture2D(tSpec, vec2(x, (mod(c - (dc), ${RING.toFixed(1)}) + 0.5) / ${RING.toFixed(1)})).r
    float s = SPEC(0.0), rise = max(0.0, s - 0.25 * (SPEC(8.0) + SPEC(16.0) + SPEC(24.0) + SPEC(32.0)) - 0.02);
    vLift = clamp(0.4 * smoothstep(0.55, 1.0, s) + 1.3 * smoothstep(0.02, 0.3, rise), 0.0, 1.0) * uSpecOn * (1.0 - uExplode) * (1.0 - step(0.5, held));
    pc.z += vLift * (0.5 + 0.9 * aRand.y);
    local = rot(vec3(aRand.y - 0.5, aRand.x - 0.5, 0.0) + vec3(1e-3), vLift * 0.6) * local;
    float swirl = e * (uTime * 0.16 * (0.4 + aRand.w) + aRand.z * 0.6) * uSpin;
    float cs = cos(swirl), sn = sin(swirl);
    pc = vec3(pc.x * cs - pc.z * sn, pc.y, pc.x * sn + pc.z * cs);
    pc += (aRand.xyz - 0.5) * uShake * 0.25;
    local = rot(aRand.zxy - 0.5, e * (uTime * (0.5 + aRand.y) + aRand.x * 9.0)) * local;
    local *= 1.0 + e * uKick * 0.5;
    // Seen from above, the held words fall back flat as the wall bursts, face up, turned to read the right way up from
    // where the camera is, and grow to stay legible from that height (they stand again as the wall gathers).
    float lie = uHoldTilt * step(0.5, held) * uExplode;
    mat3 lay = rot(vec3(0.0, 1.0, 0.0), uHoldYaw * lie) * rot(vec3(1.0, 0.0, 0.0), -1.5707963 * lie);
    float big = 1.0 + 0.9 * lie;
    pc = lay * pc * big;
    local = lay * local * big;
    vHeld = step(0.5, held) * uExplode;
    vUv = uv; vBary = aBary; vRand = aRand.w;
    // A shard nearing the lens shrinks away rather than sweep across the frame as a long smear.
    vec4 mc = modelViewMatrix * vec4(pc, 1.0);
    local *= smoothstep(0.6, 3.5, -mc.z);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pc + local, 1.0);
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uCover, uLyric;
  uniform vec4 uLyricRect;
  uniform float uLyricOn;
  uniform vec3 uSignal, uAccent, uPaper, uInk;
  uniform float uExplode, uKick, uHat, uEdge, uTime, uSpecOn;
  varying vec2 vUv;
  varying vec3 vBary;
  varying float vRand, vHeld, vLift;
  void main() {
    // Backs: dark glass tinted by the signal (a few by the accent); the rim does the shining.
    vec3 back = mix(uInk * 1.6, mix(uSignal, uAccent, step(0.8, vRand)), 0.18 + 0.5 * (1.0 - uExplode) + 0.1 * vRand);
    vec3 col = gl_FrontFacing ? texture2D(uCover, vUv).rgb : back;
    // The standing wall a shade down, lit where the sound's wave stands its shards out.
    if (gl_FrontFacing) col *= mix(1.0, mix(0.68, 1.12, vLift), uSpecOn * (1.0 - uExplode));
    // The words, printed on the face of the wall (rect: centre and size in wall units).
    vec2 q = ((vUv - 0.5) * ${SIZE.toFixed(1)} - uLyricRect.xy) / uLyricRect.zw + 0.5;
    if (gl_FrontFacing && uLyricOn > 0.5 && q.x > 0.0 && q.x < 1.0 && q.y > 0.0 && q.y < 1.0) {
      vec4 w = texture2D(uLyric, q);
      col = col * (1.0 - w.a) + w.rgb;
    }
    float edge = min(min(vBary.x, vBary.y), vBary.z);
    vec3 rim = gl_FrontFacing ? uPaper * 1.4 : mix(uSignal, uPaper, 0.3) * 1.6;
    // (The held shards carrying the words keep quiet: no rims, no kick, no sparkle to wash the type out.)
    col = mix(col, rim, (1.0 - smoothstep(0.0, 0.03 + 0.05 * uExplode + 0.04 * vLift, edge)) * min(1.0, uEdge + vLift * 0.8) * (1.0 - 0.9 * vHeld));
    // A moving reflection links separate faces instead of illuminating the entire swarm at once.
    float sheen = exp(-abs(vUv.y + .43*vUv.x - .67 - .47*sin(uTime*1.7)) * 23.);
    float freeFace = uExplode * (1. - vHeld);
    col *= 1. + freeFace * (-.46 + .42*vRand + .27*uKick);
    col += mix(uSignal, uPaper, vRand) * sheen * freeFace * (.34 + .85*uKick);
    col += uPaper * step(0.94, fract(vRand * 91.7 + floor(uTime * 9.0) * 0.37)) * uHat * uExplode * 2.5 * (1.0 - vHeld);
    gl_FragColor = vec4(col, 1.0);
  }`;

export class Shatter implements MvScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(42, 16 / 9, 0.1, 500);
  private material: THREE.ShaderMaterial;
  private dust: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;
  private layer: LyricLayer;
  private ring: SpecRing;

  constructor(private init: SceneInit) {
    const { palette } = init;
    this.ring = new SpecRing(Spectrogram.of(init.stereo, init.music.duration + 8, NB, 30), RING);
    this.scene.background = palette.ink.clone();
    const tris = M * M * 2;
    const pos = new Float32Array(tris * 9), uv = new Float32Array(tris * 6), center = new Float32Array(tris * 9);
    const rand = new Float32Array(tris * 12), cell = new Float32Array(tris * 6), bary = new Float32Array(tris * 9);
    const random = rng(7);
    const c = SIZE / M;
    let v = 0;
    const put = (verts: number[][], cx: number, cy: number) => {
      const mx = (verts[0][0] + verts[1][0] + verts[2][0]) / 3, my = (verts[0][1] + verts[1][1] + verts[2][1]) / 3;
      const r = [random(), random(), random(), random()];
      verts.forEach((p, i) => {
        pos.set([p[0] - mx, p[1] - my, 0], v * 3);
        center.set([mx, my, 0], v * 3);
        uv.set([p[0] / SIZE + 0.5, p[1] / SIZE + 0.5], v * 2);
        rand.set(r, v * 4);
        cell.set([cx, cy], v * 2);
        bary.set([i === 0 ? 1 : 0, i === 1 ? 1 : 0, i === 2 ? 1 : 0], v * 3);
        v++;
      });
    };
    for (let j = 0; j < M; j++) for (let i = 0; i < M; i++) {
      const x0 = -SIZE / 2 + i * c, y0 = -SIZE / 2 + j * c, x1 = x0 + c, y1 = y0 + c;
      const cx = (i + 0.5) / M, cy = (j + 0.5) / M;
      // Counter-clockwise seen from +z, alternating diagonals.
      if ((i + j) % 2) { put([[x0, y0], [x1, y0], [x1, y1]], cx, cy); put([[x0, y0], [x1, y1], [x0, y1]], cx, cy); }
      else { put([[x0, y0], [x1, y0], [x0, y1]], cx, cy); put([[x1, y0], [x1, y1], [x0, y1]], cx, cy); }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setAttribute('aCenter', new THREE.BufferAttribute(center, 3));
    geometry.setAttribute('aRand', new THREE.BufferAttribute(rand, 4));
    geometry.setAttribute('aCell', new THREE.BufferAttribute(cell, 2));
    geometry.setAttribute('aBary', new THREE.BufferAttribute(bary, 3));
    this.material = new THREE.ShaderMaterial({
      vertexShader, fragmentShader, side: THREE.DoubleSide,
      uniforms: {
        uCover: { value: init.cover }, uSignal: { value: palette.signal.clone() }, uAccent: { value: palette.accent.clone() },
        uPaper: { value: palette.paper.clone() }, uInk: { value: palette.ink.clone() }, uExplode: { value: 0 }, uTime: { value: 0 }, uFlip: { value: -1 },
        uKick: { value: 0 }, uHat: { value: 0 }, uEdge: { value: 0.35 }, uSpin: { value: 1 }, uShake: { value: 0 }, uPattern: { value: 0 },
        uLyric: { value: null }, uLyricRect: { value: new THREE.Vector4(0, 0, SIZE, SIZE) }, uLyricOn: { value: 0 }, uHoldTilt: { value: 0 }, uHoldYaw: { value: 0 },
        tSpec: { value: this.ring.texture }, uNow: { value: 0 }, uSpecOn: { value: init.stereo ? 1 : 0 },
      },
    });
    const mesh = new THREE.Mesh(geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);

    const dustN = 2400, dp = new Float32Array(dustN * 3);
    for (let i = 0; i < dustN; i++) {
      const r = 20 + random() * 70, a = random() * Math.PI * 2, y = (random() - 0.5) * 80;
      dp.set([Math.cos(a) * r, y, Math.sin(a) * r], i * 3);
    }
    const dg = new THREE.BufferGeometry();
    dg.setAttribute('position', new THREE.BufferAttribute(dp, 3));
    this.dust = new THREE.Points(dg, new THREE.PointsMaterial({ color: palette.paper.clone(), size: 0.12, transparent: true, opacity: 0.35, depthWrite: false }));
    this.scene.add(this.dust);

    this.layer = new LyricLayer(palette, 'hook');
    this.layer.rig.faces = voiceFaces('pulse', init.seed);
    this.material.uniforms.uLyric.value = this.layer.target.texture;
    this.scene.add(this.layer.token);
    this.scene.onBeforeRender = renderer => {
      this.layer.render(renderer);
      this.material.uniforms.uLyricOn.value = this.layer.on ? 1 : 0;
    };
    this.resize(init.aspect);
  }

  /** The lyric layer's own scene and buffer (MvScene.dispose). */
  dispose(): void { this.layer.dispose(); }

  resize(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  keepUp(t: number): void {
    this.ring.spec.prefetch(t, 0.8);
  }

  update(ctx: FrameCtx): void {
    const { t, music, shot } = ctx;
    const u = this.material.uniforms;
    const now = t * COLS;
    this.ring.sync(Math.floor(now - (SPAN + 0.7) * COLS) - 2, Math.floor(now) + 1);
    u.uNow.value = now;
    const info = music.at(t);
    const section = shot.section;
    const energy = section.energy;
    const kick = music.pulse('kick', t, 0.12);
    const hat = music.pulse('hat', t, 0.06);
    const drop = section.label === 'drop';
    const beatLen = 60 / Math.max(40, info.bpm);

    // Burst on the drop's first downbeat; every fourth bar it snaps back into the cover for a beat and bursts
    // again; over its last two beats it gathers back.
    let e = 0;
    if (drop) {
      const barInDrop = info.bar - music.at(section.start + 0.01).bar;
      const reform = barInDrop > 0 && barInDrop % 4 === 0 ? 1 - smooth(info.inBar / 1.2) : 0;
      e = outExpo((t - section.start) / 0.9) * (1 - 0.65 * smooth((t - (section.end - beatLen * 2)) / (beatLen * 2))) * (1 - 0.9 * reform);
    }
    // The beat before a drop, the wall trembles.
    const next = music.a.sections[shot.sectionIndex + 1];
    const toDrop = next && next.label === 'drop' ? next.start - t : Infinity;
    const shake = toDrop < beatLen * 2 ? (1 - toDrop / (beatLen * 2)) * (0.5 + 0.5 * Math.sin(t * 90)) : 0;

    u.uExplode.value = e;
    u.uTime.value = t;
    u.uKick.value = kick;
    u.uHat.value = hat;
    u.uShake.value = shake;
    u.uPattern.value = Math.floor(rng((info.bar * 2654435761) ^ shot.seed)() * 6);
    u.uFlip.value = drop ? -1 : -0.25 + inOutCubic(Math.min(1, info.barPhase * 1.35)) * 1.6;
    u.uEdge.value = drop ? 0.55 : 0.28 + kick * 0.3;
    // The overhead camera (the drop's usual one) sees the wall edge on: there the held words lie down.
    u.uHoldTilt.value = ['wall', 'wall-close', 'wall-dutch', 'wall-edge', 'wall-orbit', 'swarm-a', 'swarm-b', 'swarm-d'].includes(shot.variant) ? 0 : 1;

    const cam = this.camera;
    const k = music.visual.progress(t, shot.start, shot.end);
    const random = rng(shot.seed);
    const sign = random() < 0.5 ? -1 : 1;
    let fov = 42, roll = 0;
    const target = new THREE.Vector3(0, 0, 0);
    // Where on the wall the words are set: the part the camera frames (the whole wall, or the patch it is close on).
    const rect = this.material.uniforms.uLyricRect.value as THREE.Vector4;
    rect.set(0, 0, SIZE * Math.min(1, ctx.aspect), SIZE);
    switch (shot.variant) {
      case 'wall': {
        cam.position.set(Math.sin(k * 2.2) * 1.2 * sign, 0.4 + Math.sin(k * 1.7) * 0.5, lerp(25, 18, inOutCubic(k)));
        break;
      }
      case 'wall-close': {
        // Close on one part of the artwork, drifting across it.
        const cx = (random() - 0.5) * 9, cy = (random() - 0.5) * 9;
        target.set(cx + lerp(-1, 1, k) * sign, cy, 0);
        cam.position.set(target.x, target.y + 0.4, lerp(8.5, 6.5, inOutCubic(k)));
        fov = 38;
        const vh = 2 * 7.5 * Math.tan(THREE.MathUtils.degToRad(fov / 2));
        rect.set(cx, cy, vh * ctx.aspect, vh);
        break;
      }
      case 'wall-dutch': {
        cam.position.set(lerp(-7, 5, inOutCubic(k)) * sign, 2.5, 17);
        roll = 0.24 * sign;
        break;
      }
      case 'wall-edge': {
        // Grazing the wall: it recedes in steep perspective and the flip waves read as a surface.
        cam.position.set(15 * sign, lerp(2, 5, k), 5);
        target.set(-3 * sign, 0, 0);
        fov = 48;
        break;
      }
      case 'wall-orbit': {
        const a = THREE.MathUtils.degToRad(lerp(-34, 18, inOutCubic(k)) * sign);
        cam.position.set(Math.sin(a) * 22, 2.5, Math.cos(a) * 22);
        break;
      }
      case 'swarm-a': {
        const pos = music.visual.position(t), a = pos * 0.11 * sign + random() * 6;
        cam.position.set(Math.sin(a) * 15, 3 + Math.sin(pos * 0.2) * 2, Math.cos(a) * 15);
        fov = 55;
        break;
      }
      case 'swarm-b': {
        cam.position.set(Math.sin(k * 3) * 2 * sign, 1.5, lerp(34, 2, inOutCubic(k)));
        target.set(0, 0, -20);
        fov = 60;
        roll = Math.sin(k * 2.4) * 0.12 * sign;
        break;
      }
      case 'swarm-d': {
        // Inside the cloud, shards rushing past the lens; far enough back from the wall to read the held line.
        const a = random() * 6 + k * 1.2 * sign;
        cam.position.set(Math.sin(a) * 3, 0.5, Math.cos(a) * 2.5 + 14);
        target.set(Math.sin(a + 1.2) * 3, 0, 0);
        fov = 72;
        break;
      }
      default: {
        const a = music.visual.position(t) * 0.08 * sign;
        // The words lying flat read the right way up from where the camera was as the shot began.
        u.uHoldYaw.value = music.visual.position(shot.start) * 0.08 * sign;
        cam.position.set(Math.sin(a) * 8, 26, Math.cos(a) * 8);
        fov = 50;
      }
    }
    // A punch on the bar's hit (none where the bar starts on no drum).
    fov -= punch(Accents.of(music).sinceBar(t), beatLen / 5, Math.min(0.06, 0.12 * beatLen)) * 3 * (0.5 + energy);
    cam.fov = fov;
    cam.updateProjectionMatrix();
    cam.up.set(0, 1, 0);
    cam.lookAt(target);
    if (roll) cam.rotateZ(roll);

    this.dust.material.opacity = 0.2 + hat * 0.5 + e * 0.2;
    this.dust.rotation.y = t * 0.02;
    ctx.fx.bloom = .4 + energy * .24 + kick * .24 * e;
    ctx.fx.ca = kick * 0.7 * e;
    this.layer.update(ctx.lyrics, t, energy, rect.z, rect.w, undefined, undefined, undefined, ctx.aspect);
  }
}
