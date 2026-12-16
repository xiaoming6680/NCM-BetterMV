import { rng, type SceneId, type Shot } from '../scenes/types.ts';
import type { LyricLine } from '../types.ts';
import { lastIndex } from './music.ts';
import { spring } from './spring.ts';

// Pick paths independently of camera selection. The line, not the frame or the
// word, owns the choice. A wipe can draw both sides of a cut in either order.
type Path = 'scatter' | 'split' | 'fan' | 'arc' | 'rise' | 'wind' | 'fall';
const paths = {
  open: ['scatter', 'split', 'fan', 'arc', 'rise', 'wind'],
  air: ['wind', 'rise', 'arc', 'fall'],
  circular: ['arc', 'split', 'fan', 'scatter'],
  grid: ['split', 'rise', 'fall', 'wind'],
  flow: ['scatter', 'wind', 'rise', 'fan', 'fall'],
} as const;
function options(scene: SceneId) {
  switch (scene) {
    case 'ink': case 'lanterns': case 'ridges': case 'rain': case 'diorama':
    case 'papercut': case 'clouds': case 'canvas': return paths.air;
    case 'rings': case 'orb': case 'vinyl': case 'kaleido': case 'blackhole':
    case 'ripple': case 'channel': return paths.circular;
    case 'dots': case 'poster': case 'neon': case 'drive': case 'city':
    case 'flip': case 'kinetic': case 'scope': return paths.grid;
    case 'bokeh': case 'aurora': case 'particles': case 'shatter': return paths.flow;
    default: return paths.open;
  }
}

export interface LineCue {
  enter: Path;
  leave: Path;
  phase: number;
  sign: number;
  gain: number;
}

export function lineCues(lines: LyricLine[], shots: Shot[], seed: number, leaveAt: (i: number) => number): LineCue[] {
  if (!shots.length) return [];
  const starts = Float64Array.from(shots, s => s.start);
  const pool = (t: number) => options(shots[Math.max(0, lastIndex(starts, t))].scene);
  const random = rng(seed ^ 0x71d582bd);
  const draw = (choices: readonly Path[], last?: Path) => {
    const available = choices.filter(x => x !== last);
    return available[Math.floor(random()*available.length)];
  };
  let prior: LineCue | undefined;
  return lines.map((line,i) => {
    const end = leaveAt(i);
    const enter = draw(pool(line.start), prior?.enter);
    const leave = draw(pool(end), prior?.leave);
    const space = Math.min(lines[i+1]?.start ?? Infinity, end) - line.start;
    const gain = Math.min(1, Math.max(0, (space-.13)/.82)) * (line.typed || line.backing ? .28 : 1);
    return prior = { enter, leave, phase: random()*Math.PI*2, sign: random()<.5 ? -1 : 1, gain };
  });
}

const still = { x: 0, y: 0, turn: 0 };
export function wordFlight(cue: LineCue | undefined, index: number, age: number, exit: number) {
  if (!cue?.gain || (age >= .88 && exit === 0)) return still;
  const side = (index%2 ? -1 : 1) * cue.sign;
  const angle = cue.phase + 2.39996323*index;
  const offset = .5 + .5*Math.sin(angle);
  const incoming = 1 - spring(age+.055, .32+.09*offset, .24);
  const outgoing = spring(exit - .1*offset, 1.47, .14);
  let x = 0, y = 0, turn = 0;
  const move = (kind: Path, k: number, direction: number) => {
    if (!k) return;
    const u = k * cue.gain;
    const sign = cue.sign * direction;
    switch (kind) {
      case 'scatter': {
        const a = angle + direction*.72 + .32*(1-k);
        x += .39*Math.cos(a)*u; y += .31*Math.sin(a)*u; turn += side*.36*u;
        break;
      }
      case 'split': x += side*.31*u; y += sign*.04*u; turn += side*.075*u; break;
      case 'fan': x += .28*Math.cos(angle)*u; y -= direction*(.11+.14*offset)*u; turn += .32*Math.cos(angle)*u; break;
      case 'arc': x += sign*.23*u; y += (.19*(1-k)-.065)*u; turn += sign*.22*u; break;
      case 'rise': y -= direction*(.085+.1*offset)*u; break;
      case 'fall': y += direction*(.09+.12*offset)*u; x += sign*.025*u; break;
      case 'wind': x += sign*(.11+.12*offset)*u; y += side*.045*u*(1-k); break;
    }
  };
  move(cue.enter, incoming, 1);
  move(cue.leave, outgoing, -1);
  // A word coming from the left would sweep across the previously sung
  // syllable. Route shallow lateral approaches above the occupied baseline.
  if (index && x < 0 && incoming > 0 && (cue.enter === 'split' || cue.enter === 'wind' || cue.enter === 'arc')) {
    y += .105 * Math.sin(Math.PI * incoming) * cue.gain;
  }
  return { x, y, turn };
}
