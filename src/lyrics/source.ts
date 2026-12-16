import type { LyricLine } from '../types.ts';
import { lrcEntries, parseNeteaseLyric, type NeteaseLyric } from './parse.ts';
import { applyAlignment, type AlignResult } from './aligned.ts';

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Use matching line stamps as anchors, keeping the original words, translations and backup timing.
 * A missing or different LRC must not replace the text of the YRC. */
export function audioLines(lines: LyricLine[], doc: NeteaseLyric | null, duration: number, verifyNative = false): LyricLine[] {
  const readings = lines.some(l => /[ぁ-ヺ]/.test(l.text))
    ? [...lrcEntries(doc?.yromalrc?.lyric), ...lrcEntries(doc?.romalrc?.lyric)] : [];
  const refs = !verifyNative && doc?.lrc && lines.some(l => l.timedWords)
    ? parseNeteaseLyric({ lrc: doc.lrc }, duration).map(l => ({ start: l.start, key: key(l.text) })) : [];
  let from = 0, prev = -Infinity;
  return lines.map((l, i) => {
    let start = l.start;
    if (refs.length) {
      const text = key(l.text);
      let best = -1, diff = 8;
      for (let j = from; j < refs.length && refs[j].start < l.start + 8; j++) {
        const r = refs[j], d = Math.abs(r.start - l.start);
        if (r.key === text && d < diff && r.start > prev && r.start < (lines[i + 1]?.start ?? duration)) { best = j; diff = d; }
      }
      if (best >= 0) { start = refs[best].start; from = best + 1; }
    }
    prev = start;
    const copy = { ...l, start, timedWords: false, words: l.words.map(w => ({ ...w })) };
    if (readings.length && /[ぁ-ヺ㐀-鿿]/.test(l.text)) {
      let nearest = .36;
      for (const [t, reading] of readings) {
        if (Math.abs(start-t) >= nearest || !/[a-z]/i.test(reading)) continue;
        copy.reading = reading;
        nearest = Math.abs(start-t);
      }
    }
    return copy;
  });
}

/** Only replace lines that the model actually placed. Never mutate the lyrics used by an ongoing export. */
export function resolvedLines(original: LyricLine[], job: LyricLine[], result: AlignResult, verifyNative = false): LyricLine[] | null {
  // A trusted line ends exactly with its last word. Track acceptance explicitly for identical timestamps.
  const accepted = new Set<number>();
  if (result.lines.length !== job.length || original.length !== job.length) return null;
  if (!applyAlignment(job, result, accepted)) return null;
  // Native word timing wins in auto mode unless a whole phrase was independently relocated.
  if (verifyNative) for (const i of accepted) {
    if (original[i].timedWords && result.lines[i].anchor == null) accepted.delete(i);
  }
  // Check against the new neighbouring starts, not stale cues from inside a shifted verse.
  // Reject crossings at an unaligned boundary instead of detaching a line from its first word.
  const resolved = job.map((l, i) => accepted.has(i) ? l : original[i]);
  for (let i = 1; i < resolved.length; i++) {
    if (resolved[i].start >= resolved[i-1].start) continue;
    if (!accepted.has(i-1) && !accepted.has(i)) return null;
    for (const j of [i-1, i]) if (accepted.delete(j)) resolved[j] = original[j];
    i = Math.max(0, i-2);
  }
  return accepted.size ? resolved : null;
}
