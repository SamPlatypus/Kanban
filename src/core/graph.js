// Graph model: apps are nodes; two apps are linked when they share deps.
//
// Link weight is a resource-allocation index: each shared dep adds
// 1 / (users(dep) - 1). A dataset only two apps touch adds 1.0; a charting
// library used by six adds 0.2. Rare shared deps pull apps together hardest,
// so the layout shows real lineage instead of a hairball around common tools.

export const DEP_KINDS = ['dataset', 'api', 'library', 'framework'];
export const DEP_KIND_LABEL = { dataset: 'Datasets', api: 'APIs', library: 'Libraries', framework: 'Frameworks' };
export const STAGES = ['planned', 'building', 'done'];
export const STAGE_LABEL = { planned: 'Planned', building: 'In progress', done: 'Done' };

/** How strongly a change crosses a link of weight w: 0..1. */
export function coupling(w) {
  return 1 - Math.exp(-1.4 * w);
}

/**
 * @param {object} data   dataset ({ domains, deps, apps })
 * @param {object} [opts]
 * @param {Set<string>|null} [opts.edgeKinds]  dep kinds that create links (null = all)
 */
export function buildGraph(data, opts = {}) {
  const edgeKinds = opts.edgeKinds ?? null;
  const domainIndex = new Map(data.domains.map((d, i) => [d.id, i]));
  const depById = new Map(data.deps.map((d) => [d.id, d]));

  const nodes = data.apps.map((app, index) => ({
    id: app.id,
    index,
    app,
    domain: domainIndex.get(app.domain) ?? 0,
    degree: 0,
    strength: 0,
  }));
  const byId = new Map(nodes.map((n) => [n.id, n]));

  /** depId -> node indices that use it (every dep, link-creating or not) */
  const depUsers = new Map(data.deps.map((d) => [d.id, []]));
  for (const node of nodes) {
    for (const depId of new Set(node.app.deps)) {
      if (!depUsers.has(depId)) depUsers.set(depId, []);
      depUsers.get(depId).push(node.index);
    }
  }

  const n = nodes.length;
  const edgeByKey = new Map();
  const edges = [];
  for (const [depId, users] of depUsers) {
    if (users.length < 2) continue;
    const dep = depById.get(depId);
    if (edgeKinds && dep && !edgeKinds.has(dep.kind)) continue;
    const share = 1 / (users.length - 1);
    for (let a = 0; a < users.length; a++) {
      for (let b = a + 1; b < users.length; b++) {
        const s = Math.min(users[a], users[b]);
        const t = Math.max(users[a], users[b]);
        const key = s * n + t;
        let edge = edgeByKey.get(key);
        if (!edge) {
          edge = { index: edges.length, source: s, target: t, deps: [], weight: 0 };
          edgeByKey.set(key, edge);
          edges.push(edge);
        }
        edge.deps.push(depId);
        edge.weight += share;
      }
    }
  }

  /** adjacency: node index -> [{ to, edge }] */
  const adj = nodes.map(() => []);
  for (const e of edges) {
    e.coupling = coupling(e.weight);
    adj[e.source].push({ to: e.target, edge: e.index });
    adj[e.target].push({ to: e.source, edge: e.index });
    nodes[e.source].degree++;
    nodes[e.target].degree++;
    nodes[e.source].strength += e.weight;
    nodes[e.target].strength += e.weight;
  }
  // Strongest links first so lists read in order of importance.
  for (const list of adj) list.sort((p, q) => edges[q.edge].weight - edges[p.edge].weight);

  return { data, nodes, edges, adj, byId, depById, depUsers, edgeByKey, domains: data.domains };
}

/** The edge joining nodes a and b, if any. */
export function edgeBetween(graph, a, b) {
  const n = graph.nodes.length;
  return graph.edgeByKey.get(Math.min(a, b) * n + Math.max(a, b)) ?? null;
}

/**
 * Ripple: breadth-first spread of impact from one or more seed apps.
 *
 * Hop 0 holds the seeds. Each later hop is the apps one link further out.
 * Strength carries along the strongest path: a child's strength is
 * parentStrength × coupling(link weight), so an app reached only through a
 * common library reads as a weak ripple and one sharing a rare dataset as a
 * strong one. `parent` and `via` record that strongest path, for drawing.
 *
 * @param {object} graph
 * @param {number[]} seeds              node indices at hop 0
 * @param {object} [opts]
 * @param {number} [opts.maxDepth=3]
 * @param {Uint8Array|null} [opts.active]  1 = node visible; hidden nodes neither receive nor pass impact
 * @param {number} [opts.minStrength=0]  impact below this dies out: the app is not reached that way
 */
export function ripple(graph, seeds, opts = {}) {
  const maxDepth = opts.maxDepth ?? 3;
  const active = opts.active ?? null;
  const minStrength = opts.minStrength ?? 0;
  const n = graph.nodes.length;
  const hop = new Int16Array(n).fill(-1);
  const parent = new Int32Array(n).fill(-1);
  const via = new Int32Array(n).fill(-1);
  const strength = new Float32Array(n);

  let frontier = [];
  for (const s of seeds) {
    if (s < 0 || s >= n || hop[s] !== -1) continue;
    if (active && !active[s]) continue;
    hop[s] = 0;
    strength[s] = 1;
    frontier.push(s);
  }
  const layers = [frontier.slice()];

  for (let depth = 1; depth <= maxDepth && frontier.length; depth++) {
    const next = [];
    for (const u of frontier) {
      for (const { to, edge } of graph.adj[u]) {
        if (active && !active[to]) continue;
        const h = hop[to];
        if (h !== -1 && h < depth) continue;
        const s = strength[u] * graph.edges[edge].coupling;
        if (s < minStrength) continue;
        if (h === -1) {
          hop[to] = depth;
          strength[to] = s;
          parent[to] = u;
          via[to] = edge;
          next.push(to);
        } else if (s > strength[to]) {
          strength[to] = s;
          parent[to] = u;
          via[to] = edge;
        }
      }
    }
    next.sort((a, b) => strength[b] - strength[a]);
    layers.push(next);
    frontier = next;
  }
  while (layers.length > 1 && layers[layers.length - 1].length === 0) layers.pop();

  let affected = 0;
  for (let d = 1; d < layers.length; d++) affected += layers[d].length;
  return { seeds: layers[0], hop, parent, via, strength, layers, affected, maxDepth, minStrength };
}

/** Number of apps a change to `index` reaches within `depth` hops. */
export function reach(graph, index, depth = 2, active = null, minStrength = 0) {
  return ripple(graph, [index], { maxDepth: depth, active, minStrength }).affected;
}

/** Dependencies of an app, each with its users (other apps), sorted rarest first. */
export function depsOf(graph, index) {
  const app = graph.nodes[index].app;
  return [...new Set(app.deps)]
    .map((id) => ({ dep: graph.depById.get(id) ?? { id, name: id, kind: 'library', note: '' }, users: graph.depUsers.get(id) ?? [] }))
    .sort((a, b) => a.users.length - b.users.length || a.dep.name.localeCompare(b.dep.name));
}

/** Summary numbers for the whole graph. */
export function graphStats(graph) {
  const byStage = { planned: 0, building: 0, done: 0 };
  for (const node of graph.nodes) byStage[node.app.stage] = (byStage[node.app.stage] ?? 0) + 1;
  const isolated = graph.nodes.filter((nd) => nd.degree === 0).length;
  return { apps: graph.nodes.length, links: graph.edges.length, deps: graph.depById.size, byStage, isolated };
}
