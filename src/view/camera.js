// 2D camera: screen = world × k + (x, y).
// Handles zoom about a point, animated fly-to (zooming in log space so it
// feels even at every scale) and inertial panning after a flick.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Camera {
  constructor() {
    this.x = 0;
    this.y = 0;
    this.k = 1;
    this.minK = 0.12;
    this.maxK = 6;
    this.anim = null;
    this.vx = 0; // inertia, px per ms
    this.vy = 0;
    this.w = 1;
    this.h = 1;
  }

  setViewport(w, h) {
    // Keep the world point at the centre fixed on resize/rotation.
    if (this.w > 1 && this.h > 1) {
      this.x += (w - this.w) / 2;
      this.y += (h - this.h) / 2;
    }
    this.w = w;
    this.h = h;
  }

  toWorld(sx, sy) {
    return [(sx - this.x) / this.k, (sy - this.y) / this.k];
  }

  toScreen(wx, wy) {
    return [wx * this.k + this.x, wy * this.k + this.y];
  }

  zoomAt(sx, sy, factor) {
    const k2 = clamp(this.k * factor, this.minK, this.maxK);
    const f = k2 / this.k;
    this.x = sx - (sx - this.x) * f;
    this.y = sy - (sy - this.y) * f;
    this.k = k2;
    this.anim = null;
  }

  panBy(dx, dy) {
    this.x += dx;
    this.y += dy;
    this.anim = null;
  }

  stopInertia() {
    this.vx = this.vy = 0;
  }

  fling(vx, vy) {
    const max = 4;
    this.vx = clamp(vx, -max, max);
    this.vy = clamp(vy, -max, max);
  }

  /**
   * Camera that fits world bounds inside the visible area.
   * @param {{x0,y0,x1,y1}} b  world bounds
   * @param {{top,right,bottom,left}} inset  screen px covered by UI
   */
  fitTarget(b, inset = { top: 0, right: 0, bottom: 0, left: 0 }, pad = 28, maxK = 1.6) {
    const vw = Math.max(40, this.w - inset.left - inset.right - pad * 2);
    const vh = Math.max(40, this.h - inset.top - inset.bottom - pad * 2);
    const bw = Math.max(1, b.x1 - b.x0);
    const bh = Math.max(1, b.y1 - b.y0);
    const k = clamp(Math.min(vw / bw, vh / bh), this.minK, Math.min(maxK, this.maxK));
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const sx = inset.left + pad + vw / 2;
    const sy = inset.top + pad + vh / 2;
    return { x: sx - cx * k, y: sy - cy * k, k };
  }

  /** Camera that puts world point (wx, wy) at the centre of the visible area. */
  centerTarget(wx, wy, k = this.k, inset = { top: 0, right: 0, bottom: 0, left: 0 }) {
    k = clamp(k, this.minK, this.maxK);
    const sx = inset.left + (this.w - inset.left - inset.right) / 2;
    const sy = inset.top + (this.h - inset.top - inset.bottom) / 2;
    return { x: sx - wx * k, y: sy - wy * k, k };
  }

  animateTo(target, duration = 480, now = performance.now()) {
    this.stopInertia();
    if (duration <= 0) {
      this.x = target.x;
      this.y = target.y;
      this.k = target.k;
      this.anim = null;
      return;
    }
    // Interpolate the world point under the screen centre, and k in log space.
    const cx = this.w / 2, cy = this.h / 2;
    const [w0x, w0y] = this.toWorld(cx, cy);
    const w1x = (cx - target.x) / target.k;
    const w1y = (cy - target.y) / target.k;
    this.anim = { t0: now, dur: duration, k0: this.k, k1: target.k, w0x, w0y, w1x, w1y };
  }

  /** Advance animation/inertia. Returns true while the camera is moving. */
  update(now, dt) {
    if (this.anim) {
      const a = this.anim;
      const t = clamp((now - a.t0) / a.dur, 0, 1);
      const e = easeInOut(t);
      const k = a.k0 * Math.pow(a.k1 / a.k0, e);
      const wx = a.w0x + (a.w1x - a.w0x) * e;
      const wy = a.w0y + (a.w1y - a.w0y) * e;
      this.k = k;
      this.x = this.w / 2 - wx * k;
      this.y = this.h / 2 - wy * k;
      if (t >= 1) this.anim = null;
      return true;
    }
    if (this.vx !== 0 || this.vy !== 0) {
      const step = Math.min(dt, 48);
      this.x += this.vx * step;
      this.y += this.vy * step;
      const f = Math.exp(-step / 280);
      this.vx *= f;
      this.vy *= f;
      if (Math.abs(this.vx) < 0.01 && Math.abs(this.vy) < 0.01) this.vx = this.vy = 0;
      return true;
    }
    return false;
  }

  get moving() {
    return !!this.anim || this.vx !== 0 || this.vy !== 0;
  }
}
