// Global search + filter state shared by Board and Apps views.
import { h, icon, openSheet, chipToggles, clear } from './ui.js';
import { PRIORITIES, dueInfo, isStale, testInfo, isLaunched, assignees } from './model.js';
import { domainOf, depsOf } from './netdata.js';

export const filter = { q: '', priorities: [], platforms: [], categories: [], tags: [], flags: [], assignees: [] };
const UNASSIGNED = '__none';

export const FLAGS = [
  { value: 'focus', label: 'In focus' },
  { value: 'blocked', label: 'Blocked' },
  { value: 'paused', label: 'Paused' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'stale', label: 'Stale' },
  { value: 'testing', label: 'Closed test running' },
  { value: 'timer', label: 'Timer running' },
  { value: 'duesoon', label: 'Due soon' },
  { value: 'pmpass', label: 'PM pass' },
  { value: 'pmfail', label: 'PM fail' },
];

export function filterCount() {
  return filter.priorities.length + filter.platforms.length + filter.categories.length + filter.tags.length + filter.flags.length + filter.assignees.length;
}
export function isFiltering() { return !!filter.q.trim() || filterCount() > 0; }
export function clearFilter() {
  filter.priorities = []; filter.platforms = []; filter.categories = []; filter.tags = []; filter.flags = []; filter.assignees = [];
}

export function matches(state, app) {
  const q = filter.q.trim().toLowerCase();
  if (q) {
    const hay = [app.name, app.tagline, app.category, app.packageId, app.notes, app.monetization, ...(app.tags || []), ...(app.platforms || []),
      app.github, app.assignedTo, app.filePath, app.verification?.notes, app.next, domainOf(state, app)?.name, ...depsOf(state, app).map(d => d.name)].join(' ').toLowerCase();
    if (!q.split(/\s+/).every(w => hay.includes(w.replace(/^#/, '')))) return false;
  }
  if (filter.priorities.length && !filter.priorities.includes(app.priority)) return false;
  if (filter.platforms.length && !filter.platforms.some(p => app.platforms.includes(p))) return false;
  if (filter.categories.length && !filter.categories.includes(app.category)) return false;
  if (filter.tags.length && !filter.tags.some(t => app.tags.includes(t))) return false;
  if (filter.assignees.length) {
    const names = assignees(app).map(n => n.toLowerCase());
    if (!filter.assignees.some(f => (f === UNASSIGNED ? !names.length : names.includes(f.toLowerCase())))) return false;
  }
  for (const f of filter.flags) {
    if (f === 'focus' && !app.focus) return false;
    if (f === 'blocked' && !app.blocked) return false;
    if (f === 'paused' && !app.paused) return false;
    if (f === 'overdue' && !dueInfo(state, app)?.overdue) return false;
    if (f === 'stale' && !isStale(state, app)) return false;
    if (f === 'testing' && !(testInfo(state, app) && !isLaunched(state, app))) return false;
    if (f === 'timer' && !app.time?.running) return false;
    if (f === 'duesoon' && !dueInfo(state, app)?.soon) return false;
    if (f === 'pmpass' && app.verification?.status !== 'pass') return false;
    if (f === 'pmfail' && app.verification?.status !== 'fail') return false;
  }
  return true;
}

export function allTags(state) {
  const set = new Map();
  for (const a of state.apps) for (const t of a.tags || []) set.set(t, (set.get(t) || 0) + 1);
  return [...set.entries()].sort((a, b) => b[1] - a[1]).map(([t]) => t);
}

/** Roster names plus any other names typed into apps, roster order first. */
export function allAssignees(state) {
  const out = new Map(state.settings.team.map(n => [n.toLowerCase(), n]));
  for (const a of state.apps) for (const n of assignees(a)) if (!out.has(n.toLowerCase())) out.set(n.toLowerCase(), n);
  return [...out.values()];
}

export function openFilterSheet(state, onChange) {
  const body = h('div');
  const render = () => {
    h(clear(body), null,
      section('Status', chipToggles(FLAGS, filter.flags, (v) => { filter.flags = v; onChange(); })),
      section('Priority', chipToggles(PRIORITIES.map(p => ({ value: p.value, label: `${p.label} ${p.name}` })), filter.priorities, (v) => { filter.priorities = v; onChange(); })),
      state.settings.platforms.length ? section('Platform', chipToggles(state.settings.platforms, filter.platforms, (v) => { filter.platforms = v; onChange(); })) : null,
      section('Assigned to', chipToggles([...allAssignees(state), { value: UNASSIGNED, label: 'Unassigned' }], filter.assignees, (v) => { filter.assignees = v; onChange(); })),
      state.settings.categories.length ? section('Category', chipToggles(state.settings.categories, filter.categories, (v) => { filter.categories = v; onChange(); })) : null,
      allTags(state).length ? section('Tags', chipToggles(allTags(state).map(t => ({ value: t, label: '#' + t })), filter.tags, (v) => { filter.tags = v; onChange(); })) : null,
    );
  };
  render();
  const sheet = openSheet({
    title: 'Filter apps',
    body,
    footer: [
      h('button', { class: 'btn ghost', onclick: () => { clearFilter(); render(); onChange(); } }, 'Clear all'),
      h('button', { class: 'btn primary', onclick: () => sheet.close() }, 'Done'),
    ],
  });
  return sheet;
}
function section(title, content) {
  return h('div', { class: 'field' }, h('div', { class: 'field-label' }, title), content);
}

/** Small bar under the top bar listing active filters. */
export function renderFilterBar(el, state, visible, total, onChange, openSheetFn) {
  if (!isFiltering()) { el.hidden = true; el.replaceChildren(); return; }
  el.hidden = false;
  const chips = [];
  const rm = (key, val) => () => { filter[key] = filter[key].filter(x => x !== val); onChange(); };
  for (const f of filter.flags) chips.push(chip(FLAGS.find(x => x.value === f)?.label || f, rm('flags', f)));
  for (const p of filter.priorities) chips.push(chip('P' + p, rm('priorities', p)));
  for (const p of filter.platforms) chips.push(chip(p, rm('platforms', p)));
  for (const c of filter.categories) chips.push(chip(c, rm('categories', c)));
  for (const t of filter.tags) chips.push(chip('#' + t, rm('tags', t)));
  for (const n of filter.assignees) chips.push(chip(n === UNASSIGNED ? 'Unassigned' : '@' + n, rm('assignees', n)));
  h(clear(el), null,
    h('span', { class: 'summary' }, `${visible} of ${total}`),
    filter.q.trim() ? h('span', { class: 'chip on' }, icon('search', 'xs'), `“${filter.q.trim()}”`) : null,
    ...chips,
    filterCount() ? h('button', { class: 'chip', onclick: () => { clearFilter(); onChange(); } }, 'Clear') : null,
    h('button', { class: 'chip', onclick: openSheetFn }, icon('filter', 'xs'), 'Edit'),
  );
}
function chip(label, onRemove) {
  return h('button', { class: 'chip on', onclick: onRemove, 'aria-label': `Remove filter ${label}` }, label, icon('close', 'xs x'));
}
