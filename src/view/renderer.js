// Canvas renderer.
//
// Performance notes:
//  • Glows are pre-rendered radial sprites blitted with additive blending
//    (no shadowBlur, which is very slow on mobile GPUs).
//  • Edges are bucketed by quantised width/alpha and stroked as one path per
//    bucket; nodes are batched by domain × stage × alpha level.
//  • Everything outside the viewport is culled; labels are placed greedily
//    by priority against an occupancy grid so they never collide.
//  • Per-node emphasis eases toward its target, so focus changes animate
//    without any per-node objects or tween libraries.

import { domainColor, domainShape, traceShape } from './encoding.js';

const TAU = Math.PI * 2;
export const HOP_MS = 360;

// Level-of-detail thresholds (see render): past these, outline strokes
// become device-pixel hairlines, which rasterise many times faster.
const HAIRLINE_EDGES = 1200; // links drawn in one frame
const SMALL_NODES_COUNT = 300; // apps drawn in one frame …
const SMALL_NODE_PX = 6; // … whose mean radius on screen is below this

const THEME = {
  bg: '#0b0e14',
  grid: 'rgba(150, 170, 205, 1)',
  edge: 'rgba(160, 176, 204, 1)',
  ink: '#e8edf5',
  inkSoft: '#a3adbf',
  halo: 'rgba(11, 14, 20, 0.88)',
  focus: '#ffffff',
};

const LABEL_FONT = '500 12px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
const LABEL_FONT_BOLD = '650 13px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

function hexToRgb(hex) {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
    this.dpr = 1;
    this.w = 1;
    this.h = 1;
    this.sprites = new Map();
    this.emph = new Float32Array(0);
    this.textWidth = new Map();
    this.stats = { nodes: 0, edges: 0, labels: 0 };
    this.rgbCache = new Map();
  }

  resize(w, h, dpr) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    const W = Math.max(1, Math.round(w * dpr));
    const H = Math.max(1, Math.round(h * dpr));
    if (this.canvas.width !== W || this.canvas.height !== H) {
      this.canvas.width = W;
      this.canvas.height = H;
    }
  }

  ensureSize(n) {
    if (this.emph.length !== n) {
      const e = new Float32Array(n).fill(1);
      this.emph = e;
    }
  }

  rgba(hex, a) {
    let rgb = this.rgbCache.get(hex);
    if (!rgb) {
      rgb = hexToRgb(hex);
      this.rgbCache.set(hex, rgb);
    }
    return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${a})`;
  }

  glowSprite(color) {
    let s = this.sprites.get(color);
    if (s) return s;
    const size = 128;
    s = document.createElement('canvas');
    s.width = s.height = size;
    const g = s.getContext('2d');
    const grad = g.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    grad.addColorStop(0, this.rgba(color, 0.85));
    grad.addColorStop(0.22, this.rgba(color, 0.55));
    grad.addColorStop(0.5, this.rgba(color, 0.16));
    grad.addColorStop(1, this.rgba(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    this.sprites.set(color, s);
    return s;
  }

  measure(text, bold) {
    const key = (bold ? 'b:' : 'n:') + text;
    let w = this.textWidth.get(key);
    if (w === undefined) {
      this.ctx.font = bold ? LABEL_FONT_BOLD : LABEL_FONT;
      w = this.ctx.measureText(text).width;
      if (this.textWidth.size > 5000) this.textWidth.clear();
      this.textWidth.set(key, w);
    }
    return w;
  }

  /**
   * Work out each node's target emphasis (0 hidden … 1 full) for this frame.
   * Returns { target, ripple timing info }.
   */
  _targets(s) {
    const n = s.graph.nodes.length;
    const target = this._target && this._target.length === n ? this._target : (this._target = new Float32Array(n));
    const { active, matches, selected, hovered, dragging, rip, now } = s;
    const searching = !!matches;
    let neighbors = null;
    if (selected >= 0 && !rip) {
      neighbors = this._nbr && this._nbr.length === n ? this._nbr : (this._nbr = new Uint8Array(n));
      neighbors.fill(0);
      for (const { to } of s.graph.adj[selected]) neighbors[to] = 1;
    }
    for (let i = 0; i < n; i++) {
      if (!active[i]) {
        target[i] = 0;
        continue;
      }
      let t = 1;
      if (rip) {
        const h = rip.result.hop[i];
        if (h < 0) t = 0.1;
        else {
          const on = now >= rip.t0 + h * rip.hopMs;
          t = on ? (h === 0 ? 1 : 0.5 + 0.5 * Math.min(1, rip.result.strength[i] * 1.6)) : 0.1;
        }
        if (searching && matches[i] && t < 0.4) t = 0.4;
      } else if (searching) {
        t = matches[i] ? 1 : 0.13;
        if (neighbors && (i === selected)) t = 1;
      } else if (neighbors) {
        t = i === selected || neighbors[i] ? 1 : 0.26;
      }
      if (i === hovered || i === dragging) t = Math.max(t, 0.9);
      target[i] = t;
    }
    return target;
  }

  /**
   * Draw one frame.
   * @returns {boolean} true while something is still animating
   */
  render(s) {
    const { ctx, dpr, w, h } = this;
    const { graph, sim, camera: cam, now, active, selected, hovered, pinned, matches, rip, labels } = s;
    const n = graph.nodes.length;
    this.ensureSize(n);
    const emph = this.emph;
    const target = this._targets(s);

    // Ease emphasis toward target (time-based, frame-rate independent).
    const dt = Math.min(64, s.dt || 16);
    const ease = s.reducedMotion ? 1 : 1 - Math.exp(-dt / 110);
    let easing = false;
    for (let i = 0; i < n; i++) {
      const d = target[i] - emph[i];
      if (d > 0.002 || d < -0.002) {
        emph[i] += d * ease;
        easing = true;
      } else emph[i] = target[i];
    }

    const k = cam.k;
    const px = 1 / k; // one screen pixel in world units
    const x = sim.x, y = sim.y, rad = sim.radius;
    if (!this._prog || this._prog.length !== n) this._prog = new Float32Array(n);
    let radSum = 0;
    for (let i = 0; i < n; i++) {
      this._prog[i] = Math.max(0, Math.min(100, graph.nodes[i].app.progress ?? 0)) / 100;
      radSum += rad[i];
    }
    const meanR = n ? radSum / n : 0;
    this._sx = x;
    this._sy = y;
    this._sr = rad;

    // Background.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, w, h);

    ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * cam.x, dpr * cam.y);
    const margin = 60 * px + 40;
    const vx0 = -cam.x / k - margin, vy0 = -cam.y / k - margin;
    const vx1 = (w - cam.x) / k + margin, vy1 = (h - cam.y) / k + margin;

    this._drawChart(vx0, vy0, vx1, vy1, px);

    // ── Edges ───────────────────────────────────────────────────
    // Level of detail: past a budget, the weakest links are left out
    // (links of the selection and the ripple are always drawn).
    const cut = this._edgeCut(graph);
    let edgesDrawn = 0;
    const buckets = this._buckets || (this._buckets = new Map());
    for (const arr of buckets.values()) arr.length = 0;
    const focusEdges = [];
    const ripTree = rip ? rip.result.via : null;
    for (const e of graph.edges) {
      const a = e.source, b = e.target;
      if (!active[a] || !active[b]) continue;
      const ax = x[a], ay = y[a], bx = x[b], by = y[b];
      if ((ax < vx0 && bx < vx0) || (ax > vx1 && bx > vx1) || (ay < vy0 && by < vy0) || (ay > vy1 && by > vy1)) continue;
      if (selected >= 0 && !rip && (a === selected || b === selected)) {
        focusEdges.push(e);
        continue;
      }
      if (ripTree && (ripTree[b] === e.index || ripTree[a] === e.index)) continue; // drawn by ripple pass
      if (e.coupling < cut) continue;
      const m = Math.min(emph[a], emph[b]);
      const alpha = (0.08 + 0.3 * e.coupling) * m * m;
      if (alpha < 0.012) continue;
      const wl = e.coupling > 0.66 ? 2 : e.coupling > 0.33 ? 1 : 0;
      const al = Math.min(15, Math.round(alpha * 40));
      const key = wl * 16 + al;
      let arr = buckets.get(key);
      if (!arr) buckets.set(key, (arr = []));
      arr.push(e.index);
    }
    // Level of detail: in a dense view, strokes wider than one device pixel
    // cost far more to rasterise than hairlines (stroke outline + fill vs a
    // single-pixel line), so every link becomes a hairline with its alpha
    // raised to keep the same ink. Caps are butt: node bodies cover the ends.
    let bucketed = 0;
    for (const arr of buckets.values()) bucketed += arr.length;
    const hair = 1 / (k * dpr); // one device pixel, in world units
    const hairEdges = bucketed > HAIRLINE_EDGES;
    ctx.lineCap = 'butt';
    for (const [key, arr] of buckets) {
      if (!arr.length) continue;
      const wl = key >> 4, al = key & 15;
      const cssW = 0.75 + wl * 0.7;
      ctx.strokeStyle = THEME.edge;
      if (hairEdges) {
        ctx.globalAlpha = Math.min(1, (al / 40) * cssW * dpr);
        ctx.lineWidth = hair;
      } else {
        ctx.globalAlpha = al / 40;
        ctx.lineWidth = cssW * px;
      }
      ctx.beginPath();
      for (const ei of arr) {
        const e = graph.edges[ei];
        ctx.moveTo(x[e.source], y[e.source]);
        ctx.lineTo(x[e.target], y[e.target]);
      }
      ctx.stroke();
      edgesDrawn += arr.length;
    }
    ctx.lineCap = 'round';
    // Links of the selected app (non-ripple mode): brighter, width by weight.
    for (const e of focusEdges) {
      ctx.globalAlpha = 0.35 + 0.55 * e.coupling;
      ctx.strokeStyle = THEME.ink;
      ctx.lineWidth = (1 + 2 * e.coupling) * px;
      ctx.beginPath();
      ctx.moveTo(x[e.source], y[e.source]);
      ctx.lineTo(x[e.target], y[e.target]);
      ctx.stroke();
      edgesDrawn++;
    }

    let animating = easing;
    let ripActive = false;
    if (rip) {
      ripActive = this._drawRipple(s, px);
      animating = true;
    }

    // ── Glows (in progress) ─────────────────────────────────────
    const pulse = s.animateGlow && !s.reducedMotion;
    ctx.globalCompositeOperation = 'lighter';
    let anyGlow = false;
    for (let i = 0; i < n; i++) {
      const e = emph[i];
      if (e <= 0.02) continue;
      const app = graph.nodes[i].app;
      if (app.stage !== 'building') continue;
      const xi = x[i], yi = y[i];
      if (xi < vx0 || xi > vx1 || yi < vy0 || yi > vy1) continue;
      const r = rad[i];
      if (r * k < 2.5) continue; // too small on screen for a glow to read
      anyGlow = true;
      const p = pulse ? 0.5 + 0.5 * Math.sin(now / 420 + i * 1.7) : 0.6;
      const R = r * (2.7 + 0.5 * p) + 6 * px;
      ctx.globalAlpha = e * (0.42 + 0.38 * p);
      ctx.drawImage(this.glowSprite(domainColor(graph.nodes[i].domain)), xi - R, yi - R, R * 2, R * 2);
    }
    ctx.globalCompositeOperation = 'source-over';
    if (anyGlow && pulse) animating = true;
    // Only slow ambient motion left (glow pulse, ripple heartbeat): the
    // controller can drop to ~30 fps to save battery.
    this.ambientOnly = animating && !easing && !ripActive && !s.reducedMotion;

    // ── Nodes, batched ──────────────────────────────────────────
    let nodesDrawn = 0;
    const groups = this._groups || (this._groups = new Map());
    for (const arr of groups.values()) arr.length = 0;
    const stageCode = { planned: 0, building: 1, done: 2 };
    for (let i = 0; i < n; i++) {
      const e = emph[i];
      if (e <= 0.02) continue;
      const xi = x[i], yi = y[i];
      if (xi < vx0 || xi > vx1 || yi < vy0 || yi > vy1) continue;
      const node = graph.nodes[i];
      const sc = stageCode[node.app.stage] ?? 2;
      const al = Math.max(1, Math.round(e * 12));
      const key = (sc * 64 + (node.domain % 64)) * 16 + al;
      let arr = groups.get(key);
      if (!arr) groups.set(key, (arr = []));
      arr.push(i);
      nodesDrawn++;
    }
    // Same idea for nodes: many small marks on screen → outline strokes
    // become hairlines (the fills, which carry domain and stage, are kept).
    const smallNodes = nodesDrawn > SMALL_NODES_COUNT && meanR * k < SMALL_NODE_PX;
    const sw = smallNodes ? (w) => Math.min(w * px, hair) : (w) => w * px;
    this._sw = sw;
    for (const [key, arr] of groups) {
      if (!arr.length) continue;
      const al = (key & 15) / 12;
      const dom = (key >> 4) % 64;
      const sc = Math.floor((key >> 4) / 64);
      const color = domainColor(dom);
      const shape = domainShape(dom);
      ctx.beginPath();
      for (const i of arr) traceShape(ctx, shape, x[i], y[i], rad[i]);
      if (sc === 2) {
        // Done: solid fill, with a thin surface ring so overlaps stay legible.
        ctx.globalAlpha = al;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.lineWidth = sw(1.6);
        ctx.strokeStyle = THEME.bg;
        ctx.stroke();
      } else if (sc === 1) {
        // In progress: translucent body, coloured rim; glow drawn underneath.
        ctx.globalAlpha = al;
        ctx.fillStyle = THEME.bg;
        ctx.fill();
        ctx.globalAlpha = al * 0.38;
        ctx.fillStyle = color;
        ctx.fill();
        ctx.globalAlpha = al;
        ctx.lineWidth = sw(1.8);
        ctx.strokeStyle = color;
        ctx.stroke();
        this._progressRings(arr, shape, al, color, px, k);
      } else {
        // Planned: hollow, dashed outline.
        ctx.globalAlpha = al;
        ctx.fillStyle = THEME.bg;
        ctx.fill();
        ctx.setLineDash([3.2 * px, 2.6 * px]);
        ctx.lineWidth = sw(1.6);
        ctx.strokeStyle = color;
        ctx.stroke();
        ctx.setLineDash([]);
      }
    }
    // Pins, search hits, hover and selection rings.
    for (let i = 0; i < n; i++) {
      const e = emph[i];
      if (e <= 0.02) continue;
      const xi = x[i], yi = y[i];
      if (xi < vx0 || xi > vx1 || yi < vy0 || yi > vy1) continue;
      const r = rad[i];
      if (pinned[i]) {
        ctx.globalAlpha = e;
        ctx.beginPath();
        ctx.arc(xi + r * 0.85, yi - r * 0.85, 3.2 * px, 0, TAU);
        ctx.fillStyle = THEME.ink;
        ctx.fill();
        ctx.lineWidth = 1.5 * px;
        ctx.strokeStyle = THEME.bg;
        ctx.stroke();
      }
      if (matches && matches[i] && i !== selected) {
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = THEME.ink;
        ctx.lineWidth = 1.4 * px;
        ctx.beginPath();
        ctx.arc(xi, yi, r * 1.25 + 7 * px, 0, TAU);
        ctx.stroke();
      }
    }
    if (hovered >= 0 && hovered !== selected && active[hovered]) {
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = THEME.ink;
      ctx.lineWidth = 1.5 * px;
      ctx.beginPath();
      ctx.arc(x[hovered], y[hovered], rad[hovered] * 1.25 + 6 * px, 0, TAU);
      ctx.stroke();
    }
    if (selected >= 0 && active[selected]) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = THEME.focus;
      ctx.lineWidth = 2.2 * px;
      ctx.beginPath();
      ctx.arc(x[selected], y[selected], rad[selected] * 1.25 + 8 * px, 0, TAU);
      ctx.stroke();
    }

    // ── Labels (screen space) ───────────────────────────────────
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
    const labelCount = this._drawLabels(s, target);

    this.stats = { nodes: nodesDrawn, edges: edgesDrawn, labels: labelCount };
    return animating;
  }

  /** Progress rings for one batch of in-progress nodes: one stroke for the tracks, one for the arcs. */
  _progressRings(arr, shape, al, color, px, k) {
    const { ctx } = this;
    const x = this._sx, y = this._sy, rad = this._sr, prog = this._prog;
    const scale = shape === 'triangle' ? 1.18 : 1.08;
    if (rad[arr[0]] * k < 3) return; // too small to read: the glow carries the stage
    ctx.lineCap = 'round';
    ctx.lineWidth = this._sw(2.2);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.18 * al;
    ctx.beginPath();
    for (const i of arr) {
      const r = rad[i] * scale + 4.5 * px;
      ctx.moveTo(x[i] + r, y[i]);
      ctx.arc(x[i], y[i], r, 0, TAU);
    }
    ctx.stroke();
    ctx.globalAlpha = al;
    ctx.beginPath();
    for (const i of arr) {
      const p = prog[i];
      if (p <= 0) continue;
      const r = rad[i] * scale + 4.5 * px;
      const a1 = -Math.PI / 2 + TAU * p;
      ctx.moveTo(x[i], y[i] - r);
      ctx.arc(x[i], y[i], r, -Math.PI / 2, a1);
    }
    ctx.stroke();
  }

  _edgeCut(graph) {
    const BUDGET = 7000;
    if (graph.edges.length <= BUDGET) return 0;
    if (graph._edgeCut === undefined) {
      const c = Float64Array.from(graph.edges, (e) => e.coupling).sort();
      graph._edgeCut = c[c.length - BUDGET];
    }
    return graph._edgeCut;
  }

  // Faint star-chart grid: rings and spokes around the origin.
  _drawChart(vx0, vy0, vx1, vy1, px) {
    const ctx = this.ctx;
    ctx.strokeStyle = THEME.grid;
    ctx.lineWidth = px;
    const step = 140;
    const far = Math.max(Math.hypot(vx0, vy0), Math.hypot(vx1, vy0), Math.hypot(vx0, vy1), Math.hypot(vx1, vy1));
    const near = vx0 <= 0 && vx1 >= 0 && vy0 <= 0 && vy1 >= 0 ? 0 : Math.min(Math.abs(vx0), Math.abs(vx1), Math.abs(vy0), Math.abs(vy1));
    const maxRings = 40;
    ctx.globalAlpha = 0.07;
    ctx.beginPath();
    let rings = 0;
    for (let r = step; r <= far && rings < maxRings; r += step) {
      if (r < near - step) continue;
      ctx.moveTo(r, 0);
      ctx.arc(0, 0, r, 0, TAU);
      rings++;
    }
    ctx.stroke();
    ctx.globalAlpha = 0.045;
    ctx.beginPath();
    const R = Math.min(far, step * maxRings);
    for (let a = 0; a < 12; a++) {
      const t = (a * TAU) / 12;
      ctx.moveTo(step * 0.5 * Math.cos(t), step * 0.5 * Math.sin(t));
      ctx.lineTo(R * Math.cos(t), R * Math.sin(t));
    }
    ctx.stroke();
  }

  _drawRipple(s, px) {
    const { ctx } = this;
    const { graph, sim, now, rip } = s;
    const { result, t0, hopMs } = rip;
    const x = sim.x, y = sim.y, rad = sim.radius;
    const motion = !s.reducedMotion;
    const elapsed = now - t0;
    let animating = false;

    // Propagation along the strongest path into every reached app.
    ctx.lineCap = 'round';
    for (let d = 1; d < result.layers.length; d++) {
      for (const c of result.layers[d]) {
        if (!s.active[c]) continue;
        const p = result.parent[c];
        if (p < 0) continue;
        const prog = motion ? Math.max(0, Math.min(1, (elapsed - (d - 1) * hopMs) / hopMs)) : 1;
        if (prog <= 0) {
          animating = true;
          continue;
        }
        const st = result.strength[c];
        const x0 = x[p], y0 = y[p];
        const x1 = x0 + (x[c] - x0) * prog, y1 = y0 + (y[c] - y0) * prog;
        ctx.globalAlpha = 0.25 + 0.65 * Math.min(1, st * 1.4);
        ctx.strokeStyle = THEME.focus;
        ctx.lineWidth = (1 + 2.2 * st) * px;
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        if (prog < 1) {
          animating = true;
          ctx.globalAlpha = 1;
          ctx.fillStyle = THEME.focus;
          ctx.beginPath();
          ctx.arc(x1, y1, 3 * px, 0, TAU);
          ctx.fill();
        }
      }
    }

    // Each app pings once as the ripple reaches it.
    if (motion) {
      for (let d = 0; d < result.layers.length; d++) {
        const tOn = t0 + d * hopMs;
        const age = now - tOn;
        if (age < 0) {
          animating = true;
          continue;
        }
        if (age > 900) continue;
        animating = true;
        const f = age / 900;
        for (const c of result.layers[d]) {
          if (!s.active[c]) continue;
          ctx.globalAlpha = (1 - f) * (d === 0 ? 0.9 : 0.6);
          ctx.strokeStyle = domainColor(graph.nodes[c].domain);
          ctx.lineWidth = 2 * px;
          ctx.beginPath();
          ctx.arc(x[c], y[c], rad[c] + (6 + 26 * f) * px, 0, TAU);
          ctx.stroke();
        }
      }
      // Slow heartbeat around the source(s) while the ripple view is open.
      if (elapsed > result.layers.length * hopMs + 900) animating = false;
      const beat = (elapsed % 2400) / 2400;
      for (const c of result.layers[0]) {
        if (!s.active[c]) continue;
        ctx.globalAlpha = 0.5 * (1 - beat);
        ctx.strokeStyle = THEME.focus;
        ctx.lineWidth = 1.5 * px;
        ctx.beginPath();
        ctx.arc(x[c], y[c], rad[c] + (8 + 46 * beat) * px, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    return animating;
  }

  _drawLabels(s, target) {
    const { ctx, w, h } = this;
    const { graph, sim, camera: cam, selected, hovered, matches, rip, labels, active } = s;
    const n = graph.nodes.length;
    const k = cam.k;
    const emph = this.emph;
    if (labels === 'off' && selected < 0 && hovered < 0) return 0;

    // Priority: selected > hovered > search hits > ripple (by hop) > size.
    const cand = this._cand || (this._cand = []);
    cand.length = 0;
    // Auto: offer every name and let collision avoidance keep what fits,
    // biggest apps first; zoomed far out, only the hubs.
    const showAll = labels === 'all' || (labels === 'auto' && k >= 0.42);
    const bigOnly = labels === 'auto' && !showAll;
    for (let i = 0; i < n; i++) {
      if (!active[i] || emph[i] < 0.3) continue;
      let pr = -1;
      if (i === selected) pr = 1000;
      else if (i === hovered) pr = 900;
      else if (labels === 'off') continue;
      else if (matches && matches[i]) pr = 800;
      else if (rip && rip.result.hop[i] >= 0 && target[i] > 0.3) pr = 700 - rip.result.hop[i] * 50 + rip.result.strength[i] * 40;
      else if (showAll) pr = 100 + graph.nodes[i].degree;
      else if (bigOnly && graph.nodes[i].degree >= 8) pr = 100 + graph.nodes[i].degree;
      else if (matches || rip || selected >= 0) continue;
      if (pr < 0) continue;
      cand.push(i, pr);
    }
    const order = [];
    for (let c = 0; c < cand.length; c += 2) order.push(c);
    order.sort((a, b) => cand[b + 1] - cand[a + 1]);

    const CELL = 8;
    const gw = Math.ceil(w / CELL) + 1, gh = Math.ceil(h / CELL) + 1;
    if (!this._occ || this._occ.length < gw * gh) this._occ = new Uint8Array(gw * gh);
    const occ = this._occ;
    occ.fill(0, 0, gw * gh);
    // Reserve the space under visible nodes so names never cover other apps.
    if (order.length) {
      for (let i = 0; i < n; i++) {
        if (!active[i] || emph[i] < 0.3) continue;
        const sx = sim.x[i] * k + cam.x, sy = sim.y[i] * k + cam.y;
        const r = sim.radius[i] * k * 0.9;
        if (sx + r < 0 || sx - r > w || sy + r < 0 || sy - r > h) continue;
        const cx0 = Math.max(0, Math.floor((sx - r) / CELL)), cx1 = Math.min(gw - 1, Math.floor((sx + r) / CELL));
        const cy0 = Math.max(0, Math.floor((sy - r) / CELL)), cy1 = Math.min(gh - 1, Math.floor((sy + r) / CELL));
        for (let gy = cy0; gy <= cy1; gy++) for (let gx = cx0; gx <= cx1; gx++) occ[gy * gw + gx] = 2;
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineJoin = 'round';
    let drawn = 0;
    const max = 260;
    for (const c of order) {
      if (drawn >= max) break;
      const i = cand[c];
      const pr = cand[c + 1];
      const bold = i === selected;
      const name = graph.nodes[i].app.name;
      const tw = this.measure(name, bold);
      const nx = sim.x[i] * k + cam.x;
      const sy = sim.y[i] * k + cam.y;
      // Keep names fully on screen: slide them inward at the edges.
      const sx = nx - tw / 2 < 6 && nx > -10 ? 6 + tw / 2 : nx + tw / 2 > w - 6 && nx < w + 10 ? w - 6 - tw / 2 : nx;
      const r = sim.radius[i] * k * 1.25;
      const ty = sy + r + (i === selected ? 12 : 5);
      const th = bold ? 16 : 15;
      const x0 = sx - tw / 2 - 3, x1 = sx + tw / 2 + 3, y0 = ty - 1, y1 = ty + th;
      if (x1 < 0 || x0 > w || y1 < 0 || y0 > h) continue;
      const cx0 = Math.max(0, Math.floor(x0 / CELL)), cx1 = Math.min(gw - 1, Math.floor(x1 / CELL));
      const cy0 = Math.max(0, Math.floor(y0 / CELL)), cy1 = Math.min(gh - 1, Math.floor(y1 / CELL));
      let free = true;
      if (pr < 1000) {
        for (let gy = cy0; gy <= cy1 && free; gy++) for (let gx = cx0; gx <= cx1; gx++) if (occ[gy * gw + gx]) { free = false; break; }
      }
      if (!free) continue;
      for (let gy = cy0; gy <= cy1; gy++) for (let gx = cx0; gx <= cx1; gx++) occ[gy * gw + gx] = 1;
      ctx.font = bold ? LABEL_FONT_BOLD : LABEL_FONT;
      ctx.globalAlpha = Math.min(1, emph[i] * 1.15);
      ctx.lineWidth = 4;
      ctx.strokeStyle = THEME.halo;
      ctx.strokeText(name, sx, ty);
      ctx.fillStyle = pr >= 700 || i === selected ? THEME.ink : THEME.inkSoft;
      ctx.fillText(name, sx, ty);
      drawn++;
    }
    ctx.globalAlpha = 1;
    return drawn;
  }
}
