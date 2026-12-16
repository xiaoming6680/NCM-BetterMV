import type { Section } from '../types.ts';
import type { Music } from './music.ts';

function ramp(x: number, low: number, high: number): number {
  const v = Math.max(0, Math.min(1, (x - low) / (high - low)));
  return v * v * (3 - 2 * v);
}

// Recompute from song time so a seek into a rest cannot inherit the preceding drop.
export function musicCues(m: Music, s: Section, t: number) {
  const peak = s.label === 'drop' || s.label === 'chorus';
  const build = s.label === 'build' || s.label === 'pre';
  // Leave the opening of a phrase clear. Bass and snare can take turns before the full accent.
  const beat = Math.max(0, m.visual.position(t) - m.visual.position(s.start)) % 16;
  const phrase = ramp(beat, 1.6, 2.1) * (1 - ramp(beat, 15.7, 16));
  const envelope = phrase * ramp(m.env('rms', t), .21, .64) * ramp(s.energy, .32, .72)
    * ramp(Math.min(t - s.start, s.end - t), 0, .17);
  const bass = m.pulse('kick', t, .22);
  const backbeat = m.pulse('snare', t, .2);
  const hit = Math.max(bass, backbeat);
  const beats = envelope * ramp(hit, .19, .54) * (peak ? 1 : build ? .8 : s.label === 'verse' ? .46 : 0);
  const spectrum = peak ? envelope * ramp(Math.max(bass, beat > 12 ? .8 * backbeat : 0), .23, .62) * ramp(m.env('low', t), .12, .53) : 0;
  const wave = peak || build ? envelope * ramp(Math.max(backbeat, m.pulse('accent', t, .19)), .21, .58) : 0;
  return { beats, spectrum, wave };
}
