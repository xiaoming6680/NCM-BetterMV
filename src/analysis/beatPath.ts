// Re-decode cached Beat This! activations. Like context-aware semi-Markov tracking
// (He et al., arXiv:2610.09318), enforce timing only when the local pulse is clear.
// Here nearby peak pairs vote for the period, and the acoustic tracker supplies
// an independent, continuous fallback for breaks and ambiguous subdivisions.
import type { BeatThisInput, DrumInput } from './beatthis.ts';
import { GUIDE_LEAD, steadyGrid } from './beatthis.ts';
import { cleanBeats } from './beats.ts';
import { clamp, lowerBound, median } from './util.ts';

interface Peak {
  t: number;
  p: number;
  period: number;
  support: number;
  score: number;
  prev: number;
}

function candidates(bt: BeatThisInput): Peak[] {
  const p = bt.beatProb, out: Peak[] = [];
  for (let i = 0; i < p.length; i++) {
    if (!(p[i] >= .025 && p[i] <= 1)) continue;
    let end = i;
    while (end + 1 < p.length && p[end + 1] === p[i]) end++;
    let peak = true, sum = 0, pos = 0;
    for (let j = Math.max(0, i - 3); j <= Math.min(p.length - 1, end + 3); j++) {
      if (p[j] > p[i]) peak = false;
      if (j >= i - 1 && j <= end + 1) { pos += j * p[j]; sum += p[j]; }
    }
    // Centroid of the top of the peak, including a possible two-frame plateau.
    const t = pos / (sum * bt.fps);
    if (peak && Number.isFinite(t)) out.push({ t, p: p[i], period: .5, support: 0, score: 0, prev: -1 });
    i = end;
  }
  return out;
}

/** Prefer adjacent peaks, but also count the interval across a weak extra peak. */
function localPeriod(peaks: Peak[], i: number) {
  const intervals: number[] = [], weights: number[] = [];
  let total = 0;
  for (let j = Math.max(1, i - 10); j <= Math.min(peaks.length - 1, i + 10); j++) {
    if (Math.abs(peaks[j].t - peaks[i].t) > 4) continue;
    for (let k = j - 1; k >= Math.max(0, j - 3); k--) {
      const d = peaks[j].t - peaks[k].t;
      if (d > 1.5) break;
      if (d < .2) continue;
      const w = peaks[j].p * peaks[k].p * .5 ** (j - k - 1);
      intervals.push(d);
      weights.push(w);
      total += w;
    }
  }
  let best = 0;
  for (const d of intervals) {
    let vote = 0;
    for (let j = 0; j < intervals.length; j++) {
      vote += weights[j] * Math.max(0, 1 - Math.abs(d / intervals[j] - 1) / .16);
    }
    if (vote > best) { best = vote; peaks[i].period = d; }
  }
  peaks[i].support = best / Math.max(3, total);
}

/** Best path through strong and weak peaks. A long break can restart the path
 * without forcing a run of silent beats or discarding the preceding section. */
export function decodePeaks(bt: BeatThisInput): number[] {
  const peaks = candidates(bt);
  let top = -1, score = 0;
  const restart = 7;
  for (let i = 0; i < peaks.length; i++) {
    localPeriod(peaks, i);
    const a = peaks[i];
    let best = Math.max(0, score - restart);
    a.prev = best > 0 ? top : -1;
    for (let j = i - 1; j >= 0; j--) {
      const b = peaks[j], d = a.t - b.t;
      if (d < .19) continue;
      if (d > 2) break;
      const error = Math.log(d / Math.sqrt(a.period * b.period));
      const value = b.score - 50 * a.support * b.support * error * error;
      if (value > best) { best = value; a.prev = j; }
    }
    a.score = best + Math.log((a.p + .025) / (1.025 - a.p));
    if (a.score > score) { score = a.score; top = i; }
  }
  const path: number[] = [];
  for (let i = top; i >= 0; i = peaks[i].prev) path.push(peaks[i].t);
  return path.reverse();
}

function jumps(b: number[]): number {
  let count = 0;
  for (let i = 2; i < b.length; i++) {
    const ratio = (b[i] - b[i - 1]) / (b[i - 1] - b[i - 2]);
    if (ratio > 1.6 || ratio < 1 / 1.6) count++;
  }
  return count;
}

/** Keep real tempo switches even when they happen more than once. Both sides
 * must be phrases backed by actual peaks, not a few interpolated fill beats. */
function sustainedSwitches(beats: number[], peaks: number[]): boolean {
  let start = 0;
  for (let i = 2; i <= beats.length; i++) {
    if (i < beats.length) {
      const d = beats[i] - beats[i - 1], prev = beats[i - 1] - beats[i - 2];
      if (d > 2 || prev > 2) return false;
      if (d <= 1.6 * prev && prev <= 1.6 * d) continue;
    }
    const end = i - 1;
    const minSeconds = start > 0 && i < beats.length ? 8 : 4;
    if (end - start < 8 || beats[end] - beats[start] < minSeconds) return false;
    let found = 0;
    for (let j = start; j < end; j++) {
      const k = lowerBound(peaks, beats[j] - .055);
      if (k < peaks.length && peaks[k] <= beats[j] + .055) found++;
    }
    if (found < (end - start) * .75) return false;
    if (i === beats.length) return start > 0;
    start = end;
  }
  return false;
}

/** Estimate a single recording offset only from repeated, coherent attacks.
 * Use the center of the drum model's 10 ms frame. */
function drumOffset(b: number[], drums: DrumInput | null): number {
  if (!drums) return 0;
  const offsets: number[] = [];
  for (const kind of [drums.kick, drums.snare]) {
    for (const [t, v] of kind) {
      if (v < .5) continue;
      const attack = t + .005;
      const i = lowerBound(b, attack - .035);
      if (i < b.length && b[i] <= attack + .035) offsets.push(attack - b[i]);
    }
  }
  if (offsets.length < Math.max(8, .1 * b.length)) return 0;
  const center = median(offsets);
  return median(offsets.map(d => Math.abs(d - center))) <= .009 ? clamp(center, -.02, .02) : 0;
}

/** The slower grid is retained for section lengths and octave calibration.
 * The musical clock can follow every pulse, including fast ones. */
export function musicalBeats(bt: BeatThisInput, grid: number[], tidy: number[], duration: number, double: boolean,
  hintDouble: boolean, drums: DrumInput | null): number[] {
  const raw = decodePeaks(bt);
  const valid = raw.length >= 8 && raw.length >= .8 * bt.beats.length && raw.length <= 1.8 * bt.beats.length;
  const path = valid ? steadyGrid(raw) : bt.beats;
  const expand = double && (hintDouble || bt.beats.length > 1.45 * grid.length);
  const guide: number[] = [];
  for (let i = 0; i < grid.length; i++) {
    guide.push(grid[i]);
    if (expand && i + 1 < grid.length) guide.push((grid[i] + grid[i + 1]) / 2);
  }
  // A short double-time fill should not switch the entire song to a new level.
  // Keep the peaks at either end when the guide dropped the first or last one.
  let beats = path;
  const changes = jumps(path);
  // If the reference pace is known to be half-time, the missing beats in a
  // quiet verse are already handled by tempo calibration, not a tempo change.
  let mixed = !double && valid && changes > 1 && sustainedSwitches(path, bt.beats);
  if (!double && !mixed && changes > 1 && tidy.length > grid.length) {
    const unfolded = steadyGrid(tidy).map(t => t + GUIDE_LEAD);
    if (sustainedSwitches(unfolded, bt.beats)) { beats = unfolded; mixed = true; }
  }
  if (!mixed && (!valid || changes > jumps(guide) + 1 || (expand && path.length < .85 * guide.length)
    || path.some((t, i) => i && t - path[i - 1] > 2))) {
    beats = guide;
    const first = guide[0], last = guide[guide.length - 1];
    const head = first - (guide[1] - first), tail = last + last - guide[guide.length - 2];
    const before = lowerBound(path, head - .04), after = lowerBound(path, tail - .04);
    if (before < path.length && path[before] <= head + .04) beats.unshift(head);
    if (after < path.length && path[after] <= tail + .04) beats.push(tail);
  }
  const offset = drumOffset(beats, drums);
  return cleanBeats(beats.map(t => t + offset), duration);
}
