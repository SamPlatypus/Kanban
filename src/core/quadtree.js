// Array-backed quadtree, rebuilt every tick.
//
// Points are partitioned in place inside a permutation array, so each cell
// owns a contiguous slice [start, end). Cells live in growable typed arrays:
// no per-tick object allocation and no GC churn, which is what keeps the
// simulation smooth on phones. Each cell also carries Barnes–Hut aggregates
// (summed charge, charge-weighted centre) and the largest radius inside it,
// so the same tree serves both many-body repulsion and collision.

const LEAF_SIZE = 4;
const MAX_DEPTH = 24;

export class QuadTree {
  constructor(capacity = 256) {
    this._alloc(capacity);
    this.count = 0;
    this.perm = new Int32Array(0);
    this._tmp = new Int32Array(0);
  }

  _alloc(cap) {
    const old = this.cap ? this : null;
    this.cap = cap;
    const f64 = (name) => {
      const a = new Float64Array(cap);
      if (old) a.set(old[name].subarray(0, Math.min(old[name].length, cap)));
      return a;
    };
    const i32 = (name) => {
      const a = new Int32Array(cap);
      if (old) a.set(old[name].subarray(0, Math.min(old[name].length, cap)));
      return a;
    };
    this.x0 = f64('x0');
    this.y0 = f64('y0');
    this.size = f64('size');
    this.cx = f64('cx');
    this.cy = f64('cy');
    this.value = f64('value');
    this.maxR = f64('maxR');
    this.child = i32('child'); // index of first of 4 children, -1 for a leaf
    this.start = i32('start');
    this.end = i32('end');
  }

  _newCell() {
    if (this.count >= this.cap) this._alloc(this.cap * 2);
    return this.count++;
  }

  /**
   * @param {Float64Array} xs
   * @param {Float64Array} ys
   * @param {Int32Array|number[]} ids   which points to include
   * @param {number} m                  how many of ids to use
   * @param {Float64Array|null} charge  per-point charge (Barnes–Hut value), or null
   * @param {Float64Array|Float32Array|null} radius  per-point radius, or null
   */
  build(xs, ys, ids, m, charge = null, radius = null) {
    this.xs = xs;
    this.ys = ys;
    this.chargeArr = charge;
    this.radiusArr = radius;
    if (this.perm.length < m) {
      this.perm = new Int32Array(Math.max(m, 16));
      this._tmp = new Int32Array(Math.max(m, 16));
    }
    const perm = this.perm;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let k = 0; k < m; k++) {
      const i = ids[k];
      perm[k] = i;
      const x = xs[i], y = ys[i];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    this.count = 0;
    this.m = m;
    if (m === 0) return this;
    const size = Math.max(maxX - minX, maxY - minY, 1) * 1.0001 + 1e-6;
    const root = this._newCell();
    this._split(root, 0, m, minX, minY, size, 0);
    return this;
  }

  _split(cell, start, end, x0, y0, size, depth) {
    this.x0[cell] = x0;
    this.y0[cell] = y0;
    this.size[cell] = size;
    this.start[cell] = start;
    this.end[cell] = end;
    const n = end - start;
    if (n <= LEAF_SIZE || depth >= MAX_DEPTH) {
      this.child[cell] = -1;
      this._aggregateLeaf(cell);
      return;
    }
    // Partition [start, end) into four quadrants with a counting pass.
    const xs = this.xs, ys = this.ys, perm = this.perm, tmp = this._tmp;
    const half = size / 2, mx = x0 + half, my = y0 + half;
    let c0 = 0, c1 = 0, c2 = 0;
    for (let k = start; k < end; k++) {
      const i = perm[k];
      const q = (xs[i] >= mx ? 1 : 0) | (ys[i] >= my ? 2 : 0);
      if (q === 0) c0++; else if (q === 1) c1++; else if (q === 2) c2++;
    }
    const o0 = start, o1 = o0 + c0, o2 = o1 + c1, o3 = o2 + c2;
    let p0 = o0, p1 = o1, p2 = o2, p3 = o3;
    for (let k = start; k < end; k++) {
      const i = perm[k];
      const q = (xs[i] >= mx ? 1 : 0) | (ys[i] >= my ? 2 : 0);
      if (q === 0) tmp[p0++] = i; else if (q === 1) tmp[p1++] = i; else if (q === 2) tmp[p2++] = i; else tmp[p3++] = i;
    }
    for (let k = start; k < end; k++) perm[k] = tmp[k];

    // Reserve 4 consecutive children before recursing.
    const first = this._newCell();
    this._newCell();
    this._newCell();
    this._newCell();
    this.child[cell] = first;
    this._split(first, o0, o1, x0, y0, half, depth + 1);
    this._split(first + 1, o1, o2, mx, y0, half, depth + 1);
    this._split(first + 2, o2, o3, x0, my, half, depth + 1);
    this._split(first + 3, o3, end, mx, my, half, depth + 1);

    // Aggregate children.
    let value = 0, wsum = 0, sx = 0, sy = 0, maxR = 0;
    for (let c = first; c < first + 4; c++) {
      if (this.end[c] === this.start[c]) continue;
      const v = this.value[c];
      const w = Math.abs(v);
      value += v;
      wsum += w;
      sx += w * this.cx[c];
      sy += w * this.cy[c];
      if (this.maxR[c] > maxR) maxR = this.maxR[c];
    }
    this.value[cell] = value;
    if (wsum > 0) {
      this.cx[cell] = sx / wsum;
      this.cy[cell] = sy / wsum;
    } else {
      this.cx[cell] = x0 + half;
      this.cy[cell] = y0 + half;
    }
    this.maxR[cell] = maxR;
  }

  _aggregateLeaf(cell) {
    const s = this.start[cell], e = this.end[cell];
    const xs = this.xs, ys = this.ys, perm = this.perm, ch = this.chargeArr, rad = this.radiusArr;
    let value = 0, wsum = 0, sx = 0, sy = 0, maxR = 0, px = 0, py = 0;
    for (let k = s; k < e; k++) {
      const i = perm[k];
      const v = ch ? ch[i] : 1;
      const w = Math.abs(v);
      value += v;
      wsum += w;
      sx += w * xs[i];
      sy += w * ys[i];
      px += xs[i];
      py += ys[i];
      if (rad && rad[i] > maxR) maxR = rad[i];
    }
    this.value[cell] = value;
    const n = e - s;
    if (wsum > 0) {
      this.cx[cell] = sx / wsum;
      this.cy[cell] = sy / wsum;
    } else if (n > 0) {
      this.cx[cell] = px / n;
      this.cy[cell] = py / n;
    } else {
      this.cx[cell] = this.x0[cell] + this.size[cell] / 2;
      this.cy[cell] = this.y0[cell] + this.size[cell] / 2;
    }
    this.maxR[cell] = maxR;
  }

  /**
   * Nearest point to (x, y) within `radius`, or -1. `extra(i)` may widen the
   * hit radius per point (node radius), so big nodes are easier to hit.
   */
  find(x, y, radius, extra = null) {
    if (this.count === 0) return -1;
    let best = -1;
    let bestD = Infinity;
    const stack = [0];
    const xs = this.xs, ys = this.ys, perm = this.perm;
    const pad = radius + (this.maxR[0] || 0);
    while (stack.length) {
      const c = stack.pop();
      if (this.end[c] === this.start[c]) continue;
      const x0 = this.x0[c], y0 = this.y0[c], s = this.size[c];
      if (x < x0 - pad || x > x0 + s + pad || y < y0 - pad || y > y0 + s + pad) continue;
      const ch = this.child[c];
      if (ch !== -1) {
        stack.push(ch, ch + 1, ch + 2, ch + 3);
        continue;
      }
      for (let k = this.start[c]; k < this.end[c]; k++) {
        const i = perm[k];
        const dx = xs[i] - x, dy = ys[i] - y;
        const d = Math.sqrt(dx * dx + dy * dy);
        const lim = radius + (extra ? extra(i) : 0);
        if (d <= lim && d - lim < bestD) {
          bestD = d - lim;
          best = i;
        }
      }
    }
    return best;
  }
}
