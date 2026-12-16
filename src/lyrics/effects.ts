import type { LyricLine } from '../types.ts';

export type WordEffect = 'heat' | 'blur' | 'burst' | 'ice' | 'lightning' | 'shatter' | 'fall' | 'wave' | 'heartbeat' | 'shake' | 'dissolve' | 'glitch';
let enabled = true;
export const setWordEffects = (on: boolean) => { enabled = on; };
export const effectsOn = () => enabled;

const terms: Array<[WordEffect, RegExp]> = [
  ['heat', /燃[烧燒]|火焰|烈火|焰火|燎原|火(?!车|車|星|山|锅|鍋|柴|狐|箭)|燃え|불꽃|타오르|\b(?:fires?|flames?|burn(?:s|ing|ed)?|blazing)\b/giu],
  ['blur', /模糊|朦[胧朧]|失焦|ぼやけ|霞む|흐릿|\b(?:blur(?:s|ry|red|ring)?|hazy|unfocused)\b/giu],
  ['burst', /爆炸|爆破|炸裂|爆裂|爆発|폭발|\b(?:explo(?:de[ds]?|ding|sions?)|burst(?:s|ing)?|boom)\b/giu],
  ['ice', /冰[冻凍封晶雪霜冷]|[冻凍]结|凍結|[结結]冰|霜[冻凍]|凍る|얼음|얼어|\b(?:ice|icy|frozen|freez(?:e|ing)|frost)\b/giu],
  ['lightning', /[闪閃][电電]|雷[电電霆鸣鳴]|霹[雳靂]|[闪閃]雷|稲妻|번개|천둥|\b(?:lightning|thunder(?:bolt|storm)?)\b/giu],
  ['shatter', /破碎|粉碎|碎裂|崩裂|摔碎|支离破碎|砕け|割れる|산산조각|부서|\b(?:shatter(?:s|ed|ing)?|fracture[ds]?|broken)\b/giu],
  ['fall', /下[坠墜]|[坠墜]落|跌落|[坠墜]入|陨落|墜ち|落ちる|추락|떨어|\b(?:fall(?:s|ing|en)?|fell|plummet(?:s|ed|ing)?)\b/giu],
  ['wave', /水波|波[纹紋浪]|[涟漣]漪|海浪|浪潮|波紋|さざ波|물결|파도|\b(?:waves?|rippl(?:e[ds]?|ing))\b/giu],
  ['heartbeat', /心跳|心[脏臟]跳动|心[动動]|心拍|鼓動|두근|심장|\b(?:heart[ -]?beats?|pulsing)\b/giu],
  ['shake', /[震振][动動]|[颤顫]抖|[摇搖]晃|抖[动動]|震[颤顫]|揺れ|震え|떨려|흔들|\b(?:shak(?:e[sn]?|ing)|shook|trembl(?:e[ds]?|ing)|vibrat(?:e[ds]?|ing|ion))\b/giu],
  ['dissolve', /消散|消失|散去|淡出|化[为為]灰|[烟煙]消[云雲]散|消える|消えて|사라|\b(?:dissolv(?:e[ds]?|ing)|fad(?:e[ds]?|ing)|vanish(?:es|ed|ing)?)\b/giu],
  ['glitch', /故障|[乱亂][码碼]|[错錯][乱亂]|[断斷][讯訊]|バグ|ノイズ|오류|고장|\b(?:glitch(?:es|ed|ing|y)?|errors?|malfunction)\b/giu],
];

/** Match CJK across adjacent characters, but preserve separate Latin words. Never retime a syllable. */
export function markEffects(lines: LyricLine[]): void {
  let lastBurst = -Infinity;
  for (const line of lines) {
    let text = '';
    const owner: number[] = [];
    line.words.forEach((w, i) => {
      if (i && /[a-z]/i.test(w.text[0]) && /[a-z]$/i.test(text)) { text += ' '; owner.push(-1); }
      text += w.text;
      for (let k = 0; k < w.text.length; k++) owner.push(i);
    });
    for (const [kind, re] of terms) for (const m of text.matchAll(re)) {
      for (let k = m.index!; k < m.index! + m[0].length; k++) {
        const w = line.words[owner[k]];
        if (!w) continue;
        if (kind === 'burst') {
          if (w.start - lastBurst < 0.55) break;
          lastBurst = w.start;
        }
        w.effect = kind;
        if (kind === 'burst') break;
      }
    }
  }
}
