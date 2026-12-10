// Dataset validation for imported or pasted JSON. Returns a cleaned copy
// (unknown fields dropped, defaults filled) plus human-readable problems.
// Anything that would break rendering is an error; soft issues are warnings.

import { DEP_KINDS, STAGES } from './graph.js';

const MAX_APPS = 5000;
const MAX_DOMAINS = 13;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

const str = (v, max = 400) => (typeof v === 'string' ? v.slice(0, max) : v == null ? '' : String(v).slice(0, max));

export function validateDataset(input) {
  const errors = [];
  const warnings = [];
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: ['The file is not a JSON object with domains, deps and apps.'], warnings, data: null };
  }
  const domainsIn = Array.isArray(input.domains) ? input.domains : null;
  const depsIn = Array.isArray(input.deps) ? input.deps : null;
  const appsIn = Array.isArray(input.apps) ? input.apps : null;
  if (!domainsIn) errors.push('Missing "domains" array.');
  if (!depsIn) errors.push('Missing "deps" array.');
  if (!appsIn) errors.push('Missing "apps" array.');
  if (errors.length) return { ok: false, errors, warnings, data: null };

  if (domainsIn.length === 0) errors.push('"domains" is empty: add at least one.');
  if (domainsIn.length > MAX_DOMAINS) errors.push(`Up to ${MAX_DOMAINS} domains can be told apart by colour and shape; this file has ${domainsIn.length}.`);
  if (appsIn.length > MAX_APPS) errors.push(`Up to ${MAX_APPS} apps are supported; this file has ${appsIn.length}.`);

  const seen = new Set();
  const domains = [];
  domainsIn.forEach((d, k) => {
    const id = str(d?.id, 64);
    if (!ID.test(id)) return errors.push(`Domain ${k + 1}: "id" must be letters, digits, dashes (got "${id}").`);
    if (seen.has('d:' + id)) return errors.push(`Domain "${id}" appears twice.`);
    seen.add('d:' + id);
    domains.push({ id, name: str(d.name, 60) || id });
  });
  const domainIds = new Set(domains.map((d) => d.id));

  const deps = [];
  depsIn.forEach((d, k) => {
    const id = str(d?.id, 64);
    if (!ID.test(id)) return errors.push(`Dep ${k + 1}: "id" must be letters, digits, dashes (got "${id}").`);
    if (seen.has('p:' + id)) return errors.push(`Dep "${id}" appears twice.`);
    seen.add('p:' + id);
    let kind = str(d.kind, 20);
    if (!DEP_KINDS.includes(kind)) {
      warnings.push(`Dep "${id}": kind "${kind}" is not one of ${DEP_KINDS.join(', ')}; treated as library.`);
      kind = 'library';
    }
    deps.push({ id, name: str(d.name, 80) || id, kind, note: str(d.note, 300) });
  });
  const depIds = new Set(deps.map((d) => d.id));

  const apps = [];
  appsIn.forEach((a, k) => {
    const id = str(a?.id, 64);
    if (!ID.test(id)) return errors.push(`App ${k + 1}: "id" must be letters, digits, dashes (got "${id}").`);
    if (seen.has('a:' + id)) return errors.push(`App "${id}" appears twice.`);
    seen.add('a:' + id);
    const domain = str(a.domain, 64);
    if (!domainIds.has(domain)) return errors.push(`App "${id}": domain "${domain}" is not in "domains".`);
    let stage = str(a.stage, 20);
    if (!STAGES.includes(stage)) {
      warnings.push(`App "${id}": stage "${stage}" is not planned, building or done; treated as planned.`);
      stage = 'planned';
    }
    let progress = Number(a.progress);
    if (!Number.isFinite(progress)) progress = stage === 'done' ? 100 : 0;
    progress = Math.max(0, Math.min(100, Math.round(progress)));
    const depList = Array.isArray(a.deps) ? a.deps.map((x) => str(x, 64)) : [];
    const missing = depList.filter((x) => !depIds.has(x));
    if (missing.length) warnings.push(`App "${id}": unknown deps ${missing.map((m) => `"${m}"`).join(', ')} were dropped.`);
    apps.push({
      id,
      name: str(a.name, 60) || id,
      domain,
      stage,
      progress,
      platforms: Array.isArray(a.platforms) ? a.platforms.map((p) => str(p, 24)).slice(0, 8) : [],
      started: str(a.started, 10),
      updated: str(a.updated, 10),
      summary: str(a.summary, 400),
      next: str(a.next, 200),
      deps: [...new Set(depList.filter((x) => depIds.has(x)))],
    });
  });
  if (apps.length === 0 && !errors.length) errors.push('"apps" is empty: add at least one app.');

  const data = { version: 1, title: str(input.title, 80) || 'Studio brain map', domains, deps, apps };
  return { ok: errors.length === 0, errors, warnings, data: errors.length ? null : data };
}
