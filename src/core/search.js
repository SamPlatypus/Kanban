// Search over apps: names, deps, domains, platforms and summaries.
//
// Every free word must match something (AND). Name hits outrank dep hits,
// which outrank summary hits, so "kepler" puts Kepler Lens first, then the
// apps that use the Kepler data. Filters narrow without scoring:
//   is:done | is:building | is:planned     (also stage:…)
//   in:astro | domain:physics               (domain id or name prefix)
//   uses:kepler | dep:era5                  (dep id or name prefix)

import { STAGE_LABEL } from './graph.js';

const fold = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const words = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

const STAGE_ALIASES = {
  done: 'done', shipped: 'done', complete: 'done', finished: 'done',
  building: 'building', progress: 'building', wip: 'building', active: 'building', inprogress: 'building',
  planned: 'planned', idea: 'planned', next: 'planned', todo: 'planned',
};

export function buildIndex(graph) {
  return graph.nodes.map((node) => {
    const app = node.app;
    const domain = graph.domains[node.domain];
    const deps = app.deps.map((id) => graph.depById.get(id)).filter(Boolean);
    return {
      i: node.index,
      name: fold(app.name),
      nameWords: words(app.name),
      domainId: fold(domain?.id),
      domainWords: words(domain?.name),
      deps: deps.map((d) => ({ id: fold(d.id), name: d.name, words: words(d.name).concat(words(d.id)), kind: d.kind })),
      platforms: (app.platforms ?? []).map(fold),
      stage: app.stage,
      stageWords: words(STAGE_LABEL[app.stage]),
      summary: fold(`${app.summary ?? ''} ${app.next ?? ''}`),
    };
  });
}

function parse(query) {
  const filters = { stage: null, domain: null, dep: null };
  const terms = [];
  for (const raw of fold(query).split(/\s+/).filter(Boolean)) {
    const m = raw.match(/^(is|stage|in|domain|uses|dep):(.+)$/);
    if (m) {
      const [, key, val] = m;
      if (key === 'is' || key === 'stage') filters.stage = STAGE_ALIASES[val.replace(/[^a-z]/g, '')] ?? val;
      else if (key === 'in' || key === 'domain') filters.domain = val;
      else filters.dep = val;
    } else {
      const t = raw.replace(/[^a-z0-9]+/g, '');
      if (t) terms.push(t);
    }
  }
  return { filters, terms };
}

function subsequence(needle, hay) {
  let j = 0;
  for (let i = 0; i < hay.length && j < needle.length; i++) if (hay[i] === needle[j]) j++;
  return j === needle.length;
}

/**
 * @returns {{ results: {i:number, score:number, why:string|null}[], terms:string[], filtered:boolean }}
 */
export function search(index, query) {
  const { filters, terms } = parse(query);
  const filtered = !!(filters.stage || filters.domain || filters.dep);
  if (!terms.length && !filtered) return { results: [], terms, filtered };
  const results = [];
  for (const e of index) {
    if (filters.stage && e.stage !== filters.stage) continue;
    if (filters.domain && !(e.domainId.startsWith(filters.domain) || e.domainWords.some((w) => w.startsWith(filters.domain)))) continue;
    if (filters.dep && !e.deps.some((d) => d.id.startsWith(filters.dep) || d.words.some((w) => w.startsWith(filters.dep)))) continue;

    let score = 0;
    let why = null;
    let ok = true;
    for (const t of terms) {
      let s = 0;
      let reason = null;
      if (e.name.startsWith(t)) s = 14;
      else if (e.nameWords.some((w) => w.startsWith(t))) s = 11;
      else if (e.name.replace(/[^a-z0-9]/g, '').includes(t)) s = 7;
      if (s < 6) {
        const d = e.deps.find((d) => d.words.some((w) => w.startsWith(t)));
        if (d) {
          s = Math.max(s, 6);
          reason = `uses ${d.name}`;
        }
      }
      if (s < 4 && (e.domainId.startsWith(t) || e.domainWords.some((w) => w.startsWith(t)))) s = 4;
      if (s < 4 && (e.stageWords.some((w) => w.startsWith(t)) || STAGE_ALIASES[t] === e.stage)) s = 4;
      if (s < 3 && e.platforms.some((p) => p.startsWith(t))) s = 3;
      if (s < 2 && t.length >= 3 && e.summary.includes(t)) {
        s = 2;
        reason = reason ?? 'mentioned in summary';
      }
      if (s < 1 && t.length >= 3 && subsequence(t, e.name)) s = 1;
      if (!s) {
        ok = false;
        break;
      }
      score += s;
      if (reason && !why) why = reason;
    }
    if (!ok) continue;
    if (!terms.length) score = 1;
    results.push({ i: e.i, score, why });
  }
  results.sort((a, b) => b.score - a.score || index[a.i].name.localeCompare(index[b.i].name));
  return { results, terms, filtered };
}
