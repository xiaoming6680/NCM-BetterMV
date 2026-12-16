import type { Section } from '../types.ts';
import type { SceneId, Shot } from '../scenes/types.ts';
import type { Style, Plate } from '../style/style.ts';
import { lastIndex, type Music } from './music.ts';

// Camera edits and continuous movement follow the same tempo.
// Split only locally steady beats. A nearby attack can move an edit, never the next beat.
export function rapidCuts(m: Music, style: Style, s: Section): number[] | null {
  if (style.id !== 'pulse' || (s.label !== 'drop' && s.label !== 'chorus') || s.energy < .67 || s.end - s.start < 3) return null;
  const b = m.beats, cuts = [s.start], fast = s.label === 'drop';
  const pattern = fast ? [0, 4, 6, 7, 8, 10, 12, 13, 14] : [0, 4, 8, 10, 12, 14, 15];
  const hits = [...m.hitsBetween('kick', s.start, s.end), ...m.hitsBetween('snare', s.start, s.end)]
    .filter(h => h[1] >= .24).sort((a, b) => a[0] - b[0]);
  if (hits.length < (s.end - s.start) * .9) return null;
  let pulse = 0, steady = 0, pos = 0;
  for (let i = Math.max(0, lastIndex(b, s.start + .05)); i + 1 < b.length && b[i] < s.end; i++) {
    const d = b[i + 1] - b[i], bpm = m.shownBpm(b[i]);
    const count = Math.round(d * bpm / 60);
    if (bpm < 155 || count < 1 || count > 2 || Math.abs(d * bpm / 60 / count - 1) > .09) continue;
    steady += d;
    for (let j = 0; j < count; j++) {
      const t = b[i] + d * j / count;
      if (t < s.start - .05 || !pattern.includes(pulse++ % 16)) continue;
      while (pos < hits.length && hits[pos][0] < t - .045) pos++;
      let at = t, best = 0;
      for (let k = pos; k < hits.length && hits[k][0] < t + .045; k++) {
        const [time, strength] = hits[k], score = strength - 5 * Math.abs(time - t);
        if (score > best) { best = score; at = time; }
      }
      if (at - cuts[cuts.length - 1] >= .235 && s.end - at >= .235) cuts.push(at);
    }
  }
  // A tempo change or an extended drum break gets the regular arrangement.
  if (steady < .88 * (s.end - s.start) || cuts.length < 4) return null;
  cuts.push(s.end);
  return cuts;
}

const stages: Plate[] = [
  { scene: 'core', variants: ['wide', 'rim', 'macro', 'axis', 'bank'] },
  { scene: 'rail', variants: ['chase', 'ground', 'bank', 'side', 'high'] },
];

/** A short sequence of views on one object, then a change of scale. Keep familiar scenes in the mix. */
export function rapidShots(cuts: number[], s: Section, index: number, seed: number, pool: Plate[], off: ReadonlySet<string>, hints?: readonly SceneId[]): Shot[] {
  const candidates = stages.filter(p => !off.has(p.scene));
  const compatible = new Set(['drive', 'channel', 'city', 'shatter', 'pillars', 'orb', 'blackhole', 'cubes', 'ripple', 'kaleido', 'particles']);
  const other = pool.filter(p => compatible.has(p.scene) && !off.has(p.scene) && p.variants.length > 1);
  if (other.length) {
    // Revisit the two new stages on the next phrase, with different sets between them.
    const count = Math.min(other.length, s.label === 'chorus' ? 5 : 3);
    for (let i = 0; i < count; i++) {
      candidates.push(other[(seed + i) % other.length]);
      if (i === 0 && candidates.length === 3) candidates.push(candidates[0]);
    }
  }
  if (candidates.length === 0) return [];
  // Manual mode keeps the original two-stage entrance. In auto a whole phrase can
  // open on any compatible setup, without adding cuts or splitting a camera run.
  let offset = (index + seed) % Math.min(2, candidates.length);
  if (hints) {
    const choices = [...new Map([...candidates, ...other].map(p => [p.scene, p])).values()];
    const matches = choices.filter(p => hints.includes(p.scene));
    const leads = matches.length ? matches : choices;
    const lead = leads[(seed + index) % leads.length];
    offset = candidates.findIndex(p => p.scene === lead.scene);
    if (offset < 0) {
      // Substitute one of the rotation slots, keeping the number of active stages bounded.
      offset = candidates.length - 1;
      candidates[offset] = lead;
    }
  }
  const out: Shot[] = [];
  let first = 0, phrase = 0;
  while (first < cuts.length - 1) {
    const plate = candidates[(phrase + offset) % candidates.length];
    const n = Math.min(cuts.length - 1, first + (phrase % 2 ? 5 : 4));
    const run = { start: cuts[first], end: cuts[n] };
    for (let i = first; i < n; i++) {
      const k = (i - first + Math.floor(phrase / candidates.length)) % plate.variants.length;
      out.push({ scene: plate.scene, variant: plate.variants[k], run, start: cuts[i], end: cuts[i + 1],
        section: s, sectionIndex: index, seed: (seed + i * 7919) >>> 0, rapid: true });
    }
    first = n;
    phrase++;
  }
  return out;
}
