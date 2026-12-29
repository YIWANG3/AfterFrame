// The one curve the interruptible motions share: a critically damped spring.
// It never overshoots, looks settled after about 220 ms, and a new target
// picks up at the speed it already has, so turning back half-way is smooth.
const OMEGA = 30;

export const reducedMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

export class Spring {
  // `eps`: how close counts as there, in the value's own unit.
  constructor(x, eps = 0.0008) {
    this.x = x;
    this.t = x;
    this.v = 0;
    this.eps = eps;
  }

  get busy() {
    return this.x !== this.t || this.v !== 0;
  }

  set(x) {
    this.x = x;
    this.t = x;
    this.v = 0;
  }

  // Exact for any `dt` (seconds), so a late frame lands where it should.
  step(dt) {
    if (!this.busy) return;
    const a = this.x - this.t;
    const j = (this.v + OMEGA * a) * dt;
    const e = Math.exp(-OMEGA * dt);
    this.x = this.t + (a + j) * e;
    this.v = (this.v - OMEGA * j) * e;
    if (Math.abs(this.x - this.t) < this.eps && Math.abs(this.v) < this.eps * 20) this.set(this.t);
  }
}
