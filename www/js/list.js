// Apps view: the whole portfolio as a sortable/groupable list, with bulk edit.
import { getState, update } from './store.js';
import { h, icon, menuSheet, promptDialog, confirmDialog, toast, haptic, swallowNextClick } from './ui.js';
import {
  stageById, stageIndex, pipelinePct, iceScore, dueInfo, PRIORITIES, SORTS, isStale, applyStageChange, logEvent, touch, testInfo, fmtDate,
  assignees, VERIFY,
} from './model.js';
import { matches } from './filters.js';
import { openDetail, restoreApp, undoWithToast, assignSheet } from './actions.js';

const ui = { sort: 'pipeline', group: 'stage', showArchived: false, selecting: false, selected: new Set(), scroll: 0 };

const LIST_SORTS = {
  pipeline: { label: 'Pipeline order', fn: (s) => (a, b) => stageIndex(s, a.stage) - stageIndex(s, b.stage) || a.rank - b.rank },
  progress: { label: 'Progress', fn: (s) => (a, b) => pipelinePct(s, b) - pipelinePct(s, a) },
  priority: { label: 'Priority', fn: () => SORTS.priority.fn },
  score: { label: 'ICE score', fn: () => SORTS.score.fn },
  due: { label: 'Due date', fn: () => SORTS.due.fn },
  updated: { label: 'Recently updated', fn: () => SORTS.updated.fn },
  age: { label: 'Longest in stage', fn: () => SORTS.age.fn },
  name: { label: 'Name A–Z', fn: () => SORTS.name.fn },
};
const GROUPS = { stage: 'Stage', priority: 'Priority', category: 'Category', platform: 'Platform', monetization: 'Monetization', assignee: 'Assigned to', none: 'No grouping' };

export function exitSelection() { if (ui.selecting) { ui.selecting = false; ui.selected.clear(); return true; } return false; }

export function renderList(view, rerender) {
  const state = getState();
  const old = view.querySelector('.scroll');
  if (old) ui.scroll = old.scrollTop;
  let apps = state.apps.filter(a => (ui.showArchived || !a.archived) && matches(state, a));
  apps.sort(LIST_SORTS[ui.sort].fn(state));

  const groups = groupApps(state, apps);
  const archivedCount = state.apps.filter(a => a.archived).length;
  const tools = h('div', { class: 'list-tools' },
    selectEl(Object.fromEntries(Object.entries(LIST_SORTS).map(([k, v]) => [k, v.label])), ui.sort, (v) => { ui.sort = v; rerender(); }, 'Sort'),
    selectEl(GROUPS, ui.group, (v) => { ui.group = v; rerender(); }, 'Group'),
    archivedCount ? h('button', { class: 'chip' + (ui.showArchived ? ' on' : ''), onclick: () => { ui.showArchived = !ui.showArchived; rerender(); } }, icon('archive', 'xs'), `Archived (${archivedCount})`) : null,
    h('span', { class: 'spacer' }),
    h('button', { class: 'chip' + (ui.selecting ? ' on' : ''), onclick: () => { ui.selecting = !ui.selecting; ui.selected.clear(); rerender(); } }, icon('select', 'xs'), ui.selecting ? 'Done' : 'Select'),
  );

  const content = [tools];
  if (!apps.length) {
    content.push(h('div', { class: 'empty-state' }, h('div', { class: 'big' }, '🗂️'), h('h3', null, state.apps.length ? 'Nothing matches' : 'No apps yet'), h('p', null, state.apps.length ? 'Try clearing the search or filters.' : 'Tap + to add your first app idea.')));
  }
  for (const g of groups) {
    content.push(h('div', { class: 'list-group-h', style: g.color ? { '--c': g.color } : null }, g.color ? h('span', { class: 'sdot' }) : null, g.label, h('span', { style: 'font-weight:500' }, `· ${g.apps.length}`)));
    content.push(h('div', { class: 'list-rows' }, g.apps.map(a => row(state, a, rerender))));
  }
  const scroll = h('div', { class: 'scroll narrow-wrap' }, ...content);
  view.replaceChildren(scroll);
  if (ui.selecting) view.append(bulkBar(state, rerender));
  requestAnimationFrame(() => { scroll.scrollTop = ui.scroll; });
}

function selectEl(options, value, onchange, label) {
  const el = h('select', { class: 'select', 'aria-label': label }, Object.entries(options).map(([k, v]) => h('option', { value: k, selected: k === value }, v)));
  el.addEventListener('change', () => onchange(el.value));
  return el;
}

function groupApps(state, apps) {
  if (ui.group === 'none') return [{ label: 'All apps', apps }];
  const map = new Map();
  const add = (key, label, color, order, a) => { if (!map.has(key)) map.set(key, { label, color, order, apps: [] }); map.get(key).apps.push(a); };
  for (const a of apps) {
    if (a.archived && ui.group === 'stage') { add('__arch', 'Archived', '#94a3b8', 999, a); continue; }
    switch (ui.group) {
      case 'stage': { const st = stageById(state, a.stage); add(st.id, st.name, st.color, stageIndex(state, st.id), a); break; }
      case 'priority': { const p = PRIORITIES[a.priority - 1]; add(p.value, `${p.label} · ${p.name}`, null, p.value, a); break; }
      case 'category': add(a.category || '—', a.category || 'No category', null, a.category ? 0 : 1, a); break;
      case 'monetization': add(a.monetization || '—', a.monetization || 'Not set', null, a.monetization ? 0 : 1, a); break;
      case 'platform': {
        if (!a.platforms.length) add('—', 'No platform', null, 99, a);
        for (const p of a.platforms) add(p, p, null, state.settings.platforms.indexOf(p) + 1 || 50, a);
        break;
      }
      case 'assignee': {
        const names = assignees(a);
        if (!names.length) add('—', 'Unassigned', null, 999, a);
        for (const n of names) add(n.toLowerCase(), n, null, state.settings.team.findIndex(t => t.toLowerCase() === n.toLowerCase()) + 1 || 500, a);
        break;
      }
    }
  }
  return [...map.values()].sort((x, y) => x.order - y.order || String(x.label).localeCompare(String(y.label)));
}

function ring(pct, color) {
  const r = 12, c = 2 * Math.PI * r;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 30 30'); svg.setAttribute('class', 'ring'); svg.setAttribute('aria-hidden', 'true');
  svg.innerHTML = `<circle cx="15" cy="15" r="${r}" fill="none" stroke="var(--surface-4)" stroke-width="4"/><circle cx="15" cy="15" r="${r}" fill="none" stroke="${color}" stroke-width="4" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 15 15)"/>`;
  return svg;
}

function row(state, a, rerender) {
  const st = stageById(state, a.stage);
  const pct = pipelinePct(state, a);
  const due = dueInfo(state, a);
  const t = !st.done ? testInfo(state, a) : null;
  const sel = ui.selected.has(a.id);
  const el = h('button', {
    class: 'lrow' + (sel ? ' selected' : '') + (a.archived ? ' archived' : ''), dataset: { id: a.id },
    'aria-pressed': ui.selecting ? String(sel) : null,
  },
  ui.selecting ? h('span', { class: 'sel' }, icon('check', 'xs')) : null,
  h('span', { class: 'em' }, a.emoji),
  h('div', { class: 'main' },
    h('div', { class: 'nm' }, a.name),
    h('div', { class: 'sub' },
      h('span', { class: 'stage-pill', style: { '--c': st.color } }, st.name),
      a.priority <= 3 ? h('span', { class: 'tag p' + a.priority }, PRIORITIES[a.priority - 1].label) : null,
      a.verification?.status ? h('span', { class: 'tag ' + VERIFY[a.verification.status].cls }, icon('shield', 'xs'), VERIFY[a.verification.status].badge) : null,
      assignees(a).length ? h('span', { class: 'tag who', title: 'Assigned to' }, icon('bot', 'xs'), assignees(a).length > 2 ? `${assignees(a).slice(0, 2).join(', ')} +${assignees(a).length - 2}` : assignees(a).join(', ')) : null,
      a.blocked ? h('span', { class: 'tag bad' }, icon('block', 'xs'), 'Blocked') : null,
      a.paused ? h('span', { class: 'tag' }, icon('pause', 'xs'), 'Paused') : null,
      a.archived ? h('span', { class: 'tag' }, a.archivedReason || 'Archived') : null,
      due ? h('span', { class: 'tag ' + due.cls, title: due.statusLabel }, due.label) : null,
      t ? h('span', { class: 'tag ' + (t.ready ? 'good' : 'info') }, t.ready ? 'Test ready' : `Test D${Math.min(t.elapsed, t.days)}/${t.days}`) : null,
      stageIndex(state, a.stage) === 0 ? h('span', { class: 'tag acc' }, `ICE ${iceScore(a).toFixed(1)}`) : null,
      isStale(state, a) ? h('span', { class: 'tag warn' }, 'Stale') : null,
      st.done && a.launchedAt ? h('span', { class: 'tag good' }, `Launched ${fmtDate(a.launchedAt)}`) : null)),
  h('div', { class: 'right' }, ring(pct, st.color), h('span', { class: 'pct' }, Math.round(pct * 100) + '%')));

  let timer = null, startX = 0, startY = 0, longPressed = false;
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return;
    longPressed = false; startX = e.clientX; startY = e.clientY;
    timer = setTimeout(() => {
      longPressed = true; haptic(15); swallowNextClick();
      if (!ui.selecting) { ui.selecting = true; ui.selected.clear(); }
      ui.selected.add(a.id);
      rerender();
    }, 420);
  });
  el.addEventListener('pointermove', (e) => { if (timer && Math.hypot(e.clientX - startX, e.clientY - startY) > 10) { clearTimeout(timer); timer = null; } });
  const clearT = () => { clearTimeout(timer); timer = null; };
  el.addEventListener('pointerup', clearT);
  el.addEventListener('pointercancel', clearT);
  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('click', () => {
    if (longPressed) { longPressed = false; return; }
    if (ui.selecting) {
      if (ui.selected.has(a.id)) ui.selected.delete(a.id); else ui.selected.add(a.id);
      rerender();
      return;
    }
    if (a.archived) { archivedMenu(a); return; }
    openDetail(a.id);
  });
  return el;
}

async function archivedMenu(a) {
  const v = await menuSheet({ title: `${a.emoji} ${a.name}`, items: [{ label: 'Restore to board', value: 'restore', icon: 'restore' }, { label: 'Open details', value: 'open', icon: 'arrowRight' }] });
  if (v === 'restore') restoreApp(a.id);
  if (v === 'open') openDetail(a.id);
}

function bulkBar(state, rerender) {
  const ids = [...ui.selected];
  const n = ids.length;
  const apply = (label, fn) => {
    update(s => { for (const a of s.apps) if (ui.selected.has(a.id)) { fn(a, s); touch(a); } }, { undo: label });
    toast(`${label} · ${n} app${n > 1 ? 's' : ''}`, { action: 'Undo', onAction: undoWithToast });
    ui.selecting = false; ui.selected.clear();
    rerender();
  };
  const btn = (ic, label, fn) => h('button', { class: 'icon-btn', 'aria-label': label, title: label, disabled: !n, onclick: fn }, icon(ic));
  return h('div', { class: 'bulkbar', role: 'toolbar', 'aria-label': 'Bulk actions' },
    h('span', { class: 'cnt' }, n ? `${n} selected` : 'Tap apps to select'),
    btn('select', 'Select all visible', () => { document.querySelectorAll('.lrow').forEach(r => ui.selected.add(r.dataset.id)); rerender(); }),
    btn('layers', 'Move to stage', async () => {
      const v = await menuSheet({ title: `Move ${n} apps to…`, items: state.stages.map(st => ({ label: st.name, value: st.id, color: st.color })) });
      if (v) apply(`Moved to ${stageById(state, v).name}`, (a, s) => applyStageChange(s, a, v));
    }),
    btn('flag', 'Set priority', async () => {
      const v = await menuSheet({ title: 'Set priority', items: PRIORITIES.map(p => ({ label: `${p.label} · ${p.name}`, value: p.value })) });
      if (v) apply('Priority set', (a) => { a.priority = v; });
    }),
    btn('bot', 'Assign to', () => assignSheet(ids, { onDone: () => { ui.selecting = false; ui.selected.clear(); rerender(); } })),
    btn('tag', 'Add tag', async () => {
      const v = await promptDialog({ title: `Tag ${n} apps`, placeholder: 'e.g. q3, client, experiment', confirm: 'Add tag' });
      const tags = (v || '').split(/[,\s]+/).map(t => t.replace(/^#/, '').toLowerCase()).filter(Boolean);
      if (tags.length) apply('Tagged', (a) => { a.tags = [...new Set([...a.tags, ...tags])]; });
    }),
    btn('archive', 'Archive', () => apply('Archived', (a) => { a.archived = true; a.archivedAt = Date.now(); a.archivedReason ||= 'Bulk archived'; a.focus = false; logEvent(a, { type: 'archived', reason: 'Bulk archived' }); })),
    btn('trash', 'Delete', async () => {
      const ok = await confirmDialog({ title: `Delete ${n} apps?`, message: 'They will be removed with their history. You can undo right after.', confirm: 'Delete', danger: true });
      if (!ok) return;
      update(s => { s.apps = s.apps.filter(a => !ui.selected.has(a.id)); }, { undo: 'bulk delete' });
      toast(`Deleted ${n} apps`, { action: 'Undo', onAction: undoWithToast });
      ui.selecting = false; ui.selected.clear(); rerender();
    }),
    h('button', { class: 'icon-btn', 'aria-label': 'Cancel selection', onclick: () => { ui.selecting = false; ui.selected.clear(); rerender(); } }, icon('close')));
}
