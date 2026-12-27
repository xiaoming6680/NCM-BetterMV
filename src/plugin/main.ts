// BetterMV plugin entry. Opens a full-window MV for the song NetEase is playing: gathers the song (cached audio,
// lyrics, wiki, cover), analyses it in slices between frames, then renders at the time NetEase reports.
import { audioLines, resolvedLines } from '../lyrics/source.ts';
import { songMenu, styleOf, timingOf, type Timing } from './songOptions.ts';
import { setWordEffects } from '../lyrics/effects.ts';
import { loadFonts, setLyricFont, useCustomFace } from '../render/text.ts';
import { prepareSong, styleFor, Cancelled, whenIdle, yieldToPage, type PreparedSong, type Stage } from '../app/prepare.ts';
import { MvPlayer } from '../app/player.ts';
import { Governor, ladder } from '../app/governor.ts';
import {
  findClient, isMaximized, nextSong, liked, listTrack, minimizeWindow, playingIndex, playingSong, playItem, playList, playMode, seek, setPlayMode,
  setVolume, skip, toggleLike, toggleMaximize, togglePlay, volume, type Client, type PlayingSong,
} from './client.ts';
import { ProgressClock } from './clock.ts';
import { PlaybackMeter, rendererName } from './performance.ts';
import { fetchChorus, fetchLyric, fetchWiki, getAudio, loadCover, songCacheDir, SourceError } from './source.ts';
import { alignSong, cachedAlignment, checkPack, trackSongBeats, watchPack } from './aligner.ts';
import { startUpdates } from './update.ts';
import { isRecordingKeys, keyCombo, keyLabel, loadConfig, mvButton, Overlay, pixelRatio, settingsView, type BarSection, type Config, type QueueTrack } from './ui.ts';
import type { MenuEntry } from './menu.ts';
import { Cancelled as ExportCancelled, exportMv, VIDEO } from './video.ts';
import { exportNative, type VideoSpec } from './export.ts';
import { EncoderUnavailable } from './encoder.ts';
import { bitrateFor, loadOptions, partOf, saveOptions, saveSpeed, videoSize, wantsHardware, type ExportOptions } from './exportOptions.ts';
import { exportSheet } from './exportSheet.ts';
import { Pill } from './pill.ts';
import { execArg } from './exec.ts';
import { obs, obsKey } from './obs.ts';
import { OBS_VERSION, type ObsPlan, type ObsState } from '../obs/snapshot.ts';
import type { SectionLabel, LyricLine } from '../types.ts';
import type { SceneId, Shot } from '../scenes/types.ts';
import type { LookId } from '../director/director.ts';

const KEY = '__betterMv';
/** How long opening the MV page waits for the fonts: they style the words, and arrive late if they must. */
const FONT_WAIT_MS = 10_000;
const SECTION: Record<SectionLabel, string> = { intro: '前奏', verse: '主歌', pre: '预副歌', chorus: '副歌', drop: '高潮', build: '铺垫', break: '间奏', bridge: '桥段', outro: '尾奏' };

async function readPluginFile(rel: string): Promise<ArrayBuffer> {
  const base = plugin.pluginPath.replace(/[\\/]+$/, '');
  return (await betterncm.fs.readFile(`${base}/${rel}`)).arrayBuffer();
}

// Settings exist before the client is found, so the settings page is registered at load time.
const config: Config = loadConfig();
const listeners: Array<(c: Config) => void> = [];
// Each scene's (and look's) sketch for the settings page (previews/<scene>.webp, previews/look-<id>.webp in the plugin
// folder), read once.
const sketches = new Map<string, Promise<string | null>>();
const sketch = (id: string) => {
  let url = sketches.get(id);
  if (!url) {
    url = readPluginFile(`previews/${id}.webp`).then(b => URL.createObjectURL(new Blob([b], { type: 'image/webp' })), () => null);
    sketches.set(id, url);
  }
  return url;
};
let settingsPage: HTMLElement | undefined;
let newArrangement: (() => void) | undefined;
const syncPage = () => settingsPage?.dispatchEvent(new Event('bmv-sync'));
const changed = (c: Config) => { listeners.forEach(fn => fn(c)); syncPage(); };
/** NetEase's internals, once found (the settings page shows where its song cache is). */
let found: Client | null = null;
const fontSource = async (file: string) => {
  const data = await readPluginFile('fonts/' + file);
  // FontFace decodes a bundled CJK font synchronously in Chrome 91. Give each large
  // face its own task even when the file bridge delivers several results together.
  if (data.byteLength >= 512 * 1024) await yieldToPage();
  return data;
};
const sceneFonts = () => loadFonts(fontSource, config.lyricFont.preset);
const meter = new PlaybackMeter();
let device = '';
const performanceStatus = { meter, device: () => device };
plugin.onConfig(() => settingsPage = settingsView(config, changed, sketch, false, undefined, {
  fonts: sceneFonts, reroll: () => newArrangement?.(),
}, {
  currentSong: () => found && playingSong(found.store),
  ...performanceStatus,
  cacheDir: () => (found ? songCacheDir(found) : Promise.resolve(undefined)),
}));
void checkPack();
// Older BetterMV packages beside this one go; a newer version is looked for once a day.
startUpdates(config.autoUpdate);

/** A song being prepared: the one to show (urgent), or the next one ahead. */
interface Job { id: number; cancelled: boolean; urgent: boolean; analysing?: boolean; progress?: (stage: Stage | 'read' | 'details', progress: number) => void }
/** A song read and prepared, with its audio (for the aligner pack) and whether its word times came from the pack. */
interface Gathered { song: PreparedSong; audio: ArrayBuffer; wordsFromPack: boolean }
interface Ahead { job: Job; done: Promise<Gathered | { error: unknown }> }

function start(client: Client): void {
  const clock = new ProgressClock();
  clock.offset = config.latencyMs / 1000;
  client.bridge.appendRegisterCall('PlayProgress', 'audioplayer', clock.onProgress);
  client.bridge.appendRegisterCall('PlayState', 'audioplayer', clock.onState);
  found = client;
  let settingsTrack = client.store.getState()?.playing;
  newArrangement = () => { if (!download && !preparing && playingSong(client.store)) void open(true); };
  syncPage();
  // (The OBS page's clock follows NetEase's: a stamp a second while playing, at once on a seek. Driven by NetEase's
  // events, not a timer, which a minimised window would slow to one a minute.)
  client.bridge.appendRegisterCall('PlayProgress', 'audioplayer', () => {
    meter.progress(performance.now());
    pushState();
  });
  void songCacheDir(client); // records the client's cache folder for the dev tools

  let player: MvPlayer | null = null;
  let lastPicture = NaN;
  let lastHud = false;
  window.addEventListener('resize', () => { lastPicture = NaN; player?.resize(); });
  document.addEventListener('visibilitychange', () => { lastPicture = NaN; meter.reset(); });
  /** The fonts being loaded, or loaded. Null after a failure: the next opening reads what is missing. */
  let fonts: Promise<void> | null = null;
  /** The fonts outlasted a wait once: opening doesn't wait for them again. */
  let fontsSlow = false;
  /** Why no renderer could be made. Kept until an opening or 重试 asks again, not at every change of the store. */
  let rendererError: SourceError | null = null;
  let preparing: Job | null = null;
  // Leave the error and retry button in place across unrelated store notifications.
  let failedSong: number | undefined;
  /** The next song being prepared in the background (prefetchNext). */
  let ahead: Ahead | null = null;
  const ready = new Map<number, PreparedSong>();
  /** Songs whose word times are being found by the aligner pack, or were. */
  const aligned = new WeakMap<PreparedSong, 'aligning' | 'aligned' | 'fallback'>();
  const sources = new WeakMap<PreparedSong, Timing>();
  const jobs = new WeakMap<PreparedSong, LyricLine[]>();
  const revisions = new WeakMap<PreparedSong, number>();
  const look = (c: Config) => {
    useCustomFace(c.lyricFont.face);
    setLyricFont(c.lyricFont.preset);
    setWordEffects(c.wordEffects);
    if (player) player.musicLayer = c.musicLayer;
  };
  let raf = 0;
  let last = 0;
  /** With a frame cap: when the next picture is due (the schedule the cap keeps). */
  let due = 0;
  /**
   * 画质 自动: the player's governor (on its GL context) and the shot last drawn (the step changes at a cut). tools/bench
   * turns it off (`governed`): its own GPU timing can't nest inside this one, and it sets the resolution itself.
   */
  let governor: Governor | null = null;
  let governed = true;
  let onScreen: Shot | null = null;
  /** NetEase's play list as the list panel shows it: its entries (to play one), their names, the playing one. */
  const queue = { list: [] as readonly any[], tracks: [] as QueueTrack[], at: -2 };

  /**
   * Whether NetEase is playing: its store's play state (2 = playing), the clock only when the store has none. The
   * clock counts as playing only within 350 ms of a progress event (none yet just after a resume or a seek, or when a
   * heavy frame holds them up), so the pause button asked it, sent a resume to a playing song and the first press did
   * nothing (the user: “暂停键有时候第一次按下不起效果”).
   */
  const isPlaying = () => {
    const state = client.store.getState()?.playing?.playingState;
    return typeof state === 'number' ? state === 2 : clock.playing;
  };
  // The picture stops (or jumps) on the click, not when NetEase's events catch up.
  const playPause = () => {
    const playing = isPlaying();
    if (playing) clock.pause();
    togglePlay(client.store, playing);
  };
  /** The playing song arranged anew, now. */
  const reroll = () => {
    if (!download && !preparing && shownSong()) void prepareCurrent(true);
  };
  const overlay = new Overlay({
    onClose: () => leave(),
    onTogglePlay: playPause,
    onPrev: () => skip(client.store, -1),
    onNext: () => skip(client.store, 1),
    onVolume: v => setVolume(client.store, v),
    onToggleLike: () => toggleLike(client.store),
    onPlayMode: mode => setPlayMode(client.store, mode),
    onPlayAt: i => { const item = queue.list[i]; if (item) playItem(client.store, item); },
    onSeek: s => {
      const to = Math.min(Math.max(0, s), duration() - 0.5);
      clock.seek(to);
      seek(client.store, to);
    },
    // What NetEase's own title bar calls (its window has no system frame).
    onDragWindow: () => { try { void Promise.resolve(client.bridge.call('winhelper.dragWindow')).catch(() => {}); } catch { /* no such call */ } },
    // And what its resize grips call.
    onResizeWindow: edge => { try { void Promise.resolve(client.bridge.call('winhelper.sizeWindow', edge)).catch(() => {}); } catch { /* no such call */ } },
    onMinimize: () => minimizeWindow(client.store),
    onToggleMaximize: () => toggleMaximize(client.store),
    onRetry: () => void open(),
    // The same settings, in a panel on the MV page (tried out while watching).
    settings: () => {
      const song = playingSong(client.store);
      return settingsView(config, changed, sketch, true, song ?? undefined, { reroll, fonts: sceneFonts }, performanceStatus);
    },
    menu: () => menu(),
  });
  overlay.showControls = config.controls;
  overlay.setKeys(config.keys);
  const duration = () => player?.song?.duration || playingSong(client.store)?.duration || 0;
  // What the loaded MV was planned with: a settings change replans it only when the style, the scenes or looks, the
  // arrangement mode or this song's lyric delay changed.
  let plannedWith = '';
  const planKey = (c: Config, song: PreparedSong) => [
    styleOf(c, song.id), c.lyricFont.preset, c.lyricFont.activeId, c.wordEffects, c.musicLayer, revisions.get(song) ?? 0,
    c.off.join(','), c.offLooks.join(','), c.lyricDelays[song.id] ?? 0, c.arrange,
  ].join('|');
  /**
   * This play's seed: drawn anew when a song starts playing (a song plays differently each time), kept while it plays,
   * so the MV page and the OBS page draw the same MV. A fixed one per song when its arrangement is kept.
   */
  let playSeed = { id: 0, seed: 0 };
  const seedOf = (song: PreparedSong, c: Config, fresh = false) => {
    if (c.arrange === 'fixed' && !fresh) return Math.imul(song.id ^ 0x9e3779b9, 2654435761) >>> 0;
    if (fresh || playSeed.id !== song.id) playSeed = { id: song.id, seed: (Math.random() * 4294967296) >>> 0 };
    return playSeed.seed;
  };
  /** How the MV is arranged: the style, the plates and looks left out, this song's lyric delay, the seed. */
  const planFor = (song: PreparedSong, c: Config, fresh = false): ObsPlan => ({
    style: styleOf(c, song.id), lyricFont: c.lyricFont.preset, customFontId: c.lyricFont.activeId,
    wordEffects: c.wordEffects, musicLayer: c.musicLayer, off: [...c.off, ...c.offLooks], lyricDelay: (c.lyricDelays[song.id] ?? 0) / 1000, seed: seedOf(song, c, fresh),
  });
  const plan = (song: PreparedSong, c: Config, fresh = false) => {
    look(c);
    lastPicture = NaN;
    plannedWith = planKey(c, song);
    const p = planFor(song, c, fresh);
    player!.load(song, styleFor(song, p.style), new Set(p.off as Array<SceneId | LookId>), undefined, undefined, p.lyricDelay, p.seed);
    pushState();
  };
  /** Snapshot the settings used for this build. They can change again between plates. */
  const planInSlices = async (song: PreparedSong, c: Config, job: Job, fresh: boolean): Promise<string | null> => {
    // The first pause still has the old song. Later pauses can have a partially built replacement.
    // Neither is safe to reuse until this job has finished building and warming the player.
    plannedWith = '';
    const key = planKey(c, song);
    look(c);
    lastPicture = NaN;
    const p = planFor(song, c, fresh);
    if (!await player!.loadInSlices(yieldToPage, () => job.cancelled, song, styleFor(song, p.style), new Set(p.off as Array<SceneId | LookId>), p.lyricDelay, p.seed) || job.cancelled) return null;
    pushState();
    return key;
  };
  /** The MV's style beside the volume (and why, when chosen automatically), and how the lyrics' word times stand. */
  const describe = (song: PreparedSong) => overlay.mvInfo({
    style: player!.style!.name, why: styleOf(config, song.id) === 'auto' ? song.choice.reason : null, bpm: song.analysis.namedBpm ?? song.analysis.bpm, lyrics: aligned.get(song) ?? null,
  });
  /** Hands NetEase's play list to the list panel, read again only when it (or the playing track) changed. */
  let queueResource: unknown, queueTrack: unknown;
  const syncQueue = (): boolean => {
    const list = playList(client.store), playing = client.store.getState()?.playing;
    const id = playing?.curPlaying?.resourceId, track = playing?.resourceTrackId;
    if (list === queue.list && id === queueResource && track === queueTrack) return false;
    queueResource = id;
    queueTrack = track;
    const at = playingIndex(client.store, list);
    if (list === queue.list && at === queue.at) return false;
    if (list !== queue.list) { queue.list = list; queue.tracks = list.map(listTrack); }
    queue.at = at;
    overlay.queue(queue.tracks, at);
    return true;
  };
  let replan = 0;
  let button: HTMLButtonElement | null = config.button ? mvButton(() => open()) : null;

  // ---- The right click's menu ----
  /** The song the MV page shows: made, and still the one playing (null while it is being made, or failed). */
  const shownSong = (): PreparedSong | null => {
    const s = player?.song;
    return s && preparing?.id !== s.id && playingSong(client.store)?.id === s.id ? s : null;
  };
  function menu(): MenuEntry[] {
    const song = shownSong(), now = playingSong(client.store), like = now ? liked(client.store) : null;
    return [
      { label: isPlaying() ? '暂停' : '播放', hint: keyLabel(config.keys.playPause), disabled: !now, run: playPause },
      like === null ? null : { label: like ? '取消喜欢' : '喜欢', run: () => toggleLike(client.store) },
      '-',
      // (Not while the MV is being made into a video: the player is drawing that.)
      { label: '换一种编排', disabled: !song || !!download, run: reroll },
      ...songMenu(config, song?.id, !!download, () => changed(config)),
      '-',
      { label: '保存当前画面', disabled: !song || !!download, run: () => { snapshot = true; } },
      download ? { label: '取消下载', run: stopDownload } : { label: '下载 MV…', disabled: !song, run: openExport },
      '-',
      { label: '显示控制栏', checked: config.controls, run: () => { config.controls = !config.controls; plugin.setConfig('controls', config.controls); changed(config); } },
      { label: '设置…', run: () => overlay.openPanel('settings') },
      { label: '退出 MV', hint: keyLabel(config.keys.exit), run: leave },
    ];
  }

  // ---- Saving: the frame on screen as a picture, the MV as an MP4 (src/plugin/video.ts) ----
  /** A download being made: its song, whether it was called off, when it began, how far along (0..1), and how it shows that. */
  interface Download { song: PreparedSong; cancelled: boolean; began: number; part: number; render: () => void }
  let download: Download | null = null;
  /** The download's progress while the MV page is closed (it goes on behind). */
  const pill = new Pill();
  /** The next frame drawn is saved as a picture. */
  let snapshot = false;
  const errText = (e: unknown) => (e as Error)?.message || String(e);
  /** Where they go: a BetterMV folder in NetEase's download folder (else in BetterNCM's), made if missing. */
  async function saveFolder(): Promise<string> {
    const base = String(client.storage?.downloadDir || '').replace(/[\\/]+$/, '');
    const parent = base || (await betterncm.app.getDataPath()).replace(/[\\/]+$/, '');
    const dir = `${parent}\\BetterMV${base ? '' : '\\MV'}`;
    for (const d of base ? [dir] : [`${parent}\\BetterMV`, dir]) if (!await betterncm.fs.exists(d)) await betterncm.fs.mkdir(d);
    return dir;
  }
  /** “Song - Artist”, as NetEase names a song, without the characters a file name can't have. */
  const fileName = (song: PreparedSong) => {
    const artists = (song.artists ?? []).join(',');
    return `${song.name || song.id}${artists ? ' - ' + artists : ''}`.replace(/[\\/:*?"<>|\x00-\x1f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  };
  async function freePath(dir: string, name: string, ext: string): Promise<string> {
    for (let i = 1; ; i++) {
      const path = `${dir}\\${name}${i > 1 ? ` (${i})` : ''}.${ext}`;
      if (!await betterncm.fs.exists(path)) return path;
    }
  }
  /** Its folder opened with the file selected (the path in escaped quotes, the window shown: docs/CLIENT.md, app.exec). */
  const reveal = (path: string) => { void Promise.resolve(betterncm.app.exec(`explorer /select,${execArg(path)}`, false, true)).catch(() => {}); };
  const showIt = (path: string) => ({ label: '在文件夹中显示', run: () => reveal(path) });

  /** The frame just drawn, with its HUD, as a PNG (in the same task as the drawing: the canvas is cleared once shown). */
  function saveFrame(p: MvPlayer): void {
    const gl = p.engine.renderer.domElement, song = p.song!, at = clock.time();
    const c = document.createElement('canvas');
    c.width = gl.width;
    c.height = gl.height;
    const g = c.getContext('2d')!;
    g.drawImage(gl, 0, 0);
    p.hud.draw(g, c.width, c.height);
    c.toBlob(blob => void (async () => {
      try {
        if (!blob) throw new Error('无法读取画面');
        const path = await freePath(await saveFolder(), `${fileName(song)} ${Math.floor(at / 60)}分${String(Math.floor(at % 60)).padStart(2, '0')}秒`, 'png');
        if (!await betterncm.fs.writeFile(path, blob)) throw new Error('无法写入文件');
        overlay.notice('画面已保存', { action: showIt(path), hideAfter: 8000 });
      } catch (e) {
        overlay.notice('保存画面失败：' + errText(e), { hideAfter: 6000 });
      }
    })(), 'image/png');
  }

  /** The picture drawn at a video's size (pixel ratio 1); null: the window's again. */
  function frame(size: { width: number; height: number } | null): void {
    if (!player) return;
    lastPicture = NaN;
    player.engine.fixedSize = size ? { width: size.width, height: size.height } : null;
    player.engine.setPixelRatio(size ? 1 : config.quality === 'auto' && governor ? governor.pixelRatio : pixelRatio(config.quality));
    player.resize();
  }

  const minutes = (s: number) => { const n = Math.round(s); return n >= 60 ? `${Math.floor(n / 60)} 分 ${n % 60} 秒` : `${Math.max(1, n)} 秒`; };

  /** 1分05秒, for a file's name. */
  const nameClock = (s: number) => `${Math.floor(s / 60)}分${String(Math.round(s % 60)).padStart(2, '0')}秒`;

  /** The export sheet over the MV page: what to make; its answer starts the download. */
  function openExport(): void {
    const song = shownSong();
    if (!song || download) return;
    void saveFolder().then(folder => overlay.dialog((host, gone) => exportSheet(host, {
      name: song.name || String(song.id), artists: (song.artists ?? []).join(', '), duration: song.duration, sections: song.analysis.sections,
      options: loadOptions(), folder, playhead: clock.time(),
    }, o => { saveOptions(o); void startDownload(o); }, gone)), e => overlay.notice('无法创建保存位置：' + errText(e), { hideAfter: 6000 }));
  }

  /**
   * The MV of the song on screen as an MP4, made without playing it (docs/EXPORT.md): the frames drawn at their own times
   * and handed to the encoder program (src/plugin/export.ts); the MediaRecorder way (video.ts) when it can't be had.
   * Progress shows on the waiting view, or on a pill while the MV page is closed: the download goes on behind. NetEase
   * plays on; a change of song waits until it is done.
   */
  async function startDownload(o: ExportOptions): Promise<void> {
    const song = shownSong(), p = player;
    if (!song || !p || download) return;
    if (planKey(config, song) !== plannedWith) plan(song, config);
    const size = videoSize(o.aspect, o.size);
    const [from, to] = partOf(o, song.duration, song.analysis.sections);
    const spec: VideoSpec = { ...size, fps: o.fps, bitrate: bitrateFor(size.width, size.height, o.fps, o.quality), from, to };
    const name = fileName(song) + (o.part === 'all' ? '' : ` ${nameClock(from)}-${nameClock(to)}`) + (o.aspect === 'tall' ? ' 竖屏' : o.aspect === 'square' ? ' 方形' : '');
    const action = { label: '取消', run: stopDownload };
    let compat = false, said = '';
    const job: Download = download = { song, cancelled: false, began: performance.now(), part: 0, render: () => {} };
    job.render = () => {
      const spent = (performance.now() - job.began) / 1000, left = job.part > 0.04 && spent > 3 ? (spent * (1 - job.part)) / job.part : 0;
      const text = (compat ? '正在下载 MV（兼容模式）' : '正在下载 MV') + (left ? `，还需 ${minutes(left)}` : '');
      const key = text + Math.round(job.part * 100) + overlay.visible;
      if (key === said) return;
      said = key;
      if (overlay.visible) { pill.hide(); overlay.status(text, { progress: job.part, action }); }
      else pill.show(text, { progress: job.part, actions: [action], onOpen: () => void open() });
    };
    /** The result, on the MV page or on the pill. */
    const tell = (text: string, hideAfter: number, sub?: string, more?: { label: string; run: () => void }) => {
      if (overlay.visible) overlay.notice(text, { sub, action: more, hideAfter });
      else pill.show(text, { sub, actions: more ? [more] : [], onOpen: () => void open(), hideAfter });
    };
    job.render();
    let framed = false;
    try {
      const audio = await getAudio(client, song.id, () => job.cancelled);
      if (job.cancelled) throw new ExportCancelled();
      const path = await freePath(await saveFolder(), name, 'mp4');
      frame(spec);
      framed = true;
      const progress = (part: number) => { job.part = part; job.render(); };
      try {
        const done = await exportNative({ player: p, audio, path, spec, hardware: wantsHardware(o.encoder), progress, cancelled: () => job.cancelled });
        saveSpeed(spec.width, spec.height, spec.fps, (done.seconds * 1000) / Math.max(1, done.frames));
        tell('MV 已保存', 12000, name, showIt(path));
      } catch (e) {
        if (!(e instanceof EncoderUnavailable) || job.cancelled) throw e;
        // The encoder program isn't to be had here: the recorder's way, the whole song at 1080p (slower, and not as sharp).
        console.warn('[BetterMV] 视频编码程序不可用，改用兼容模式：', errText(e));
        compat = true;
        job.part = 0;
        job.began = performance.now();
        frame(VIDEO);
        job.render();
        const blob = await exportMv({ player: p, audio, parent: overlay.stage, progress, cancelled: () => job.cancelled });
        frame(null);
        framed = false;
        if (!await betterncm.fs.writeFile(path, blob)) throw new Error('无法写入文件');
        tell('MV 已保存（兼容模式：整首 1080p）', 12000, name, showIt(path));
      }
    } catch (e) {
      const off = job.cancelled || e instanceof ExportCancelled;
      tell(off ? '已取消下载' : '下载失败：' + errText(e), off ? 3000 : 8000);
    } finally {
      if (framed) frame(null);
      if (download === job) { download = null; refreshPlan(); }
      // The MV again: of this song, or of the one NetEase went on to meanwhile.
      if (overlay.visible) {
        const now = playingSong(client.store);
        if (now && now.id !== player?.song?.id) void prepareCurrent(); else overlay.status(null);
      }
    }
  }

  /** Calls the download off: it stops at its next frame, and nothing is saved. */
  function stopDownload(): void {
    if (download) download.cancelled = true;
  }

  /** Leaving the MV page: a download goes on behind it, on the pill. */
  function leave(): void { close(); }

  // OBS output (src/plugin/obs.ts): the playing song, once prepared, goes to the local server, and where NetEase is
  // playing follows it; the OBS page draws the same MV from them.
  /** The song the OBS page is given, and its file name on the server (another once the aligner pack timed its words). */
  let obsSong: { song: PreparedSong; file: string } | null = null;
  const obsFile = (song: PreparedSong) => `${song.id}-${sources.get(song) ?? 'auto'}-${aligned.get(song) === 'aligned' ? 'w' : 'e'}`;
  async function obsPublish(song: PreparedSong): Promise<void> {
    if (!obs.on) return;
    const file = obsFile(song);
    obsSong = { song, file };
    pushState();
    // (The song file is made in a task of its own: right after the song's preparation, the two held the page up.)
    await yieldToPage();
    if (await obs.sendSong(song, file)) pushState(true);
  }
  function obsState(): ObsState {
    const s = playingSong(client.store);
    const shown = obsSong && s && obsSong.song.id === s.id && obs.has(obsSong.file) ? obsSong : null;
    return {
      v: OBS_VERSION,
      song: s ? { id: s.id, name: s.name, artists: s.artists, cover: s.cover } : null,
      file: shown?.file ?? null,
      plan: shown ? planFor(shown.song, config) : null,
      // (While NetEase switches songs its clock still has the last one.)
      t: s && clock.songId === s.id ? clock.time() : 0,
      at: Date.now(),
      playing: isPlaying(),
      delay: clock.offset,
    };
  }
  let lastPush = { at: 0, t: 0, playing: false, key: '' };
  /** Sends the state when it changed, when the song time jumped (a seek), and once a second while playing. */
  function pushState(force = false): void {
    if (obs.status.kind !== 'on') return;
    const st = obsState();
    const key = `${st.song?.id}|${st.file}|${st.playing}|${JSON.stringify(st.plan)}|${st.delay}`;
    const expected = lastPush.t + (lastPush.playing ? (st.at - lastPush.at) / 1000 : 0);
    if (!force && key === lastPush.key && Math.abs(st.t - expected) < 0.3 && (!st.playing || st.at - lastPush.at < 1000)) return;
    lastPush = { at: st.at, t: st.t, playing: st.playing, key };
    obs.sendState(st);
  }
  /** The playing song to the OBS page: prepared already (by the MV page or ahead), or prepared now. */
  function obsFollow(): void {
    if (obs.status.kind !== 'on') return;
    const s = playingSong(client.store);
    const p = s && (player?.song?.id === s.id ? player.song : ready.get(s.id));
    if (p) void obsPublish(p);
    else if (s && s.id !== preparing?.id) void prepareCurrent();
    pushState(true);
  }
  /** While an OBS page shows the MV, the MV page rests (unless the settings keep it going) and says so. */
  let resting = false;

  function loop(now: number): void {
    raf = 0;
    if (!overlay.visible || !player) return;
    try {
      updateFrame(now, player);
      meter.frameReady();
    } catch (error) {
      const t = lastPicture;
      const scene = player.shots.find(s => s.start <= t && t < s.end)?.scene;
      const retry = meter.retryFrame(error, t, scene);
      if (meter.fault?.count === 1) console.error('[BetterMV] 画面绘制失败', scene, t, error);
      // Force a redraw even if playback is paused or the cap would skip the next callback.
      lastPicture = NaN;
      last = due = 0;
      snapshot = false;
      if (!retry) {
        rendererError = new SourceError('画面连续绘制失败', '音乐仍可正常播放。请点重试重新生成画面，详情见设置中的性能页。');
        if (!preparing && !download) player.unload();
        failed(rendererError);
        return;
      }
    }
    if (overlay.visible && !raf) raf = requestAnimationFrame(loop);
  }

  function updateFrame(now: number, player: MvPlayer): void {
    // With a frame cap the picture is drawn only once its time has come (a millisecond early is fine: the screen's
    // own beat decides when it shows); the controls follow every frame. The next one is due a period after this one
    // was due, not after now, so the cap holds on average whatever the screen's rate: at 120 on a 144 Hz screen five
    // frames in six are drawn (counting from now, every other one would be, 72 a second). After a stall (more than a
    // period late) the schedule starts again from now.
    // (While a download is made the player draws its frames, behind the waiting view: none here.)
    const rest = obs.shown && !config.obsKeepMv;
    if (rest !== resting && !preparing && !download) {
      resting = rest;
      overlay.status(rest ? '画面正在 OBS 中显示' : null, rest ? { note: true, hint: '需要两边同时显示时，在设置中打开“MV 页同时显示”。' } : {});
    }
    const frameStart = performance.now();
    let drawMs: number | null = null;
    const cap = config.fpsCap, period = cap ? 1000 / cap : 0;
    if (!resting && !download && (!cap || !last || now >= due - 1)) {
      // Only draw the song the MV was made for; while NetEase switches songs the last frame stays. Not while it is
      // still being readied behind the waiting view either: a frame then waited for its plate's shaders, 0.2–1 s.
      if (player.song && preparing?.id !== player.song.id && (clock.songId === player.song.id || !clock.playId)) {
        const t = clock.now();
        // A stopped clock used to submit the same picture at the full refresh rate, even at 300 Hz.
        // Still refresh on a seek, HUD change, resize, replan or snapshot, and occasionally for late assets.
        if (t !== lastPicture || snapshot || player.hud.visible !== lastHud || now - last >= 500) {
          const gov = config.quality === 'auto' && governed && t !== lastPicture ? governor : null;
          if (last && now - last > 250) governor?.reset();
          const dt = last ? Math.min(0.1, (now - last) / 1000) : 1 / 60;
          // Loading and held frames consume no slots, even while last is still zero.
          if (cap) due = (now - due > period ? now : due) + period;
          last = now;
          if (snapshot) player.hud.visible = true;
          lastHud = player.hud.visible;
          lastPicture = t;
          gov?.begin();
          let shot: Shot | null = null;
          try {
            shot = player.frame(t, dt);
          } finally {
            gov?.end(now, !!shot && !player.transitioning);
          }
          drawMs = performance.now() - frameStart;
          if (snapshot) { snapshot = false; saveFrame(player); }
          if (gov) govern(gov, player, shot, now);
          onScreen = shot;
        }
      }
    }
    const playing = isPlaying();
    if (resting || download || document.hidden) meter.reset();
    else meter.tick(frameStart, drawMs, cap, device, ahead && !ahead.job.cancelled
      ? ahead.job.analysing ? 'analysing' : 'reading' : false,
      preparing || !player.song ? '准备中' : playing ? '播放中' : '已暂停');
    overlay.progress(clock.time(), duration(), playing);
    overlay.volume(volume(client.store));
    overlay.playState(liked(client.store), playMode(client.store));
    if (!download) player.hud.visible = !(overlay.awake && overlay.showControls);
  }

  /**
   * 画质 自动, after a frame: its GPU time noted (not under a transition, which draws two plates), and at a cut the step
   * the frames call for. Not at the cuts inside a run, whose camera move carries on across them.
   */
  function govern(gov: Governor, p: MvPlayer, shot: Shot | null, now: number): void {
    if (!shot || shot === onScreen || (shot.run && shot.run.start < shot.start)) return;
    const step = gov.wanted(1000 / Math.min(config.fpsCap || 60, 60), now);
    if (step === gov.step) return;
    gov.go(step, now);
    lastPicture = NaN;
    p.engine.setPixelRatio(gov.pixelRatio);
    p.resize();
  }

  /**
   * Reads a song (audio, lyrics, wiki, cover) and prepares it. Urgent (the song to show): as fast as the page allows;
   * otherwise (the next song, ahead) in short slices in the time the MV's frames leave over.
   */
  async function gather(song: PlayingSong, job: Job): Promise<Gathered> {
    const [audio, lyric, wiki, chorus, cover, packReady] = await Promise.all([
      getAudio(client, song.id, () => job.cancelled, seconds => job.progress?.('read', seconds), () => !job.urgent)
        .then(data => { job.progress?.('details', 0); return data; }),
      fetchLyric(song.id), fetchWiki(song.id), fetchChorus(song.id), loadCover(song.cover),
      Promise.race([checkPack(), new Promise<false>(resolve => setTimeout(() => resolve(false), 8000))]),
    ]);
    if (job.cancelled) throw new Cancelled();
    const source = timingOf(config, song.id);
    let wordsFromPack = false;
    let work: LyricLine[] | undefined;
    job.analysing = true;
    const prepared = await prepareSong(
      { id: song.id, name: song.name, artists: song.artists, audio, lyric, wiki, chorus, cover },
      {
        pause: () => (job.urgent ? yieldToPage() : whenIdle()),
        // Leave space for a frame even on 240–300 Hz displays.
        sliceMs: job.urgent ? undefined : 1.5,
        cancelled: () => job.cancelled,
        onProgress: (stage, p) => job.progress?.(stage, p),
        // Word times found before (aligner pack) go in before the analysis reads the lyrics.
        refineLines: async (lines, duration) => {
          if (source === 'original' || !lines.length || (!packReady && source === 'auto')) return;
          work = audioLines(lines, lyric, duration, source === 'auto');
          const r = await cachedAlignment(song.id, work);
          const found = r && resolvedLines(lines, work, r, source === 'auto');
          if (r && !found && source === 'auto') work = undefined;
          if (found) { lines.splice(0, lines.length, ...found); wordsFromPack = true; }
        },
        // Beats from the aligner pack (Beat This!), waited for: they decide the cuts. Ahead of time on the CPU.
        beats: packReady ? async (audio, duration) =>
          trackSongBeats(song.id, audio, duration, { background: !job.urgent, cancelled: () => job.cancelled, onProgress: p => job.progress?.('beats', p) })
          : undefined,
      },
    );
    sources.set(prepared, source);
    if (work && !wordsFromPack) jobs.set(prepared, work);
    return { song: prepared, audio, wordsFromPack };
  }

  /** Audio kept for the aligner pack: songs prepared whose word times haven't been looked for yet. */
  const toAlign = new WeakMap<PreparedSong, ArrayBuffer>();
  /** Into the last few prepared songs. */
  function keep(g: Gathered): void {
    ready.set(g.song.id, g.song);
    if (g.wordsFromPack) aligned.set(g.song, 'aligned');
    else if (jobs.has(g.song)) toAlign.set(g.song, g.audio);
    while (ready.size > 3) ready.delete(ready.keys().next().value as number);
  }
  /**
   * The first time a song is shown, its word times are found by the aligner pack: the MV starts with the estimate and
   * the found times replace it in place when the pack is done.
   */
  async function alignIfNeeded(target: PreparedSong): Promise<void> {
    const audio = toAlign.get(target), work = jobs.get(target);
    if (!audio || !work) return;
    toAlign.delete(target);
    jobs.delete(target);
    const fallback = () => {
      if (sources.get(target) === 'audio') aligned.set(target, 'fallback');
      else aligned.delete(target);
    };
    if (!await checkPack()) { fallback(); return; }
    aligned.set(target, 'aligning');
    void alignSong(target.id, work, target.duration, audio).then(r => {
      if (sources.get(target) !== timingOf(config, target.id)) return;
      const found = r && resolvedLines(target.lines, work, r, sources.get(target) === 'auto');
      if (found) {
        target.lines = found;
        aligned.set(target, 'aligned');
        revisions.set(target, 1);
        if (obsSong?.song === target) void obsPublish(target);
      } else fallback();
      if (player?.song === target) { describe(target); refreshPlan(); }
    });
  }

  /**
   * With “提前分析下一首” on, the song after this one in the play list is read and prepared ahead while the MV plays,
   * so it shows at once when it comes (taken over at full speed if it comes first).
   */
  function prefetchNext(): void {
    const current = playingSong(client.store);
    if (!config.prefetch || (!overlay.visible && !obs.on) || preparing || !current) return;
    const next = nextSong(client.store);
    if (!next || next.id === current.id || ready.has(next.id) || ahead?.job.id === next.id) return;
    if (ahead) ahead.job.cancelled = true;
    const job: Job = { id: next.id, cancelled: false, urgent: false };
    const entry: Ahead = {
      job,
      done: gather(next, job).then(g => {
        if (!job.urgent && !job.cancelled) keep(g);
        return g;
      }, error => ({ error })).finally(() => { if (ahead === entry) ahead = null; }),
    };
    ahead = entry;
  }

  async function prepareCurrent(fresh = false): Promise<void> {
    // (A download is drawing the player's song: the next one is prepared once it is done.)
    if (download) return;
    const song = playingSong(client.store);
    if (!song) { overlay.song(null); overlay.mvInfo(null); overlay.status('请先在网易云音乐中播放歌曲'); resting = false; pushState(); return; }
    // (With only the OBS output on, the MV page is closed: no renderer is made here.)
    if (overlay.visible) {
      try { livePlayer(); } catch (e) { failed(e); return; }
    }
    // Already showing this song (reopened after closing): just take the loading note away. (Not while it is still
    // being built or warmed: the player has it from the start of the build.)
    const loadedSong = player?.song;
    const reuse = loadedSong?.id === song.id && sources.get(loadedSong) === timingOf(config, song.id) && preparing?.id !== song.id ? loadedSong : null;
    if (reuse && !fresh && planKey(config, reuse) === plannedWith) {
      overlay.status(null);
      resting = false;
      if (obsSong?.song !== reuse) void obsPublish(reuse);
      prefetchNext();
      return;
    }
    // (A job for it dropped meanwhile — the MV page closed and opened again — is still winding down: begun anew.)
    if (preparing?.id === song.id && !preparing.cancelled) return;
    if (preparing) preparing.cancelled = true;
    // The song prepared ahead is this one: it goes on at full speed. Ahead of another song, it is dropped.
    const taken = !reuse && ahead?.job.id === song.id ? ahead : null;
    if (!reuse) {
      if (ahead && !taken) ahead.job.cancelled = true;
      ahead = null;
    }
    const job: Job = taken?.job ?? { id: song.id, cancelled: false, urgent: true };
    job.urgent = true;
    failedSong = undefined;
    preparing = job;
    resting = false;
    pushState();
    if (player?.song && player.song.id !== song.id) overlay.closePanel();
    if (!reuse) {
      overlay.setBackdrop(song.cover || null);
      overlay.setStructure([], '#ffffff');
      overlay.song({ name: song.name, artists: song.artists, cover: song.cover || null });
      overlay.mvInfo(null);
    }
    try {
      let prepared = reuse ?? ready.get(song.id);
      if (prepared && sources.get(prepared) !== timingOf(config, song.id)) prepared = undefined;
      if (!prepared) {
        overlay.status(taken ? '正在准备预加载的歌曲…' : '正在读取歌曲…', { progress: 0.03 });
        // (A dropped job's beat tracking keeps reporting, and a job for the OBS page may outlive a failure to make the
        // MV page's renderer: the message on the page stays.)
        job.progress = (stage, p) => {
          if (rendererError || job.cancelled || preparing !== job) return;
          if (stage === 'read') return overlay.status(`正在获取完整音频… 已等 ${p} 秒`, { progress: 0.05 });
          if (stage === 'details') return overlay.status('正在读取歌曲信息…', { progress: 0.07 });
          overlay.status(
            stage === 'decode' ? '正在解码音频…' : stage === 'beats' ? '正在识别节拍…' : '正在分析节拍与段落…',
            { progress: stage === 'decode' ? 0.08 : stage === 'beats' ? 0.1 + 0.1 * p : 0.2 + 0.68 * p },
          );
        };
        const loaded = taken && await taken.done;
        if (job.cancelled) return;
        if (loaded && 'error' in loaded) throw loaded.error;
        const g = loaded && sources.get(loaded.song) === timingOf(config, song.id) ? loaded : await gather(song, job);
        if (job.cancelled) return;
        keep(g);
        prepared = g.song;
      }
      if (sources.get(prepared) !== timingOf(config, song.id)) {
        preparing = null;
        return prepareCurrent();
      }
      if (!reuse) {
        await alignIfNeeded(prepared);
        if (job.cancelled) return;
        void obsPublish(prepared);
      }
      // Only the OBS output wants it (the MV page is closed): done here.
      if (!player || !overlay.visible) { preparing = null; prefetchNext(); return; }
      if (!reuse) {
        // The progress bar shows the song's structure: its sections, the choruses and drops in the cover's colour.
        overlay.setStructure(prepared.analysis.sections.map((x): BarSection => ({ start: x.start, end: x.end, name: SECTION[x.label], loud: x.label === 'chorus' || x.label === 'drop' })), prepared.palette.css.signal);
        overlay.status('正在准备画面…', { progress: 0.9 });
      }
      const key = await planInSlices(prepared, config, job, fresh);
      if (!key) {
        if (job.cancelled) return;
        // (Another load took the player over meanwhile: this song built at once instead.)
        plan(prepared, config);
      }
      await player.warm(yieldToPage, () => job.cancelled);
      if (job.cancelled) {
        // Closing during shader warmup must not make a half-warmed song look ready on reopen.
        if (preparing === job && player.song === prepared) player.unload();
        return;
      }
      if (key) plannedWith = key;
      overlay.status(null);
      describe(prepared);
      preparing = null;
      refreshPlan();
      prefetchNext();
    } catch (e) {
      // (The song comes off the player: 重试 used to find it “already showing” and uncover a dead canvas — black.)
      if (preparing === job && !job.cancelled && !(e instanceof Cancelled)) {
        failedSong = job.id;
        job.cancelled = true;
        player?.unload();
        if (!rendererError) failed(e);
      }
    } finally {
      if (preparing === job) preparing = null;
    }
  }

  /** A failure on the waiting view, with 重试. A lost WebGL context says so (the retry makes the renderer anew). */
  function failed(e: unknown): void {
    if (player?.engine.renderer.getContext().isContextLost()) overlay.status('画面中断：显卡被重置', { error: true, hint: '频繁出现时请调低画质。' });
    else overlay.status('无法生成 MV：' + ((e as Error)?.message || e), { error: true, hint: e instanceof SourceError ? e.hint : '重试仍失败时，请先在网易云中完整播放一遍这首歌。' });
  }

  /**
   * The MV's player, made anew when its WebGL context is lost (the GPU was reset by the driver or by another
   * program's load: every shader compiled after it fails, “parameter 1 is not of type 'WebGLShader'”, and the
   * canvas stays black until the renderer is replaced).
   */
  function livePlayer(): MvPlayer {
    if (player && player.engine.renderer.getContext().isContextLost()) {
      try { player.dispose(); } catch { /* a lost context */ }
      player = null;
    }
    if (!player) {
      if (rendererError) throw rendererError;
      let p: MvPlayer;
      try {
        p = player = new MvPlayer(overlay.stage, pixelRatio(config.quality));
      } catch (e) {
        console.warn('[BetterMV] 渲染器', e);
        // (Whatever it had added before failing goes with it: 重试 starts from an empty stage.)
        overlay.stage.replaceChildren();
        throw (rendererError = new SourceError('显卡无法创建 WebGL 画面', '请更新显卡驱动，打开网易云“设置 → 常规 → 开启GPU加速”，然后重启网易云。'));
      }
      device = rendererName(p.engine.renderer.getContext()) || '未提供型号';
      governor = new Governor(p.engine.renderer.getContext() as WebGL2RenderingContext, ladder(pixelRatio('high')), ms => meter.gpu(ms));
      p.resize();
      // Lost while playing: the song comes off it, and the waiting view offers to make the picture again.
      p.engine.renderer.domElement.addEventListener('webglcontextlost', () => {
        if (player !== p) return;
        if (preparing) preparing.cancelled = true;
        device = '显卡连接中断';
        meter.reset();
        p.unload();
        failed(null);
      });
    }
    return player;
  }

  /**
   * The fonts, waited for at most FONT_WAIT_MS. Never rejects: the words fall back on the system's fonts rather than
   * the MV not opening. Fonts that arrive after the wait are in the page for the words drawn from then on.
   */
  function fontsForOpening(): Promise<void> {
    const loading = fonts ??= Promise.all([sceneFonts(), config.lyricFont.restore()]).then(() => {}).catch(e => {
      console.warn('[BetterMV] 字体', e);
      fonts = null;
    });
    return new Promise(done => {
      const timer = window.setTimeout(() => { fontsSlow = true; done(); }, fontsSlow ? 0 : FONT_WAIT_MS);
      void loading.then(() => { clearTimeout(timer); done(); });
    });
  }

  /** Opens the MV page, or starts it over for 重试 (what failed may be anything from here on). */
  async function open(fresh = false): Promise<void> {
    overlay.maximized = isMaximized(client.store);
    syncQueue();
    overlay.show();
    overlay.status('正在准备…', { progress: 0 });
    await fontsForOpening();
    // Creating a WebGL context in the final FontFace microtask blocked input for ~0.2s.
    if (!player) await yieldToPage();
    // (Left while the fonts were read.)
    if (!overlay.visible) return;
    rendererError = null;
    try {
      livePlayer().resize();
    } catch (e) {
      failed(e);
      return;
    }
    lastPicture = NaN;
    meter.reset();
    last = due = 0;
    governor?.reset();
    meter.frameReady();
    if (!raf) raf = requestAnimationFrame(loop);
    // (A download in hand: the page shows how far it is.)
    if (download) { download.render(); return; }
    await prepareCurrent(fresh);
  }

  function close(): void {
    overlay.hide();
    download?.render();
    // (The OBS output still wants the song being prepared, and the next one.)
    if (!obs.on) {
      if (preparing) preparing.cancelled = true;
      if (ahead) { ahead.job.cancelled = true; ahead = null; }
    }
    meter.reset();
    cancelAnimationFrame(raf);
    raf = 0;
  }

  // Follow song changes while the MV is open.
  client.store.subscribe(() => {
    // NetEase's play state (2 = playing) changes the moment anything pauses it — its own controls, a media key, the
    // tray — well before the PlayState event: the picture stops with it.
    const playing = client.store.getState()?.playing;
    const state = playing?.playingState;
    if (settingsTrack?.resourceTrackId !== playing?.resourceTrackId || settingsTrack?.onlineResourceId !== playing?.onlineResourceId ||
        settingsTrack?.resourceType !== playing?.resourceType || settingsTrack?.trackFileType !== playing?.trackFileType ||
        settingsTrack?.resourceName !== playing?.resourceName) {
      settingsTrack = playing;
      syncPage();
    }
    if (typeof state === 'number') clock.onState('', '', state === 2 ? 1 : 0);
    overlay.maximized = isMaximized(client.store);
    pushState();
    if (!overlay.visible && !obs.on) return;
    const moved = syncQueue();
    if (overlay.visible && rendererError) return;
    const s = playingSong(client.store);
    // (With the MV page closed, the song the OBS page has is what counts.)
    const has = overlay.visible ? player?.song?.id : obsSong?.song.id;
    if (s && s.id !== has && s.id !== preparing?.id && s.id !== failedSong) void prepareCurrent();
    // (The list or the place in it changed: what comes next may have.)
    else if (moved) prefetchNext();
  });

  // Opening and leaving the MV page, from anywhere in NetEase (the key as set; not while the settings take a new one).
  window.addEventListener('keydown', e => {
    if (isRecordingKeys() || keyCombo(e) !== config.keys.toggle) return;
    e.preventDefault();
    overlay.visible ? leave() : void open();
  });

  // The OBS output with the settings: started, stopped, moved to another port.
  let obsWith = '';
  const obsSync = (c: Config) => {
    const want = c.obs ? `${c.obsPort}` : '';
    if (want === obsWith) return;
    obsWith = want;
    if (want) {
      void c.lyricFont.restore();
      void obs.start(c.obsPort, obsKey());
    } else void obs.stop();
  };
  // (On again after a start, a restart of the server, a new port: it is given the playing song.)
  let obsWas = obs.status.kind;
  obs.watch(st => { if (st.kind === 'on' && obsWas !== 'on') obsFollow(); obsWas = st.kind; });
  obsSync(config);

  // A different timing source needs fresh, unmodified lyrics. Drop only that song's preparation.
  function refreshPlan(): void {
    clearTimeout(replan);
    const active = overlay.visible ? player?.song : obsSong?.song ?? player?.song;
    if (!active || download) return;
    if (sources.get(active) !== timingOf(config, active.id)) {
      ready.delete(active.id);
      if (player?.song === active) player.unload();
      if (obsSong?.song === active) obsSong = null;
      if (preparing?.id === active.id) preparing.cancelled = true;
      if (overlay.visible || obs.on) void prepareCurrent();
      return;
    }
    replan = window.setTimeout(() => {
      const song = player?.song;
      if (download || preparing || !song || !player || planKey(config, song) === plannedWith) return;
      if (overlay.visible) void prepareCurrent();
    }, 350);
  }
  let hadPack = false;
  watchPack(s => {
    if (s.kind === 'ready' && !hadPack) {
      for (const song of ready.values()) if (aligned.get(song) === 'fallback') sources.delete(song);
      refreshPlan();
    }
    hadPack = s.kind === 'ready';
  });
  config.lyricFont.watch(() => {
    if (!config.lyricFont.busy) { pushState(); refreshPlan(); }
  });
  listeners.push(c => {
    obsSync(c);
    pushState();
    clock.offset = c.latencyMs / 1000;
    overlay.showControls = c.controls;
    overlay.setKeys(c.keys);
    if (c.button && !button) button = mvButton(() => open());
    if (!c.button && button) { button.remove(); button = null; }
    // (Out of 自动, the governor starts again from the top the next time it's chosen.)
    if (c.quality !== 'auto' && governor) { governor.step = 0; governor.reset(); }
    const pr = c.quality === 'auto' && governor ? governor.pixelRatio : pixelRatio(c.quality);
    // (Not while a download draws at its own size.)
    if (player && !player.engine.fixedSize && pr !== player.engine.renderer.getPixelRatio()) { lastPicture = NaN; player.engine.setPixelRatio(pr); player.resize(); }
    if (!c.prefetch && ahead) { ahead.job.cancelled = true; ahead = null; }
    prefetchNext();
    refreshPlan();
  });

  (window as any)[KEY] = {
    open, close, clock, obs, client, get player() { return player; },
    // (For tools/bench: the song being readied, and the one being prepared ahead.)
    get preparing() { return preparing; }, get ahead() { return ahead?.job ?? null; },
    get governor() { return governor; }, get governed() { return governed; }, set governed(on: boolean) { governed = on; },
    // (The download being recorded, and a way to start one without the sheet, for testing.)
    get download() { return download; },
    exportMv: (o: Partial<ExportOptions> = {}) => startDownload({ ...loadOptions(), ...o }),
    get pill() { return pill; },
  };
}

plugin.onLoad(() => {
  if ((window as any)[KEY]) return;
  (window as any)[KEY] = {};
  findClient().then(client => {
    if (client) start(client);
    else console.warn('[BetterMV] 未找到网易云的内部模块，插件未启动');
  });
});
