import type { LyricLine } from '../types.ts';
import { parseNeteaseLyric, type NeteaseLyric } from './parse.ts';
import { applyAlignment, type AlignResult } from './aligned.ts';

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Use matching line stamps as anchors, keeping the original words, translations and backup timing.
 * A missing or different LRC must not replace the text of the YRC. */
export function audioLines(lines: LyricLine[], doc: NeteaseLyric | null, duration: number): LyricLine[] {
  const refs = doc?.lrc && lines.some(l => l.timedWords)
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
    return { ...l, start, timedWords: false, words: l.words.map(w => ({ ...w })) };
  });
}

/** Only replace lines that the model actually placed. Never mutate the lyrics used by an ongoing export. */
export function resolvedLines(original: LyricLine[], job: LyricLine[], result: AlignResult): LyricLine[] | null {
  // A trusted line ends exactly with its last word. Track acceptance explicitly for identical timestamps.
  const accepted = new Set<number>();
  if (!applyAlignment(job, result, accepted)) return null;
  const resolved = job.map((l, i) => accepted.has(i) ? l : original[i]);
  // Keep the binary search of line starts valid at the boundary between model and original timing.
  for (const i of accepted) {
    const l = resolved[i];
    l.start = Math.max(resolved[i - 1]?.start ?? 0, Math.min(l.start, original[i + 1]?.start ?? Infinity));
  }
  return resolved;
}
