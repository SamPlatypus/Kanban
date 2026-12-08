// Force-directed layout: velocity Verlet with an alpha cooling schedule
// (same model and constants as d3-force, so tuning knowledge transfers),
// written against flat typed arrays.
//
// Forces per tick:
//   link     springs along shared-dep links; rarer shared deps pull harder and shorter
//   charge   many-body repulsion, Barnes–Hut approximated (O(n log n))
//   collide  keeps node shapes from overlapping, via the same quadtree
//   gravity  weak pull to the origin, or to each domain's anchor when clustering
//
// Nodes can be fixed (fx/fy not NaN) while dragged or pinned, and an
// `active` mask removes filtered-out nodes from every force.

import { QuadTree } from './quadtree.js';

export const DEFAULT_PARAMS = Object.freeze({
  charge: -150, // repulsion per node, scaled by node radius
  linkDistance: 70, // rest length for a weak link; strong links sit closer
  gravity: 0.045, // pull toward the centre (or the domain anchor)
  cluster: 0, // 0..1: how far the gravity target moves toward the domain anchor
  collidePadding: 5,
  theta: 0.9, // Barnes–Hut accuracy (lower is more exact, slower)
  distanceMax: 1200,
  aspect: 1, // visible width / height: the layout stretches to match the screen
});

function lcg(seed = 1) {
  // Deterministic jiggle so the same data always settles the same way.
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(1664525, s) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

export class Simulation {
  constructor() {
    this.n = 0;
    this.alpha = 1;
    this.alphaMin = 0.001;
    this.alphaDecay = 1 - Math.pow(this.alphaMin, 1 / 300);
    this.alphaTarget = 0;
    this.velocityDecay = 0.4;
    this.params = { ...DEFAULT_PARAMS };
    this.random = lcg(42);
    this.tree = new QuadTree(256);
    this.collideTree = new QuadTree(256);
    this.links = [];
    this.ticks = 0;
  }

  /**
   * @param {number} n
   * @param {object} o
   * @param {Float32Array} o.radius   node radii
   * @param {Int32Array}   o.group    domain index per node (for anchors)
   * @param {number}       o.groups   number of domains
   */
  setNodes(n, { radius, group, groups }) {
    this.n = n;
    this.x = new Float64Array(n);
    this.y = new Float64Array(n);
    this.vx = new Float64Array(n);
    this.vy = new Float64Array(n);
    this.fx = new Float64Array(n).fill(NaN);
    this.fy = new Float64Array(n).fill(NaN);
    this.radius = Float64Array.from(radius);
    this.charge = new Float64Array(n);
    this.group = Int32Array.from(group);
    this.groups = Math.max(1, groups);
    this.active = new Uint8Array(n).fill(1);
    this.ids = new Int32Array(n);
    this.px = new Float64Array(n); // predicted positions for collision
    this.py = new Float64Array(n);
    this._computeAnchors();
    this._updateCharge();
    this.seedPositions();
    return this;
  }

  _computeAnchors() {
    const g = this.groups;
    const R = 34 * Math.sqrt(Math.max(this.n, 4)) * (g > 1 ? 1 : 0);
    const a2 = Math.sqrt(Math.min(2.5, Math.max(0.4, this.params.aspect)));
    this.anchorX = this.anchorX?.length === g ? this.anchorX : new Float64Array(g);
    this.anchorY = this.anchorY?.length === g ? this.anchorY : new Float64Array(g);
    for (let k = 0; k < g; k++) {
      const a = -Math.PI / 2 + (k * 2 * Math.PI) / g;
      this.anchorX[k] = R * Math.cos(a) * a2;
      this.anchorY[k] = (R * Math.sin(a)) / a2;
    }
  }

  _updateCharge() {
    const c = this.params.charge;
    for (let i = 0; i < this.n; i++) this.charge[i] = c * (this.radius[i] / 10);
  }

  /** Spread nodes around their domain anchors on a phyllotaxis spiral. */
  seedPositions() {
    const counts = new Int32Array(this.groups);
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < this.n; i++) {
      const g = this.group[i] % this.groups;
      const k = counts[g]++;
      const r = 14 * Math.sqrt(0.5 + k);
      const a = k * golden + g;
      this.x[i] = this.anchorX[g] * 0.7 + r * Math.cos(a);
      this.y[i] = this.anchorY[g] * 0.7 + r * Math.sin(a);
      this.vx[i] = this.vy[i] = 0;
    }
  }

  setParams(p) {
    const aspectChanged = p.aspect !== undefined && p.aspect !== this.params.aspect;
    Object.assign(this.params, p);
    if (aspectChanged && this.n) this._computeAnchors();
    this._updateCharge();
    if (this.links.length) this._prepareLinks();
  }

  setRadius(radius) {
    for (let i = 0; i < this.n; i++) this.radius[i] = radius[i];
    this._updateCharge();
    if (this.links.length) this._prepareLinks();
  }

  /** @param {{source:number,target:number,coupling:number}[]} edges */
  setLinks(edges) {
    this.links = edges.map((e) => ({ source: e.source, target: e.target, coupling: e.coupling ?? 0.5, strength: 0, distance: 0, bias: 0.5 }));
    this._prepareLinks();
  }

  setActive(mask) {
    this.active.set(mask);
    this._prepareLinks();
  }

  _prepareLinks() {
    const count = new Int32Array(this.n);
    const act = this.active;
    for (const l of this.links) {
      if (!act[l.source] || !act[l.target]) continue;
      count[l.source]++;
      count[l.target]++;
    }
    const D = this.params.linkDistance;
    for (const l of this.links) {
      const cs = Math.max(1, count[l.source]);
      const ct = Math.max(1, count[l.target]);
      l.bias = cs / (cs + ct);
      // d3's default 1/min(degree) keeps hubs from collapsing; coupling scales it.
      l.strength = (0.25 + 0.75 * l.coupling) / Math.min(cs, ct);
      l.distance = D * (1.3 - 0.6 * l.coupling) + this.radius[l.source] + this.radius[l.target];
    }
  }

  get running() {
    return this.alpha >= this.alphaMin || this.alphaTarget > 0;
  }

  reheat(alpha = 1) {
    this.alpha = Math.max(this.alpha, alpha);
  }

  stop() {
    this.alpha = 0;
    this.alphaTarget = 0;
    for (let i = 0; i < this.n; i++) this.vx[i] = this.vy[i] = 0;
  }

  _jiggle() {
    return (this.random() - 0.5) * 1e-6;
  }

  tick(iterations = 1) {
    for (let it = 0; it < iterations; it++) {
      this.alpha += (this.alphaTarget - this.alpha) * this.alphaDecay;
      const alpha = this.alpha;
      // Collect active ids once.
      let m = 0;
      for (let i = 0; i < this.n; i++) if (this.active[i]) this.ids[m++] = i;
      this.m = m;
      this._forceLink(alpha);
      this._forceCharge(alpha, m);
      this._forceCollide(m, 0.75);
      this._forceGravity(alpha, m);
      this._integrate(m);
      this.ticks++;
    }
  }

  _forceLink(alpha) {
    const { x, y, vx, vy, active } = this;
    for (const l of this.links) {
      const s = l.source, t = l.target;
      if (!active[s] || !active[t]) continue;
      let dx = x[t] + vx[t] - x[s] - vx[s] || this._jiggle();
      let dy = y[t] + vy[t] - y[s] - vy[s] || this._jiggle();
      let len = Math.sqrt(dx * dx + dy * dy);
      len = ((len - l.distance) / len) * alpha * l.strength;
      dx *= len;
      dy *= len;
      vx[t] -= dx * l.bias;
      vy[t] -= dy * l.bias;
      vx[s] += dx * (1 - l.bias);
      vy[s] += dy * (1 - l.bias);
    }
  }

  _forceCharge(alpha, m) {
    const { x, y, vx, vy, charge, ids } = this;
    const tree = this.tree.build(x, y, ids, m, charge, this.radius);
    const theta2 = this.params.theta * this.params.theta;
    const dmin2 = 1;
    const dmax2 = this.params.distanceMax * this.params.distanceMax;
    let stack = this._stack || (this._stack = new Int32Array(1024));
    const { child, start, end, size, x0, y0, cx, cy, value, perm } = tree;
    for (let k = 0; k < m; k++) {
      const i = ids[k];
      const xi = x[i], yi = y[i];
      let fx = 0, fy = 0;
      let sp = 0;
      stack[sp++] = 0;
      while (sp > 0) {
        const c = stack[--sp];
        if (end[c] === start[c]) continue;
        let dx = cx[c] - xi, dy = cy[c] - yi;
        let l = dx * dx + dy * dy;
        const ch = child[c];
        if (ch !== -1) {
          const w = size[c];
          // Far enough, and not our own cell: treat the whole cell as one body.
          const inside = xi >= x0[c] && xi <= x0[c] + w && yi >= y0[c] && yi <= y0[c] + w;
          if (!inside && (w * w) / theta2 < l) {
            if (l < dmax2) {
              if (l < dmin2) l = Math.sqrt(dmin2 * l);
              fx += (dx * value[c]) / l;
              fy += (dy * value[c]) / l;
            }
            continue;
          }
          if (sp + 4 > stack.length) stack = this._growStack();
          stack[sp++] = ch;
          stack[sp++] = ch + 1;
          stack[sp++] = ch + 2;
          stack[sp++] = ch + 3;
          continue;
        }
        // Leaf: at most a few points, summed exactly.
        for (let p = start[c]; p < end[c]; p++) {
          const j = perm[p];
          if (j === i) continue;
          dx = x[j] - xi || this._jiggle();
          dy = y[j] - yi || this._jiggle();
          l = dx * dx + dy * dy;
          if (l >= dmax2) continue;
          if (l < dmin2) l = Math.sqrt(dmin2 * l);
          fx += (dx * charge[j]) / l;
          fy += (dy * charge[j]) / l;
        }
      }
      vx[i] += fx * alpha;
      vy[i] += fy * alpha;
    }
  }

  _growStack() {
    const s = new Int32Array(this._stack.length * 2);
    s.set(this._stack);
    this._stack = s;
    return s;
  }

  _forceCollide(m, strength) {
    const { x, y, vx, vy, ids, px, py, radius } = this;
    const pad = this.params.collidePadding;
    for (let k = 0; k < m; k++) {
      const i = ids[k];
      px[i] = x[i] + vx[i];
      py[i] = y[i] + vy[i];
    }
    const tree = this.collideTree.build(px, py, ids, m, null, radius);
    const { child, start, end, size, x0, y0, maxR, perm } = tree;
    const stack = this._cstack || (this._cstack = []);
    for (let k = 0; k < m; k++) {
      const i = ids[k];
      const ri = radius[i] + pad;
      const ri2 = ri * ri;
      const xi = px[i], yi = py[i];
      stack.length = 0;
      stack.push(0);
      while (stack.length) {
        const c = stack.pop();
        if (end[c] === start[c]) continue;
        const rq = maxR[c] + pad + ri;
        if (xi + rq < x0[c] || xi - rq > x0[c] + size[c] || yi + rq < y0[c] || yi - rq > y0[c] + size[c]) continue;
        const ch = child[c];
        if (ch !== -1) {
          stack.push(ch, ch + 1, ch + 2, ch + 3);
          continue;
        }
        for (let p = start[c]; p < end[c]; p++) {
          const j = perm[p];
          if (j <= i) continue; // each pair once
          const rj = radius[j] + pad;
          const r = ri + rj;
          let dx = xi - px[j], dy = yi - py[j];
          let l = dx * dx + dy * dy;
          if (l < r * r) {
            if (dx === 0) { dx = this._jiggle(); l += dx * dx; }
            if (dy === 0) { dy = this._jiggle(); l += dy * dy; }
            l = Math.sqrt(l);
            l = ((r - l) / l) * strength;
            dx *= l;
            dy *= l;
            const rj2 = rj * rj;
            const ratio = rj2 / (ri2 + rj2);
            vx[i] += dx * ratio;
            vy[i] += dy * ratio;
            vx[j] -= dx * (1 - ratio);
            vy[j] -= dy * (1 - ratio);
          }
        }
      }
    }
  }

  _forceGravity(alpha, m) {
    const { x, y, vx, vy, ids, group, anchorX, anchorY } = this;
    const { gravity, cluster, aspect } = this.params;
    const s = (gravity + cluster * 0.06) * alpha;
    // Pull harder along the screen's short side so the layout fills it.
    const a2 = Math.sqrt(Math.min(2.5, Math.max(0.4, aspect)));
    const sx = s / a2, sy = s * a2;
    for (let k = 0; k < m; k++) {
      const i = ids[k];
      const g = group[i] % this.groups;
      const tx = anchorX[g] * cluster;
      const ty = anchorY[g] * cluster;
      vx[i] += (tx - x[i]) * sx;
      vy[i] += (ty - y[i]) * sy;
    }
  }

  _integrate(m) {
    const { x, y, vx, vy, fx, fy, ids } = this;
    const decay = 1 - this.velocityDecay;
    for (let k = 0; k < m; k++) {
      const i = ids[k];
      if (fx[i] === fx[i]) {
        x[i] = fx[i];
        vx[i] = 0;
      } else {
        vx[i] *= decay;
        x[i] += vx[i];
      }
      if (fy[i] === fy[i]) {
        y[i] = fy[i];
        vy[i] = 0;
      } else {
        vy[i] *= decay;
        y[i] += vy[i];
      }
    }
  }

  /** Bounding box of active nodes, radius included. */
  bounds(onlyActive = true) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (let i = 0; i < this.n; i++) {
      if (onlyActive && !this.active[i]) continue;
      const r = this.radius[i];
      if (this.x[i] - r < x0) x0 = this.x[i] - r;
      if (this.y[i] - r < y0) y0 = this.y[i] - r;
      if (this.x[i] + r > x1) x1 = this.x[i] + r;
      if (this.y[i] + r > y1) y1 = this.y[i] + r;
    }
    if (x0 === Infinity) return { x0: -100, y0: -100, x1: 100, y1: 100 };
    return { x0, y0, x1, y1 };
  }

  /** Total kinetic energy of active nodes: a convergence signal for tests and the HUD. */
  energy() {
    let e = 0;
    for (let i = 0; i < this.n; i++) if (this.active[i]) e += this.vx[i] * this.vx[i] + this.vy[i] * this.vy[i];
    return e;
  }
}
