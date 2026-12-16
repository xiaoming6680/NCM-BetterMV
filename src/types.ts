// Contracts shared by analysis, lyrics, the director and the scenes. All times are seconds of song time.

export type SectionLabel = 'intro' | 'verse' | 'pre' | 'chorus' | 'drop' | 'build' | 'break' | 'bridge' | 'outro';
export const SECTION_LABELS: SectionLabel[] = ['intro', 'verse', 'pre', 'chorus', 'drop', 'build', 'break', 'bridge', 'outro'];

export interface Section {
  start: number;
  end: number;
  label: SectionLabel;
  /** Mean loudness, 0..1 relative to the song's loudest section. */
  energy: number;
  /** Sections sharing a group are repeats of the same material. */
  group: number;
  /** Lyrics are sung in this section. */
  vocal: boolean;
}

/** Envelopes sampled at `fps`; each is normalised to 0..1 by its own 99th percentile. */
export interface Envelopes {
  fps: number;
  rms: Float32Array;
  /** < 150 Hz */
  low: Float32Array;
  /** 150–2000 Hz */
  mid: Float32Array;
  /** > 4 kHz */
  high: Float32Array;
  /** Spectral-flux onset strength. */
  onset: Float32Array;
}

/** [time, strength 0..1] */
export type Hit = [number, number];

/** Local grouping of tracked pulses. Audio alone does not establish a notated denominator (e.g. 3/4 vs 6/8). */
export interface MeterSegment {
  start: number;
  end: number;
  beatsPerBar: number;
  /** Evidence strength, 0..1; weak evidence still gets a fallback grouping. */
  confidence: number;
}

export interface Analysis {
  version: number;
  duration: number;
  /** Dominant tempo of the complete tracked pulse, before any visual pacing. */
  bpm: number;
  /**
   * The tempo as it is usually cited, for showing: `bpm` or twice it (drum & bass 174; a ballad on a 65 grid is
   * cited at 130). Absent in older analyses: `bpm`.
   */
  namedBpm?: number;
  /** Dominant beats per bar, retained for old saved analyses and summary displays. */
  meter: number;
  /** Local grouping; absent in older analyses. */
  meterPerBeat?: number[];
  meterSegments?: MeterSegment[];
  beats: number[];
  /** Per beat: position in the bar, 0 = downbeat. */
  beatInBar: number[];
  /** Per beat: local BPM of the beat grid. */
  tempo: number[];
  downbeats: number[];
  sections: Section[];
  env: Envelopes;
  hits: { kick: Hit[]; snare: Hit[]; hat: Hit[]; accent: Hit[] };
  drumSource?: 'hybrid' | 'spectral';
}

export interface LyricWord {
  effect?: import('./lyrics/effects.ts').WordEffect;
  text: string;
  start: number;
  end: number;
  /** The colour the word names, as an sRGB hex string (src/lyrics/colors.ts): it is set in that colour. */
  color?: string;
}

export interface LyricLine {
  start: number;
  end: number;
  text: string;
  words: LyricWord[];
  /** true when word times came from NetEase's word-level lyrics, false when they were spread over the line. */
  timedWords: boolean;
  /** Optional phonetic guide for alignment only. Never displayed as lyric text. */
  reading?: string;
  translation?: string;
  /** Sung wholly in brackets in the lyrics: backing vocals or a vocal chop (the brackets are dropped from the text). */
  backing?: boolean;
  /**
   * Made from a run of lines that type the text out (src/lyrics/typed.ts): its words come in when the lyrics typed
   * them, so the aligner leaves them be.
   */
  typed?: boolean;
}
