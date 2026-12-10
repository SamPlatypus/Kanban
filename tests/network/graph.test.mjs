import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE } from '../../www/network/src/data/sample.js';
import { buildGraph, ripple, reach, coupling, edgeBetween, depsOf, graphStats } from '../../www/network/src/core/graph.js';

const g = buildGraph(SAMPLE);

test('sample data: 31 apps across 5 domains, every reference resolves', () => {
  assert.equal(SAMPLE.apps.length, 31);
  assert.equal(SAMPLE.domains.length, 5);
  const domainIds = new Set(SAMPLE.domains.map((d) => d.id));
  const depIds = new Set(SAMPLE.deps.map((d) => d.id));
  const appIds = new Set();
  for (const a of SAMPLE.apps) {
    assert.ok(!appIds.has(a.id), `duplicate app id ${a.id}`);
    appIds.add(a.id);
    assert.ok(domainIds.has(a.domain), `${a.id} has unknown domain ${a.domain}`);
    assert.ok(['planned', 'building', 'done'].includes(a.stage), `${a.id} stage`);
    assert.ok(a.progress >= 0 && a.progress <= 100);
    if (a.stage === 'done') assert.equal(a.progress, 100, `${a.id} done but not 100%`);
    for (const d of a.deps) assert.ok(depIds.has(d), `${a.id} uses unknown dep ${d}`);
  }
  for (const d of SAMPLE.domains) assert.ok(SAMPLE.apps.some((a) => a.domain === d.id), `${d.id} has no apps`);
  // The two datasets named in the brief are shared, so they create links.
  assert.ok(g.depUsers.get('kepler').length >= 2);
  assert.ok(g.depUsers.get('yale-solar').length >= 2);
});

test('every dep in the sample is used, and no app is isolated', () => {
  for (const [id, users] of g.depUsers) assert.ok(users.length >= 1, `${id} unused`);
  assert.equal(graphStats(g).isolated, 0);
});

test('edges link exactly the app pairs that share a dep, with summed rarity weights', () => {
  const n = g.nodes.length;
  for (let a = 0; a < n; a++) {
    for (let b = a + 1; b < n; b++) {
      const shared = g.nodes[a].app.deps.filter((d) => g.nodes[b].app.deps.includes(d));
      const e = edgeBetween(g, a, b);
      if (!shared.length) {
        assert.equal(e, null);
        continue;
      }
      assert.ok(e, `${g.nodes[a].id}–${g.nodes[b].id} should be linked`);
      assert.deepEqual([...e.deps].sort(), [...shared].sort());
      const expect = shared.reduce((s, d) => s + 1 / (g.depUsers.get(d).length - 1), 0);
      assert.ok(Math.abs(e.weight - expect) < 1e-9);
    }
  }
});

test('adjacency is symmetric and sorted strongest-first', () => {
  for (const nd of g.nodes) {
    const list = g.adj[nd.index];
    assert.equal(list.length, nd.degree);
    for (let k = 1; k < list.length; k++) assert.ok(g.edges[list[k - 1].edge].weight >= g.edges[list[k].edge].weight);
    for (const { to } of list) assert.ok(g.adj[to].some((x) => x.to === nd.index));
  }
});

test('edge-kind filter drops links that only exist through hidden kinds', () => {
  const noFw = buildGraph(SAMPLE, { edgeKinds: new Set(['dataset', 'api', 'library']) });
  assert.ok(noFw.edges.length < g.edges.length);
  for (const e of noFw.edges) for (const d of e.deps) assert.notEqual(noFw.depById.get(d).kind, 'framework');
});

test('coupling is monotonic in (0, 1)', () => {
  let prev = 0;
  for (const w of [0.05, 0.2, 0.5, 1, 2, 4]) {
    const c = coupling(w);
    assert.ok(c > prev && c < 1);
    prev = c;
  }
});

test('ripple: hop 1 is exactly the neighbours, hops are BFS distances', () => {
  const src = g.byId.get('kepler-lens').index;
  const r = ripple(g, [src], { maxDepth: 6 });
  assert.equal(r.hop[src], 0);
  const nbrs = new Set(g.adj[src].map((x) => x.to));
  assert.deepEqual(new Set(r.layers[1]), nbrs);
  // Independent BFS for distances.
  const dist = new Array(g.nodes.length).fill(-1);
  dist[src] = 0;
  const q = [src];
  while (q.length) {
    const u = q.shift();
    for (const { to } of g.adj[u]) if (dist[to] < 0) { dist[to] = dist[u] + 1; q.push(to); }
  }
  for (let i = 0; i < g.nodes.length; i++) assert.equal(r.hop[i], dist[i] <= 6 ? dist[i] : -1);
  // Parent pointers walk back to the source along real edges.
  for (let i = 0; i < g.nodes.length; i++) {
    if (r.hop[i] <= 0) continue;
    const p = r.parent[i];
    assert.equal(r.hop[p], r.hop[i] - 1);
    assert.ok(edgeBetween(g, p, i));
    assert.equal(r.via[i], edgeBetween(g, p, i).index);
  }
});

test('ripple strength decays along the strongest path', () => {
  const src = g.byId.get('kepler-lens').index;
  const r = ripple(g, [src], { maxDepth: 4 });
  for (let i = 0; i < g.nodes.length; i++) {
    if (r.hop[i] <= 0) continue;
    const p = r.parent[i];
    const e = g.edges[r.via[i]];
    assert.ok(Math.abs(r.strength[i] - r.strength[p] * e.coupling) < 1e-6);
    assert.ok(r.strength[i] <= r.strength[p] + 1e-9);
    // No other same-hop-1 parent gives a stronger path.
    for (const { to, edge } of g.adj[i]) {
      if (r.hop[to] === r.hop[i] - 1) assert.ok(r.strength[to] * g.edges[edge].coupling <= r.strength[i] + 1e-6);
    }
  }
});

test('ripple respects depth, damping threshold and hidden apps', () => {
  const src = g.byId.get('sunspot-diary').index;
  const d1 = ripple(g, [src], { maxDepth: 1 });
  assert.equal(d1.layers.length, 2);
  assert.equal(d1.affected, g.adj[src].length);

  const damped = ripple(g, [src], { maxDepth: 4, minStrength: 0.3 });
  for (let i = 0; i < g.nodes.length; i++) if (damped.hop[i] > 0) assert.ok(damped.strength[i] >= 0.3);
  assert.ok(damped.affected < ripple(g, [src], { maxDepth: 4 }).affected);

  const active = new Uint8Array(g.nodes.length).fill(1);
  const hidden = g.adj[src][0].to;
  active[hidden] = 0;
  const masked = ripple(g, [src], { maxDepth: 4, active });
  assert.equal(masked.hop[hidden], -1);
});

test('dependency ripple seeds every user of the dep at hop 0', () => {
  const users = g.depUsers.get('yale-solar');
  const r = ripple(g, users, { maxDepth: 2 });
  assert.deepEqual([...r.layers[0]].sort(), [...users].sort());
  for (const u of users) assert.equal(r.hop[u], 0);
  assert.equal(reach(g, users[0], 1), g.adj[users[0]].length);
});

test('depsOf lists an app\'s deps rarest first', () => {
  const list = depsOf(g, g.byId.get('star-atlas').index);
  for (let k = 1; k < list.length; k++) assert.ok(list[k - 1].users.length <= list[k].users.length);
});
