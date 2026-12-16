import type { Analysis } from '../types.ts';
import type { BeatThisInput } from './beatthis.ts';

type Rhythm = Pick<Analysis, 'bpm' | 'namedBpm' | 'beats' | 'hits' | 'duration'>;

/** Observe the ratio between pulse levels, without quantizing or moving any onsets. */
export function octaveFeatures(a: Rhythm, bt: BeatThisInput): number[] {
  const period = 60 / a.bpm, n = a.beats.length;
  const x = [a.bpm, (a.namedBpm ?? a.bpm) / a.bpm, bt.beats.length * period / a.duration];
  let half = 0, full = 0, on = 0, off = 0, down = 0;
  for (let j = 1; j < bt.beats.length; j++) {
    const ratio = (bt.beats[j] - bt.beats[j - 1]) / period;
    if (Math.abs(ratio - 0.5) < 0.055) half++;
    if (Math.abs(ratio - 1) < 0.11) full++;
  }
  for (let i = 1; i < n; i++) {
    const f = Math.round(a.beats[i] * bt.fps), g = Math.round((a.beats[i] + a.beats[i - 1]) * 0.5 * bt.fps);
    on += bt.beatProb[f] ?? 0;
    off += bt.beatProb[g] ?? 0;
    down += bt.downProb[f] ?? 0;
  }
  x.push(half / n, full / n, on / n, off / n, down / n);
  for (const kind of ['kick', 'snare', 'hat'] as const) {
    const hits = a.hits[kind];
    let at = 0, mid = 0, quarter = 0, weight = 0, regular = 0, j = 0;
    for (const [t, v] of hits) {
      while (j + 1 < n && a.beats[j + 1] <= t) j++;
      const phase = (t - a.beats[j]) / period;
      const d = Math.abs(phase - Math.round(phase));
      if (d < .075) at += v;
      else if (d > .425) mid += v;
      else if (Math.abs(d - .25) < .065) quarter += v;
      weight += v;
      if (v > .5) regular++;
    }
    const total = Math.max(weight, 1);
    x.push(hits.length / n, regular / n, at / total, mid / total, quarter / total);
  }
  return x;
}

// Logistic regression with standardization folded into the coefficients. The center band
// abstains so a low-confidence prediction cannot overrule the existing tempo heuristics.
const weights = [
  -0.0596853, 0.255542, 1.415897, 0.1443303, -0.4519462, -2.1613299, 0.3541303, 5.1577169,
  0.204558, 0.7411931, -1.3172111, -0.4859459, -0.7942333,
  0.6054038, -0.7125848, -1.9517057, 0.5508045, 2.8530303,
  0.0224603, 0.4344546, -0.9761764, 3.2250218, 1.3185534,
];

export function calibratedTempo(a: Rhythm, bt: BeatThisInput): number {
  const keep = a.namedBpm ?? a.bpm;
  if (a.bpm <= 58 || a.bpm >= 112 || a.beats.length < 8 || bt.beats.length * 60 / a.bpm / a.duration <= .6) return keep;
  const logit = octaveFeatures(a, bt).reduce((p, v, i) => p + v * weights[i], 2.5892105);
  return logit > Math.log(3) ? 2 * a.bpm : logit < -Math.log(3) ? a.bpm : keep;
}
