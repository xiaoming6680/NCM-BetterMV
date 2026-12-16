import { bundledReady, LOCAL_FONTS, BUNDLED, type FontPreset } from '../render/text.ts';

export const FONT_NAMES: Record<FontPreset, string> = {
  scene: '随场景', smiley: '得意黑', wenkai: '文楷',
  huangyou: '庆科黄油', mashan: '马善政', kuaile: '站酷快乐',
  pingfang: '苹方', song: '宋体', source: '思源黑体',
};
export const FONT_PAGES: Record<Exclude<FontPreset, 'scene'>, string> = {
  pingfang: 'https://developer.apple.com/fonts/system-fonts/',
  song: 'https://learn.microsoft.com/zh-cn/windows/deployment/windows-missing-fonts',
  source: 'https://github.com/adobe-fonts/source-han-sans/releases/latest',
  smiley: 'https://github.com/atelier-anchor/smiley-sans/releases/latest',
  wenkai: 'https://github.com/lxgw/LxgwWenKai-Lite/releases/latest',
  huangyou: 'https://fonts.google.com/specimen/ZCOOL+QingKe+HuangYou',
  mashan: 'https://fonts.google.com/specimen/Ma+Shan+Zheng',
  kuaile: 'https://fonts.google.com/specimen/ZCOOL+KuaiLe',
};

// A CSS font list always resolves to *something*. Check each full name locally, then test
// family aliases against two different fallbacks for systems with localized font names.
export async function localFace(names: string[]): Promise<boolean> {
  try {
    await new FontFace('BMV Local Test', names.map(n => 'local("' + n + '")').join(', ')).load();
    return true;
  } catch {
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return false;
    const width = (family: string) => {
      ctx.font = '48px ' + family;
      return ctx.measureText('iMW 123 ABC').width;
    };
    const a = 'monospace', b = 'serif';
    return width(a) !== width(b) && names.some(n => width('"' + n + '", ' + a) === width('"' + n + '", ' + b));
  }
}

export async function availableFont(id: FontPreset): Promise<boolean> {
  if (id === 'scene') return true;
  if (id === 'song' || id === 'pingfang' || id === 'source') return localFace(LOCAL_FONTS[id]);
  return bundledReady(id) || localFace([BUNDLED[id].local]);
}
