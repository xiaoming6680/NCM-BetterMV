// PlayProgress normally comes every ~31 ms, but the native client can queue many callbacks and
// deliver them within a few milliseconds. Keep rendering on a monotonic time base between samples.
// An old point in a burst must not recalibrate the clock as though the listener had sought back.
const START_MS = 200;
const COAST_MS = 1250;
const GAIN = 0.02;

export class ProgressClock {
  /** Song time minus wall time (seconds), while playing. */
  private lead = 0;
  /** Wall time (ms) the clock may run on from: the last event, seek or resume. */
  private wall = -START_MS;
  private coast = START_MS;
  private behindSince = -1;
  private closestLead = 0;
  private anchor = -1e9;
  private lastEvent = -1e9;
  /** 'asked': we sent a pause and hold already; 'yes': NetEase reported it. */
  private paused: 'no' | 'asked' | 'yes' = 'no';
  private pausedAt = 0;
  /** The song time held while paused. */
  private held = 0;
  /** Consecutive events with a steadily moving position (NetEase is playing, whatever we think). */
  private advancing = 0;
  private advancingSince = 0;
  private lastReported = 0;
  playId = '';
  /** How much later the sound is heard than NetEase reports it, in seconds (the latency setting; Bluetooth ≈ 0.2). */
  offset = 0;

  onProgress = (playId: string, seconds: number): void => {
    if (!Number.isFinite(seconds)) return;
    const now = performance.now();
    const reported = seconds + 0.005;
    const step = reported - this.lastReported;
    this.advancing = playId === this.playId && step > 0.004 && step < 0.2 ? this.advancing + 1 : 0;
    this.lastReported = reported;
    if (this.paused !== 'no') {
      // A single queue can contain more than 20 callbacks. Require sustained motion in real time
      // before recovering from a missing PlayState, even when the queue arrives long after pause.
      if (this.advancing === 1) this.advancingSince = now;
      const moving = this.advancing >= 20 && now - this.advancingSince >= 450;
      const unanswered = this.paused === 'asked' && now - this.pausedAt >= 1000;
      if (!moving && !unanswered) {
        if (playId !== this.playId || (!this.advancing && Math.abs(reported - this.held) > 0.25)) {
          this.held = reported;
          this.playId = playId;
        }
        return;
      }
      this.paused = 'no';
      this.lastEvent = -1e9;
    }
    const error = reported - (this.lead + now / 1000);
    const fresh = playId !== this.playId || now - this.lastEvent > COAST_MS;
    // Identical reports during buffering are not evidence that audio is still moving.
    if (this.lastEvent >= 0 && playId === this.playId && step === 0) return;
    if (fresh || step < -0.04 || error > 0.25) {
      this.anchor = now;
      this.coast = START_MS;
      this.behindSince = -1;
      this.lead = reported - now / 1000;
    } else {
      if (step > 0) this.coast = COAST_MS;
      if (error < -0.04) {
        // A delayed callback still reports a forward step. Wait for the tail of the queue.
        // A real interruption leaves *every* sample behind, so the wait must be bounded.
        const sample = reported - now / 1000;
        if (this.behindSince < 0) {
          this.behindSince = now;
          this.closestLead = sample;
        } else this.closestLead = Math.max(this.closestLead, sample);
        if (now - this.behindSince >= COAST_MS) {
          this.lead = this.closestLead;
          this.behindSince = -1;
        }
      } else {
        this.behindSince = -1;
        // The first callback after opening/seeking may itself be the oldest in a queue.
        if (now - this.anchor < COAST_MS && error > 0.015) this.lead = reported - now / 1000;
        else if (error >= -0.025) this.lead += error * GAIN;
      }
    }
    this.wall = now;
    this.lastEvent = now;
    this.playId = playId;
  };

  /** NetEase's PlayState event: (playId, "<playId>|<action>|…", state), state 1 = playing. */
  onState = (_playId: string, _info: string, state: number): void => {
    if (Number(state) === 1) this.resume();
    else { this.pause(); this.paused = 'yes'; }
  };

  /** Hold the frame now (we are about to pause NetEase). */
  pause(): void {
    if (this.paused !== 'no') return;
    this.held = this.time();
    this.advancing = 0;
    this.paused = 'asked';
    this.pausedAt = performance.now();
  }

  /** Let go of a hold; the clock starts again from where it held, and the next PlayProgress puts it in step. */
  resume(): void {
    if (this.paused === 'no') return;
    this.paused = 'no';
    const now = performance.now();
    this.coast = START_MS;
    this.lead = this.held - now / 1000;
    this.wall = now;
    this.lastEvent = -1e9;
  }

  /** Jump to a song time right away (a seek we asked for; NetEase's next event confirms it). */
  seek(seconds: number): void {
    const now = performance.now();
    if (this.paused !== 'no') { this.held = seconds; return; }
    this.coast = START_MS;
    this.lastEvent = -1e9;
    this.lead = seconds - now / 1000;
    this.wall = now;
  }

  get playing(): boolean { return this.paused === 'no' && performance.now() - this.lastEvent < Math.max(350, this.coast); }

  /** Song id from the play id ("<songId>_<random>"). */
  get songId(): number { return Number(this.playId.split('_')[0]) || 0; }

  /** The song position NetEase is playing (for the progress bar and seeking). */
  time(): number {
    if (this.paused !== 'no') return this.held;
    return this.lead + Math.min(performance.now(), this.wall + this.coast) / 1000;
  }

  /** The song time to draw: what is being heard, so the picture waits out the output's latency. */
  now(): number { return this.time() - this.offset; }
}
