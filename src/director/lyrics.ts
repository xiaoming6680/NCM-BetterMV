// Which lyric lines are on screen at a song time, and how far each word has been sung.
// A line stays until the next one has begun (they cross-fade), so the screen never goes blank between two sung
// lines; only before a real gap does a line leave on its own, a little after it ends.
import type { LyricLine, LyricWord } from '../types.ts';
import { lastIndex } from './music.ts';
import type { VisualRhythm } from './rhythm.ts';
import { lineCues, type LineCue } from './lyricMotion.ts';
import type { Shot } from '../scenes/types.ts';
import { spring, springTap } from './spring.ts';

export interface WordState {
  word: LyricWord;
  index: number;
  /** Seconds since the word started (negative = not yet sung). */
  age: number;
  /** 0 before the word, 0..1 while it is sung, 1 after. */
  progress: number;
}

export interface LineState {
  line: LyricLine;
  index: number;
  /** Seconds since the line started (negative while it is entering early). */
  age: number;
  /** 0..1 fade-out once the line is over (1 = gone). */
  exit: number;
  /** Move aside for the incoming line even while the last word is still being sung. */
  lift: number;
  words: WordState[];
  /** 0..1 how much of the translation to reveal (it has no word times: typed out as the line begins). */
  translationProgress: number;
}

/** Gaps shorter than this between two lines are bridged: the earlier line waits for the next. */
const BRIDGE_GAP = 2.5;

/**
 * The translation has no word times: it is typed out along with the sung line, a little ahead of it — this much
 * earlier (s) and this much faster — so it is whole a little before the line is. (Typed out over the line's first
 * second it ran far ahead of the voice; spread over the whole line it was whole only as the line ended.)
 */
const TRANSLATION_LEAD = 0.15, TRANSLATION_PACE = 1.2;
/** The last word counts as sung over at most this long (s): a held note doesn't hold the translation back. */
const LAST_WORD = 0.5;

/** 0..1 how much of the line has been sung by t: by characters, each word over the time to the next word's start. */
function sungShare(line: LyricLine, t: number): number {
  const w = line.words;
  if (!w.length) return Math.max(0, Math.min(1, (t - line.start) / Math.max(0.4, line.end - line.start)));
  const size = (k: number) => Math.max(1, w[k].text.trim().length);
  let total = 0;
  for (let k = 0; k < w.length; k++) total += size(k);
  let done = 0;
  for (let k = 0; k < w.length; k++) {
    if (t < w[k].start) break;
    const until = k + 1 < w.length ? w[k + 1].start : w[k].start + Math.min(LAST_WORD, Math.max(0.05, w[k].end - w[k].start));
    done += size(k) * Math.min(1, (t - w[k].start) / Math.max(1e-3, until - w[k].start));
  }
  return done / total;
}

export class LyricTrack {
  sceneStart = -Infinity;
  rhythm?: VisualRhythm;
  private cues: LineCue[] = [];

  arrange(shots: Shot[], seed: number) {
    this.cues = lineCues(this.lines, shots, seed, i => this.leaveAt(i));
  }
  private starts: Float64Array;
  constructor(readonly lines: LyricLine[], readonly lead = 0.5, readonly tail = 0.8, readonly exitTime = 0.3) {
    this.starts = Float64Array.from(lines, l => l.start);
  }

  /**
   * How early line i comes in (s): `lead`, or half the time since the line before began when that is shorter. Lines
   * a fraction of a second apart (《Credits EX》, issue #5) came in half a second early and left before they began:
   * the two lines on screen were always ones still to come, the line being sung never shown.
   */
  leadOf(i: number): number {
    const prev = this.lines[i - 1];
    return prev ? Math.min(this.lead, Math.max(0, (this.lines[i].start - prev.start) * 0.5)) : this.lead;
  }

  /**
   * How long line i takes to leave (s): `exitTime`, or less when the next line comes sooner — a quarter of the time
   * from this line's start, and for a line typed out (src/lyrics/typed.ts) half the time from its last word's: it shows
   * that word a moment before the next line begins, and had left before the word came in. (Sung lines keep the longer
   * exit: their last word is often sung right up to the next line, and a third of all lines would have left faster.)
   */
  exitOf(i: number): number {
    const line = this.lines[i], next = this.lines[i + 1];
    if (!next) return this.exitTime;
    const last = line.typed && line.words.length ? Math.max(line.start, line.words[line.words.length - 1].start) : line.start;
    return Math.min(this.exitTime, Math.max(0.01, Math.min((next.start - line.start) * 0.25, (next.start - last) * 0.5)));
  }

  /** When line i starts to leave. */
  leaveAt(i: number): number {
    const line = this.lines[i], next = this.lines[i + 1], exit = this.exitOf(i);
    // Permit late last words to finish. visible() starts moving the previous line aside before its fade.
    if (next && next.start - line.end < BRIDGE_GAP) {
      const usual = Math.max(line.end, next.start) - exit - 0.02 * (exit / this.exitTime);
      const last = line.words[line.words.length - 1];
      if (!last || line.typed || line.backing || last.start >= next.start) return usual;
      // A short last word must have time to light up. Bound overlap even on a badly stamped duet.
      const hold = Math.max(last.start + 0.16, Math.min(last.end, last.start + 0.35));
      return Math.min(next.start + 0.08, Math.max(usual, hold));
    }
    return line.end + this.tail;
  }

  /** Lines on screen at t, oldest first: at most the leaving line and the entering one. */
  visible(t: number): LineState[] {
    const out: LineState[] = [];
    for (let i = lastIndex(this.starts, t + this.lead); i >= 0 && out.length < 2; i--) {
      if (t < this.lines[i].start - this.leadOf(i)) continue;
      const leave = this.leaveAt(i), exit = this.exitOf(i);
      if (t >= leave + exit) break;
      const next = this.lines[i + 1];
      if (this.lines[i].end <= this.sceneStart && this.lines[i].start < this.sceneStart) break;
      const state = this.state(i, t, Math.max(0, Math.min(1, (t - leave) / exit)));
      if (next && leave + exit > next.start) {
        state.lift = Math.max(state.exit, Math.min(1, Math.max(0, 1 - (next.start - t) / exit)));
      }
      out.unshift(state);
    }
    return out;
  }

  /**
   * A line follows a slow arc while it is held. Offsets are fractions of the
   * layout height. All carriers sample the same path, including the translation.
   * Use the tempo at the line's onset so a cut or tempo change cannot reset it.
   */
  motion(st: LineState, quiet = false) {
    const { line, index, age } = st;
    const beat = Math.min(.8, Math.max(.33, this.rhythm?.beatDuration(line.start) ?? .5));
    const span = Math.min(this.lines[index+1]?.start ?? Infinity, this.leaveAt(index)) - line.start;
    const room = Math.min(1, Math.max(0, (span - .12) / .85));
    const cue = this.cues[index];
    const side = cue?.sign ?? (index % 2 ? -1 : 1);
    const enter = 1 - spring(age + .055, (.24 + .38*beat) * (quiet ? 1.35 : 1), quiet ? .06 : .26);
    const lift = spring(st.lift, .79);
    const depart = spring(st.exit, .94);
    const phase = age * (2*Math.PI / (beat * (quiet ? 9 : 8))) + (cue?.phase ?? index * 2.4);
    // Long vowels give the line a slight extra lift, never a jump at a word boundary.
    let accent = 0;
    for (const w of st.words) {
      if (w.age <= 0 || w.age > 1.8) continue;
      const weight = Math.max(0, Math.min(1, (w.word.end - w.word.start - .24) / .46));
      if (weight) accent += weight * springTap(w.age, .75, .12);
    }
    const amount = room * (quiet ? .76 : 1);
    return {
      x: amount * (side*(.024*enter - .017*depart) + .013*Math.cos(phase)),
      y: amount * (-.039*enter + .009*depart + .011*Math.sin(phase) + .006*Math.tanh(accent)),
      cue, lift,
    };
  }

  /** Single-line effects follow the voice. The next line may already be animating in. */
  current(t: number): LineState | null {
    const v = this.visible(t);
    for (let i = v.length - 1; i >= 0; i--) {
      if ((v[i].line.words[0]?.start ?? v[i].line.start) <= t) return v[i];
    }
    return null;
  }

  state(i: number, t: number, exit = 0): LineState {
    const line = this.lines[i];
    const words = line.words.map((word, index) => ({
      word, index, age: t - word.start,
      progress: t < word.start ? 0 : t >= word.end ? 1 : (t - word.start) / Math.max(1e-3, word.end - word.start),
    }));
    return {
      line, index: i, age: t - line.start, exit, lift: exit, words,
      translationProgress: Math.max(0, Math.min(1, TRANSLATION_PACE * sungShare(line, t + TRANSLATION_LEAD))),
    };
  }

  /** Lines whose text appears more than once: the hooks. */
  hooks(): Set<string> {
    const count = new Map<string, number>();
    for (const l of this.lines) count.set(norm(l.text), (count.get(norm(l.text)) || 0) + 1);
    return new Set(Array.from(count).filter(([, n]) => n > 1).map(([k]) => k));
  }
}

export const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
