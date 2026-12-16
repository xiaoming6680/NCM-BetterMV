// Unit step of a damped oscillator evaluated at absolute age, in seconds.
// Adding shifted steps preserves position AND velocity when the target changes.
// The response time is one undamped period, not a hard stop or a frame count.
export function spring(age: number, duration: number, bounce = 0): number {
  if (age <= 0) return 0;
  const u = age / duration;
  if (u >= 2) return 1;
  const z = 1 - Math.min(.45, Math.max(0, bounce)), w = 2 * Math.PI * u;
  const d = Math.sqrt(1 - z*z);
  const tail = Math.exp(-z*w) * (d < 1e-6 ? 1 + w : Math.cos(w*d) + z/d * Math.sin(w*d));
  // End the already tiny tail smoothly so old hits can be discarded exactly.
  const a = Math.max(0, 2*u - 3);
  return 1 - tail * (1 - a*a*(3 - 2*a));
}

// A short push and release. Superpose the return while the spring is still moving.
export function springTap(age: number, duration: number, bounce = .28): number {
  return spring(age, duration, bounce) - spring(age - duration * .23, duration, bounce);
}

// Web Animations in older CEF versions can sample keyframes without CSS linear().
export function springFrames(frame: (progress: number) => Keyframe, bounce: number): Keyframe[] {
  return Array.from({length: 33}, (_, i) => frame(spring(i / 16, 1, bounce)));
}
