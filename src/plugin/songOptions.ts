import type { MenuEntry } from './menu.ts';
import { STYLES, type StyleId } from '../style/style.ts';

export type Timing = 'auto' | 'original' | 'audio';
export type SongOptions = { style?: StyleId; timing?: Exclude<Timing, 'auto'> };
type SongConfig = { style: StyleId | 'auto'; songs: Record<string, SongOptions> };
export const styleOf = (c: SongConfig, id: number) => c.songs[id]?.style ?? c.style;
export const timingOf = (c: SongConfig, id: number): Timing => c.songs[id]?.timing ?? 'auto';

/** Shared with the browser harness so the real right-click choices are testable outside NetEase. */
export function songMenu(c: SongConfig, id: number | undefined, disabled: boolean, change: () => void): MenuEntry[] {
  const styles = Object.values(STYLES);
  const defaults: Array<[SongConfig['style'], string]> = [['auto', '自动'], ...styles.map((s): [StyleId, string] => [s.id, s.name])];
  const menu: MenuEntry[] = [
    { label: '默认风格', disabled, items: defaults.map(([style, label]) => ({
      label, checked: c.style === style, run: () => { c.style = style; plugin.setConfig('style', style); change(); },
    })) },
  ];
  if (id === undefined) return menu;
  const apply = (patch: SongOptions) => { saveSong(c, id, patch); change(); };
  menu.push(
    { label: '本曲风格', disabled, items: defaults.map(([style, name]) => ({
      label: style === 'auto' ? '跟随默认风格' : name, checked: (c.songs[id]?.style ?? 'auto') === style,
      run: () => apply({ style: style === 'auto' ? undefined : style }),
    })) },
    { label: '逐字时间', disabled, items: (['auto', 'original', 'audio'] as const).map(timing => ({
      label: { auto: '自动', original: '网易云', audio: '按音频对齐（需对齐包）' }[timing], checked: timingOf(c, id) === timing,
      run: () => apply({ timing: timing === 'auto' ? undefined : timing }),
    })) },
  );
  return menu;
}

export function readSongs(value: unknown): SongConfig['songs'] {
  const songs: SongConfig['songs'] = {};
  try {
    for (const [id, raw] of Object.entries(JSON.parse(String(value)))) {
      if (!/^\d+$/.test(id) || !raw || typeof raw !== 'object') continue;
      const { style, timing } = raw as SongOptions;
      const opt: SongOptions = {};
      if (style === 'pulse' || style === 'ballad' || style === 'ink' || style === 'word') opt.style = style;
      if (timing === 'audio' || timing === 'original') opt.timing = timing;
      if (opt.style || opt.timing) songs[id] = opt;
    }
  } catch { /* malformed settings */ }
  return songs;
}

export function saveSong(c: SongConfig, id: number, patch: SongOptions): void {
  const opt = { ...c.songs[id], ...patch };
  if (opt.style || opt.timing) c.songs[id] = opt;
  else delete c.songs[id];
  plugin.setConfig('songs', JSON.stringify(c.songs));
}
