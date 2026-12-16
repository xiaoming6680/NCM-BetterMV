import type { LyricLine, Section } from '../types.ts';
import type { SceneId, Shot } from '../scenes/types.ts';
import { LYRIC_PLATES, type StyleId } from '../style/style.ts';
import type { Music } from './music.ts';

export interface DirectionInput {
  genres: readonly string[];
  /** Original timing. Moving subtitles must never reshuffle the edit. */
  lines: readonly Pick<LyricLine, 'words'>[];
}

const pinned = new Set<SceneId>(['cards', 'canvas', 'crystal', 'scope', ...LYRIC_PLATES]);
const big = (s: Section) => s.label === 'chorus' || s.label === 'drop';

function priority(s: Section, m: Music, style: StyleId, tags: string, words: number): SceneId[] {
  const duration = s.end - s.start;
  if (duration < 4 || s.energy < .1 || s.label === 'outro') return [];
  const count = (k: 'kick' | 'snare' | 'accent') => m.hitsBetween(k, s.start, s.end).filter(x => x[1] > .24).length;
  const rate = (count('kick') + count('snare')) / duration;
  const lift = big(s) && s.energy >= .65;
  if (style === 'ink') return lift ? ['clouds', 'ink', 'papercut'] : ['ridges', 'ink'];
  if (/国风|中国风|民乐|古风|戏曲|民族/.test(tags)) return lift && rate >= 1 ?
    ['kaleido', 'orb', 'ripple'] : ['papercut', 'ridges', 'kaleido'];
  if (style === 'word') return words / duration >= 2 ? ['halftone', 'dots', 'vinyl'] : ['city', 'vinyl'];
  if (/摇滚|金属|朋克|Rock|Metal|Punk/i.test(tags) && rate >= .9)
    return lift ? ['pillars', 'shatter', 'city'] : ['city', 'vinyl'];
  if (/爵士|蓝调|Jazz|Funk|Blues|R&B|放克/i.test(tags)) return ['vinyl', 'halftone', 'rings'];
  if (/民谣|乡村|Country|Folk/i.test(tags)) return lift ? ['lanterns', 'clouds'] : ['diorama', 'ridges', 'rain'];
  if (!s.vocal && rate < .48 && count('accent') >= 2) return ['aurora', 'ridges', 'clouds', 'ripple'];
  if (style === 'ballad' && s.vocal && words > 0)
    return lift ? (words / duration > 1 ? ['lanterns', 'clouds'] : ['clouds', 'aurora']) : ['rain', 'diorama', 'vinyl'];
  if (style === 'pulse' && rate >= 1.4 && s.energy > .78 && lift && /电子|舞曲|电音|浩室|Trance|Techno|Dubstep|Phonk|Trap/i.test(tags))
    return ['core', 'rail', 'channel', 'drive'];
  return [];
}

/** Score once at load, never on a frame. A hint is only useful when the chosen style has that plate. */
export function sceneHints(m: Music, style: StyleId, input: DirectionInput): Map<Section, SceneId[]> {
  const counts = new Map<Section, number>();
  for (const line of input.lines) for (const word of line.words) {
    const s = m.section(word.start);
    if (s && word.start >= s.start && word.start < s.end) counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  const tags = input.genres.join(' ');
  return new Map(m.a.sections.map(s => [s, priority(s, m, style, tags, counts.get(s) ?? 0)]));
}

/** Trade two individual setups inside a section. Leave all cut times and special sequences alone. */
export function placeMotifs(shots: Shot[], hints: ReadonlyMap<Section, readonly SceneId[]>): void {
  const anchors = new Map<number, SceneId>();
  const available = new Map<Section, number[]>();
  for (let i = 1; i < shots.length - 1; i++) {
    const sh = shots[i];
    if (sh.run || sh.rapid || sh.look || pinned.has(sh.scene) || sh.end - sh.start < 1.45) continue;
    if (!available.has(sh.section)) available.set(sh.section, []);
    available.get(sh.section)!.push(i);
  }
  const fits = (i: number, j: number) => [i - 1, i + 1].every(n => n === j || shots[n].scene !== shots[j].scene);
  for (const [s, indices] of available) {
    const first = indices[0], a = shots[first], wanted = hints.get(s);
    if (a.start - s.start > 1 || !wanted?.length) continue;
    const anchor = big(s) && anchors.get(s.group);
    for (const scene of anchor && wanted.includes(anchor) ? [anchor, ...wanted] : wanted) {
      const j = indices.find(k => shots[k].scene === scene && (first === k || (fits(first, k) && fits(k, first))));
      if (j === undefined) continue;
      if (j !== first) {
        const b = shots[j];
        shots[first] = { ...a, scene: b.scene, variant: b.variant, seed: b.seed };
        shots[j] = { ...b, scene: a.scene, variant: a.variant, seed: a.seed };
      }
      if (s.group >= 0 && big(s)) anchors.set(s.group, scene);
      break;
    }
  }
}
