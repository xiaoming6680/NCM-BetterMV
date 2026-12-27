// Everything a song needs before its MV can play: decoded audio → analysis (time-sliced), lyrics, style, palette,
// cover texture and pixels. Shared by the plugin and the dev harness.
import * as THREE from 'three';
import { mixChannels, packStereo, type SampleBudget } from './samples.ts';
import { parseNeteaseLyric, type NeteaseLyric } from '../lyrics/parse.ts';
import { analyzeSteps } from '../analysis/index.ts';
import { chooseStyle, STYLES, type StyleChoice, type Style, type StyleId } from '../style/style.ts';
import { paletteFromImage, type Palette } from '../render/palette.ts';
import type { SongWiki } from '../meta/wiki.ts';
import type { Analysis, LyricLine } from '../types.ts';
import type { BeatThisInput } from '../analysis/beatthis.ts';
import { usableBeatThis } from '../analysis/beatthis.ts';
import { xyMusic } from '../analysis/xy.ts';
import type { Stereo } from '../scenes/types.ts';

export interface SongInput {
  id: number;
  name?: string;
  artists?: string[];
  /** Encoded audio (FLAC / MP3 …) of the whole song. */
  audio: ArrayBuffer;
  lyric: NeteaseLyric | null;
  wiki?: SongWiki;
  /** NetEase's chorus mark, seconds (src/plugin/source.ts fetchChorus): the analysis' chorus hint. */
  chorus?: [number, number];
  cover: HTMLImageElement;
}

export interface PreparedSong {
  id: number;
  name?: string;
  artists?: string[];
  duration: number;
  lines: LyricLine[];
  analysis: Analysis;
  wiki?: SongWiki;
  choice: StyleChoice;
  palette: Palette;
  cover: THREE.Texture;
  coverPixels: Uint8ClampedArray;
  coverSize: number;
  /** The audio for the oscilloscope plate: both channels, 16-bit, scaled together to their peak. */
  stereo: Stereo;
  /** Oscilloscope music (src/analysis/xy.ts): the whole MV is the scope in XY mode. */
  xyMusic: boolean;
  /** Usable Beat This! pulse predictions supplied by the optional runtime. */
  beatThis: boolean;
  /** Milliseconds spent decoding + analysing. */
  ms: number;
}

export type Stage = 'decode' | 'beats' | 'analyse';

export interface PrepareOptions {
  /** Gives the page a breath between slices of the work (yieldToPage; whenIdle for a song prepared in the background). */
  pause: () => Promise<void>;
  /** Milliseconds of analysis between pauses (default 8; less in the background, beside a playing MV). */
  sliceMs?: number;
  onProgress?: (stage: Stage, progress: number) => void;
  /** Stops early when the song changed meanwhile. */
  cancelled?: () => boolean;
  /** Use an analysis made elsewhere (dev: the hand-made Clarity analysis). */
  analysis?: (lines: LyricLine[]) => Promise<Analysis>;
  /** Corrects the parsed lyrics in place before the analysis reads them (plugin: word times from the aligner pack). */
  refineLines?: (lines: LyricLine[], duration: number) => Promise<void>;
  /**
   * Beats and optional drum events for the song (plugin: the aligner pack); null keeps the plugin's own beat tracking.
   * `audio` decodes the song to mono 44.1 kHz (the drum model wants the cymbals' and snares' top end), only when called:
   * a song done before comes from the pack's cache without it.
   */
  beats?: (audio: () => Promise<{ mono: Float32Array; rate: number }>, duration: number) => Promise<BeatThisInput | null>;
  /** Optional comparison with the two legacy grids (AnalyzeOptions.beatLevel). */
  beatLevel?: 'half' | 'full';
}

export class Cancelled extends Error {}

const channel = typeof MessageChannel === 'undefined' ? null : new MessageChannel();
const waiting: Array<() => void> = [];
if (channel) channel.port1.onmessage = () => waiting.shift()?.();
/**
 * A pause for PrepareOptions.pause that lets the page handle its input and draw (between tasks) without waiting for
 * the next frame: waiting for one after each 8 ms slice of the analysis left the thread idle half the time, and
 * stopped it while NetEase was minimised. (Not setTimeout: nested, it waits at least 4 ms.)
 */
export const yieldToPage = (): Promise<void> => new Promise(resolve => {
  if (!channel) { setTimeout(resolve, 0); return; }
  waiting.push(resolve);
  channel.port2.postMessage(0);
});

/**
 * A pause for work in the background while an MV plays (the next song prepared ahead): resumes when the page is idle
 * after a frame, so the slices fit in the time the frames leave over (at the latest after half a second).
 */
export const whenIdle = (): Promise<void> => new Promise(resolve => {
  if (typeof requestIdleCallback !== 'function') { setTimeout(resolve, 16); return; }
  const start = performance.now();
  const idle = (slot: IdleDeadline) => {
    // On high-refresh displays an idle callback can arrive with only a fraction of a ms left.
    // Wait for room for the next slice, but still make progress on a fully occupied display.
    const elapsed = performance.now() - start;
    if (slot.didTimeout || slot.timeRemaining() >= 1.5 || elapsed >= 16) resolve();
    else requestIdleCallback(idle, { timeout: Math.ceil(16 - elapsed) });
  };
  requestIdleCallback(idle, { timeout: 500 });
});

export const WAVE_RATE = 22050;
/** Oscilloscope music keeps its channels at this rate (its pictures are drawn up to several kHz); other songs at WAVE_RATE. */
const XY_RATE = 44100;

/** The song at `rate`: the mix of its channels, its first two (a mono file gives the same signal twice), its length. */
async function decode(buffer: ArrayBuffer, rate: number, budget: SampleBudget): Promise<{ mono: Float32Array; left: Float32Array; right: Float32Array; duration: number }> {
  const audio = await new OfflineAudioContext(1, 1, rate).decodeAudioData(buffer);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, i) => audio.getChannelData(i));
  const mono = await mixChannels(channels, budget);
  const left = channels[0];
  return { mono, left, right: channels[1] ?? left, duration: audio.duration };
}

/** Both channels at `rate` (a mono file gives the same signal twice). */
async function decodeStereo(buffer: ArrayBuffer, rate: number): Promise<{ left: Float32Array; right: Float32Array }> {
  const audio = await new OfflineAudioContext(2, 1, rate).decodeAudioData(buffer);
  const left = audio.getChannelData(0);
  return { left, right: audio.numberOfChannels > 1 ? audio.getChannelData(1) : left };
}

export async function prepareSong(input: SongInput, opts: PrepareOptions): Promise<PreparedSong> {
  const t0 = performance.now();
  const check = () => { if (opts.cancelled?.()) throw new Cancelled(); };
  const budget = { sliceMs: opts.sliceMs, pause: async () => { await opts.pause(); check(); } };
  opts.onProgress?.('decode', 0);
  const { mono: samples, left, right, duration } = await decode(input.audio.slice(0), WAVE_RATE, budget);
  check();
  await opts.pause();
  check();
  const lines = input.lyric ? parseNeteaseLyric(input.lyric, duration) : [];
  if (opts.refineLines && lines.length) await opts.refineLines(lines, duration);
  let analysis: Analysis, beatThis: BeatThisInput | null = null;
  if (opts.analysis) analysis = await opts.analysis(lines);
  else {
    if (opts.beats) {
      opts.onProgress?.('beats', 0);
      beatThis = await opts.beats(async () => {
        const full = await decode(input.audio.slice(0), 44100, budget);
        check();
        return { mono: full.mono, rate: 44100 };
      }, duration);
      check();
    }
    const steps = analyzeSteps(samples, WAVE_RATE, { lyrics: lines, bpmHint: input.wiki?.bpm, genres: input.wiki?.genres, chorusHint: input.chorus, sliceMs: opts.sliceMs, beatThis: beatThis ?? undefined, beatLevel: opts.beatLevel });
    for (;;) {
      const r = steps.next();
      if (r.done) { analysis = r.value; break; }
      opts.onProgress?.('analyse', r.value);
      await opts.pause();
      check();
    }
  }
  const choice = chooseStyle(analysis, input.wiki, lines.length > 0);

  const palette = paletteFromImage(input.cover);
  // (Between the steps of the end too: together they held the page up for 0.1 s in NetEase's Chromium.)
  await opts.pause();
  check();
  const coverSize = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = coverSize;
  const c2 = cv.getContext('2d', { willReadFrequently: true })!;
  c2.drawImage(input.cover, 0, 0, coverSize, coverSize);
  const coverPixels = c2.getImageData(0, 0, coverSize, coverSize).data;
  await opts.pause();
  check();
  // The channels kept for the oscilloscope come from the same decode. Only a song whose channels differ about as much
  // as an oscilloscope piece's (xyMusic's first test; rare) is decoded again at XY_RATE for the full test and its pictures.
  let xy = false, stereo: Stereo;
  if (xyMusic(left, right, WAVE_RATE).side > 0.3) {
    const both = await decodeStereo(input.audio.slice(0), XY_RATE);
    check();
    xy = xyMusic(both.left, both.right, XY_RATE).xy;
    stereo = await packStereo(both.left, both.right, XY_RATE, xy ? 1 : 2, budget);
  } else {
    await opts.pause();
    check();
    stereo = await packStereo(left, right, WAVE_RATE, 1, budget);
  }
  return {
    id: input.id, name: input.name, artists: input.artists, duration, lines, analysis, wiki: input.wiki, choice,
    palette, cover: coverTexture(input.cover), coverPixels, coverSize, stereo, xyMusic: xy, beatThis: !!beatThis && usableBeatThis(beatThis), ms: Math.round(performance.now() - t0),
  };
}

/** The cover as the plates take it (also the OBS page's, from the song file: src/obs/snapshot.ts). */
export function coverTexture(img: HTMLImageElement): THREE.Texture {
  const cover = new THREE.Texture(img);
  cover.colorSpace = THREE.SRGBColorSpace;
  cover.anisotropy = 8;
  cover.needsUpdate = true;
  return cover;
}

/** The style to play a song in: the user's choice, else (or for a setting this version doesn't know) the automatic one. */
export const styleFor = (song: PreparedSong, override?: StyleId | 'auto'): Style =>
  (override && override !== 'auto' ? STYLES[override] : undefined) ?? { ...song.choice.style, automatic: true };
