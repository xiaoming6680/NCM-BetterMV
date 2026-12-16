import type { Section } from '../types.ts';
import type { SceneId, Shot } from '../scenes/types.ts';
import type { Music } from './music.ts';
import { LYRIC_PLATES } from '../style/style.ts';

// One musical contrast per song, picked after the regular edit. Use the existing
// section boundaries, local tempo and drum transients, never a song ID or cue sheet.
export function stageReveal(plan: Shot[], music: Music, off: ReadonlySet<string>, hints: ReadonlyMap<Section, SceneId[]>): void {
  if (off.has('core') || off.has('rail')) return;
  const sections = music.a.sections;
  let best = 0, replacement: Shot[] = [], from = 0, count = 0;
  const strength = (drum: 'kick' | 'snare' | 'accent', t: number) =>
    music.hitsBetween(drum, t - .065, t + .065).reduce((s, h) => Math.max(s, h[1]), 0);
  const low = (t: number) => music.env('low', t);
  for (let i = 1; i < sections.length; i++) {
    const peak = sections[i], lead = sections[i-1], t = peak.start;
    if ((peak.label !== 'drop' && peak.label !== 'chorus') || peak.energy < .74 ||
        (lead.label !== 'build' && lead.label !== 'pre' && lead.label !== 'break') ||
        peak.energy - lead.energy < .14 || Math.abs(lead.end-t) > .001) continue;
    const preferred = hints.get(peak);
    if (preferred?.length && !preferred.includes('core')) continue;
    const beat = music.visual.beatDuration(t + .01);
    if (!(beat > 0 && beat <= 60/155)) continue;
    const start = plan.findIndex(s => s.start === t && s.rapid);
    if (start < 1 || plan[start-1].section !== lead) continue;
    const snare = strength('snare', t);
    const kick = strength('kick', t), attack = Math.max(snare, strength('accent', t));
    if (kick < .53 || attack < .45) continue;

    // A short trough, followed by sustained bass. Reject continuous drums and
    // isolated clicks. The 80 ms window rejects a single bad envelope sample.
    let trough = 1, bass = 0;
    for (let j=0; j<9; j++) {
      const x = t - .09 - beat*j/8;
      trough = Math.min(trough, (low(x-.04) + low(x) + low(x+.04))/3);
      bass += low(t + .08 + beat*j/8)/9;
    }
    if (bass < .4 || trough > .35*bass) continue;
    // Prefer the kick and snare landing together after a longer build over a
    // short gap with just an accent, even if the latter is slightly louder.
    const score = (bass-trough) * (kick+attack) * Math.sqrt(peak.energy-lead.energy)
      * (1 + snare) * Math.min(1, (t-lead.start)/(beat*14));
    if (score <= best) continue;

    // Trim at existing cuts. Keep all other phrases (including openings and
    // endings), even in an unusually long build or a much longer drop.
    let first = start, end = start;
    while (first > 0 && plan[first-1].section === lead && t-plan[first-1].start < beat*17) first--;
    while (end < plan.length && plan[end].section === peak && plan[end].rapid &&
           plan[end].end-t < beat*33) end++;
    if (first === start || end === start) continue;
    const begin = plan[first].start, exit = plan[end-1].end;
    if (t-begin < beat*7 || exit-t < beat*19 || plan.slice(first,start).some(s =>
      s.scene === 'cards' || s.scene === 'canvas' || s.scene === 'scope' || LYRIC_PLATES.has(s.scene) ||
      (s.scene === 'crystal' && s.variant !== 'orbit'))) continue;
    if ((plan[first].run?.start ?? begin) < begin || (plan[end-1].run?.end ?? exit) > exit + .001) continue;

    // After a wide establishing shot, let a short burst of real hits choose
    // the close-ups. Non-maximum suppression keeps doubles from flickering.
    const span = (exit-t)/4, gap = Math.max(.24,beat*.88);
    const hits = [...music.hitsBetween('kick',t+span-.08,exit),
      ...music.hitsBetween('snare',t+span-.08,exit)]
      .filter(h => h[1] > .47).sort((a,b) => b[1]-a[1]);
    const near = (x: number) => hits.find(h => Math.abs(h[0]-x) < Math.min(.12, beat*.35))?.[0];
    const sweep = near(t+span*2), depart = near(t+span*3);
    if (sweep === undefined || depart === undefined) continue;
    const cuts: number[] = [];
    for (const [at] of hits) {
      if (sweep-at >= gap && cuts.every(c => Math.abs(c-at) >= gap)) cuts.push(at);
      if (cuts.length === 6) break;
    }
    if (cuts.length < 3) continue;
    cuts.sort((a,b) => a-b);
    const staged: Shot[] = [];
    const add = (at: number, scene: 'core' | 'rail', variant: string) => {
      if (staged.length) staged[staged.length-1].end = at;
      const sectionIndex = at < t ? i-1 : i;
      staged.push({ scene, variant, start: at, end: exit, section: sections[sectionIndex], sectionIndex,
        seed: (plan[start].seed + staged.length*7919) >>> 0, rapid: true });
    };
    add(begin,'core','detail');
    add((begin+t)*.5,'core','fold');
    add(t,'rail','release');
    const views = ['side','rim','macro','high','axis','bank'];
    cuts.forEach((at, j) => add(at, j%3 ? 'core' : 'rail', views[j]));
    add(sweep,'rail','sweep');
    add(depart,'rail','depart');
    best = score;
    replacement = staged;
    from = first;
    count = end-first;
  }
  if (replacement.length) plan.splice(from,count,...replacement);
}
