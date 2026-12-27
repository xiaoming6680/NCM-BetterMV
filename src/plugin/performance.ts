import type { SceneId } from '../scenes/types.ts';

/** Read the renderer from the MV's own context. Some clients mask the model. */
export function rendererName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : '';
    const m = raw.match(/^ANGLE \([^,]*, (.+?)(?: \(0x[0-9a-f]+\))?(?: Direct3D[^,]*)?, [^,]*\)$/i);
    const name = (m ? m[1] : raw).replace(/\((?:R|TM)\)/gi, '').replace(/\s+GPU$/i, '').replace(/^NVIDIA (?=GeForce|Quadro|RTX|TITAN)/i, '').trim();
    const software = /SwiftShader|llvmpipe|Microsoft Basic Render Driver|Software Rasterizer|\bWARP\b/i.test(raw);
    return (software ? '软件渲染 · ' : '') + name.slice(0, 80);
  } catch { return ''; }
}

export type PlaybackState = '播放中' | '已暂停' | '准备中';
export interface FrameSample {
  state: PlaybackState;
  page: number;
  drawn: number;
  cpuMs: number | null;
  gpuMs: number | null;
  gap: number;
  drawGap: number;
  progressGap: number;
  device: string;
  cap: number;
  ahead: false | 'reading' | 'analysing';
}

/** Counts page callbacks and draws separately. Neither indicates how many images reached the display.
 * No polling or storage. Keep the last slow playback sample through a close/reopen, until the app exits. */
export class PlaybackMeter {
  current: FrameSample | null = null;
  lastPlayback: { sample: FrameSample; at: number } | null = null;
  incident: (FrameSample & { at: number }) | null = null;
  /** Only timing and identifiers. No lyric, song or raw exception text in the settings. */
  fault: { at: number; time: number; scene?: SceneId; type: string; count: number } | null = null;
  private failures = 0;

  /** A skipped or hidden sample must not discard the last fault. */
  frameReady(): void { this.failures = 0; }

  /** Allow two immediate retries. A broken renderer must not spin at the display refresh rate. */
  retryFrame(error: unknown, time: number, scene?: SceneId): boolean {
    this.reset();
    const type = error instanceof TypeError ? 'TypeError' : error instanceof RangeError ? 'RangeError' : 'Error';
    this.fault = { at: Date.now(), time, scene, type, count: ++this.failures };
    return this.failures < 3;
  }

  private start = -1;
  private prev = -1;
  private frames = 0;
  private draws = 0;
  private gap = 0;
  private lastDraw = 0;
  private lastProgress = 0;
  private drawGap = 0;
  private progressGap = 0;
  private cpuMs = 0;
  private gpuMs = 0;
  private gpuFrames = 0;
  private slow = 0;
  private worst: (FrameSample & { at: number }) | null = null;
  private cap = 0;
  private state: PlaybackState = '播放中';

  reset(): void {
    this.start = -1;
    this.slow = 0;
    this.worst = null;
    this.current = null;
  }

  /** Reuse completed timer queries from auto quality. Never wait on the GPU for statistics. */
  gpu(ms: number): void {
    this.gpuMs += ms;
    this.gpuFrames++;
  }

  /** Measure the actual callback gap even if the whole page missed the interval. */
  progress(now: number): void {
    if (this.start < 0 || this.state !== '播放中') return;
    this.progressGap = Math.max(this.progressGap, now - this.lastProgress);
    this.lastProgress = now;
  }

  private startWindow(now: number): void {
    this.drawGap = this.progressGap = 0;
    this.start = this.prev = now;
    this.frames = this.draws = this.gap = this.cpuMs = this.gpuMs = this.gpuFrames = 0;
  }

  tick(now: number, drawMs: number | null, cap: number, device: string, ahead: FrameSample['ahead'], state: PlaybackState): void {
    if (this.start < 0 || this.cap !== cap || this.state !== state) {
      this.reset();
      this.cap = cap;
      this.state = state;
      this.lastDraw = this.lastProgress = now;
      this.startWindow(now);
      return;
    }
    this.frames++;
    this.drawGap = Math.max(this.drawGap, now - this.lastDraw);
    if (state === '播放中') this.progressGap = Math.max(this.progressGap, now - this.lastProgress);
    if (drawMs !== null) {
      this.lastDraw = now;
      this.draws++;
      this.cpuMs += drawMs;
    }
    this.gap = Math.max(this.gap, now - this.prev);
    this.prev = now;
    const elapsed = now - this.start;
    if (elapsed < 1000) return;
    const page = Math.round(this.frames * 1000 / elapsed);
    const drawn = Math.round(this.draws * 1000 / elapsed);
    const cpuMs = this.draws ? Math.round(10 * this.cpuMs / this.draws) / 10 : null;
    const gpuMs = this.gpuFrames ? Math.round(10 * this.gpuMs / this.gpuFrames) / 10 : null;
    this.current = { state, page, drawn, cpuMs, gpuMs, gap: Math.round(this.gap * 10) / 10,
      drawGap: Math.round(this.drawGap), progressGap: Math.round(this.progressGap), device, cap, ahead };
    if (state === '播放中' && drawn > 0) this.lastPlayback = { sample: this.current, at: Date.now() };
    // Respect intentional caps and ignore a single short-lived stall, e.g. opening a menu.
    const threshold = Math.min(60, cap || 60) * 0.75;
    const rate = state === '播放中' ? drawn : page;
    const stall = state === '播放中' && this.drawGap >= Math.max(80, 3000 / (cap || 60));
    if (rate < threshold || stall) {
      this.slow += elapsed;
      // A mixed recovery window should not replace the slowest second with a much healthier one.
      if (!this.worst || rate <= (state === '播放中' ? this.worst.drawn : this.worst.page)) {
        this.worst = { ...this.current, at: Date.now() };
      }
      if (this.slow >= 2000) this.incident = this.worst;
    } else {
      this.slow = 0;
      this.worst = null;
    }
    this.startWindow(now);
  }
}
