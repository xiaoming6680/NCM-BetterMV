import * as THREE from 'three';
import { crystalCues, crystalOpening } from '../director/crystal.ts';
import { LyricRig } from './lyricRig.ts';
import { rng, type FrameCtx, type MvScene, type SceneInit } from './types.ts';

const TAU = Math.PI * 2;
const basic = (color: THREE.Color) => new THREE.MeshBasicMaterial({ color });
const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

// Stationary geometry batched by material. Only the parent rigs move.
class Parts {
  matrices: THREE.Matrix4[] = [];
  add(x: number, y: number, z: number, w: number, h: number, d: number, roll = 0) {
    this.matrices.push(new THREE.Matrix4().makeRotationZ(roll).scale(v(w, h, d)).setPosition(x, y, z));
  }
  build(parent: THREE.Object3D, material: THREE.Material) {
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, this.matrices.length);
    this.matrices.forEach((a, i) => m.setMatrixAt(i, a));
    m.frustumCulled = false;
    parent.add(m);
    return m;
  }
}

abstract class Stage implements MvScene {
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.PerspectiveCamera(52, 1, .06, 480);
  readonly ink: THREE.Color;
  readonly light: THREE.Color;
  readonly paper: THREE.Color;
  private rig: LyricRig;
  constructor(init: SceneInit) {
    const p = init.palette;
    this.ink = p.ink.clone().multiplyScalar(.25);
    this.paper = p.paper.clone().multiplyScalar(1.4);
    // Limit bright covers before bloom, keeping the cover hue.
    const luminance = .2126*p.signal.r + .7152*p.signal.g + .0722*p.signal.b;
    this.light = p.signal.clone().multiplyScalar(Math.min(1.55, .58/Math.max(.01, luminance)));
    this.rig = new LyricRig(p, 'caption');
    this.scene.background = this.ink;
    this.scene.add(this.rig.group);
    this.resize(init.aspect);
  }
  resize(aspect: number) { this.camera.aspect = aspect; this.camera.updateProjectionMatrix(); }
  protected finish(ctx: FrameCtx, roll: number, fov: number) {
    const c = this.camera;
    c.rotateZ(roll);
    c.fov = fov + Math.max(0, 1 - ctx.aspect) * 32;
    c.updateProjectionMatrix();
    this.rig.update(c, ctx.lyrics, ctx.t, ctx.aspect, ctx.shot.section.energy);
    ctx.fx.vignette = .52;
    ctx.fx.bloom = .32;
  }
  abstract update(ctx: FrameCtx): void;
}

// Split crystal. Two cut faces share one fault plane. The facets are solid geometry,
// including the broken interior, so a bank or a close pass actually reveals a different side.
function crystalHalf(side: number) {
  const points: number[] = [], bary: number[] = [], faces: number[] = [];
  const rand = rng(side > 0 ? 7561 : 8933);
  const face = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, inside = false) => {
    points.push(...a.toArray(), ...b.toArray(), ...c.toArray());
    bary.push(1,0,0, 0,1,0, 0,0,1);
    const id = rand() + (inside ? 1 : 0);
    faces.push(id,id,id);
  };
  const n = 9, base: THREE.Vector3[] = [], shoulder: THREE.Vector3[] = [];
  for (let i=0; i<n; i++) {
    const a = TAU * i / n, r = .84 + .12 * Math.sin(3*a + 1.1);
    const x = r * Math.cos(a), z = .87 * r * Math.sin(a);
    // Identical, slightly jagged rim on both pieces. No cracks at rest.
    base.push(v(x, .17*x + .08*z + .032*Math.sin(5*a+.6), z));
    const b = a + .18 * side, w = r * (.7 + .2*rand());
    shoulder.push(v(w*Math.cos(b), side*(.32+.55*rand())+.24*x, .87*w*Math.sin(b)));
  }
  const tip = v(.18*side, side*1.91, -.12*side), center = v(0,side*.19,0);
  for (let i=0; i<n; i++) {
    const j=(i+1)%n;
    face(base[i], base[j], center, true);
    face(base[i], shoulder[i], base[j]);
    face(shoulder[i], shoulder[j], base[j]);
    face(shoulder[i], tip, shoulder[j]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(points,3));
  g.setAttribute('bary',new THREE.Float32BufferAttribute(bary,3));
  g.setAttribute('facet',new THREE.Float32BufferAttribute(faces,1));
  g.computeVertexNormals();
  return g;
}

export class CoreStage extends Stage {
  private readonly body = new THREE.Group();
  private readonly cues: Float64Array;
  private readonly opening = { value: 0 };
  private readonly crown = new THREE.Group();
  private readonly foot = new THREE.Group();
  private readonly sparks = new THREE.Group();
  private readonly dust = new THREE.Group();
  private readonly flare: THREE.Mesh;
  private readonly phase = { value: 0 };
  private readonly hit = { value: 0 };
  private readonly glare = { value: 0 };
  private readonly dim = { value: 1 };
  private readonly tint: THREE.Color;
  private readonly cold: THREE.Color;
  private readonly arc = new THREE.Group();

  constructor(init: SceneInit) {
    super(init);
    this.cues = crystalCues(init.music);
    this.tint = this.light.clone();
    this.cold = new THREE.Color(.17,.44,.94).lerp(init.palette.accent,.18);
    const uniforms = { signal: { value: this.light }, paper: { value: this.paper },
      phase: this.phase, hit: this.hit, glare: this.glare, dim: this.dim, opening: this.opening };
    const header = `uniform vec3 signal,paper; uniform float phase,hit,glare,dim,opening;`;
    const glass = new THREE.ShaderMaterial({
      side: THREE.DoubleSide, uniforms,
      vertexShader: `
        attribute vec3 bary;
        attribute float facet;
        varying vec3 eye, norm, p, bc;
        varying float id;
        void main() {
          vec4 q = modelViewMatrix * vec4(position,1.);
          eye=-q.xyz; p=position; bc=bary; id=facet; norm=normalMatrix*normal;
          gl_Position=projectionMatrix*q;
        }`,
      fragmentShader: header+`
        varying vec3 eye,norm,p,bc;
        varying float id;
        void main() {
          vec3 e=normalize(eye), n=normalize(norm);
          if(dot(e,n)<0.) n=-n;
          vec3 r=reflect(-e,n);
          float salt=fract(id);
          float depth=abs(p.y-.17*p.x-.08*p.z);
          float bevel=min(bc.x,min(bc.y,bc.z));
          float px=max(.0002,fwidth(bevel));
          float edge=1.-smoothstep(.0001,.001+px*.87,bevel);
          // Reflections of tall luminous slits and a much softer overhead strip.
          float slab=r.x+.34*r.y+.065*sin(phase*.7)+.25*p.x;
          float shine=exp(-abs(slab-.28)*16.)+.4*exp(-abs(slab+.67)*36.);
          float key=smoothstep(.2,.87,r.y+.18*r.x+.28*p.z);
          float fres=pow(clamp(1.-dot(e,n),0.,1.),4.);
          float split=sin(3.4*p.y+7.*p.x+4.*r.z+salt*9.+phase*.36);
          float inner=pow(max(0.,split),12.)*(.16+salt*.46);
          float grain=sin((p.y*1.2+p.z*.25+p.x*2.+salt)*86.);
          float fire=exp(-depth*(3.6+1.8*salt))*(.25+salt*1.2+hit)*(.22+.78*opening);
          vec3 silver=paper*vec3(.77,.87,1.);
          vec3 col=silver*(.002+.007*salt+(.18*key+.46*shine+.15*fres)*(.56+.44*salt));
          col+=signal*(.009+.22*inner+.033*(1.+grain)*shine+fire*(.46+inner)+.32*fres);
          col+=paper*(.75*pow(shine*.7,4.)+.06*inner+.18*fire*fire);
          col+=edge*(silver*(.035+.3*key+.13*salt)+signal*(.065+.48*fire+.15*glare));
          if(id>1.) col+=signal*(.63+1.5*salt+hit)+paper*(.11+.65*glare);
          gl_FragColor=vec4(col*dim,1.);
        }`,
    });
    this.crown.add(new THREE.Mesh(crystalHalf(1),glass));
    this.foot.add(new THREE.Mesh(crystalHalf(-1),glass));
    this.body.add(this.crown,this.foot,this.sparks,this.arc);
    this.scene.add(this.body,this.dust);

    // Thin, broken arcs leave the broad silhouette and the crack legible.
    const line = new THREE.MeshBasicMaterial();
    line.color = this.light;
    const random = rng(init.seed ?? 1);
    for (let i=0;i<4;i++) {
      const band = new THREE.Mesh(new THREE.TorusGeometry(1.54+.113*i, .004+(i%2)*.003, 4, 126, TAU*(.38+.06*i)),line);
      band.rotation.set((i-1.5)*.08, .14*(i-1.5), 2.6*i, 'YXZ');
      this.arc.add(band);
    }
    // Facets around the seam move with the opening, batched into a single mesh.
    const chips = new THREE.OctahedronGeometry(1);
    const vertices:number[]=[], coords:number[]=[], ids:number[]=[];
    const pt=v(0,0,0), q=new THREE.Quaternion();
    for(let i=0;i<56;i++) {
      const a=random()*TAU, r=1.05+random()**2*1.65, size=.015+.14*random()**4;
      const origin=v(r*Math.cos(a),(random()-.5)*(r-.32)*1.26,r*Math.sin(a));
      q.setFromEuler(new THREE.Euler(random()*2-1,-a,random()*.8-.4));
      for(let k=0;k<chips.attributes.position.count;k+=3) {
        const id=random();
        for(let j=0;j<3;j++) {
          pt.fromBufferAttribute(chips.attributes.position,k+j);
          pt.set(pt.x*.47,pt.y*1.65,pt.z*.34).multiplyScalar(size).applyQuaternion(q).add(origin);
          vertices.push(pt.x,pt.y,pt.z);
          ids.push(id);
        }
        coords.push(1,0,0, 0,1,0, 0,0,1);
      }
    }
    chips.dispose();
    const shell=new THREE.BufferGeometry();
    shell.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3));
    shell.setAttribute('bary',new THREE.Float32BufferAttribute(coords,3));
    shell.setAttribute('facet',new THREE.Float32BufferAttribute(ids,1));
    shell.computeVertexNormals();
    this.sparks.add(new THREE.Mesh(shell,glass));

    const dust=new Parts();
    for(let i=0;i<720;i++) {
      const a=random()*TAU, r=1.65+random()*13, size=.004+.017*random()**5;
      dust.add(Math.cos(a)*r,(random()-.5)*10,Math.sin(a)*r,size*2,size,size,a);
    }
    dust.build(this.dust,basic(this.paper.clone().multiplyScalar(.67)));

    // A light source in the fault plane. Its image is occluded by both crystal halves.
    this.flare=new THREE.Mesh(new THREE.PlaneGeometry(96,96),new THREE.ShaderMaterial({
      uniforms, depthWrite:false, transparent:true, side:THREE.DoubleSide,
      vertexShader:`varying vec2 uvLight;
        void main(){uvLight=position.xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:header+`
        varying vec2 uvLight;
        float hash(vec2 p) { vec3 v=fract(p.xyx*.1031);v+=dot(v,v.yzx+33.33);return fract((v.x+v.y)*v.z); }
        float fog(vec2 p) {
          vec2 u=fract(p);u=u*u*(3.-2.*u);vec2 i=floor(p);
          return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
        }
        void main(){
          vec2 p=uvLight;
          float r=length(p),y=abs(p.y);
          float cloud=fog(p*1.5+.09*phase)+.52*fog(3.7*p-.07*phase)+.24*fog(14.*p);
          float wind=fog(normalize(p+vec2(.0001))*33.+phase*.15);
          float ray=exp(-y*49.-.4*r)+.46*exp(-y*7.-.97*r);
          float beam=exp(-y*158.-.55*r);
          vec3 c=signal*((.049+.47*exp(-2.6*y))*(.15+cloud)*exp(-.43*r)+(.4+.63*wind)*exp(-1.8*r));
          c+=signal*(.64+glare)*ray*opening;
          c+=paper*(beam*(.57+1.3*glare)+(.22+.68*hit)*exp(-r*4.5))*opening;
          gl_FragColor=vec4(vec3(.0015,.002,.004)+dim*c,1.);
        }`,
    }));
    this.flare.renderOrder=-5;
    this.scene.add(this.flare);
  }

  update(ctx: FrameCtx) {
    const { t, music: m, shot } = ctx, c=this.camera;
    const k=m.pulse('kick',t,.17), sn=m.pulse('snare',t,.14), b=m.visual.position(t);
    const p=m.visual.progress(t,shot.start,shot.end), clock=b*.5;
    const folding=shot.variant==='fold', intro=folding||shot.variant==='detail';
    const fold=folding?p*p*(3-2*p):0;
    this.phase.value=b;
    this.hit.value=k;
    this.glare.value=sn;
    this.dim.value=(1-.99*fold*fold)*(shot.variant==='macro'||shot.variant==='detail' ? .58 : .83);
    this.light.copy(intro?this.cold:this.tint);
    this.body.rotation.set(.12*Math.sin(.49*clock),.12*Math.cos(.31*clock),-.24+.09*Math.sin(.31*clock));
    this.body.scale.set(1,1-.995*fold,1);
    this.body.visible=fold<.978;
    this.dust.visible=fold<.94;
    const open = this.opening.value = crystalOpening(this.cues,t)*(1-fold);
    const gap=.36*open;
    this.crown.position.y=gap; this.foot.position.y=-gap;
    this.crown.rotation.y=b*.172;
    this.foot.rotation.y=b*.172-.12*open;
    this.arc.rotation.set(Math.PI*.5-.19,.13,b*.24,'YXZ');
    this.sparks.rotation.y=-.13*b;
    this.sparks.scale.setScalar(.82+.21*open+.074*m.recoil('kick',t,.34));
    this.dust.rotation.y=.022*b;
    let roll=0, fov=48;
    const a=.32*Math.sin(clock*.47);
    switch(shot.variant) {
      case 'detail': c.position.set(1.6-p*.54,.71,1.7+p*2.3); c.lookAt(.29,.39,0); roll=-.62+p*.42; fov=43; break;
      case 'fold': c.position.set(.52*(1-p),.65*(1-p),5.3+6*p); c.lookAt(0,0,0); roll=-.16*(1-p); this.body.rotation.z*=1-fold; break;
      case 'macro': c.position.set(1.32,.38+.29*p,2.35+.67*p); c.lookAt(.12,.18,0); roll=-.52; fov=44; break;
      case 'rim': c.position.set(4.85,.36+p*.86,2.9-1.51*p); c.lookAt(0,.18,0); roll=.27; fov=56; break;
      case 'axis': c.position.set(.15,6.1-1.2*p,2.4); c.lookAt(0,0,0); roll=.23*b; break;
      case 'bank': c.position.set(-3.6,-2.6,3.7+p); c.lookAt(.34,.12,0); roll=-.84; fov=55; break;
      default: c.position.set(2*a,.36+.75*Math.cos(clock*.47),8.3-1.9*p); c.lookAt(0,0,0); roll=a;
    }
    this.finish(ctx,roll,fov-1.4*open);
    this.flare.quaternion.copy(c.quaternion);
    this.flare.rotateZ(-roll+this.body.rotation.z*.61);
    ctx.fx.grain=.016;
  }
}

// An eclipsed star seen through a warped accretion disc. Camera-facing corona at
// the origin occludes the rear arcs. The streamers are actual orbiting surfaces.
export class RailStage extends Stage {
  private sun: THREE.Mesh;
  private motes = new THREE.Group();
  private clock = { value: 0 };
  private impact = { value: 0 };
  private flare = { value: 0 };
  constructor(init: SceneInit) {
    super(init);
    const uniforms = { ink: { value: this.ink }, signal: { value: this.light }, white: { value: this.paper },
      clock: this.clock, impact: this.impact, flare: this.flare };
    const header = `
      uniform vec3 ink,signal,white;
      uniform float clock,impact,flare;
      float hash(vec2 p) {vec3 p3=fract(p.xyx*.1031);p3+=dot(p3,p3.yzx+33.33);return fract((p3.x+p3.y)*p3.z);}
      float mist(vec2 p) {
        vec2 u=fract(p); u=u*u*(3.-2.*u); vec2 i=floor(p);
        return mix(mix(hash(i),hash(i+vec2(1,0)),u.x),mix(hash(i+vec2(0,1)),hash(i+1.),u.x),u.y);
      }`;
    this.sun = new THREE.Mesh(new THREE.PlaneGeometry(120,120),new THREE.ShaderMaterial({
      uniforms, transparent:true, depthWrite:false,depthTest:false,
      vertexShader:`varying vec2 uvSun; void main(){uvSun=position.xy/4.1;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
      fragmentShader:header+`
        varying vec2 uvSun;
        void main(){
          vec2 p=uvSun; float r=length(p), d=r-1.;
          vec2 dir=p/max(.001,r);
          float crown=pow(max(0.,dot(dir,normalize(vec2(.66,.8)))),4.);
          float sunspot=length(p-vec2(.638,.77));
          float smoke=mist(4.*p+.08*clock)+.52*mist(10.*p-.09*clock)+.27*mist(28.*p);
          float wind=mist(67.*dir+.28*clock+2.*r)+.48*mist(205.*dir+clock);
          float beam=exp(-abs(p.y-.77+.07*(p.x-.638))*137.)*exp(-abs(p.x-.638)*1.6);
          float rim=1.-smoothstep(.001,.002+fwidth(r),abs(d)-.0025);
          vec3 halo=signal*(.056+1.55*crown)*(.47+.58*smoke)*exp(-max(d,0.)*(2.3+.66*wind));
          vec3 col=ink*.16+vec3(.002,.002,.004)+halo+signal*(.035+.033*smoke)*exp(-.7*abs(p.y));
          col+=signal*(.7+crown)*(.45+wind)*exp(-16.*abs(d));
          col=mix(ink*.12+signal*.014*(1.+dir.x)*r,col,smoothstep(-.15,0.,d));
          col+=white*(.28+3.*crown)*rim+white*(.02+.56*crown)*exp(-abs(d)*62.);
          col+=white*(.6+flare*1.8)*(.32*beam+1.8*exp(-sunspot*13.));
          gl_FragColor=vec4(col,1.);
        }`,
    }));
    this.sun.renderOrder=-6;
    this.scene.add(this.sun);
    const blade = new THREE.ShaderMaterial({
      uniforms, side:THREE.DoubleSide, transparent:true, depthWrite:true,
      vertexShader:header+`
        attribute float band;
        varying vec3 path;
        varying float lit;
        void main(){
          float a=uv.x*6.283185, b=band;
          float u=uv.y, w=.83+.55*cos(1.7*b);
          float r=5.45+1.32*b+w*(u-.5);
          float phi=a+.081*clock+.16*b;
          float t=sin(phi*2.+.24*b);
          float y=-1.35+.182*r*cos(phi)+(.8+.043*r)*t+.24*sin(b*3.+phi);
          y+=w*(u-.5)*(.82*cos(phi*3.+b)+.28)+impact*.25*sin(phi*3.);
          vec3 point=vec3(r*sin(a),y,r*cos(a));
          lit=.5+.5*cos(phi*3.+.72*b+u*.9);
          path=vec3(a,u,b);
          gl_Position=projectionMatrix*modelViewMatrix*vec4(point,1.);
        }`,
      fragmentShader:header+`
        varying vec3 path;
        varying float lit;
        void main(){
          float a=path.x,u=path.y,b=path.z;
          float edge=min(u,1.-u);
          float aa=max(.001,fwidth(u));
          float lip=1.-smoothstep(.006,.013+aa,edge);
          float angle=a*4.-clock*1.9+3.1*b;
          float stream=pow(max(.0001,cos(angle)),8.);
          float thin=1.-smoothstep(.007,.009+aa,abs(u-.88));
          float striation=.5+.5*sin(u*165.+sin(angle));
          float gold=smoothstep(.1,.88,lit);
          float gloss=pow(clamp(lit,.0001,1.),12.);
          vec3 col=ink*.38+vec3(.003,.003,.007);
          col+=signal*(.018+gold*.15+.43*gloss+.25*stream)*(.6+u*.5+striation*.17);
          col+=white*(.045*gloss+pow(clamp(lit,.0001,1.),43.)*.42)*u;
          col+=signal*(lip+.26*thin)*(.26+gold+.84*impact);
          col+=white*(.05+gold*1.8)*stream*(lip+thin*.58+.09);
          gl_FragColor=vec4(col,1.);
        }`,
    });
    // One draw for all strips. Place them after the corona, masking just the far side of the star.
    const strip = new THREE.PlaneGeometry(1,1,320,6);
    const rings = new THREE.InstancedBufferGeometry();
    rings.index=strip.index;
    rings.setAttribute('position',strip.attributes.position);
    rings.setAttribute('uv',strip.attributes.uv);
    rings.setAttribute('band',new THREE.InstancedBufferAttribute(Float32Array.from({length:17},(_,i)=>i),1));
    rings.instanceCount=17;
    blade.forceSinglePass=true;
    const disk=new THREE.Mesh(rings,blade);
    disk.frustumCulled=false;
    disk.renderOrder=-2;
    this.scene.add(disk);
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(4.04,96,48),new THREE.MeshBasicMaterial({colorWrite:false}));
    this.scene.add(sphere);
    const dust=new Parts(), random=rng(493);
    for(let i=0;i<1150;i++) {
      const a=random()*TAU,r=4.4+random()*23, size=.006+.023*random()**5;
      dust.add(r*Math.sin(a),(random()-.5)*19,r*Math.cos(a),size*1.7,size,size);
    }
    const stars=basic(this.paper); stars.transparent=true;
    dust.build(this.motes,stars);
    this.scene.add(this.motes);
  }
  update(ctx: FrameCtx) {
    const { t, music:m, shot } = ctx, c=this.camera;
    const k=m.pulse('kick',t,.2), sn=m.pulse('snare',t,.16);
    this.clock.value=m.visual.position(t)*.8;
    this.impact.value=k;
    this.flare.value=sn;
    this.motes.rotation.y=.044*this.clock.value;
    const p=m.visual.progress(t,shot.start,shot.end);
    let radius=21-2*p, height=3.2, az=-.26+.18*p, roll=-.21, bias=-2.8, aim=-1.15, fov=48;
    switch(shot.variant){
      case 'release': {
        const pull=1-Math.exp(-Math.max(0,t-shot.start)*6.2);
        radius=10.2+14*pull+6*p; height=1.5+3.1*p; az=.4*p;
        roll=.02+.21*p; bias=-1.6*p; aim=-.25*p; fov=47;
        break;
      }
      case 'sweep':
        radius=16-3*p; height=.86+2.9*p; az=.12+.92*p;
        roll=-.08-.38*p; bias=2.9-p; aim=-1.58+.8*p; fov=59-7*p; break;
      case 'depart':
        radius=24+18*(1-(1-p)**2); height=12.5-10*p; az=.36-.83*p;
        roll=-.52+.51*p; bias=-3.4*(1-p); aim=-1.1; fov=43+6*p; break;
      case 'ground': radius=15-p; height=1.35; az=.36+.29*p; roll=.12; bias=2.4; aim=.66; fov=57; break;
      case 'bank': radius=19; height=7; az=-1.1-.28*p; roll=.61-.25*p; bias=-4; aim=-2; fov=54; break;
      case 'side': radius=12; height=4; az=1.8+.42*p; roll=-.46; bias=3.2; aim=1; fov=49; break;
      case 'high': radius=10; height=22-4*p; az=2.6+.32*p; roll=.64+.2*p; bias=0; aim=0; fov=65;
    }
    az += .12 * Math.sin(this.clock.value * .42);
    c.position.set(Math.sin(az)*radius,height,Math.cos(az)*radius);
    bias*=Math.min(1,ctx.aspect);
    c.lookAt(bias*Math.cos(az),aim,-bias*Math.sin(az));
    this.sun.quaternion.setFromUnitVectors(v(0,0,1),c.position.clone().normalize());
    this.finish(ctx,roll,fov-2*k);
    ctx.fx.grain=.018;
  }
}
