import { lastIndex, type Music } from './music.ts';
import { spring } from './spring.ts';

// A break in the drum pattern can open the seam. Sustained drums, including
// rolls and doubled kicks, only light the facets. Compile once, before playback.
export function crystalCues(music: Music): Float64Array {
  const cues: number[] = [], kicks = music.a.hits.kick ?? [];
  let previous = -Infinity;
  for (let i = 0; i < kicks.length; i++) {
    const [t, strength] = kicks[i];
    if (strength < .42) continue;
    const gap = t - previous;
    previous = t;
    if (strength < .68) continue;
    const beat = music.visual.beatDuration(t);
    if (t - (cues[cues.length - 1] ?? -Infinity) < Math.max(3, 8*beat)) continue;
    let j = i+1;
    while (j < kicks.length && kicks[j][1] < .42) j++;
    // The first impact after a break or the last isolated accent before a rest.
    const release = t > 0 && gap >= Math.max(.55, beat*2.25);
    const stop = strength >= .82 && j < kicks.length && kicks[j][0]-t > Math.max(1, beat*3.5);
    if (release || stop) cues.push(t);
  }
  return Float64Array.from(cues);
}

export function crystalOpening(cues: Float64Array, t: number): number {
  const i = lastIndex(cues, t);
  if (i < 0) return 0;
  const age = t - cues[i];
  // Both halves settle precisely on the shared edge, with no overshoot into the other half.
  return spring(age, .65, .18) * (1 - spring(age - .64, .94));
}
