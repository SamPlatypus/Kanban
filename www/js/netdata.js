// Shared data for the Board and Network views.
//
// The board owns the data, and its schema is the master. The network map
// (www/network) reads the same apps as a { title, domains, deps, apps }
// dataset, and writes stage and progress back through the board (network.js).
// This module maps between the two shapes. It is pure (no DOM, no store), so
// the views, the tests and the sample exporter all use the same mapping.
//
// Optional fields the board schema takes from the network map:
//   state.domains  [{ id, name }]              subject areas; catalog order = map colour order
//   state.deps     [{ id, name, kind, note }]  shared assets; kind: dataset | api | library | framework
//   app.domain     a domain id
//   app.deps       [dep id]                    two apps are linked when they share a dep
//   app.next       free-text next step (otherwise the next open checklist item)
//   app.progress   0–100, set on the map; honoured only while the app is in progress
//
// Everything else the map shows comes from board fields:
//   stage      done stage → done, first stage → planned, any stage between → building
//   progress   position in the pipeline plus checklist credit (100 when done)
//   summary    tagline        started / updated   createdAt / updatedAt as YYYY-MM
//   title      studio name    archived apps are left off the map
import { newApp, ensureChecklist, stageById, pipelinePct, nextTask, applyStageChange, touch } from './model.js';
import { DEP_KINDS, DEP_KIND_LABEL } from '../network/src/core/graph.js';
import { DOMAIN_COLORS } from '../network/src/view/encoding.js';

export { DEP_KINDS, DEP_KIND_LABEL, DOMAIN_COLORS };
export const DEP_KIND_NAMES = { dataset: 'Dataset', api: 'API', library: 'Library', framework: 'Framework' };
export const NET_STAGES = { planned: 'Planned', building: 'In progress', done: 'Done' };

// The map's limits (www/network/src/core/schema.js): 22 domains, each with its own colour and shape.
const MAX_DOMAINS = 22;
const MAX_APPS = 5000;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
/** Id of the catch-all domain for apps without one; an import gives its apps no domain. */
export const FALLBACK_DOMAIN = 'unassigned';
const isFallback = (id) => /^unassigned(-\d+)?$/.test(id);

const clampPct = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
const pad = (n) => String(n).padStart(2, '0');
/** A timestamp as the map's YYYY-MM. */
export function monthOf(t) {
  const d = new Date(t);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
}
const parseMonth = (s) => {
  const m = /^(\d{4})-(\d{2})/.exec(String(s || ''));
  return m && +m[2] >= 1 && +m[2] <= 12 ? [+m[1], +m[2]] : null;
};

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}
/** The id the map uses for a board id: the same id whenever the map accepts it. */
export function netId(id) {
  const s = String(id ?? '');
  return ID.test(s) ? s : 'x-' + hash(s);
}
function freeId(base, taken) {
  let id = base;
  for (let k = 2; taken.has(id); k++) id = `${base}-${k}`;
  return id;
}
/** A readable id for a new catalog entry, unique among `taken`. */
export function slugId(name, taken) {
  const base = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'item';
  return freeId(base, taken);
}

// ---------------- catalogs ----------------
function cleanList(list, fn) {
  const seen = new Set();
  const out = [];
  for (const d of Array.isArray(list) ? list : []) {
    const id = d && typeof d === 'object' ? String(d.id ?? '').trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(fn(d, id));
  }
  return out;
}
/** Domains as stored: string ids, no duplicates, a name for each. */
export function cleanDomains(list) {
  return cleanList(list, (d, id) => ({ id, name: String(d.name || id).trim().slice(0, 60) || id }));
}
/** Shared assets as stored: string ids, no duplicates, a known kind. */
export function cleanDeps(list) {
  return cleanList(list, (d, id) => ({
    id,
    name: String(d.name || id).trim().slice(0, 80) || id,
    kind: DEP_KINDS.includes(d.kind) ? d.kind : 'library',
    note: String(d.note ?? '').slice(0, 300),
  }));
}
/** Tidy an app's optional network fields in place (used when loading stored or imported data). */
export function cleanAppFields(a) {
  if (a.domain != null) a.domain = String(a.domain);
  if (a.deps != null) a.deps = Array.isArray(a.deps) ? [...new Set(a.deps.filter(x => x != null && x !== '').map(String))] : [];
  if (a.next != null) a.next = String(a.next);
  if (a.progress != null) {
    if (Number.isFinite(Number(a.progress))) a.progress = clampPct(a.progress);
    else delete a.progress;
  }
  return a;
}

export function domainOf(state, app) {
  return app.domain ? (state.domains || []).find(d => d.id === app.domain) || null : null;
}
export function depsOf(state, app) {
  if (!app.deps?.length) return [];
  const byId = new Map((state.deps || []).map(d => [d.id, d]));
  return app.deps.map(id => byId.get(id)).filter(Boolean);
}
/** Apps (not archived) that share at least one asset with `app`, most shared first. */
export function linkedApps(state, app) {
  const mine = new Set(app.deps || []);
  if (!mine.size) return [];
  return state.apps
    .filter(b => b !== app && !b.archived)
    .map(b => ({ app: b, shared: (b.deps || []).filter(d => mine.has(d)).length }))
    .filter(x => x.shared)
    .sort((x, y) => y.shared - x.shared || x.app.name.localeCompare(y.app.name));
}

// ---------------- stages & progress ----------------
const workStages = (state) => state.stages.filter(s => !s.done);
const doneStage = (state) => state.stages.find(s => s.done) || state.stages[state.stages.length - 1];

/** planned | building | done: the app's stage as the map shows it. */
export function netStage(state, app) {
  const st = stageById(state, app.stage);
  if (st.done) return 'done';
  return st.id === workStages(state)[0]?.id ? 'planned' : 'building';
}
/** Progress from the board alone: pipeline position plus checklist credit, 0–100. */
export function derivedProgress(state, app) {
  return Math.round(pipelinePct(state, app) * 100);
}
/** 0–100 as the map shows it: the manual value while in progress, else derived from the board. */
export function netProgress(state, app) {
  const stage = netStage(state, app);
  if (stage === 'done') return 100;
  if (stage === 'building' && Number.isFinite(app.progress)) return clampPct(app.progress);
  return derivedProgress(state, app);
}
/** The board stage for a stage picked on the map. "In progress" keeps a card that is already in progress where it is. */
export function boardStageFor(state, app, stage) {
  const work = workStages(state);
  if (stage === 'done') return doneStage(state).id;
  if (stage === 'planned') return (work[0] || state.stages[0]).id;
  if (netStage(state, app) === 'building') return app.stage;
  return (work[1] || work[0] || state.stages[0]).id;
}
/**
 * Where a map app goes on the board: the stage its progress falls in (each
 * stage before the done one is an equal share of 0–100) and how many of that
 * stage's criteria are done.
 */
export function placement(state, stage, progress) {
  const work = workStages(state);
  if (stage === 'done' || !work.length) {
    const st = doneStage(state);
    return { stage: st.id, done: stage === 'done' ? (st.criteria || []).length : 0 };
  }
  const n = work.length;
  const at = (clampPct(progress) * n) / 100;
  const idx = stage === 'planned' ? 0 : Math.min(n - 1, Math.max(Math.min(1, n - 1), Math.floor(at)));
  const st = work[idx];
  const frac = Math.max(0, Math.min(1, at - idx));
  return { stage: st.id, done: Math.round(frac * (st.criteria || []).length) };
}

// ---------------- board → map ----------------
/**
 * The map's domains for these apps: every domain in the catalog, in catalog
 * order, so each keeps its colour and shows in the map's filter and legend,
 * even with no apps yet; a catch-all when needed. When they don't all fit,
 * only the domains in use.
 */
function mapDomains(state, apps) {
  const seen = new Set();
  const catalog = cleanDomains(state.domains).map(d => ({ ...d, nid: netId(d.id) })).filter(d => !seen.has(d.nid) && seen.add(d.nid));
  const used = new Set(apps.map(a => a.domain));
  const known = new Set(catalog.map(d => d.id));
  const homeless = apps.some(a => !known.has(a.domain));
  let slots = catalog.length + (homeless ? 1 : 0) <= MAX_DOMAINS ? catalog : catalog.filter(d => used.has(d.id));
  const room = homeless || slots.length > MAX_DOMAINS ? MAX_DOMAINS - 1 : MAX_DOMAINS;
  const folded = slots.length > room;
  slots = slots.slice(0, room);
  const domains = slots.map(d => ({ id: d.nid, name: d.name }));
  const slotOf = new Map(slots.map(d => [d.id, d.nid]));
  let fallback = null;
  if (homeless || folded) {
    fallback = freeId(FALLBACK_DOMAIN, new Set(domains.map(d => d.id)));
    domains.push({ id: fallback, name: folded ? 'Other' : 'No domain' });
  }
  return { domains, slotOf, fallback };
}

/** Active (not archived) apps with map-safe, unique ids. */
function mapApps(state) {
  const out = [];
  const seen = new Set();
  for (const a of state.apps) {
    if (a.archived) continue;
    const id = netId(a.id);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ a, id });
    if (out.length >= MAX_APPS) break;
  }
  return out;
}

/** The board as the network map's dataset. */
export function toNetworkDataset(state) {
  const list = mapApps(state);
  const { domains, slotOf, fallback } = mapDomains(state, list.map(x => x.a));
  const used = new Set(list.flatMap(x => x.a.deps || []));
  const depNet = new Map();
  const deps = [];
  for (const d of cleanDeps(state.deps)) {
    const nid = netId(d.id);
    if (!used.has(d.id) || deps.some(x => x.id === nid)) continue;
    depNet.set(d.id, nid);
    deps.push({ id: nid, name: d.name, kind: d.kind, note: d.note });
  }
  const apps = list.map(({ a, id }) => ({
    id,
    name: String(a.name || 'Untitled app').slice(0, 60),
    domain: slotOf.get(a.domain) ?? fallback,
    stage: netStage(state, a),
    progress: netProgress(state, a),
    platforms: (a.platforms || []).slice(0, 8).map(p => String(p).slice(0, 24)),
    started: monthOf(a.createdAt),
    updated: monthOf(a.updatedAt),
    summary: String(a.tagline || '').slice(0, 400),
    next: String(a.next || nextTask(a)?.text || '').slice(0, 200),
    deps: [...new Set((a.deps || []).map(d => depNet.get(d)).filter(Boolean))],
  }));
  return { version: 1, title: String(state.settings?.studioName || 'Studio').slice(0, 80), domains, deps, apps };
}

/** The colour the map gives an app's domain, or null when the app is not on the map. */
export function domainColor(state, app) {
  if (app.archived) return null;
  const { domains, slotOf, fallback } = mapDomains(state, mapApps(state).map(x => x.a));
  const k = domains.findIndex(d => d.id === (slotOf.get(app.domain) ?? fallback));
  return k < 0 ? null : DOMAIN_COLORS[k % DOMAIN_COLORS.length];
}

/** The board app behind a map id (an active one first). */
export function appByNetId(state, id) {
  return state.apps.find(a => !a.archived && netId(a.id) === id) || state.apps.find(a => netId(a.id) === id) || null;
}

// ---------------- map → board ----------------
const DOMAIN_EMOJI = {
  astro: '🔭', earth: '🌍', life: '🧬', physics: '⚛️', math: '🧮',
  chemistry: '⚗️', music: '🎵', art: '🎨', games: '🎮', biology: '🦠',
  utility: '🔧', health: '💪', finance: '💰', education: '🎓', lifestyle: '🌿',
  social: '💬', business: '💼', trading: '📈', websites: '🌐',
};

/**
 * A map app as a board app. Its stage and ticked criteria reproduce the map's
 * progress; when they can't get within 2 points, the exact value is kept as a
 * manual progress value. Dates: started → the 1st of that month, updated →
 * the last day of that month (never later than now).
 * @param {object} n  an app from a validated map dataset
 * @param {{ domains?: {id:string}[], now?: number, rank?: number }} opts
 */
export function boardAppFrom(state, n, { domains = [], now = Date.now(), rank = now } = {}) {
  const progressIn = Number.isFinite(n.progress) ? n.progress : n.stage === 'done' ? 100 : 0;
  const { stage, done } = placement(state, n.stage, progressIn);
  const first = (workStages(state)[0] || state.stages[0]).id;
  const s0 = parseMonth(n.started);
  const s1 = parseMonth(n.updated);
  const createdAt = Math.min(now, s0 ? new Date(s0[0], s0[1] - 1, 1, 9).getTime() : now);
  const updatedAt = Math.max(createdAt, Math.min(now, s1 ? new Date(s1[0], s1[1], 0, 17).getTime() : createdAt));
  const isDone = !!stageById(state, stage).done;
  const k = domains.findIndex(d => d.id === n.domain);
  const history = [{ t: createdAt, type: 'created', stage: first }];
  if (stage !== first) history.push({ t: updatedAt, type: 'stage', from: first, to: stage });
  const app = newApp(state, {
    id: n.id,
    name: n.name,
    emoji: DOMAIN_EMOJI[n.domain] || '🧩',
    color: DOMAIN_COLORS[(k < 0 ? 0 : k) % DOMAIN_COLORS.length],
    tagline: n.summary || '',
    stage,
    rank,
    priority: 3,
    platforms: [...(n.platforms || [])],
    category: '',
    monetization: '',
    effort: '',
    version: '',
    packageId: '',
    launchedAt: isDone ? updatedAt : null,
    history,
    createdAt,
    updatedAt,
    stageAt: updatedAt,
  });
  // Every stage before this one is finished; in this one, the first `done` criteria are.
  const idx = state.stages.findIndex(s => s.id === stage);
  app.checklists = {}; // rebuilt in stage order
  state.stages.slice(0, idx + 1).forEach((st, j) => {
    ensureChecklist(app, st);
    app.checklists[st.id].forEach((x, i) => { x.done = j < idx || i < done; });
  });
  if (n.domain) app.domain = n.domain;
  app.deps = [...(n.deps || [])];
  if (n.next) app.next = n.next;
  if (netStage(state, app) === 'building' && Math.abs(derivedProgress(state, app) - progressIn) > 2) app.progress = clampPct(progressIn);
  return app;
}

/**
 * Merge a validated map dataset into the board (mutates state). Domains and
 * deps join the catalogs. An app already on the board takes the dataset's
 * name, summary, domain, deps, platforms, next step, stage and progress; any
 * other app is added as a new card.
 * @returns {{ added: number, updated: number }}
 */
export function mergeDataset(state, data, { now = Date.now() } = {}) {
  state.domains = cleanDomains(state.domains);
  state.deps = cleanDeps(state.deps);
  const domainIds = new Map(state.domains.map(d => [netId(d.id), d.id]));
  for (const d of data.domains || []) {
    if (domainIds.has(d.id) || isFallback(d.id)) continue;
    state.domains.push({ id: d.id, name: d.name || d.id });
    domainIds.set(d.id, d.id);
  }
  const depIds = new Map(state.deps.map(d => [netId(d.id), d.id]));
  for (const d of data.deps || []) {
    if (depIds.has(d.id)) continue;
    state.deps.push(cleanDeps([d])[0]);
    depIds.set(d.id, d.id);
  }
  const platforms = state.settings.platforms;
  for (const p of (data.apps || []).flatMap(a => a.platforms || [])) if (!platforms.includes(p)) platforms.push(p);

  const byNet = new Map();
  for (const a of state.apps) if (!byNet.has(netId(a.id)) || !a.archived) byNet.set(netId(a.id), a);
  let rank = state.apps.reduce((m, a) => Math.max(m, a.rank || 0), now);
  let added = 0;
  let updated = 0;
  for (const n of data.apps || []) {
    const domain = domainIds.get(n.domain) || '';
    const deps = [...new Set((n.deps || []).map(id => depIds.get(id)).filter(Boolean))];
    const mine = byNet.get(n.id);
    if (!mine) {
      const app = boardAppFrom(state, { ...n, deps }, { domains: data.domains, now, rank: rank += 1000 });
      if (domain) app.domain = domain; else delete app.domain;
      state.apps.push(app);
      byNet.set(n.id, app);
      added++;
      continue;
    }
    const before = JSON.stringify(mine);
    mine.name = n.name || mine.name;
    if (n.summary) mine.tagline = n.summary;
    if (domain) mine.domain = domain; else delete mine.domain;
    mine.deps = deps;
    if (n.platforms?.length) mine.platforms = [...n.platforms];
    if (n.next && n.next !== (nextTask(mine)?.text || '')) mine.next = n.next;
    else if (!n.next) delete mine.next;
    if (n.stage !== netStage(state, mine)) {
      const to = n.stage === 'building' ? placement(state, 'building', n.progress).stage : boardStageFor(state, mine, n.stage);
      applyStageChange(state, mine, to);
    }
    if (netStage(state, mine) === 'building' && Math.abs(derivedProgress(state, mine) - n.progress) > 2) mine.progress = clampPct(n.progress);
    else delete mine.progress;
    if (JSON.stringify(mine) !== before) { touch(mine); updated++; }
  }
  return { added, updated };
}

/** Catalog entries of `incoming` that `current` lacks, added in place (backup merge). */
export function mergeCatalogs(current, incoming) {
  current.domains = cleanDomains([...(current.domains || []), ...(incoming.domains || [])]);
  current.deps = cleanDeps([...(current.deps || []), ...(incoming.deps || [])]);
  return current;
}
