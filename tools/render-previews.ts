// Renders the settings page's scene sketches, public/previews/<scene>.webp (480×270): each plate on its own over the
// demo cover and made-up words (the harness's ?demo), in headless Edge against the frozen dev server (port 5191:
// `bunx vite --config vite.frozen.config.ts`, or BMV_SERVER). The song is only the timing — ILLENIUM's Reverie, from
// the NetEase cache, or BMV_PREVIEW_SONG (a section label it lacks falls back to its longest section). Clarity, the
// earlier default, left the cache; the opening card and the neon street were picked on 2021173064. The looks' sketches,
// public/previews/look-<id>.webp, are a plate in that look.
//   bun tools/render-previews.ts [scene…]          the sketches
//   bun tools/render-previews.ts --try [scene…]    four candidate moments per scene, dev/stills/try-<scene>-<n>.png
import type { SceneId } from '../src/scenes/types.ts';
import type { SectionLabel } from '../src/types.ts';

// playwright-core is not a dependency here: borrowed from the NCM-BetterDownload checkout unless BMV_PLAYWRIGHT says otherwise.
const { chromium } = await import(process.env.BMV_PLAYWRIGHT ?? 'D:/!XM的项目/个人项目/NCM-BetterDownload/node_modules/playwright-core/index.mjs');

const FF = process.env.BMV_FFMPEG ?? 'E:/ffmpeg-master-latest-win64-gpl-shared/bin/ffmpeg.exe';
const SERVER = process.env.BMV_SERVER ?? 'http://localhost:5191';
const SONG = Number(process.env.BMV_PREVIEW_SONG ?? 403710535);

/** Each plate: the style it is drawn in, its camera, the section to show it in and how far into it (picked with --try). */
const PLAN: Record<SceneId, { style: string; variants: string; in: SectionLabel; at: number }> = {
  core: { style: 'pulse', variants: 'wide', in: 'drop', at: 0.26 },
  rail: { style: 'pulse', variants: 'chase', in: 'drop', at: 0.26 },
  drive: { style: 'pulse', variants: 'push', in: 'drop', at: 0.15 },
  tunnel: { style: 'pulse', variants: 'rush', in: 'build', at: 0.15 },
  scope: { style: 'pulse', variants: 'wave', in: 'chorus', at: 0.15 },
  shatter: { style: 'pulse', variants: 'swarm-a', in: 'drop', at: 0.55 },
  align: { style: 'pulse', variants: 'swing', in: 'chorus', at: 0.55 },
  halftone: { style: 'pulse', variants: 'in', in: 'chorus', at: 0.35 },
  rings: { style: 'pulse', variants: 'tilt', in: 'verse', at: 0.75 },
  ridges: { style: 'pulse', variants: 'front', in: 'verse', at: 0.75 },
  flip: { style: 'pulse', variants: 'wave', in: 'chorus', at: 0.15 },
  kaleido: { style: 'pulse', variants: 'petal', in: 'chorus', at: 0.55 },
  particles: { style: 'pulse', variants: 'burst', in: 'chorus', at: 0.35 },
  relief: { style: 'pulse', variants: 'crane', in: 'verse', at: 0.75 },
  diorama: { style: 'ballad', variants: 'drift', in: 'verse', at: 0.55 },
  bokeh: { style: 'ballad', variants: 'focus', in: 'chorus', at: 0.15 },
  ink: { style: 'ink', variants: 'scroll', in: 'verse', at: 0.35 },
  poster: { style: 'pulse', variants: 'stack', in: 'chorus', at: 0.15 },
  cards: { style: 'pulse', variants: 'stack', in: 'intro', at: 0.35 },
  crystal: { style: 'pulse', variants: 'orbit', in: 'build', at: 0.55 },
  subdivide: { style: 'pulse', variants: 'ball', in: 'verse', at: 0.55 },
  debug: { style: 'pulse', variants: 'orbit', in: 'chorus', at: 0.55 },
  vinyl: { style: 'pulse', variants: 'tilt', in: 'verse', at: 0.35 },
  clouds: { style: 'ballad', variants: 'over', in: 'chorus', at: 0.35 },
  city: { style: 'pulse', variants: 'canyon', in: 'chorus', at: 0.35 },
  aurora: { style: 'ballad', variants: 'lake', in: 'chorus', at: 0.35 },
  // (These two were picked against BMV_PREVIEW_SONG=403710535; the canvas from above near the end, mostly painted.)
  canvas: { style: 'pulse', variants: 'map', in: 'outro', at: 0.9 },
  pillars: { style: 'pulse', variants: 'orbit', in: 'chorus', at: 0.55 },
  ripple: { style: 'pulse', variants: 'face', in: 'chorus', at: 0.45 },
  channel: { style: 'pulse', variants: 'axis', in: 'drop', at: 0.55 },
  orb: { style: 'pulse', variants: 'orbit', in: 'chorus', at: 0.4 },
  menger: { style: 'pulse', variants: 'glide', in: 'chorus', at: 0.5 },
  sierpinski: { style: 'pulse', variants: 'glide', in: 'chorus', at: 0.5 },
  cantor: { style: 'pulse', variants: 'glide', in: 'chorus', at: 0.5 },
  papercut: { style: 'ink', variants: 'turn', in: 'chorus', at: 0.4 },
  // (These three were picked against BMV_PREVIEW_SONG=2021173064.)
  rain: { style: 'ballad', variants: 'pane', in: 'verse', at: 0.35 },
  lanterns: { style: 'ballad', variants: 'shore', in: 'chorus', at: 0.6 },
  neon: { style: 'word', variants: 'walk', in: 'verse', at: 0.35 },
  // (These four were picked against BMV_PREVIEW_SONG=435278010.)
  scatter: { style: 'word', variants: 'flat', in: 'verse', at: 0.7 },
  kinetic: { style: 'pulse', variants: 'flat', in: 'chorus', at: 0.35 },
  blackhole: { style: 'pulse', variants: 'edge', in: 'chorus', at: 0.15 },
  cubes: { style: 'pulse', variants: 'flow', in: 'chorus', at: 0.35 },
  dots: { style: 'pulse', variants: 'flat', in: 'chorus', at: 0.35 },
};

/** The looks: a plate drawn in each. */
const LOOK_PLAN: Record<string, { plate: SceneId; style: string; variants: string; in: SectionLabel; at: number }> = {
  riso: { plate: 'ridges', style: 'pulse', variants: 'front', in: 'verse', at: 0.75 },
  hibit: { plate: 'tunnel', style: 'pulse', variants: 'rush', in: 'verse', at: 0.4 },
  ascii: { plate: 'relief', style: 'pulse', variants: 'crane', in: 'verse', at: 0.35 },
  etch: { plate: 'city', style: 'pulse', variants: 'canyon', in: 'verse', at: 0.5 },
  vhs: { plate: 'vinyl', style: 'ballad', variants: 'top', in: 'verse', at: 0.5 },
};

const args = process.argv.slice(2);
const trying = args.includes('--try');
const only = args.filter(a => !a.startsWith('--')) as SceneId[];
// (look-riso etc. name a look's sketch.)
const scenes = (only.length ? only : [...Object.keys(PLAN), ...Object.keys(LOOK_PLAN).map(k => `look-${k}`)]) as string[];

const browser = await chromium.launch({
  channel: 'msedge', headless: true,
  args: ['--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
page.on('pageerror', (e: Error) => console.error('[pageerror]', e.message));

/** Song time t, after a second of run-up (trails and eases settle), as raw RGBA rows bottom-up. */
async function frame(t: number): Promise<{ w: number; h: number; px: Buffer }> {
  const [w, h, b64] = await page.evaluate((t: number) => {
    const b = (window as any).bmv;
    for (let i = 60; i >= 1; i--) b.renderAt(t - i / 60);
    b.renderAt(t);
    const gl = b.player.engine.renderer.getContext(), c = gl.canvas;
    const px = new Uint8Array(c.width * c.height * 4);
    gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let s = '';
    for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode.apply(null, px.subarray(i, i + 0x8000) as unknown as number[]);
    return [c.width, c.height, btoa(s)] as [number, number, string];
  }, t);
  return { w, h, px: Buffer.from(b64, 'base64') };
}

async function encode(f: { w: number; h: number; px: Buffer }, out: string, filter: string, codec: string[]): Promise<void> {
  const ff = Bun.spawn([FF, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${f.w}x${f.h}`, '-i', 'pipe:0',
    '-vf', `vflip,${filter}`, '-frames:v', '1', ...codec, out], { stdin: 'pipe', stderr: 'inherit' });
  ff.stdin.write(f.px);
  ff.stdin.end();
  if (await ff.exited) throw new Error('ffmpeg failed on ' + out);
}

for (const id of scenes) {
  const look = id.startsWith('look-') ? id.slice(5) : null;
  const p = look ? LOOK_PLAN[look] : { plate: id, ...PLAN[id as keyof typeof PLAN] };
  // (A fixed seed: a plate that draws its layout from it, the kinetic type, shows what was picked with --try.)
  await page.goto(`${SERVER}/?id=${SONG}&demo&seed=1&style=${p.style}&plate=${p.plate}&variants=${p.variants}&look=${look ?? 'none'}`);
  await page.waitForFunction(() => (window as any).bmv?.player?.director, null, { timeout: 240000 });
  // (The HUD off takes the armillary badge with it: the sketch is the plate alone.)
  await page.evaluate(() => { const b = (window as any).bmv; b.audio.pause(); b.player.hud.visible = false; b.player.resize(); });
  const [from, to] = await page.evaluate((label: string) => {
    const s = (window as any).bmv.analysis.sections as Array<{ label: string; start: number; end: number }>;
    const hit = s.find(x => x.label === label) ?? s.reduce((a, b) => (b.end - b.start > a.end - a.start ? b : a));
    return [hit.start, hit.end];
  }, p.in);
  const times = trying ? [0.15, 0.35, 0.55, 0.75] : [p.at];
  for (const [n, k] of times.entries()) {
    const t = from + (to - from) * k;
    const f = await frame(t);
    if (trying) await encode(f, `dev/stills/try-${id}-${n}.png`, 'scale=640:360', []);
    else await encode(f, `public/previews/${id}.webp`, 'scale=480:270:flags=lanczos', ['-c:v', 'libwebp', '-quality', '80']);
    console.log(id, t.toFixed(2));
  }
}
await browser.close();
