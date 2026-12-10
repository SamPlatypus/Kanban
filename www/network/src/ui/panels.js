// Sheet contents: app inspector, dependency view, apps table, settings.
// Each builder returns a fresh element tree; the controller swaps it in.
// With data shared from the board (app.source === 'shared'), stage edits move
// the app's card and imports add apps to the board; the panels say so.

import { h, icon, segmented, switchRow, rangeField } from './dom.js';
import { glyph, domainColor } from '../view/encoding.js';
import { STAGE_LABEL, DEP_KINDS, DEP_KIND_LABEL, reach, depsOf } from '../core/graph.js';

const KIND_ONE = { dataset: 'Dataset', api: 'API', library: 'Library', framework: 'Framework' };
const pct = (v) => `${Math.round(v * 100)}%`;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

function closeButton(app) {
  return h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Close panel', onclick: () => app.closeSheet() }, icon('close'));
}

function stageLine(a, domainIndex) {
  const line = h('div', { class: 'stage-line' },
    h('span', { class: 'stage-badge' }, glyph(domainIndex, { stage: a.stage, size: 18 }), STAGE_LABEL[a.stage] ?? a.stage),
  );
  if (a.stage === 'building') {
    line.append(
      h('div', { class: 'meter', role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-valuenow': String(a.progress), 'aria-label': 'Progress' },
        h('i', { style: { width: `${a.progress}%`, background: domainColor(domainIndex) } })),
      h('span', { class: 'pct', text: `${a.progress}%` }),
    );
  }
  return line;
}

function depNames(app, ids, max = 2) {
  const names = ids.map((id) => app.graph.depById.get(id)?.name ?? id);
  return names.length > max ? `${names.slice(0, max).join(', ')} +${names.length - max}` : names.join(', ');
}

function appRow(app, i, sub, endEl, onClick) {
  const node = app.graph.nodes[i];
  return h('li', null,
    h('button', { class: 'row', type: 'button', onclick: onClick ?? (() => app.select(i, { focus: true })) },
      glyph(node.domain, { stage: node.app.stage, size: 22 }),
      h('span', { class: 'r-main' }, h('span', { class: 'r-title', text: node.app.name }), sub ? h('span', { class: 'r-sub', text: sub }) : null),
      endEl ? h('span', { class: 'r-end' }, endEl) : null,
    ),
  );
}

function strengthEnd(s) {
  return [h('span', { class: 'bar', 'aria-hidden': 'true' }, h('i', { style: { width: pct(Math.min(1, s)) } })), h('span', { text: pct(s) })];
}

/** Ripple controls + affected apps grouped by hop. */
function rippleSection(app) {
  const rip = app.rip;
  const r = rip.result;
  const g = app.graph;
  const s = app.settings;
  const isDep = rip.source.type === 'dep';
  const total = r.affected + (isDep ? r.layers[0].length : 0);
  const sourceName = isDep ? g.depById.get(rip.source.id)?.name : g.nodes[rip.source.index].app.name;

  const sec = h('section', { class: 'section', 'aria-label': 'Ripple impact' },
    h('h3', null, 'Ripple impact', h('span', { class: 'aside', text: plural(total, 'app') })),
    h('p', { class: 'hint', text: isDep
      ? `If ${sourceName} changes, these apps feel it: first the ones that use it, then the apps they share other tech with.`
      : `If ${sourceName} changes, these apps share what changed. Impact follows the strongest chain of shared deps; rare shared deps carry more.` }),
  );

  const controls = h('div', { class: 'field' },
    h('div', { class: 'field-head' }, h('label', { text: 'Reach' })),
    segmented(
      [1, 2, 3, 4].map((d) => ({ value: d, label: d === 1 ? '1 hop' : `${d} hops` })),
      s.rippleDepth,
      (v) => app.setSetting('rippleDepth', v),
      { label: 'Ripple reach in hops', full: true },
    ),
  );
  sec.append(controls,
    rangeField('rip-min', 'Ignore impact below', {
      min: 0, max: 0.5, step: 0.05, value: s.rippleMin, format: pct,
      onChange: (v) => app.setSetting('rippleMin', v),
    }),
  );

  const names = isDep
    ? ['Use it directly', 'Second-order', 'Third-order', 'Fourth-order', 'Fifth-order']
    : ['Source', 'Direct', 'Second-order', 'Third-order', 'Fourth-order'];
  const start = isDep ? 0 : 1;
  let any = false;
  for (let d = start; d < r.layers.length; d++) {
    const layer = r.layers[d];
    if (!layer.length) continue;
    any = true;
    const ul = h('ul', { class: 'rows' });
    for (const c of layer) {
      let sub = null;
      if (d > 0) {
        const e = g.edges[r.via[c]];
        const p = r.parent[c];
        const viaDeps = depNames(app, e.deps);
        sub = d === 1 && !isDep ? `shares ${viaDeps}` : `via ${g.nodes[p].app.name} · ${viaDeps}`;
      } else {
        sub = g.domains[g.nodes[c].domain]?.name;
      }
      ul.append(appRow(app, c, sub, d > 0 ? strengthEnd(r.strength[c]) : null, () => app.select(c, { focus: true })));
    }
    sec.append(h('div', { class: 'hop-group' },
      h('p', { class: 'hop-title' }, h('b', { text: names[d] ?? `${d} hops` }), h('span', { text: String(layer.length) })),
      ul,
    ));
  }
  if (!any) sec.append(h('p', { class: 'hint', text: 'Nothing else is affected at this reach and threshold. Try more hops or a lower threshold.' }));
  if (app.hiddenCount() > 0) sec.append(h('p', { class: 'hint', text: `${plural(app.hiddenCount(), 'app')} hidden by filters ${app.hiddenCount() === 1 ? 'is' : 'are'} left out.` }));
  return sec;
}

export function appPanel(app, i) {
  const g = app.graph;
  const node = g.nodes[i];
  const a = node.app;
  const dom = g.domains[node.domain];
  const ripOn = app.rip && app.rip.source.type === 'app' && app.rip.source.index === i;
  const frag = h('div', { class: 'panel-app' });

  frag.append(h('div', { class: 's-head' },
    h('span', { class: 'glyph-lg' }, glyph(node.domain, { stage: a.stage, size: 30 })),
    h('div', { class: 'grow' },
      h('h2', { id: 'sheet-title', text: a.name }),
      h('p', { class: 'sub', text: [dom?.name, (a.platforms ?? []).join(', ')].filter(Boolean).join(' · ') }),
    ),
    closeButton(app),
  ));
  frag.append(stageLine(a, node.domain));
  if (a.summary) frag.append(h('p', { class: 'summary', text: a.summary }));
  if (a.next) frag.append(h('p', { class: 'next' }, h('b', { text: 'Next: ' }), a.next));

  const deps = depsOf(g, i);
  const unique = deps.filter((d) => d.users.length <= 1).length;
  const reached = ripOn ? app.rip.result.affected : reach(g, i, app.settings.rippleDepth, app.active, app.settings.rippleMin);
  frag.append(h('div', { class: 'tiles' },
    h('div', { class: 'tile' }, h('b', { text: String(g.adj[i].length) }), h('span', { text: 'linked apps' })),
    h('div', { class: 'tile' }, h('b', { text: String(reached) }), h('span', { text: 'in its ripple' })),
    h('div', { class: 'tile' }, h('b', { text: String(deps.length) }), h('span', { text: unique ? `deps, ${unique} unique` : 'deps' })),
  ));

  const pinned = !!app.pinned[i];
  const shared = app.source === 'shared';
  frag.append(h('div', { class: 'actions' },
    h('button', { class: 'btn' + (ripOn ? '' : ' primary'), type: 'button', 'aria-pressed': String(ripOn), onclick: () => (ripOn ? app.clearRipple() : app.startRipple({ type: 'app', index: i })) },
      icon('ripple'), ripOn ? 'Hide ripple' : 'Show ripple'),
    h('button', { class: 'btn', type: 'button', onclick: () => app.focusNode(i) }, icon('target'), 'Center'),
    h('button', { class: 'btn', type: 'button', 'aria-pressed': String(pinned), onclick: () => app.togglePin(i) }, icon('pin'), pinned ? 'Unpin' : 'Pin'),
    shared ? h('button', { class: 'btn', type: 'button', onclick: () => app.host.openDetails(a.id) }, icon('chevron'), 'Details') : null,
  ));

  if (ripOn) frag.append(rippleSection(app));

  // Tech & data, rarest first.
  const depList = h('ul', { class: 'rows' });
  for (const { dep, users } of deps) {
    const others = users.length - 1;
    const linked = app.edgeKinds.has(dep.kind);
    const sub = `${KIND_ONE[dep.kind] ?? dep.kind} · ${others <= 0 ? 'only this app' : `shared with ${plural(others, 'app')}`}${others > 0 && !linked ? ' (links hidden)' : ''}`;
    depList.append(h('li', null,
      h('button', { class: 'row', type: 'button', onclick: () => app.selectDep(dep.id) },
        h('span', { class: 'kind-icon' }, icon(dep.kind)),
        h('span', { class: 'r-main' }, h('span', { class: 'r-title', text: dep.name }), h('span', { class: 'r-sub', text: sub })),
        h('span', { class: 'r-end' }, icon('chevron')),
      )));
  }
  frag.append(h('section', { class: 'section' },
    h('h3', null, 'Tech & data', h('span', { class: 'aside', text: 'tap for its ripple' })),
    depList,
  ));

  // Linked apps by link strength.
  if (g.adj[i].length) {
    const ul = h('ul', { class: 'rows' });
    for (const { to, edge } of g.adj[i]) {
      const e = g.edges[edge];
      ul.append(appRow(app, to, `shares ${depNames(app, e.deps, 3)}`, strengthEnd(e.coupling)));
    }
    frag.append(h('section', { class: 'section' },
      h('h3', null, 'Linked apps', h('span', { class: 'aside', text: 'link strength' })),
      ul,
    ));
  }

  // Stage editor.
  const editor = h('section', { class: 'section' }, h('h3', null, 'Stage'));
  editor.append(segmented(
    [{ value: 'planned', label: 'Planned' }, { value: 'building', label: 'In progress' }, { value: 'done', label: 'Done' }],
    a.stage,
    (v) => app.setStage(i, v, v === 'done' ? 100 : v === 'planned' ? Math.min(a.progress, 20) : Math.max(5, Math.min(a.progress, 95))),
    { label: 'Stage', full: true },
  ));
  if (a.stage === 'building') {
    editor.append(rangeField('stage-progress', 'Progress', {
      min: 0, max: 100, step: 5, value: a.progress, format: (v) => `${v}%`,
      onInput: (v) => app.setStage(i, 'building', v, { quiet: true }),
      onChange: (v) => app.setStage(i, 'building', v),
    }));
  }
  editor.append(h('p', { class: 'hint', text: shared
    ? 'Changing the stage moves its card on the board. Progress follows the card’s checklist until you set it here.'
    : app.store.available ? 'Changes are saved on this device.' : 'This browser blocks storage, so changes last until you close the page.' }));
  frag.append(editor);

  frag.append(h('p', { class: 'foot', text: [a.started && `Started ${a.started}`, a.updated && `updated ${a.updated}`].filter(Boolean).join(', ') }));
  return frag;
}

export function depPanel(app, depId) {
  const g = app.graph;
  const dep = g.depById.get(depId);
  const users = g.depUsers.get(depId) ?? [];
  const ripOn = app.rip && app.rip.source.type === 'dep' && app.rip.source.id === depId;
  const frag = h('div', { class: 'panel-dep' });
  frag.append(h('div', { class: 's-head' },
    h('span', { class: 'kind-icon', style: { width: '40px', height: '40px', borderRadius: '12px' } }, icon(dep?.kind ?? 'library')),
    h('div', { class: 'grow' },
      h('h2', { id: 'sheet-title', text: dep?.name ?? depId }),
      h('p', { class: 'sub', text: `${KIND_ONE[dep?.kind] ?? 'Dependency'} · used by ${plural(users.length, 'app')}` }),
    ),
    closeButton(app),
  ));
  if (dep?.note) frag.append(h('p', { class: 'summary', text: dep.note }));
  frag.append(h('div', { class: 'actions' },
    h('button', { class: 'btn' + (ripOn ? '' : ' primary'), type: 'button', 'aria-pressed': String(ripOn), onclick: () => (ripOn ? app.clearRipple() : app.startRipple({ type: 'dep', id: depId })) },
      icon('ripple'), ripOn ? 'Hide ripple' : 'Show ripple'),
  ));
  if (ripOn) frag.append(rippleSection(app));
  else {
    const ul = h('ul', { class: 'rows' });
    for (const i of users) ul.append(appRow(app, i, g.domains[g.nodes[i].domain]?.name, null));
    frag.append(h('section', { class: 'section' }, h('h3', null, 'Used by'), ul));
  }
  return frag;
}

const SORTS = {
  name: { label: 'App', get: (app, i) => app.graph.nodes[i].app.name.toLowerCase(), dir: 1 },
  stage: { label: 'Stage', get: (app, i) => { const a = app.graph.nodes[i].app; return (a.stage === 'done' ? 200 : a.stage === 'building' ? 100 : 0) + a.progress; }, dir: -1 },
  links: { label: 'Links', get: (app, i) => app.graph.adj[i].length, dir: -1 },
  reach: { label: 'Reach', get: (app, i) => app.reachOf(i), dir: -1 },
};

export function listPanel(app) {
  const g = app.graph;
  const st = app.stats();
  const frag = h('div', { class: 'panel-list' });
  frag.append(h('div', { class: 's-head' },
    h('div', { class: 'grow' },
      h('h2', { id: 'sheet-title', text: 'Apps' }),
      h('p', { class: 'sub', text: `${st.apps} apps · ${st.links} links · ${st.byStage.building} in progress · ${st.byStage.done} done` }),
    ),
    closeButton(app),
  ));
  const sortKey = app.listSort ?? 'reach';
  const ids = g.nodes.map((nd) => nd.index).filter((i) => app.active[i]);
  const s = SORTS[sortKey];
  ids.sort((p, q) => {
    const a = s.get(app, p), b = s.get(app, q);
    return (a < b ? -1 : a > b ? 1 : 0) * s.dir || g.nodes[p].app.name.localeCompare(g.nodes[q].app.name);
  });

  const head = h('tr');
  for (const [key, def] of Object.entries(SORTS)) {
    head.append(h('th', { class: key === 'name' || key === 'stage' ? '' : 'num', scope: 'col', 'aria-sort': key === sortKey ? (def.dir === 1 ? 'ascending' : 'descending') : null },
      h('button', { type: 'button', onclick: () => { app.listSort = key; app.refreshSheet(); } }, def.label, key === sortKey ? icon('sort') : null)));
  }
  const body = h('tbody');
  for (const i of ids) {
    const nd = g.nodes[i];
    const a = nd.app;
    const tr = h('tr', { tabindex: '0', onclick: () => app.select(i, { focus: true }), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); app.select(i, { focus: true }); } } },
      h('td', null, h('span', { class: 't-app' }, glyph(nd.domain, { stage: a.stage, size: 18 }), a.name)),
      h('td', { class: 't-stage', text: a.stage === 'building' ? `${a.progress}%` : STAGE_LABEL[a.stage] }),
      h('td', { class: 'num', text: String(g.adj[i].length) }),
      h('td', { class: 'num', text: String(app.reachOf(i)) }),
    );
    body.append(tr);
  }
  const iconCss = { width: '14px', height: '14px', fill: 'none', stroke: 'currentColor', strokeWidth: '2' };
  for (const svg of head.querySelectorAll('svg')) Object.assign(svg.style, iconCss);
  frag.append(h('table', { class: 'tbl' }, h('thead', null, head), body));
  frag.append(h('p', { class: 'hint', style: { marginTop: '10px' }, text: `Reach counts the apps in each one's ripple at ${plural(app.settings.rippleDepth, 'hop')}, ignoring impact below ${pct(app.settings.rippleMin)}.${app.hiddenCount() ? ` ${plural(app.hiddenCount(), 'app')} hidden by filters.` : ''}` }));
  return frag;
}

export function settingsPanel(app) {
  const s = app.settings;
  const g = app.graph;
  const frag = h('div', { class: 'panel-settings' });
  frag.append(h('div', { class: 's-head' },
    h('div', { class: 'grow' }, h('h2', { id: 'sheet-title', text: 'Layers & physics' }), h('p', { class: 'sub', text: app.offlineLine() })),
    closeButton(app),
  ));

  // Key: what each mark means.
  const key = h('ul', { class: 'key' });
  g.domains.forEach((d, k) => key.append(h('li', null, glyph(k, { size: 18 }), d.name)));
  const stages = h('ul', { class: 'key', style: { marginTop: '10px' } },
    h('li', null, glyph(0, { stage: 'planned', size: 18 }), 'Planned: outline'),
    h('li', null, glyph(0, { stage: 'building', size: 18 }), 'In progress: glow + ring'),
    h('li', null, glyph(0, { stage: 'done', size: 18 }), 'Done: solid'),
  );
  frag.append(h('section', { class: 'section' },
    h('h3', null, 'Key'),
    key, stages,
    h('p', { class: 'key-note', text: 'Colour and shape both mark the domain. Size grows with linked apps. Thicker, brighter lines mean the two apps share rarer deps. Long-press a node to pin it.' }),
  ));

  // Ripple.
  frag.append(h('section', { class: 'section' },
    h('h3', null, 'Ripple'),
    switchRow('set-ripple', 'Show ripple when I tap an app', s.rippleMode, (v) => app.setSetting('rippleMode', v)),
    h('div', { class: 'field' },
      h('div', { class: 'field-head' }, h('label', { text: 'Reach' })),
      segmented([1, 2, 3, 4].map((d) => ({ value: d, label: d === 1 ? '1 hop' : `${d} hops` })), s.rippleDepth, (v) => app.setSetting('rippleDepth', v), { label: 'Ripple reach', full: true }),
    ),
    rangeField('set-ripmin', 'Ignore impact below', { min: 0, max: 0.5, step: 0.05, value: s.rippleMin, format: pct, onChange: (v) => app.setSetting('rippleMin', v) }),
  ));

  // Links.
  const kinds = h('div', { class: 'toggle-chips', role: 'group', 'aria-label': 'Which deps create links' });
  for (const kind of DEP_KINDS) {
    const on = s.edgeKinds.includes(kind);
    const count = [...g.depById.values()].filter((d) => d.kind === kind).length;
    kinds.append(h('button', {
      class: 'chip', type: 'button', 'aria-pressed': String(on),
      onclick: () => {
        const set = new Set(app.settings.edgeKinds);
        if (set.has(kind)) set.delete(kind); else set.add(kind);
        app.setSetting('edgeKinds', DEP_KINDS.filter((k) => set.has(k)));
      },
    }, h('span', { class: 'kind-icon', style: { width: '24px', height: '24px', background: 'none' } }, icon(kind)), h('span', { class: 'c-name', text: DEP_KIND_LABEL[kind] }), h('span', { class: 'n', text: String(count) })));
  }
  frag.append(h('section', { class: 'section' },
    h('h3', null, 'Links from', h('span', { class: 'aside', text: plural(g.edges.length, 'link') })),
    h('p', { class: 'hint', text: 'Turn off Frameworks to see only data and code lineage.' }),
    kinds,
  ));

  // Layout physics.
  frag.append(h('section', { class: 'section' },
    h('h3', null, 'Layout'),
    switchRow('set-cluster', 'Group by domain', s.cluster, (v) => app.setSetting('cluster', v)),
    rangeField('set-charge', 'Repulsion', { min: 40, max: 400, step: 10, value: -s.charge, onInput: (v) => app.setSetting('charge', -v, { live: true }), onChange: (v) => app.setSetting('charge', -v) }),
    rangeField('set-link', 'Link length', { min: 20, max: 200, step: 5, value: s.linkDistance, onInput: (v) => app.setSetting('linkDistance', v, { live: true }), onChange: (v) => app.setSetting('linkDistance', v) }),
    rangeField('set-gravity', 'Gravity', { min: 0, max: 0.2, step: 0.005, value: s.gravity, format: (v) => v.toFixed(3), onInput: (v) => app.setSetting('gravity', v, { live: true }), onChange: (v) => app.setSetting('gravity', v) }),
    h('div', { class: 'actions', style: { marginTop: '8px' } },
      h('button', { class: 'btn small', type: 'button', onclick: () => app.resetPhysics() }, 'Default physics'),
      h('button', { class: 'btn small', type: 'button', onclick: () => app.unpinAll() }, 'Unpin all'),
      h('button', { class: 'btn small', type: 'button', onclick: () => app.resetLayout() }, icon('reset'), 'New layout'),
    ),
  ));

  // Display.
  frag.append(h('section', { class: 'section' },
    h('h3', null, 'Display'),
    h('div', { class: 'field' },
      h('div', { class: 'field-head' }, h('label', { text: 'Names' })),
      segmented([{ value: 'auto', label: 'Auto' }, { value: 'all', label: 'All' }, { value: 'off', label: 'Off' }], s.labels, (v) => app.setSetting('labels', v), { label: 'Names on the map', full: true }),
    ),
    switchRow('set-glow', 'Pulse in-progress glow', s.animateGlow, (v) => app.setSetting('animateGlow', v), app.reducedMotion ? 'Your system asks for reduced motion, so the glow holds still.' : null),
    switchRow('set-hud', 'Performance meter', s.hud, (v) => app.setSetting('hud', v)),
  ));

  // Data.
  const msg = h('div', { class: 'msg', 'aria-live': 'polite' });
  const ta = h('textarea', { 'aria-label': 'Paste dataset JSON', placeholder: '{ "domains": [...], "deps": [...], "apps": [...] }', spellcheck: 'false' });
  const file = h('input', { type: 'file', accept: 'application/json,.json', hidden: true });
  file.addEventListener('change', async () => {
    const f = file.files?.[0];
    if (!f) return;
    showResult(msg, app.importJSON(await f.text()));
    file.value = '';
  });
  const fromBoard = !!app.host;
  frag.append(h('section', { class: 'section' },
    h('h3', null, 'Your data', h('span', { class: 'aside', text: app.dataSourceLabel() })),
    h('p', { class: 'hint', text: fromBoard
      ? 'The map shows the apps on your board. Importing a dataset adds its apps to the board. Same shape as the download.'
      : 'Swap the sample studio for your own apps. Same shape as the download.' }),
    h('div', { class: 'actions' },
      h('button', { class: 'btn small', type: 'button', onclick: () => app.downloadJSON() }, icon('download'), 'Download JSON'),
      h('button', { class: 'btn small', type: 'button', onclick: () => app.copyJSON() }, icon('copy'), 'Copy JSON'),
      h('button', { class: 'btn small', type: 'button', onclick: () => file.click() }, icon('upload'), 'Import file'),
      file,
    ),
    h('details', null,
      h('summary', { text: 'Paste your own JSON' }),
      ta,
      h('div', { class: 'actions', style: { marginTop: '8px' } },
        h('button', { class: 'btn small primary', type: 'button', onclick: () => showResult(msg, app.importJSON(ta.value)) }, 'Load it'),
        h('button', { class: 'btn small', type: 'button', onclick: () => { ta.value = app.datasetJSON(); } }, 'Fill with current'),
      ),
    ),
    msg,
    h('div', { class: 'actions', style: { marginTop: '10px' } },
      h('button', { class: 'btn small', type: 'button', onclick: () => app.clearEdits() }, fromBoard ? 'Clear manual progress' : 'Undo my stage edits'),
      fromBoard ? null : h('button', { class: 'btn small', type: 'button', onclick: () => app.restoreSample() }, 'Restore sample studio'),
      h('button', { class: 'btn small', type: 'button', onclick: () => app.loadStress(800) }, 'Stress test: 800 apps'),
    ),
  ));

  // Install / offline.
  const installSec = h('section', { class: 'section' }, h('h3', null, 'Offline'), h('p', { class: 'hint', text: app.offlineDetail() }));
  if (app.installPrompt) installSec.append(h('button', { class: 'btn primary', type: 'button', onclick: () => app.install() }, icon('install'), 'Install app'));
  frag.append(installSec);

  if (!app.coarsePointer) {
    const k = (keys, text) => [h('span', null, ...keys.map((x) => h('kbd', { text: x }))), h('span', { text })];
    frag.append(h('section', { class: 'section' },
      h('h3', null, 'Keyboard'),
      h('div', { class: 'kbd' },
        ...k(['/'], 'Search'), ...k(['Esc'], 'Clear selection, search or panel'),
        ...k(['R'], 'Reheat'), ...k(['Space'], 'Freeze / resume'),
        ...k(['0'], 'Fit to screen'), ...k(['P'], 'Ripple on tap'),
        ...k(['L'], 'Apps list'), ...k([','], 'This panel'),
        ...k(['+', '−'], 'Zoom'), ...k(['←', '→', '↑', '↓'], 'Pan'),
      ),
    ));
  }
  return frag;
}

function showResult(msg, res) {
  msg.textContent = '';
  msg.className = 'msg' + (res.ok ? '' : ' err');
  msg.append(res.ok ? res.note ?? `Loaded ${plural(res.data.apps.length, 'app')}.` : 'That data could not be loaded:');
  const lines = res.ok ? res.warnings : res.errors;
  if (lines.length) {
    const ul = h('ul');
    for (const l of lines.slice(0, 8)) ul.append(h('li', { text: l }));
    if (lines.length > 8) ul.append(h('li', { text: `…and ${lines.length - 8} more.` }));
    msg.append(ul);
  }
}
