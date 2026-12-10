// Pointer input for the canvas: one code path for mouse, pen and touch.
//
//   tap node        select (and ripple, when ripple mode is on)
//   tap background  clear
//   drag node       move it; the layout reacts while the simulation runs
//   long-press node pin / unpin in place
//   drag background pan, with inertia on release
//   pinch / wheel   zoom about the fingers / cursor
//   double-tap      zoom in (background) or fly to the node

export class Input {
  constructor(canvas, camera, h) {
    this.canvas = canvas;
    this.camera = camera;
    this.h = h;
    this.pointers = new Map();
    this.state = 'idle';
    this.pressIndex = -1;
    this.grab = [0, 0];
    this.lastTap = { t: 0, x: 0, y: 0 };
    this.samples = [];
    this.longTimer = 0;

    const opts = { passive: false };
    canvas.addEventListener('pointerdown', (e) => this.down(e), opts);
    canvas.addEventListener('pointermove', (e) => this.move(e), opts);
    canvas.addEventListener('pointerup', (e) => this.up(e, false), opts);
    canvas.addEventListener('pointercancel', (e) => this.up(e, true), opts);
    canvas.addEventListener('pointerleave', (e) => {
      if (e.pointerType === 'mouse' && !this.pointers.size) this.h.onHover(-1, 0, 0);
    });
    canvas.addEventListener('wheel', (e) => this.wheel(e), opts);
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    // Safari's own pinch gesture would otherwise zoom the page.
    for (const t of ['gesturestart', 'gesturechange']) canvas.addEventListener(t, (e) => e.preventDefault(), opts);
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  slop(type) {
    return type === 'mouse' ? 3 : 9;
  }

  down(e) {
    if (e.button !== undefined && e.button > 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      /* capture is best-effort */
    }
    const [x, y] = this.pos(e);
    this.pointers.set(e.pointerId, { x, y, sx: x, sy: y, type: e.pointerType });
    this.camera.stopInertia();
    this.camera.anim = null;
    this.h.onHover(-1, 0, 0);

    if (this.pointers.size === 1) {
      const hit = this.h.hitTest(x, y, e.pointerType);
      this.samples = [[performance.now(), x, y]];
      if (hit >= 0) {
        this.state = 'press-node';
        this.pressIndex = hit;
        clearTimeout(this.longTimer);
        this.longTimer = setTimeout(() => {
          if (this.state === 'press-node' && this.pressIndex === hit) {
            this.state = 'consumed';
            this.h.onLongPress(hit);
          }
        }, 520);
      } else {
        this.state = 'press-bg';
        this.pressIndex = -1;
      }
    } else if (this.pointers.size === 2) {
      clearTimeout(this.longTimer);
      if (this.state === 'drag-node') this.h.onDragEnd(this.pressIndex);
      this.state = 'pinch';
      const [a, b] = [...this.pointers.values()];
      this.pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, mx: (a.x + b.x) / 2, my: (a.y + b.y) / 2 };
    }
  }

  move(e) {
    const [x, y] = this.pos(e);
    const p = this.pointers.get(e.pointerId);
    if (!p) {
      if (e.pointerType === 'mouse') this.h.onHover(this.h.hitTest(x, y, 'mouse'), x, y);
      return;
    }
    e.preventDefault();
    const px = p.x, py = p.y;
    p.x = x;
    p.y = y;
    const moved = Math.hypot(x - p.sx, y - p.sy) > this.slop(p.type);

    switch (this.state) {
      case 'press-node':
        if (moved) {
          clearTimeout(this.longTimer);
          this.state = 'drag-node';
          const [wx, wy] = this.camera.toWorld(p.sx, p.sy);
          const [nx, ny] = this.h.nodePos(this.pressIndex);
          this.grab = [nx - wx, ny - wy];
          this.h.onDragStart(this.pressIndex);
          this.dragTo(x, y);
        }
        break;
      case 'drag-node':
        this.dragTo(x, y);
        this.edgeScroll(x, y);
        break;
      case 'press-bg':
        if (moved) {
          this.state = 'pan';
          this.camera.panBy(x - p.sx, y - p.sy);
          this.h.onCamera();
        }
        break;
      case 'pan':
        this.camera.panBy(x - px, y - py);
        this.samples.push([performance.now(), x, y]);
        if (this.samples.length > 8) this.samples.shift();
        this.h.onCamera();
        break;
      case 'pinch': {
        if (this.pointers.size < 2) break;
        const [a, b] = [...this.pointers.values()];
        const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
        this.camera.panBy(mx - this.pinch.mx, my - this.pinch.my);
        this.camera.zoomAt(mx, my, d / this.pinch.d);
        this.pinch = { d, mx, my };
        this.h.onCamera();
        break;
      }
      default:
        break;
    }
  }

  dragTo(x, y) {
    const [wx, wy] = this.camera.toWorld(x, y);
    this.h.onDrag(this.pressIndex, wx + this.grab[0], wy + this.grab[1]);
  }

  // Dragging a node to the screen edge nudges the camera along.
  edgeScroll(x, y) {
    const m = 28;
    const w = this.camera.w, h = this.camera.h;
    let dx = 0, dy = 0;
    if (x < m) dx = (m - x) * 0.25;
    else if (x > w - m) dx = -(x - (w - m)) * 0.25;
    if (y < m) dy = (m - y) * 0.25;
    else if (y > h - m) dy = -(y - (h - m)) * 0.25;
    if (dx || dy) {
      this.camera.panBy(dx, dy);
      this.dragTo(x, y);
      this.h.onCamera();
    }
  }

  up(e, cancelled) {
    const p = this.pointers.get(e.pointerId);
    if (!p) return;
    this.pointers.delete(e.pointerId);
    clearTimeout(this.longTimer);
    const [x, y] = [p.x, p.y];
    const now = performance.now();

    if (this.state === 'pinch') {
      if (this.pointers.size === 1) {
        // Carry on panning with the remaining finger, without a jump.
        const rest = [...this.pointers.values()][0];
        rest.sx = rest.x;
        rest.sy = rest.y;
        this.state = 'pan';
        this.samples = [[now, rest.x, rest.y]];
      } else if (this.pointers.size === 0) this.state = 'idle';
      return;
    }
    if (this.pointers.size > 0) return;

    if (!cancelled) {
      if (this.state === 'press-node' || this.state === 'press-bg') {
        const dbl = now - this.lastTap.t < 320 && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 30;
        const idx = this.state === 'press-node' ? this.pressIndex : -1;
        if (dbl) {
          this.lastTap.t = 0;
          this.h.onDoubleTap(idx, x, y);
        } else {
          this.lastTap = { t: now, x, y };
          this.h.onTap(idx, x, y);
        }
      } else if (this.state === 'pan') {
        const s = this.samples.filter((q) => now - q[0] < 110);
        if (s.length >= 2) {
          const [t0, x0, y0] = s[0];
          const [t1, x1, y1] = s[s.length - 1];
          const dt = Math.max(16, t1 - t0);
          if (now - t1 < 60) this.camera.fling((x1 - x0) / dt, (y1 - y0) / dt);
        }
        this.h.onCamera();
      }
    }
    if (this.state === 'drag-node') this.h.onDragEnd(this.pressIndex);
    this.state = 'idle';
    this.pressIndex = -1;
  }

  wheel(e) {
    e.preventDefault();
    const [x, y] = this.pos(e);
    let dy = e.deltaY;
    if (e.deltaMode === 1) dy *= 16;
    else if (e.deltaMode === 2) dy *= 400;
    if (e.ctrlKey || e.metaKey || e.deltaMode !== 0 || Math.abs(e.deltaX) < 1) {
      // Pinch on a trackpad arrives as ctrl+wheel; a mouse wheel zooms too.
      const speed = e.ctrlKey ? 0.012 : 0.0022;
      this.camera.zoomAt(x, y, Math.exp(-dy * speed));
    } else {
      // Two-finger trackpad scroll pans.
      this.camera.panBy(-e.deltaX, -dy);
    }
    this.h.onCamera();
  }

  get busy() {
    return this.state === 'drag-node' || this.state === 'pan' || this.state === 'pinch';
  }
}
