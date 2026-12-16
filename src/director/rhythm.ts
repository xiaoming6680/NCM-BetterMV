import type { Music } from './music.ts';

/** Continuous camera travel in musical beats. A half-time analysis (including
 * old OBS snapshots) counts two steps per stored interval exactly once. */
export class VisualRhythm {
  readonly scale: number;
  constructor(private readonly music: Music) {
    const { bpm, namedBpm } = music.a;
    this.scale = bpm > 0 && namedBpm && namedBpm > 0 ? namedBpm / bpm : 1;
  }

  position(t: number): number {
    const pos = this.music.beatPos(t), i = Math.floor(pos), b = this.music.beats;
    if (i < 0 || i + 1 >= b.length) return pos * this.scale;
    // Monotone cubic interpolation: hit every beat exactly, but match velocity
    // on either side. A single long/short interval no longer jerks the camera.
    const d = b[i + 1] - b[i], u = pos - i;
    const left = i > 0 ? 2 * d / (b[i + 1] - b[i - 1]) : 1;
    const right = i + 2 < b.length ? 2 * d / (b[i + 2] - b[i]) : 1;
    return (pos + u * (1 - u) * ((1 - u) * (left - 1) - u * (right - 1))) * this.scale;
  }

  /** Integrated time for paths authored at 120 BPM, independent of frame rate. */
  seconds(t: number): number { return this.position(t) * .5; }

  /** Progress of a camera move in beats, including tempo changes within it. */
  progress(t: number, start: number, end: number): number {
    const from = this.position(start), span = this.position(end) - from;
    return span > 0 ? Math.min(1, Math.max(0, (this.position(t) - from) / span)) : 0;
  }

  bpm(t: number): number { return this.music.at(t).bpm * this.scale; }
  beatDuration(t: number): number { return 60 / this.bpm(t); }
}
