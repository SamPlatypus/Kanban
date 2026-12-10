import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE } from '../../www/network/src/data/sample.js';
import { buildGraph } from '../../www/network/src/core/graph.js';
import { Simulation } from '../../www/network/src/core/simulation.js';
import { QuadTree } from '../../www/network/src/core/quadtree.js';
import { stressDataset } from '../../www/network/src/data/stress.js';
import { nodeRadius } from '../../www/network/src/view/encoding.js';

function makeSim(data) {
  const g = buildGraph(data);
  const sim = new Simulation().setNodes(g.nodes.length, {
    radius: Float32Array.from(g.nodes, (n) => nodeRadius(n.degree)),
    group: Int32Array.from(g.nodes, (n) => n.domain),
    groups: data.domains.length,
  });
  sim.setLinks(g.edges);
  return { g, sim };
}

test('quadtree aggregates match brute force', () => {
  const n = 500;
  const xs = new Float64Array(n), ys = new Float64Array(n), ch = new Float64Array(n), r = new Float64Array(n);
  let s = 3;
  const rnd = () => ((s = (Math.imul(1103515245, s) + 12345) >>> 0) / 4294967296);
  for (let i = 0; i < n; i++) { xs[i] = rnd() * 1000; ys[i] = rnd() * 600; ch[i] = -1 - rnd(); r[i] = 3 + rnd() * 10; }
  const ids = Int32Array.from({ length: n }, (_, i) => i);
  const t = new QuadTree(16).build(xs, ys, ids, n, ch, r);
  const total = ch.reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(t.value[0] - total) < 1e-9);
  let wx = 0, w = 0;
  for (let i = 0; i < n; i++) { wx += Math.abs(ch[i]) * xs[i]; w += Math.abs(ch[i]); }
  assert.ok(Math.abs(t.cx[0] - wx / w) < 1e-6);
  assert.equal(t.maxR[0], Math.max(...r));
  // Every point appears exactly once in the leaves.
  const seen = new Uint8Array(n);
  for (let c = 0; c < t.count; c++) if (t.child[c] === -1) for (let k = t.start[c]; k < t.end[c]; k++) seen[t.perm[k]]++;
  assert.ok(seen.every((v) => v === 1));
  // find() returns the nearest hit.
  assert.equal(t.find(xs[42], ys[42], 0.5), 42);
});

test('sample layout converges: finite, settled, no overlaps', () => {
  const { sim } = makeSim(SAMPLE);
  let ticks = 0;
  while (sim.running && ticks < 2000) { sim.tick(); ticks++; }
  assert.ok(!sim.running, 'alpha cooled below alphaMin');
  assert.ok(ticks <= 400);
  for (let i = 0; i < sim.n; i++) assert.ok(Number.isFinite(sim.x[i]) && Number.isFinite(sim.y[i]));
  assert.ok(sim.energy() < 0.05, `kinetic energy ${sim.energy()}`);
  for (let i = 0; i < sim.n; i++) {
    for (let j = i + 1; j < sim.n; j++) {
      const d = Math.hypot(sim.x[i] - sim.x[j], sim.y[i] - sim.y[j]);
      assert.ok(d >= sim.radius[i] + sim.radius[j] - 0.5, `nodes ${i} and ${j} overlap`);
    }
  }
});

test('layout is deterministic for the same data', () => {
  const a = makeSim(SAMPLE).sim, b = makeSim(SAMPLE).sim;
  for (let k = 0; k < 200; k++) { a.tick(); b.tick(); }
  assert.deepEqual(Array.from(a.x), Array.from(b.x));
});

test('linked apps end up closer than unlinked ones on average', () => {
  const { g, sim } = makeSim(SAMPLE);
  for (let k = 0; k < 400; k++) sim.tick();
  const dist = (a, b) => Math.hypot(sim.x[a] - sim.x[b], sim.y[a] - sim.y[b]);
  let linked = 0, nl = 0, other = 0, no = 0;
  for (let a = 0; a < sim.n; a++) for (let b = a + 1; b < sim.n; b++) {
    if (g.edgeByKey.has(a * sim.n + b)) { linked += dist(a, b); nl++; } else { other += dist(a, b); no++; }
  }
  assert.ok(linked / nl < (other / no) * 0.8);
});

test('fixed nodes stay put; inactive nodes are ignored by every force', () => {
  const { sim } = makeSim(SAMPLE);
  sim.fx[3] = 123; sim.fy[3] = -45;
  const mask = new Uint8Array(sim.n).fill(1);
  mask[7] = 0;
  sim.setActive(mask);
  const x7 = sim.x[7], y7 = sim.y[7];
  for (let k = 0; k < 120; k++) sim.tick();
  assert.equal(sim.x[3], 123);
  assert.equal(sim.y[3], -45);
  assert.equal(sim.x[7], x7);
  assert.equal(sim.y[7], y7);
});

test('stop() freezes; reheat() restarts', () => {
  const { sim } = makeSim(SAMPLE);
  sim.tick();
  sim.stop();
  assert.ok(!sim.running);
  sim.reheat(1);
  assert.ok(sim.running);
  assert.equal(sim.alpha, 1);
});

test('Barnes–Hut stays fast on a large graph', () => {
  const { sim } = makeSim(stressDataset(2000));
  const t0 = performance.now();
  for (let k = 0; k < 20; k++) sim.tick();
  const per = (performance.now() - t0) / 20;
  for (let i = 0; i < sim.n; i++) assert.ok(Number.isFinite(sim.x[i]));
  assert.ok(per < 60, `tick took ${per.toFixed(1)} ms`);
});
