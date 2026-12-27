// The plates as users know them: their names (the HUD, the settings page), a line on each, and the family the
// settings page files it under. The lines name no other work (the user: the plugin is promoted on its own).
import type { LookId, SceneId } from './types.ts';

export interface SceneInfo { id: SceneId; name: string; note: string }

export const SCENE_GROUPS: Array<{ name: string; scenes: SceneInfo[] }> = [
  {
    name: '隧道与线条',
    scenes: [
      { id: 'core', name: '裂核', note: '鼓点停顿前后的重音让晶体打开再合拢，频谱沿斜轨道展开' },
      { id: 'rail', name: '蚀环', note: '光流绕过暗星，低频强拍让日冕边缘升起一圈频谱' },
      { id: 'drive', name: '推进', note: '高潮段落的冲刺隧道：每拍向前推进，冲击环逐层向深处扩散' },
      { id: 'tunnel', name: '隧道', note: '细线构成的隧道，每拍穿过一道框，底鼓激起冲击环' },
      { id: 'rings', name: '律动环', note: '同心环如表盘逐拍走格，每段弧随对应频段的响度亮起，中心的封面随底鼓起伏' },
      { id: 'ridges', name: '山脊', note: '封面明暗化成层层山脊，底鼓带起一道光，国风歌里能看到水墨远山' },
    ],
  },
  {
    name: '封面',
    scenes: [
      { id: 'shatter', name: '碎片', note: '封面切分为三角形墙面，响处的三角片凸出发亮；drop 时碎裂散开，镜头从中穿过' },
      { id: 'flip', name: '翻牌', note: '封面铺成翻牌板，每拍掠过一道翻转波，每列随一个频段从底部亮起' },
      { id: 'align', name: '错位拼合', note: '分散的封面碎片在特定角度拼合，两侧刻度随音乐起伏' },
      { id: 'kaleido', name: '万花筒', note: '封面折叠为万花筒，持续推进，按拍旋转，花纹随频谱从中心涌出' },
      { id: 'halftone', name: '半调', note: '封面以网点印刷呈现，网点大小随频谱变化，军鼓使色版错位' },
      { id: 'particles', name: '粒子', note: '封面化作光点，强拍把外层亮点甩向两侧，中心保留图案' },
      { id: 'relief', name: '浮雕', note: '封面转为起伏的柱阵，镜头贴近掠过，前方是即将到来的声音' },
      { id: 'diorama', name: '纸雕', note: '封面分成多层纸景，侧光照亮切边，镜头移动时前后层错开' },
      { id: 'bokeh', name: '光斑', note: '封面散成远近不同的彩色光斑，鼓点让焦点收紧，副歌时逐渐看清画面' },
      { id: 'ink', name: '水墨', note: '山水长卷、雨落江面、月下竹影与泼墨封面等七种构图轮换，歌词竖排（国风）' },
      { id: 'papercut', name: '窗花', note: '封面剪成镂空花瓣，沿折痕转动，重音时向外舒展' },
      { id: 'vinyl', name: '唱片', note: '封面随唱片旋转，唱针走到当前进度，重音在沟槽上留下一道金光' },
      { id: 'clouds', name: '云海', note: '越过云海，看封面化作落日。水墨版的器乐段里会有飞鸟掠过山间' },
    ],
  },
  {
    name: '世界',
    scenes: [
      { id: 'city', name: '夜城', note: '灯光沿着街区推进，近处的窗格与远处的天际线交替亮起' },
      { id: 'aurora', name: '极光', note: '极光随声音起伏，余光缓缓落回冰湖，副歌时镜头仰望天幕' },
      { id: 'pillars', name: '光柱', note: '歌声和鼓点在柱阵中激起涟漪，律动风格下，舞台灯随鼓点开合' },
      { id: 'canvas', name: '画布', note: '一支发光的笔刷用封面的颜色作画，人声决定笔压，底鼓溅出颜料；结尾镜头升起，呈现整首歌画出的画面；国风歌里是水墨写意' },
      { id: 'rain', name: '雨窗', note: '隔着雨滴看街灯和车灯，歌词像用手指写在玻璃的雾气上' },
      { id: 'lanterns', name: '灯海', note: '每个字放起一盏孔明灯，副歌时成倍升起，远山和岸灯倒映在湖里' },
    ],
  },
  {
    name: '音乐可视化',
    scenes: [
      { id: 'ripple', name: '声浪', note: '封面居中，外圈是此刻的频谱，不断向外流出、旋成旋臂；底鼓时冲击环向外扩散' },
      { id: 'channel', name: '声道', note: '在频谱围成的光管中飞行，前方是即将到来的声音；drop 时光管收紧、加速' },
      { id: 'orb', name: '声核', note: '各频段的响度决定光刺的长度，两条声道波形绕过球体，底鼓向外推出光环' },
      { id: 'dots', name: '点阵', note: '一整面 LED 点阵墙：歌词以点阵字逐词点亮，底部是点阵频谱，鼓点时光带横扫过墙' },
      { id: 'cubes', name: '条纹方块', note: '音游 BGA 式的两色斜条纹上，成千方块翻滚涌来，每块随一个频段的响度胀缩，鼓点上条纹错位' },
      { id: 'blackhole', name: '黑洞', note: '吸积盘随音乐卷起波纹，迎面与远去的两侧呈现冷暖色差' },
      { id: 'scope', name: '示波器', note: '实时显示歌曲的波形，示波器音乐会显现其中的图案' },
    ],
  },
  {
    name: '分形',
    scenes: [
      { id: 'menger', name: '门格回廊', note: '穿过层层方孔，冷色回廊的棱边随鼓点亮起' },
      { id: 'sierpinski', name: '三角', note: '沿着紫色石面穿过一层层三角窗，光沿斜面向深处推进' },
      { id: 'cantor', name: '悬城', note: '在悬浮的方块群间不断深入，暖光穿过缝隙，照亮远处更小的方块' },
    ],
  },
  {
    name: '歌词排版',
    scenes: [
      { id: 'poster', name: '图版', note: '海报排版：正在演唱的句子以大字排出，辅以色块、细线与网格' },
      { id: 'neon', name: '霓虹街', note: '歌词灯牌沿街亮起，店铺灯带在湿路面留下随鼓点起伏的倒影' },
      { id: 'scatter', name: '散词', note: '字词跟着演唱散开再合拢，短线标出正在唱到的位置' },
      { id: 'kinetic', name: '叠字', note: '音游 BGA 式的动态字：唱到的词放大、重复叠起，压在斜纹色条上，随鼓点错位滑动' },
    ],
  },
  {
    name: '浑天仪与读数',
    scenes: [
      { id: 'cards', name: '片头', note: '歌名、拍号和段落围绕光环展开，竖屏时标题在上、光环在下' },
      { id: 'crystal', name: '浑天仪', note: '每首歌独有的浑天仪，环数与刻度由歌曲决定，结尾各环依次合拢' },
      { id: 'subdivide', name: '细分', note: '几何体逐层细分，掠过表面的光带和网格随频段起伏' },
      { id: 'debug', name: '调试视图', note: '声波推高网格山峰，等高线掠过起伏的表面，逐层切换绘制方式' },
    ],
  },
];

export const SCENES: SceneInfo[] = SCENE_GROUPS.flatMap(g => g.scenes);

export const SCENE_NAME = Object.fromEntries(SCENES.map(s => [s.id, s.name])) as Record<SceneId, string>;

/**
 * The looks a section may be redrawn in (src/render/looks.ts), for the settings page; their sketches are
 * previews/look-<id>.webp. `styles`: the styles that use each (director.ts, planLooks).
 */
export const LOOKS: Array<{ id: LookId; name: string; note: string; styles: string[] }> = [
  { id: 'riso', name: '孔版印刷', note: '两三种专色油墨的网点，套色略有错位，印在米色纸上', styles: ['律动', '抒情', '字'] },
  { id: 'hibit', name: '像素', note: '大像素块，少量色阶加抖动，像点阵屏', styles: ['律动', '字'] },
  { id: 'ascii', name: '字符', note: '曲面显像管上的字符画，由这首歌歌词中的字组成', styles: ['律动', '字'] },
  { id: 'etch', name: '线刻', note: '用沿着明暗变化的彩色斜线和轮廓重画画面，保留封面配色', styles: ['律动', '字'] },
  { id: 'vhs', name: '录像带', note: '录像带画面：色彩柔化、向右拖影，跟踪带卷过画面', styles: ['律动', '抒情', '字'] },
];
