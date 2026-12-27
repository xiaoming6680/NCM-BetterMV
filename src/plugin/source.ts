// Everything about the playing song that the MV needs, fetched inside the client: lyrics and wiki from NetEase's
// public API, the cover from its CDN (CORS-enabled), and the whole audio — the client's own cached copy when it
// is complete, else the standard-quality stream the user is entitled to.
import { md5 } from 'js-md5';
import type { Client } from './client.ts';
import { parseWiki, wikiUrl, type SongWiki } from '../meta/wiki.ts';
import type { NeteaseLyric } from '../lyrics/parse.ts';

const domain = () => {
  const d = window.APP_CONF?.domain;
  return typeof d === 'string' && /^https:\/\/[\w.-]+$/.test(d) ? d : 'https://music.163.com';
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** A song that can't be had, with what to try (the waiting view shows it under the message). */
export class SourceError extends Error {
  hint: string;
  constructor(message: string, hint: string) {
    super(message);
    this.hint = hint;
  }
}

/** Optional metadata must not hold the whole song up, even if only the response headers arrived. */
async function metadata(url: string) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const r = await fetch(url, { signal: controller.signal });
    return r.ok ? await r.json() : null;
  } finally { clearTimeout(timer); }
}

export async function fetchLyric(id: number): Promise<NeteaseLyric | null> {
  try {
    return await metadata(`${domain()}/api/song/lyric/v1?tv=0&lv=0&rv=0&kv=0&yv=0&ytv=0&yrv=0&cp=false&id=${id}`);
  } catch { return null; }
}

export async function fetchWiki(id: number): Promise<SongWiki | undefined> {
  try { return parseWiki(await metadata(wikiUrl(id, domain()))); } catch { return undefined; }
}

/** NetEase's chorus mark for the song (the highlight it plays), seconds; the analysis' chorus hint. */
export async function fetchChorus(id: number): Promise<[number, number] | undefined> {
  try { return parseChorus(await metadata(`${domain()}/api/song/chorus?ids=${encodeURIComponent('[' + id + ']')}`), id); } catch { return undefined; }
}

/** The mark for `id` out of /api/song/chorus's answer ({ chorus: [{ id, startTime, endTime }] }, ms). */
export function parseChorus(doc: unknown, id: number): [number, number] | undefined {
  const list = (doc as { chorus?: Array<{ id: number; startTime: number; endTime: number }> } | null)?.chorus;
  const c = Array.isArray(list) ? list.find(x => x && x.id === id) : undefined;
  return c && c.endTime > c.startTime && c.startTime >= 0 ? [c.startTime / 1000, c.endTime / 1000] : undefined;
}

export function loadCover(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const fail = () => {
      clearTimeout(timer);
      img.onload = img.onerror = null;
      img.removeAttribute('src');
      reject(new SourceError('封面加载失败', '请检查网络连接后重试。'));
    };
    const timer = setTimeout(fail, 12000);
    img.onload = () => { clearTimeout(timer); resolve(img); };
    img.onerror = fail;
    img.src = url.replace(/^http:/, 'https:').replace(/\?.*$/, '') + '?param=1024y1024';
  });
}

let cacheRoot: string | undefined;

/**
 * Where the client caches songs: the Cache folder inside its 缓存目录 setting (设置 → 下载设置), as the client
 * itself applied it at startup (Storage.cacheDir), else as stored in its settings. Recorded in the BetterNCM data
 * folder (BetterMV\ncm-cache.json) so the dev tools outside the client follow the same setting.
 */
export async function songCacheDir(client: Client): Promise<string | null> {
  if (cacheRoot) return cacheRoot;
  const settings = [client.storage?.cacheDir, client.store.getState()?.setting?.cacheDir];
  for (const base of settings) {
    if (typeof base !== 'string' || !base) continue;
    const dir = base.replace(/[\\/]+$/, '') + '/Cache';
    try { if (!await betterncm.fs.exists(dir)) continue; } catch { continue; }
    cacheRoot = dir;
    void recordCacheDir(dir);
    return dir;
  }
  return null;
}

async function recordCacheDir(dir: string): Promise<void> {
  try {
    const folder = (await betterncm.app.getDataPath()).replace(/[\\/]+$/, '') + '\\BetterMV';
    const file = folder + '\\ncm-cache.json';
    const text = JSON.stringify({ songs: dir.replace(/\//g, '\\') });
    if (await betterncm.fs.exists(file) && await betterncm.fs.readFileText(file) === text) return;
    if (!await betterncm.fs.exists(folder)) await betterncm.fs.mkdir(folder);
    await betterncm.fs.writeFileText(file, text);
  } catch { /* the dev tools fall back to the default folder */ }
}

/** An open .uc may already be complete before NetEase flushes its .idx. The name checks the original
 * audio bytes. Work in slices so checking a large FLAC ahead doesn't stall the current MV. */
async function matchesName(bytes: Uint8Array, expected: string, stopped: () => boolean): Promise<boolean> {
  const hash = md5.create(), chunk = 512 * 1024;
  let start = performance.now();
  for (let i = 0; i < bytes.length; i += chunk) {
    if (stopped()) return false;
    hash.update(bytes.subarray(i, i + chunk));
    if (performance.now() - start >= 6) { await sleep(0); start = performance.now(); }
  }
  return hash.hex() === expected.toLowerCase();
}

// Scoped to one background job. The bridge returns a whole Blob even for a half-written song.
type PartialCopies = Map<string, { index: string; retryAt: number }>;

/** Best complete local copy. A directory error is reported to getAudio, which can still try the stream. */
export async function readCachedAudio(client: Client, id: number, stopped = () => false, partial?: PartialCopies): Promise<ArrayBuffer | null> {
  const dir = await songCacheDir(client);
  if (!dir) return null;
  const names = (await betterncm.fs.readDir(dir))
    .map(e => String(e).split(/[\\/]/).pop()!)
    .filter(n => n.indexOf(id + '-') === 0 && /\.uc$/i.test(n))
    .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
  for (const name of names) {
    if (stopped()) return null;
    const expected = /-([a-f\d]{32})\.uc$/i.exec(name)?.[1];
    let size = 0, complete = false, index = '';
    try {
      const idx = JSON.parse(await betterncm.fs.readFileText(`${dir}/${name.replace(/\.uc$/i, '')}.idx`));
      if (Number.isSafeInteger(+idx.size) && +idx.size > 0) size = +idx.size;
      if (partial && size && Array.isArray(idx.zone)) index = size + ':' + idx.zone.join(',');
      complete = size > 0 && Array.isArray(idx.zone) && idx.zone.length === 1 && idx.zone[0] === `0 ${size - 1}`;
    } catch { /* missing or still being written */ }
    if (!complete && !expected) continue;
    if (stopped()) return null;
    const miss = partial?.get(name);
    if (!complete && index && miss?.index === index && Date.now() < miss.retryAt) continue;
    const file = await betterncm.fs.readFile(`${dir}/${name}`).catch(() => null);
    if (stopped()) return null;
    // Keep polling the small index. Retry the actual bytes occasionally even if the index
    // is stale, and always when the song moves to the foreground or the index advances.
    if (!complete && index && file && file.size < size) {
      partial?.set(name, { index, retryAt: Date.now() + 12_000 });
    }
    if (!file?.size || (size && file.size !== size)) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    const words = bytes.length >>> 2, u32 = new Uint32Array(bytes.buffer, 0, words);
    for (let i = 0; i < words; i++) u32[i] ^= 0xa3a3a3a3;
    for (let i = words * 4; i < bytes.length; i++) bytes[i] ^= 0xa3;
    if (complete || (expected && await matchesName(bytes, expected, stopped))) return bytes.buffer;
  }
  return null;
}

/** The standard-quality stream NetEase gives the logged-in user; null for trial clips or when not allowed. */
async function fetchStreamAudio(id: number, signal: AbortSignal): Promise<ArrayBuffer | null> {
  const r = await fetch(`${domain()}/api/song/enhance/player/url/v1?ids=${encodeURIComponent('[' + id + ']')}&level=standard&encodeType=mp3`, { credentials: 'include', signal });
  const d = (await r.json())?.data?.[0];
  if (!d || !d.url || d.freeTrialInfo) return null;
  const a = await fetch(String(d.url).replace(/^http:/, 'https:'), { signal });
  if (!a.ok || a.status === 206) return null;
  const data = await a.arrayBuffer();
  return data.byteLength && (!Number(d.size) || data.byteLength === Number(d.size)) ? data : null;
}

/** Give the local copy a head start. While the stream loads, keep checking for NetEase to finish
 * caching the song. Neither a stalled file bridge nor a stalled CDN should block the other source. */
export async function getAudio(client: Client, id: number, cancelled: () => boolean,
  waiting?: (seconds: number) => void, background?: () => boolean): Promise<ArrayBuffer> {
  const controller = new AbortController();
  const stopped = () => controller.signal.aborted || cancelled();
  const started = Date.now();
  let unreadable = false;
  const partial: PartialCopies = new Map();
  const read = () => readCachedAudio(client, id, stopped,
    background?.() && Date.now() - started < 27_000 ? partial : undefined).catch(e => {
    unreadable = true;
    console.warn('[BetterMV] 无法读取缓存目录', e);
    return null;
  });
  const first = read();
  const local = async () => {
    let data = await first;
    while (!data && !unreadable && !stopped()) {
      await sleep(3000);
      if (!stopped()) data = await read();
    }
    return data;
  };
  let headStart: ReturnType<typeof setTimeout>, tick: ReturnType<typeof setInterval>;
  const online = async () => {
    const hit = await Promise.race([first, new Promise<null>(resolve => { headStart = setTimeout(resolve, 1800, null); })]);
    if (hit || stopped()) return hit;
    return fetchStreamAudio(id, controller.signal).catch(() => null);
  };
  const failure = () => unreadable
    ? new SourceError('无法读取网易云的缓存目录，也无法在线获取这首歌曲',
      '请检查网易云“设置 → 下载设置 → 缓存目录”能否打开，或登录网易云后重试。')
    : new SourceError('未能读取完整歌曲', '请检查网络和播放权限，等网易云缓存完整后重试。');
  const deadline = new Promise<never>((_, reject) => {
    tick = setInterval(() => {
      const elapsed = Math.floor((Date.now() - started) / 1000);
      if (cancelled() || elapsed >= 30) reject(failure());
      else waiting?.(elapsed);
    }, 1000);
  });
  try {
    const cache = local(), stream = online();
    // A miss from either source waits for the other, a hit returns immediately.
    const data = await Promise.race([cache.then(c => c ?? stream), stream.then(s => s ?? cache), deadline]);
    if (!data) throw failure();
    return data;
  } finally {
    controller.abort();
    clearTimeout(headStart!);
    clearInterval(tick!);
  }
}
