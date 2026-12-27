// The four landscapes share the ink plate's paper, lettering and texture atlas.
// p is a fraction of the frame, with the inscription always on the right in this space.
export const washes = /* glsl */ `
  uniform sampler2D uBrush;
  uniform float uPlate, uSide, uTravel, uBeat, uMargin;
  uniform vec3 uTint;
  float stamp(vec2 p, vec2 tile) {
    vec2 safe = clamp(p, .003, .997);
    float mask = 1. - smoothstep(0., .038, length(p - clamp(p, .04, .96)));
    return texture2D(uBrush, (safe + tile) * .5).r * mask;
  }
  float dropRing(vec2 p, float t) {
    vec2 i = floor(p), f = fract(p) - .5;
    float phase = fract(t + hash(i));
    float r = length(f - (vec2(hash(i + 8.), hash(i + 6.)) - .5) * .25);
    float rim = abs(r - phase * .34);
    return (1. - smoothstep(.005,.028,rim)) * (1. - phase) * smoothstep(0.,.12,phase);
  }
  float shower(vec2 p) {
    vec2 grid = p * vec2(68., 8.);
    grid.x -= grid.y * 1.65;
    grid.y += uTime * 4.6;
    float k = hash(floor(grid));
    vec2 f = fract(grid);
    return (1. - smoothstep(.02, .084, abs(f.x - k))) * max(0., 1. - abs(f.y - .5) * 3.) * k;
  }
  float disk(vec2 v, float r) {
    return 1. - smoothstep(r - .0016, r + .0016, length(v));
  }
  vec3 painting(vec2 p, vec2 wobble, vec3 paper, vec3 c, float tone, float grain) {
    float aspect = uRes.x / uRes.y, e = uTravel - .5;
    vec2 metric = vec2(max(1., aspect), max(1., 1. / aspect));
    vec2 v = (p - .5) * metric;
    float cloud = noise(p * vec2(5., 18.) + vec2(-uTime * .036, 0.));
    vec3 black = vec3(.014, .021, .024);
    vec3 blue = mix(vec3(.086, .174, .195), uTint, .095);
    vec3 sky = paper * mix(vec3(.84, .92, .98), vec3(1.), p.y * .8);
    float age = smoothstep(0.,.17,uTravel);
    float hit = min(1.,uBreath);
    vec2 gust = wobble * .013;
    if (uPlate < 1.5) {
      // A red sun behind three rock faces. The nearest cliff passes fastest.
      vec2 q = vec2(.32 + (p.x - .32) * max(.86, aspect * .74), p.y) + gust;
      q.x += .024 * (cloud - .5);
      vec2 off = vec2(.0,1.);
      float far = stamp(vec2(.965 - q.x * .89 + .085 * e, q.y * 1.25 + .144), off);
      float mid = stamp(vec2(q.x * .92 + .16 * e + .064, q.y * 1.04 + .082), off);
      float near = stamp(vec2(.54 - q.x * .7 - .22 * e, q.y * .94 + .46), off);
      vec2 sun = (p - vec2(.485 - e * .038, .658)) * metric;
      sky = mix(paper, vec3(.92,.61,.4), .21 * (1. - smoothstep(.06,.64,length(sun))));
      sky = mix(sky, vec3(.67,.094,.041), disk(sun, .084 + .002 * hit) * (.94 - cloud * .21));
      sky = mix(sky, blue, far * (.62 + .21 * cloud));
      sky = mix(sky, paper, .52 * (1. - smoothstep(.0, .24, abs(p.y - .47 + .05 * cloud))));
      sky = mix(sky, mix(black,blue, .31), min(1.,mid * (1.06 + .28 * grain)));
      float fog = (1. - smoothstep(.0,.21,abs(p.y - .34 - cloud * .11))) * (.74 + .17 * cloud);
      sky = mix(sky, paper, fog);
      sky = mix(sky, black, min(1., near * 1.47) * (1. - smoothstep(.33,.5,p.y)));
    } else if (uPlate < 2.5) {
      // Cool drizzle, a shore in the distance and a boat doubled in the water.
      float y = p.y - .565;
      float water = 1. - smoothstep(-.015,.008,y);
      float sheen = noise(v * vec2(13.,260.) + uTime * .43);
      float x = p.x + e * .055 + (sheen - .5) * water * .055;
      float bank = stamp(vec2(x * .73 + .024, abs(y) * 1.81 + .42) + gust, vec2(0.,1.));
      sky = mix(sky, blue, .19 + bank * (.58 - water * .42) + .17 * cloud);
      sky = mix(sky, paper, (1. - smoothstep(.0,.26,abs(y))) * .46);
      sky = mix(sky, blue, water * (.16 * sheen + .56 * max(-y,0.)));
      vec2 b = (p - vec2(.34 + e * .19,.437 + .002 * sin(uBeat * 1.57))) * metric;
      float z = .16 + .047 * min(aspect,2.);
      float reflection = 1. - smoothstep(-.002,.002,b.y);
      vec2 uv = vec2(b.x + (sheen - .5) * reflection * .063, abs(b.y)) / z + vec2(.5,.236);
      float boat = stamp(uv + gust * .48, vec2(0.,0.));
      sky = mix(sky, black, boat * (1. - .72 * reflection));
      vec2 light = b - z * vec2(.279, .178);
      sky = mix(sky, vec3(.97,.195,.026), disk(light, z * .039) + .39 * exp(-length(light)*99.));
      vec2 pool = vec2(v.x * 3.75, log(1. - min(0.,y) * 7.) * 6.);
      float waves = dropRing(pool, uTime * .94) + dropRing(pool * 1.72 + 7., uTime * 1.24);
      sky += (waves * (.31 + .09 * hit) - .021) * smoothstep(.0,.25,-y);
      sky += .16 * shower(v) + .13 * shower(v * 1.55 + 4.);
    } else if (uPlate < 3.5) {
      // Moonlight through bamboo. Each plane sways from its base.
      vec2 moon = (p - vec2(.465, .612 + e * .035)) * metric;
      float d = length(moon);
      sky = mix(sky, blue, (.82 + .13 * cloud) * smoothstep(.08,.42,d));
      sky = mix(sky, vec3(1.14,1.03,.82), (.92 + .06 * grain) * disk(moon,.162));
      float wind = sin(uTime * 1.16) * .019 + hit * .006;
      vec2 q = vec2(p.x * max(1.21, aspect * .87), p.y);
      vec2 cane = q + gust * .37;
      float back = stamp(vec2(.81 - q.x * .71 - .037 * e + wind, .17 + .84 * q.y) + gust,vec2(1.,1.));
      float mid = stamp(cane * .86 + vec2(.15 + .062 * e - q.y * wind, .09), vec2(1.,1.));
      float near = stamp(cane * .69 + vec2(.026 + .107 * e + wind * q.y * q.y, .083 + .035 * e),vec2(1.,1.));
      sky = mix(sky, blue, back * .34 * smoothstep(.06,.22,d));
      sky = mix(sky, blue, mid * .52 * smoothstep(.05,.19,d));
      sky = mix(sky, black, near * (.92 + grain * .08) * (.13 + .87 * smoothstep(.06,.2,d)));
    } else {
      // The cover pools in the centre, then a dry arc and droplets complete the circle.
      float wide = smoothstep(1.,1.5,aspect);
      vec2 q = (p - vec2(.359 + .049 * wide + .029 * e,.51)) * metric / (.736 + .17 * wide + .06 * e + .015 * hit);
      float r = length(q);
      float pool = 1. - smoothstep(.235,.372,r + .18 * wobble.y + .11 * (grain - .5));
      float stroke = stamp(.5 + q + gust,vec2(1.,0.));
      float turn = fract((atan(-q.y,q.x) + 2.02) / 6.2831853 + 1.);
      float arc = 1. - smoothstep(-.01,.08,turn - smoothstep(.03,.58,uTravel) * 1.08);
      vec3 wash = mix(mix(paper, clamp(c * 1.48,0.,1.), .69),black,tone * .74);
      sky = mix(paper, wash, pool * smoothstep(.0,.31,uTravel));
      sky = mix(sky, mix(black,vec3(.43,.047,.015),smoothstep(.65,.96,turn)), stroke * arc);
    }
    // Leave a quiet column on the side where the lettering will be written.
    float clear = smoothstep(.54,.83,p.x + .14 * wobble.x + uMargin);
    return mix(paper, sky, (.47 + .53 * age) * (1. - .74 * clear));
  }
`;
