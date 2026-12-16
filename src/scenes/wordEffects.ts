import * as THREE from 'three';
import { motionAt, wordShader } from './wordShader.ts';
import { effectsOn } from '../lyrics/effects.ts';
import type { WordState } from '../director/lyrics.ts';

type Glyph = THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
const ember = new THREE.Color('#ff713b'), gold = new THREE.Color('#ffd277');

// Preserve the optional focus bias and the writing pen (which also reads sampledDiffuseColor).
function installFx(m: THREE.MeshBasicMaterial) {
  const soft = { value: 0 }, motion = { value: 0 };
  const before = m.onBeforeCompile, key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => key + '-word-fx';
  m.onBeforeCompile = (shader, renderer) => {
    before.call(m, shader, renderer);
    shader.uniforms.uSoft = soft;
    shader.uniforms.uMotion = motion;
    const focus = 'diffuseColor *= texture2D( map, vMapUv, uBlur );';
    const hasFocus = shader.fragmentShader.includes(focus);
    const bias = hasFocus ? 'uBlur' : '0.0';
    shader.fragmentShader = wordShader + 'uniform float uSoft;\n' + shader.fragmentShader.replace(hasFocus ? focus : '#include <map_fragment>', `
      vec4 sampledDiffuseColor = texture2D(map, vMapUv, ${bias});
      if (uMotion > 0.) {
        vec4 fx = wordInk(map, vMapUv, ${bias}, diffuseColor.rgb);
        diffuseColor = vec4(fx.rgb, fx.a * diffuseColor.a);
      } else {
        if (uSoft > 0.) {
          vec2 d = uSoft / vec2(textureSize(map, 0));
          sampledDiffuseColor = sampledDiffuseColor * 0.36 + (texture2D(map, vMapUv + d) + texture2D(map, vMapUv - d)
            + texture2D(map, vMapUv + vec2(d.x, -d.y)) + texture2D(map, vMapUv + vec2(-d.x, d.y))) * 0.16;
        }
        diffuseColor *= sampledDiffuseColor;
      }`);
  };
  m.needsUpdate = true;
  return { soft, motion };
}

// One mesh per burst. A dozen tapered shards in the plane of the glyph, driven by song time even after a seek.
function shards(mesh: Glyph) {
  const vertices: number[] = [];
  for (let i = 0; i < 12; i++) {
    const a = i * Math.PI / 6 + 0.14 * Math.sin(i * 7), x = Math.cos(a), y = Math.sin(a);
    const r = 0.74 + 0.23 * Math.cos(i * 9);
    vertices.push(x * r, y * r, 0, x * (r + 0.24) - y * 0.035, y * (r + 0.24) + x * 0.035, 0,
      x * (r + 0.24) + y * 0.035, y * (r + 0.24) - x * 0.035, 0);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  const burst = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }));
  mesh.geometry.computeBoundingBox();
  mesh.geometry.boundingBox!.getCenter(burst.position);
  burst.renderOrder = mesh.renderOrder + 1;
  mesh.add(burst);
  return burst;
}

export function animateWord(mesh: Glyph, ws: WordState, light = false): void {
  const effect = ws.word.effect;
  const age = ws.age, data = mesh.userData;
  if (data.fx) data.fx.soft.value = data.fx.motion.value = 0;
  if (data.burst) data.burst.visible = false;
  if (!effect || !effectsOn()) return;
  const wave = Math.sin(Math.PI * Math.min(1, Math.max(0, age / 0.65)));
  if (effect === 'heat' && !light && !ws.word.color) {
    mesh.material.color.lerp(ember, 0.8).lerp(gold, wave * (0.7 + 0.25 * Math.sin(age * 26)));
  } else if (effect === 'blur') {
    const fx = data.fx ??= installFx(mesh.material);
    fx.soft.value = wave * 0.014 * ((mesh.material.map?.image as HTMLCanvasElement | undefined)?.height ?? 160);
  } else if (effect === 'burst') {
    const p = age / 0.48;
    if (p < 0 || p >= 1) { if (data.burst) data.burst.visible = false; return; }
    const burst = data.burst ??= shards(mesh);
    burst.visible = true;
    burst.scale.setScalar(mesh.geometry.parameters.height * (0.24 + 0.92 * (1 - (1 - p) ** 3)));
    burst.rotation.z = p * 0.22;
    burst.material.color.copy(light ? ember : mesh.material.color).lerp(gold, 0.5);
    burst.material.opacity = (1 - p * p) * mesh.material.opacity;
  } else if (effect !== 'heat') {
    const fx = data.fx ??= installFx(mesh.material);
    fx.motion.value = motionAt(effect, age);
  }
}
