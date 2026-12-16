import type { WordEffect } from '../lyrics/effects.ts';

// Only the glyph's own texture is distorted. Time is sampled from playback, never wall time.
const durations = { ice: 0.94, lightning: 0.48, shatter: 0.74, fall: 0.64, wave: 0.9, heartbeat: 0.76, shake: 0.49, dissolve: 1, glitch: 0.56 };
// Keep these numbers in sync with the shader even if durations are reordered.
const kinds = { ice: 1, lightning: 2, shatter: 3, fall: 4, wave: 5, heartbeat: 6, shake: 7, dissolve: 8, glitch: 9 };
export function motionAt(effect: WordEffect | undefined, age: number): number {
  if (!effect || effect === 'blur' || effect === 'heat' || effect === 'burst' || age < 0) return 0;
  const p = age / durations[effect];
  return p >= 1 ? 0 : kinds[effect] + p;
}

// A single float stores the motion number and fractional progress. The two paths (ordinary
// words and pooled scatter quads) use the same coordinates and envelope for each movement.
export const wordShader = /* glsl */ `
uniform float uMotion;
float wordNoise(vec2 v) {
  vec3 p = fract(v.xyx * vec3(.1031, .1030, .0973));
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
vec4 wordInk(sampler2D tex, vec2 uv, float bias, vec3 tint) {
  float p = fract(uMotion);
  float e = smoothstep(0., .16, p) * (1. - smoothstep(.56, 1., p));
  vec2 v = uv;
  float aspect = float(textureSize(tex,0).y) / float(textureSize(tex,0).x);
  vec2 q = (uv - .5) / vec2(aspect, 1.);
  float band = floor(uv.y * 19.);
  float stepTime = floor(p * 14.);
  float jitter = wordNoise(vec2(band, stepTime)) - .5;
  float coverage = 1.;
  vec3 glow = vec3(0.);
  float bolt = 0.;
  int kind = int(uMotion);
  if (kind == 1) {
    // Facets grow up through the strokes, with a moving silver edge.
    vec2 cell = vec2(q.x + q.y * .54, q.y) * 16.;
    float facet = wordNoise(floor(cell) + step(1., fract(cell.x) + fract(cell.y)) * .37);
    float front = .08 + 1.5 * p - uv.y + .16 * (facet - .5);
    float frost = smoothstep(-.035, .04, front) * e;
    glow = mix(vec3(.06,.45,.9), vec3(.88,.99,1.), facet) * frost;
    glow += vec3(.6) * e * (1. - smoothstep(0.,.035,abs(front)));
    tint *= 1. - frost * .91;
  } else if (kind == 2) {
    // A single local fork of light, no full-frame strobes.
    float x = q.x - q.y * .28 + .042 * sin(q.y * 37.) + .018 * sin(q.y * 95.);
    float d = min(abs(x), abs(x + max(.0, .05 - q.y) * .52));
    bolt = e * (1. - smoothstep(.29,.4,abs(q.y))) * exp(-d * 80.);
    glow = vec3(.32,.56,1.) * e * (.3 + .7 * exp(-d * 18.));
  } else if (kind == 3) {
    // Triangular pieces separate at the cracks and settle back into place.
    vec2 tiles = vec2(q.x - .36 * q.y, q.y) * 6.;
    vec2 id = floor(tiles) + step(1., fract(tiles.x) + fract(tiles.y)) * vec2(.5);
    vec2 dir = vec2(wordNoise(id), wordNoise(id + 23.)) - .5;
    v -= dir * vec2(aspect, 1.) * .13 * e;
    vec2 f = fract(tiles);
    float seam = min(min(min(f.x, f.y), min(1. - f.x, 1. - f.y)), abs(f.x + f.y - 1.));
    coverage = 1. - e * (1. - smoothstep(.0, .04, seam));
  } else if (kind == 4) {
    float fall = min(1., p / .56);
    v.y += .13 * fall * fall * (1. - smoothstep(.56,.94,p)) - .02 * sin(3.14159 * p);
  } else if (kind == 5) {
    float radius = length(q);
    v += vec2(aspect, 1.) * q / max(radius,.01) * sin(44. * radius - 11. * p) * .028 * e;
    glow = vec3(.0,.12,.21) * e * (.5 + .5 * sin(44. * radius - 11. * p));
  } else if (kind == 6) {
    vec2 t = (p - vec2(.21,.52)) * vec2(11.,13.);
    float pulse = dot(exp(-t*t), vec2(1.,.66)) * e;
    v = .5 + (v - .5) / (1. + .19 * pulse);
    glow = vec3(.68,.018,.066) * pulse;
    tint *= 1. - .46 * pulse;
  } else if (kind == 7) {
    v += vec2(aspect * sin(43. * p), cos(58. * p) * .55) * .048 * e * (1. - .55*p);
  } else if (kind == 8) {
    // Retain a faint silhouette so the word stays legible.
    float dust = wordNoise(floor(q * 73.));
    float edge = .77 * e + .38 * q.y;
    coverage = 1. - .78 * e * smoothstep(-.04,.04,edge - dust);
    v.y -= .086 * e * dust * dust;
    glow = vec3(1.,.68,.23) * e * (1. - smoothstep(.0,.07,abs(dust-edge)));
  } else if (kind == 9) {
    v.x += step(.26,abs(jitter)) * jitter * aspect * e * .155;
  }
  vec4 ink = texture2D(tex, v, bias);
  ink.rgb = ink.rgb * tint + glow;
  ink.a *= coverage;
  if (kind == 2) {
    ink.rgb = mix(ink.rgb, vec3(.65,.88,1.5), bolt);
    ink.a = max(ink.a, bolt);
  } else if (kind == 9) {
    vec2 shift = vec2(.023 * aspect * e, 0.);
    float red = texture2D(tex,v + shift,bias).a;
    float cyan = texture2D(tex,v - shift,bias).a;
    ink.rgb += vec3(red,cyan,cyan) * e * .6;
    ink.a = max(ink.a, max(red,cyan) * e * .75);
  }
  return ink;
}
`;
