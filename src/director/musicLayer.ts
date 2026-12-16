// A screen-space voice independent of the cut, camera and plate clock. All motion is
// sampled from song time (including the FFT), for identical playback, seeks, OBS and export.
import * as THREE from 'three';
import { hann, RealFFT } from '../analysis/fft.ts';
import { LyricRig } from '../scenes/lyricRig.ts';
import type { MvScene, SceneId, Shot, Stereo } from '../scenes/types.ts';
import type { Palette } from '../render/palette.ts';
import type { LineBatch } from '../render/lines.ts';
import type { LyricTrack } from './lyrics.ts';
import { musicCues } from './musicCues.ts';
import type { Music } from './music.ts';

const SIZE = 1024, BANDS = 48;
const TAU = Math.PI * 2;
const skip = new Set(['cards', 'crystal', 'canvas', 'scope', 'poster', 'kinetic', 'scatter', 'dots', 'neon']);

// Two opposing banks with the bass at the ends of the horizontal axis.
// One dynamic draw per active stage. Stage depth hides the far side of the orbit.
class SpectrumOrbit {
  private readonly bars = new THREE.InstancedMesh(new THREE.BoxGeometry(),
    new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false }), BANDS * 4);
  private readonly matrix = new THREE.Matrix4();
  private readonly scale = new THREE.Vector3();
  private readonly tint = new THREE.Color();
  private readonly plane = new THREE.Group();
  constructor(private stage: MvScene, private radius: number, private palette: Palette, private crystal = false) {
    this.bars.frustumCulled = false;
    this.bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.plane.visible = false;
    this.plane.add(this.bars);
    stage.scene.add(this.plane);
  }
  hide() { this.plane.visible = false; }
  draw(values: Float32Array, strength: number, phase: number, kick: number, snare: number, fold: number) {
    const mesh = this.bars, r = this.radius * (1 + .042 * kick);
    this.plane.visible = true;
    this.plane.quaternion.copy(this.stage.camera.quaternion);
    if (this.crystal) {
      const tilt = .91 + .18 * Math.sin(.14 * phase);
      mesh.rotation.set(tilt + (Math.PI*.5-tilt)*fold, .08*(1-fold), -.25*(1-fold), 'ZXY');
      mesh.rotateZ(.083 * phase);
    } else mesh.rotation.set(.72 + .38 * Math.sin(.14 * phase), .26, .083 * phase);
    mesh.material.opacity = strength * (this.crystal ? .69 : 1);
    for (let i = 0; i < mesh.count; i++) {
      const b = i % (2 * BANDS);
      const level = values[b < BANDS ? b : 2 * BANDS - b - 1];
      const a = i * TAU / mesh.count, x = Math.cos(a), y = Math.sin(a);
      const bar = r * (.012 + (i % 4 ? .32 : .48) * level * level + snare * .037);
      this.matrix.makeRotationZ(a).scale(this.scale.set(bar, r * (i % 4 ? .009 : .015), .008 * r));
      mesh.setMatrixAt(i, this.matrix.setPosition(x * (r + bar / 2), y * (r + bar / 2), 0));
      mesh.setColorAt(i, this.tint.copy(this.palette.signal).lerp(this.palette.paper, i % 8 ? level * .62 : .94)
        .multiplyScalar(.3 + 1.6 * level + .44 * kick));
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor!.needsUpdate = true;
  }
}

export class MusicLayer {
  private readonly orbits = new Map<SceneId, SpectrumOrbit>();
  private readonly bands = new Float32Array(BANDS);
  mount(id: 'core' | 'rail', scene?: MvScene) {
    if (scene) this.orbits.set(id, new SpectrumOrbit(scene, id === 'core' ? 2.04 : 4.82, this.palette, id === 'core'));
  }

  readonly group = new THREE.Group();
  private rig: LyricRig;
  private camera = new THREE.PerspectiveCamera();
  private fft = new RealFFT(SIZE);
  private window = hann(SIZE);
  private samples = new Float32Array(SIZE);
  private power = new Float32Array(SIZE / 2 + 1);
  private edges: number[];
  private foldedShot?: Shot;
  private foldHasWords = false;
  private shade: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  constructor(private music: Music, private audio: Stereo, private palette: Palette, private lyrics: LyricTrack) {
    this.edges = Array.from({ length: BANDS + 1 }, (_, i) => Math.min(SIZE/2, Math.round(i + 2 + 8000 * SIZE / audio.rate * (i / BANDS) ** 2.9)));
    this.rig = new LyricRig(palette, 'hook');
    this.rig.place = (root, state, t) => {
      // The line rig owns arrival, drift and hand-off across the whole rapid run.
      const side = state.index % 2 ? -1 : 1;
      root.position.set(side * .036 * Math.min(1, (this.rig.frame?.vw ?? 2) / 2), -.47, .1);
      root.rotation.z = side * .009;
      root.scale.setScalar(.86 + .009 * music.recoil('kick', t));
      return 1;
    };
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(2,2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, depthTest: false, uniforms: { amount: { value: 1 }, words: { value: 0 } },
      vertexShader: 'varying vec2 p;void main(){p=position.xy; gl_Position=vec4(p,.9,1.);}',
      fragmentShader: `varying vec2 p;uniform float amount,words;
        void main(){float a=max(smoothstep(.74,1.,abs(p.x))*.48,smoothstep(.48,.96,-p.y)*.64);
        float text=(1.-smoothstep(.075,.35,abs(p.y+.48)))*(1.-smoothstep(.31,.92,abs(p.x)));
        gl_FragColor=vec4(.002,.003,.006,max(a*amount,.84*words*text));}`,
    }));
    this.shade.renderOrder = -4;
    this.group.add(this.shade, this.rig.group);
  }

  ownsLyrics(s: Shot): boolean {
    return !skip.has(s.scene) && (!!s.rapid || s.scene === 'core' || s.scene === 'rail');
  }

  draw(t: number, s: Shot, aspect: number, opacity: number, lines: LineBatch, height: number) {
    for (const orbit of this.orbits.values()) orbit.hide();
    this.group.visible = !skip.has(s.scene) && opacity > .001;
    if (!this.group.visible) return;
    const m = this.music, a = this.audio, rig = this.rig;
    const big = this.ownsLyrics(s);
    let { beats, spectrum, wave } = musicCues(m, s.section, t);
    const progress = s.variant === 'fold' || s.variant === 'depart' ? m.visual.progress(t, s.start, s.end) : 0;
    const fold = s.scene === 'core' && s.variant === 'fold' ? progress*progress*(3-2*progress) : 0;
    if (fold > 0) {
      // A hand-timed line can overlap an instrumental section. Pick the trace
      // lane for the entire camera move so it cannot jump when a word enters.
      if (this.foldedShot !== s) {
        this.foldedShot = s;
        this.foldHasWords = this.lyrics.lines.some(l => l.end + this.lyrics.tail >= s.start && l.start - this.lyrics.lead < s.end);
      }
      spectrum = Math.sin(Math.PI * fold) * Math.min(1,m.env('rms',t)*2.5);
      wave = Math.max(wave,fold);
      beats = 0;
    }
    if (s.scene === 'rail' && s.variant === 'depart') {
      const fade = (1-progress)**3;
      beats *= fade; spectrum *= fade; wave *= fade;
    }
    const active = Math.max(beats, spectrum, wave);
    this.shade.material.uniforms.amount.value = opacity * active;
    const caption = big && this.lyrics.visible(t).length > 0;
    this.shade.material.uniforms.words.value = caption ? opacity : 0;
    rig.group.visible = big;
    if (big) {
      rig.frame = { vh: 2, vw: aspect * 1.92 };
      rig.update(this.camera, this.lyrics, t, aspect, s.section.energy);
    }
    if (active < .005) return;
    const { signal, paper } = this.palette;
    const gain = opacity * (big ? 1 : .64), px = Math.min(2.3, Math.max(.65, height / 760));
    const line = (x: number, y: number, u: number, v: number, width: number, col: THREE.Color, alpha: number) => {
      const k = gain * alpha;
      lines.seg(x, y, 0, u, v, 0, width * px, col.r*k, col.g*k, col.b*k);
    };
    const kick = m.pulse('kick', t, .18), snare = m.pulse('snare', t, .12);
    const thump = m.recoil('kick', t), catchSnare = m.recoil('snare', t, .22);
    const frame = Math.round(t * a.rate), margin = aspect * .934;
    const sc = Math.min(1, aspect);
    if (spectrum > .005) {
      for (let i=0; i<SIZE; i++) {
        const j = frame + i - SIZE / 2;
        this.samples[i] = ((a.left[j] ?? 0) + (a.right[j] ?? 0)) * this.window[i] / 65536;
      }
      this.fft.power(this.samples, this.power);
      const orbit = s.variant === 'macro' || aspect < .86 ? undefined : this.orbits.get(s.scene);
      // A projected orbit replaces both side meters, using the same FFT. Keep meters on close-ups.
      for (let i=0; i<BANDS; i++) {
        let power = 0;
        for (let j=this.edges[i]; j<this.edges[i+1]; j++) power = Math.max(power, this.power[j]);
        const db = 10 * Math.log10(power + 1e-9) - 48;
        const value = Math.min(1, Math.max(0, (db + 64 + 12*i/BANDS) / 58));
        if (orbit) { this.bands[i] = value; continue; }
        const y = -.56 + i * 1.08 / BANDS;
        for (const side of [-1,1]) {
          const x = side*margin, end = x - side*sc*(.008 + value**2*(.15+kick*.07));
          line(x,y,end,y,3.1,i%8===0 ? signal : paper,spectrum * (.26 + .68*value));
          if (value > .27) {
            const tip = end - side*sc*(.012+.042*snare);
            line(tip,y,tip-side*.011*sc,y,3.1,signal,1.6*spectrum);
          }
        }
      }
      orbit?.draw(this.bands, gain * spectrum, m.visual.position(t), thump, catchSnare, fold);
    }
    // Two live traces sweep towards the center. The channels use the same time window.
    const width = Math.round(.052 * a.rate), center = .136 * sc * (1-fold);
    // Keep the moving trace away from a sung line during the hand-off.
    const baseline = this.foldHasWords && fold > 0 ? -.81 : -.776 * (1-fold), span = margin*(1-.67*fold);
    for (const side of [-1,1]) {
      const channel = side < 0 ? a.left : a.right;
      let x0 = side*span, y0 = baseline;
      for (let i=1; wave > .005 && i<=180; i++) {
        const u = i/180, x = side*(span*(1-u)+center*u);
        const amp = (channel[frame-Math.round(width*(1-u))] ?? 0) / 32768;
        const y = baseline + amp * (.092+.035*kick) * Math.sin(Math.PI*u);
        line(x0,y0,x,y,1.65,paper,.88*wave);
        x0=x; y0=y;
      }
      if (beats < .005) continue;
      const edge = side*margin;
      line(edge,-.86,side*center,-.86,1,paper,.2*beats);
      const pos = m.visual.position(t);
      for (let i=0;i<24;i++) {
        const u=(i+(pos-Math.floor(pos)))/24;
        const x=side*(margin*(1-u)+center*u);
        const main=(Math.floor(pos)-i)%4===0;
        line(x,-.86,x,-.86+(main ? .046 : .013),main?2:1,main?signal:paper,beats*(main ? 1.4 : .46));
      }
      // Snare brackets contract around the picture. Clear the lyric baseline and the HUD.
      const x=side*(margin-.056*catchSnare*sc);
      for(const y of [-.625,.59]) {
        line(x,y,x-side*(.066+.09*catchSnare)*sc,y,2.4,paper,.8*beats);
        line(x,y,x,y-Math.sign(y)*.05,2.4,paper,.8*beats);
      }
    }
    if (beats < .005) return;
    const turn=m.visual.position(t)/4;
    for(let i=0;i<48;i++){
      const angle=TAU*i/48, x=Math.sin(angle), y=Math.cos(angle);
      const d=(turn-i/48+100)%1;
      const r=(.069+.028*thump)*sc, len=(i%12===0 ? .03 : .012)*sc;
      line(r*x,-.78+r*y,(r+len)*x,-.78+(r+len)*y,2.2,d<.23?signal:paper,beats*(d<.23 ? 1.8 : .44));
    }
    for(let i=0;i<4;i++){
      const r=(.021+.028*thump)*sc, a=TAU*(i/4+turn);
      line(r*Math.sin(a),-.78+r*Math.cos(a),r*Math.cos(a),-.78-r*Math.sin(a),2.6,paper,beats*(.9+kick));
    }
  }
}
