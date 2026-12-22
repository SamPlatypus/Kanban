// Full-screen app detail page.
import { getState, update, onChange } from './store.js';
import {
  h, icon, openPage, openSheet, segmented, chipToggles, stepper, autosize, debounce, toast, promptDialog, clear, haptic,
} from './ui.js';
import {
  PRIORITIES, SWATCHES, EMOJIS, stageById, stageIndex, progress, iceScore, testInfo, totalMinutes, fmtMinutes, fmtDate,
  fmtDateTime, fmtClock, ymd, uid, logEvent, touch, suggestPackageId, validPackageId, isLaunched, daysInStage, dueInfo,
  stageDurations, DAY, ago, assignees, joinAssignees, VERIFY, emptyVerification, filePaths, nextTask,
} from './model.js';
import {
  moveApp, toggleFocus, togglePause, toggleBlocked, toggleTimer, archiveApp, restoreApp, deleteApp, duplicateApp, applyTemplate,
} from './actions.js';
import { allTags } from './filters.js';
import { shareText, appToMarkdown } from './io.js';
import {
  domainOf, depsOf, linkedApps, domainColor, slugId, netStage, netProgress, DEP_KINDS, DEP_KIND_NAMES, DEP_KIND_LABEL, NET_STAGES,
} from './netdata.js';
import { revealOnMap } from './network.js';
import { relayPanel } from './relay.js';

let current = null; // { id, page, unsub, openPanels:Set, timerInt }

export function closeDetail(id) { if (current && (!id || current.id === id)) current.page.close(); }
export function currentDetailId() { return current?.id || null; }

export function openDetail(id, { panel } = {}) {
  if (current) { if (current.id === id) return; current.page.close(); }
  const app = find(id);
  if (!app) return;
  const page = openPage({
    title: app.name,
    actions: [
      h('button', { class: 'icon-btn', 'aria-label': 'Share', onclick: () => share(id) }, icon('share')),
      h('button', { class: 'icon-btn', 'aria-label': 'More', onclick: () => moreMenu(id) }, icon('more')),
    ],
    onClose: () => { ctx.unsub(); clearInterval(ctx.timerInt); if (current === ctx) current = null; },
  });
  const ctx = { id, page, openPanels: new Set(['criteria', ...(panel ? [panel] : [])]), unsub: () => {}, timerInt: 0, refocus: null };
  current = ctx;
  ctx.unsub = onChange((reason) => {
    if (reason === 'detail-edit') return;
    if (!find(id)) { page.close(); return; }
    render(ctx);
  });
  render(ctx);
}

const find = (id) => getState().apps.find(a => a.id === id);
/** Edit without re-rendering this page (for text inputs). */
const edit = (id, fn) => update(s => { const a = s.apps.find(x => x.id === id); if (a) { fn(a, s); touch(a); } }, { reason: 'detail-edit' });
/** Edit and re-render. */
const change = (id, fn, opts = {}) => update(s => { const a = s.apps.find(x => x.id === id); if (a) { fn(a, s); touch(a); } }, opts);

function render(ctx) {
  const state = getState();
  const app = find(ctx.id);
  if (!app) return;
  const body = ctx.page.body;
  // remember which panels are open + scroll position
  body.querySelectorAll('details[data-key]').forEach(d => { if (d.open) ctx.openPanels.add(d.dataset.key); else ctx.openPanels.delete(d.dataset.key); });
  const scroll = body.scrollTop;
  const active = document.activeElement;
  const refocusKey = ctx.refocus || (body.contains(active) && active.dataset?.focusKey) || null;
  ctx.refocus = null;
  ctx.page.setTitle(app.name);
  const stage = stageById(state, app.stage), relay = relayPanel(app);

  h(clear(body), null,
    hero(app),
    stageRail(state, app),
    advanceButton(state, app),
    actionGrid(app),
    app.archived ? h('div', { class: 'banner' }, h('span', { class: 'ic' }, icon('archive')), h('div', { class: 'txt' }, h('b', null, 'Archived'), app.archivedReason ? ` — ${app.archivedReason}` : ''), h('button', { class: 'btn small', onclick: () => restoreApp(app.id) }, 'Restore')) : null,
    app.blocked ? h('div', { class: 'banner', style: 'background:var(--danger-soft);margin-top:12px' }, h('span', { class: 'ic', style: 'color:var(--danger)' }, icon('block')), h('div', { class: 'txt' }, h('b', null, 'Blocked: '), app.blocked), h('button', { class: 'btn small', onclick: () => toggleBlocked(app.id) }, 'Unblock')) : null,
    panel(ctx, 'criteria', 'checklist', `${stage.name} exit criteria`, summaryProgress(app), criteriaPanel(ctx, state, app)),
    panel(ctx, 'verify', 'shield', 'PM verification', verifySummary(app), verifyPanel(state, app)),
    panel(ctx, 'details', 'edit', 'Details', detailsSummary(app), detailsPanel(state, app)),
    panel(ctx, 'relay', 'inbox', 'Relay', relay.summary, relay.body),
    stageIndex(state, app.stage) <= 1 || ctx.openPanels.has('ice') ? panel(ctx, 'ice', 'bolt', 'Idea score (ICE)', `ICE ${iceScore(app).toFixed(1)}`, icePanel(app)) : null,
    !stage.done || app.test.startedAt ? panel(ctx, 'test', 'users', 'Closed testing', testSummary(state, app), testPanel(state, app)) : null,
    panel(ctx, 'launch', 'rocket', 'Launch & metrics', isLaunched(state, app) ? `Launched ${fmtDate(app.launchedAt)}` : 'Not launched', launchPanel(state, app)),
    panel(ctx, 'repo', 'branch', 'Repository & files', repoSummary(app), repoPanel(app)),
    panel(ctx, 'network', 'network', 'Network map', networkSummary(state, app), networkPanel(state, app)),
    panel(ctx, 'links', 'link', 'Links', app.links.length ? `${app.links.length}` : '', linksPanel(ctx, app)),
    panel(ctx, 'notes', 'note', 'Notes', app.notes ? `${app.notes.length} chars` : '', notesPanel(app)),
    panel(ctx, 'time', 'timer', 'Time', fmtMinutes(totalMinutes(app)), timePanel(ctx, app)),
    panel(ctx, 'log', 'history', 'Devlog & history', `${app.history.length}`, logPanel(ctx, state, app)),
    h('div', { class: 'row', style: 'margin-top:18px;flex-wrap:wrap;justify-content:center' },
      h('button', { class: 'btn', onclick: () => { const nid = duplicateApp(app.id); if (nid) openDetail(nid); } }, icon('copy', 'sm'), 'Duplicate'),
      app.archived ? h('button', { class: 'btn', onclick: () => restoreApp(app.id) }, icon('restore', 'sm'), 'Restore')
        : h('button', { class: 'btn', onclick: () => archiveApp(app.id) }, icon('archive', 'sm'), 'Archive'),
      h('button', { class: 'btn danger', onclick: () => deleteApp(app.id) }, icon('trash', 'sm'), 'Delete')),
    h('p', { class: 'muted small-text', style: 'text-align:center;margin-top:14px' }, `Created ${fmtDate(app.createdAt, { year: true })} · updated ${ago(app.updatedAt)} · ${daysInStage(app)}d in ${stage.name}`),
  );
  body.scrollTop = scroll;
  if (refocusKey) body.querySelector(`[data-focus-key="${refocusKey}"]`)?.focus({ preventScroll: true });

  clearInterval(ctx.timerInt);
  if (app.time.running) {
    ctx.timerInt = setInterval(() => {
      const el = body.querySelector('.timer-box .clock');
      const a = find(ctx.id);
      if (el && a?.time.running) el.textContent = fmtClock(Date.now() - a.time.running);
    }, 1000);
  }
}

function panel(ctx, key, ic, title, summary, content) {
  const d = h('details', { class: 'panel', dataset: { key }, open: ctx.openPanels.has(key) },
    h('summary', null, h('span', { class: 'ic' }, icon(ic)), h('span', null, title), h('span', { class: 'sum' }, summary || ''), h('span', { class: 'chev' }, icon('chevDown', 'sm'))),
    h('div', { class: 'panel-body' }, content));
  d.addEventListener('toggle', () => { if (d.open) ctx.openPanels.add(key); else ctx.openPanels.delete(key); });
  return d;
}

// ---------------- Hero ----------------
function hero(app) {
  const name = h('input', { class: 'd-name', value: app.name, 'aria-label': 'App name', maxlength: 80, autocapitalize: 'words', dataset: { focusKey: 'name' } });
  const save = debounce(() => edit(app.id, a => { a.name = name.value.trim() || 'Untitled app'; }), 300);
  name.addEventListener('input', save);
  name.addEventListener('change', () => { save.flush(); current?.page.setTitle(name.value.trim() || 'Untitled app'); });
  const tag = h('input', { class: 'd-tagline', value: app.tagline, placeholder: 'One-line pitch…', 'aria-label': 'Pitch', maxlength: 140, dataset: { focusKey: 'tagline' } });
  const saveT = debounce(() => edit(app.id, a => { a.tagline = tag.value.trim(); }), 300);
  tag.addEventListener('input', saveT);
  tag.addEventListener('change', () => saveT.flush());
  return h('div', { class: 'd-hero' },
    h('button', { class: 'd-emoji', style: { '--ac': app.color }, 'aria-label': 'Change icon and color', onclick: () => pickLook(app.id) }, app.emoji),
    h('div', { style: 'flex:1;min-width:0' }, name, tag));
}

function pickLook(id) {
  const app = find(id);
  let emoji = app.emoji, color = app.color;
  const custom = h('input', { class: 'input', placeholder: 'Or type any emoji', maxlength: 8, style: 'margin-top:10px' });
  const grid = h('div', { class: 'emoji-grid' });
  const sw = h('div', { class: 'swatches' });
  const draw = () => {
    grid.replaceChildren(...EMOJIS.map(e => h('button', { class: e === emoji ? 'on' : '', onclick: () => { emoji = e; draw(); } }, e)));
    sw.replaceChildren(...SWATCHES.map(c => h('button', { class: 'swatch' + (c === color ? ' on' : ''), style: { '--c': c }, 'aria-label': c, onclick: () => { color = c; draw(); } })));
  };
  draw();
  custom.addEventListener('input', () => { const v = custom.value.trim(); if (v) { emoji = [...v].slice(0, 2).join(''); draw(); } });
  const sheet = openSheet({
    title: 'Icon & color',
    body: h('div', null, h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Color'), sw), h('div', { class: 'field-label', style: 'margin-bottom:6px' }, 'Icon'), grid, custom),
    footer: [h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => { change(id, a => { a.emoji = emoji; a.color = color; }); sheet.close(); } }, 'Save')],
  });
}

// ---------------- Stage rail + actions ----------------
function stageRail(state, app) {
  const idx = stageIndex(state, app.stage);
  return h('div', { class: 'stage-rail', role: 'group', 'aria-label': 'Stage' }, state.stages.map((st, i) => h('button', {
    class: 'stage-step' + (i < idx ? ' past' : i === idx ? ' current' : ''), style: { '--c': st.color },
    'aria-pressed': String(i === idx),
    onclick: () => { if (st.id !== app.stage) moveApp(app.id, st.id); },
  }, h('span', { class: 'sbar' }), st.name)));
}
function advanceButton(state, app) {
  if (app.archived) return null;
  const idx = stageIndex(state, app.stage);
  const next = state.stages[idx + 1];
  if (!next) return null;
  const p = progress(app);
  return h('button', { class: 'btn ' + (p.total && p.done === p.total ? 'primary' : 'tonal') + ' block advance', onclick: () => moveApp(app.id, next.id) },
    next.done ? icon('rocket', 'sm') : icon('arrowRight', 'sm'),
    next.done ? 'Mark as launched' : `Advance to ${next.name}`);
}
function actionGrid(app) {
  const btn = (on, cls, ic, label, fn) => h('button', { class: 'd-act' + (on ? ' on ' + cls : ''), 'aria-pressed': String(on), onclick: fn }, icon(ic), label);
  return h('div', { class: 'd-actions' },
    btn(app.focus, 'warn', 'star', app.focus ? 'Focused' : 'Focus', () => toggleFocus(app.id)),
    btn(!!app.time.running, 'good', app.time.running ? 'stop' : 'timer', app.time.running ? 'Stop' : 'Timer', () => toggleTimer(app.id)),
    btn(app.paused, '', app.paused ? 'play' : 'pause', app.paused ? 'Paused' : 'Pause', () => togglePause(app.id)),
    btn(!!app.blocked, 'bad', 'block', app.blocked ? 'Blocked' : 'Block', () => toggleBlocked(app.id)));
}

// ---------------- Exit criteria ----------------
function summaryProgress(app) { const p = progress(app); return p.total ? `${p.done}/${p.total}` : 'none'; }

function checklistEl(ctx, app, stageId) {
  const list = app.checklists[stageId] || [];
  const wrap = h('div', { class: 'checklist' });
  for (const item of list) {
    const ta = h('textarea', { class: 'ctext', rows: 1, 'aria-label': 'Checklist item', dataset: { focusKey: 'ci-' + item.id } });
    ta.value = item.text;
    autosize(ta);
    const save = debounce(() => edit(app.id, a => { const it = (a.checklists[stageId] || []).find(x => x.id === item.id); if (it) it.text = ta.value.trim(); }), 300);
    ta.addEventListener('input', save);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ta.blur(); } });
    ta.addEventListener('blur', () => { save.flush(); if (!ta.value.trim()) change(app.id, a => { a.checklists[stageId] = a.checklists[stageId].filter(x => x.id !== item.id); }); });
    wrap.append(h('div', { class: 'check' + (item.done ? ' done' : '') },
      h('button', {
        class: 'box', role: 'checkbox', 'aria-checked': String(item.done), 'aria-label': item.text,
        onclick: () => { haptic(8); change(app.id, a => { const it = a.checklists[stageId].find(x => x.id === item.id); it.done = !it.done; }); },
      }, icon('check', 'xs')),
      ta,
      h('button', { class: 'icon-btn del', 'aria-label': 'Remove item', onclick: () => change(app.id, a => { a.checklists[stageId] = a.checklists[stageId].filter(x => x.id !== item.id); }) }, icon('close', 'sm'))));
  }
  const input = h('input', { class: 'input', placeholder: 'Add a criterion…', enterkeyhint: 'done', dataset: { focusKey: 'add-' + stageId } });
  const add = () => {
    const t = input.value.trim();
    if (!t) return;
    ctx.refocus = 'add-' + stageId;
    change(app.id, a => { (a.checklists[stageId] ||= []).push({ id: uid(), text: t, done: false }); });
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  return h('div', null, wrap, h('div', { class: 'add-row' }, input, h('button', { class: 'btn tonal', onclick: add, 'aria-label': 'Add criterion' }, icon('plus', 'sm'))));
}

function criteriaPanel(ctx, state, app) {
  const p = progress(app);
  const stage = stageById(state, app.stage);
  const others = state.stages.filter(s => s.id !== app.stage);
  return h('div', null,
    p.total ? h('div', { class: 'mini-progress' }, h('div', { class: 'track' }, h('i', { style: { width: Math.round(p.pct * 100) + '%' } })), `${Math.round(p.pct * 100)}%`) : null,
    !app.checklists[app.stage] && stage.criteria.length ? h('button', { class: 'btn tonal small', style: 'margin-bottom:8px', onclick: () => applyTemplate(app.id, app.stage) }, icon('checklist', 'sm'), `Load ${stage.name} template`) : null,
    checklistEl(ctx, app, app.stage),
    h('div', { class: 'field-label', style: 'margin:16px 0 4px' }, 'Other stages'),
    others.map(st => {
      const sp = progress(app, st.id);
      const key = 'stage-' + st.id;
      const d = h('details', { dataset: { key }, open: ctx.openPanels.has(key) },
        h('summary', { class: 'other-stage', style: { '--c': st.color, cursor: 'pointer', listStyle: 'none' } },
          h('span', { class: 'sdot' }), h('span', { style: 'flex:1' }, st.name),
          h('span', { class: 'muted small-text' }, app.checklists[st.id] ? `${sp.done}/${sp.total}` : 'not started'), icon('chevDown', 'sm')),
        app.checklists[st.id] ? checklistEl(ctx, app, st.id)
          : h('button', { class: 'btn small tonal', style: 'margin:4px 0 8px', onclick: () => { ctx.openPanels.add(key); applyTemplate(app.id, st.id); } }, icon('checklist', 'sm'), `Prepare ${st.name} checklist`));
      d.addEventListener('toggle', () => { if (d.open) ctx.openPanels.add(key); else ctx.openPanels.delete(key); });
      return d;
    }),
  );
}

// ---------------- Details ----------------
function detailsSummary(app) {
  return [PRIORITIES[app.priority - 1]?.label, app.platforms[0], app.category].filter(Boolean).join(' · ');
}
function detailsPanel(state, app) {
  const s = state.settings;
  const sel = (opts, value, onch, placeholder = '—') => {
    const el = h('select', { class: 'select' }, h('option', { value: '' }, placeholder), opts.map(o => h('option', { value: o, selected: o === value }, o)));
    if (value && !opts.includes(value)) el.append(h('option', { value, selected: true }, value));
    el.addEventListener('change', () => onch(el.value));
    return el;
  };
  const text = (value, placeholder, onSave, extra = {}) => {
    const el = h('input', { class: 'input ' + (extra.mono ? 'mono' : ''), value: value || '', placeholder, ...extra.attrs });
    const d = debounce(() => onSave(el.value.trim()), 350);
    el.addEventListener('input', d);
    el.addEventListener('change', () => d.flush());
    return el;
  };
  const due = dueInfo(state, app);
  const pkg = text(app.packageId, s.packagePrefix + 'appname', (v) => { edit(app.id, a => { a.packageId = v; }); pkgHint.textContent = v && !validPackageId(v) ? 'Not a valid Android package name (e.g. com.studio.app)' : ''; }, { mono: true, attrs: { autocapitalize: 'off', spellcheck: 'false', dataset: { focusKey: 'pkg' } } });
  const pkgHint = h('div', { class: 'hint', style: 'color:var(--warn)' }, app.packageId && !validPackageId(app.packageId) ? 'Not a valid Android package name (e.g. com.studio.app)' : '');
  return h('div', null,
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Priority'),
      segmented(PRIORITIES.map(p => ({ value: p.value, label: p.name })), app.priority, (v) => change(app.id, a => { a.priority = v; }))),
    s.platforms.length ? h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Platforms'),
      chipToggles([...new Set([...s.platforms, ...app.platforms])], app.platforms, (v) => edit(app.id, a => { a.platforms = v; }))) : null,
    assigneeField(state, app),
    h('div', { class: 'grid2', style: 'margin-bottom:14px' },
      h('div', { class: 'field' }, h('label', null, 'Category'), sel(s.categories, app.category, (v) => edit(app.id, a => { a.category = v; }))),
      h('div', { class: 'field' }, h('label', null, 'Monetization'), sel(s.monetization, app.monetization, (v) => edit(app.id, a => { a.monetization = v; })))),
    s.efforts.length ? h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Effort'),
      chipToggles(s.efforts, app.effort ? [app.effort] : [], (v) => edit(app.id, a => { a.effort = v[0] || ''; }), { single: true })) : null,
    h('div', { class: 'grid2', style: 'margin-bottom:14px' },
      h('div', { class: 'field' }, h('label', null, 'Due date'),
        (() => { const el = h('input', { class: 'input', type: 'date', value: app.targetDate || '', 'aria-label': 'Due date' }); el.addEventListener('change', () => change(app.id, a => { a.targetDate = el.value; })); return el; })(),
        due ? h('div', { class: 'due-line' }, h('span', { class: 'tag ' + due.cls }, icon('calendar', 'xs'), due.statusLabel), h('span', { class: 'hint' }, due.label),
          h('button', { class: 'linkish', onclick: () => change(app.id, a => { a.targetDate = ''; }) }, 'Clear')) : null),
      h('div', { class: 'field' }, h('label', null, 'Version'), text(app.version, '0.1.0', (v) => edit(app.id, a => { a.version = v; }), { mono: true, attrs: { inputmode: 'decimal', dataset: { focusKey: 'ver' } } }))),
    h('div', { class: 'field' }, h('label', null, 'Package / bundle ID'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, pkg),
        h('button', { class: 'btn small', onclick: () => { const v = suggestPackageId(s.packagePrefix, find(app.id).name); pkg.value = v; change(app.id, a => { a.packageId = v; }); } }, 'Suggest')),
      pkgHint),
    tagsField(state, app),
  );
}
function tagsField(state, app) {
  const input = h('input', { class: 'input', placeholder: 'Add tag and press Enter', enterkeyhint: 'done', autocapitalize: 'off', dataset: { focusKey: 'tag' } });
  const addTags = (raw) => {
    const tags = raw.split(/[,\s]+/).map(t => t.replace(/^#/, '').trim().toLowerCase()).filter(Boolean);
    if (!tags.length) return;
    if (current) current.refocus = 'tag';
    change(app.id, a => { a.tags = [...new Set([...a.tags, ...tags])]; });
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTags(input.value); input.value = ''; } });
  input.addEventListener('blur', () => { if (input.value.trim()) { addTags(input.value); input.value = ''; } });
  const suggestions = allTags(state).filter(t => !app.tags.includes(t)).slice(0, 8);
  return h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Tags'),
    app.tags.length ? h('div', { class: 'chips' }, app.tags.map(t => h('button', { class: 'chip on', 'aria-label': `Remove tag ${t}`, onclick: () => change(app.id, a => { a.tags = a.tags.filter(x => x !== t); }) }, '#' + t, icon('close', 'xs x')))) : null,
    input,
    suggestions.length ? h('div', { class: 'chips' }, suggestions.map(t => h('button', { class: 'chip', onclick: () => change(app.id, a => { a.tags = [...a.tags, t]; }) }, icon('plus', 'xs'), t))) : null);
}

// ---------------- Assigned to ----------------
/** Free-text "Assigned to" (AI role names), with one-tap chips from the team roster in Settings. */
function assigneeField(state, app) {
  const input = h('input', {
    class: 'input', value: app.assignedTo || '', placeholder: 'e.g. Claude, v0', enterkeyhint: 'done', autocapitalize: 'words',
    autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Assigned to', dataset: { focusKey: 'assignee' },
  });
  const save = debounce(() => edit(app.id, a => { a.assignedTo = input.value.trim(); }), 350);
  const chips = h('div', { class: 'chips', style: 'margin-top:8px' });
  const draw = () => {
    const cur = assignees({ assignedTo: input.value });
    const has = (n) => cur.some(x => x.toLowerCase() === n.toLowerCase());
    h(clear(chips), null, state.settings.team.map(name => h('button', {
      type: 'button', class: 'chip' + (has(name) ? ' on' : ''), 'aria-pressed': String(has(name)),
      onclick: () => {
        const list = assignees({ assignedTo: input.value });
        input.value = joinAssignees(has(name) ? list.filter(x => x.toLowerCase() !== name.toLowerCase()) : [...list, name]);
        save(); save.flush(); draw();
      },
    }, icon(has(name) ? 'check' : 'plus', 'xs'), name)));
  };
  input.addEventListener('input', () => { save(); draw(); });
  input.addEventListener('change', () => save.flush());
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
  draw();
  return h('div', { class: 'field' }, h('label', null, 'Assigned to'), input, chips,
    h('div', { class: 'hint', style: 'margin-top:4px' }, 'Separate several with commas. Edit the roster in Settings → Custom lists → AI team.'));
}

// ---------------- PM verification ----------------
function verifySummary(app) {
  const v = app.verification;
  return v?.status ? `${VERIFY[v.status].label}${v.at ? ' · ' + fmtDate(v.at) : ''}` : 'not reviewed';
}
function verifyPanel(state, app) {
  const v = { ...emptyVerification(), ...app.verification };
  const notes = h('textarea', { class: 'textarea', rows: 3, placeholder: 'What was checked, what failed, what to fix before the next pass…', 'aria-label': 'Verification notes', dataset: { focusKey: 'verify-notes' } });
  notes.value = v.notes || '';
  autosize(notes);
  const saveNotes = debounce(() => edit(app.id, a => { a.verification = { ...emptyVerification(), ...a.verification, notes: notes.value }; }), 400);
  notes.addEventListener('input', saveNotes);
  notes.addEventListener('blur', () => saveNotes.flush());
  const setStatus = (status) => {
    saveNotes.flush();
    haptic(10);
    change(app.id, a => {
      const prev = { ...emptyVerification(), ...a.verification };
      const next = prev.status === status ? '' : status; // tap the active one again to clear
      a.verification = { ...prev, status: next, at: next ? Date.now() : null, stage: next ? a.stage : '', version: next ? a.version || '' : '' };
      logEvent(a, { type: 'verify', status: next, stage: a.stage, version: a.version || '' });
    });
  };
  const btn = (status) => {
    const on = v.status === status, d = VERIFY[status];
    return h('button', { class: 'd-act' + (on ? ' on ' + d.cls : ''), 'aria-pressed': String(on), dataset: { verify: status }, onclick: () => setStatus(status) },
      icon(d.icon), on ? (status === 'pass' ? 'Approved' : 'Failed') : d.label);
  };
  const st = v.stage ? state.stages.find(x => x.id === v.stage) : null;
  return h('div', null,
    h('p', { class: 'msg small-text' }, 'Project-manager sign-off for the current build pass. Tap Pass or Fail; tap it again to clear.'),
    h('div', { class: 'd-actions two' }, btn('pass'), btn('fail')),
    v.status ? h('div', { class: 'due-line', style: 'margin-top:10px' },
      h('span', { class: 'tag ' + VERIFY[v.status].cls }, icon('shield', 'xs'), VERIFY[v.status].badge),
      h('span', { class: 'hint' }, `${v.status === 'pass' ? 'Approved' : 'Marked failed'} ${fmtDateTime(v.at)}${st ? ` · ${st.name}` : ''}${v.version ? ` · v${v.version}` : ''}`)) : null,
    v.status && st && v.stage !== app.stage ? h('div', { class: 'small-text', style: 'color:var(--warn);margin-top:6px' }, `This review was for ${st.name}; the app is now in ${stageById(state, app.stage).name}.`) : null,
    h('div', { class: 'field', style: 'margin:12px 0 0' }, h('label', null, 'Notes'), notes));
}

// ---------------- Repository & files ----------------
function repoSummary(app) {
  const n = filePaths(app).length;
  return [app.github ? 'GitHub' : '', n ? `${n} file${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
}
async function copyText(text, what) {
  if (!text.trim()) return;
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = h('textarea', { style: 'position:fixed;opacity:0' });
    ta.value = text; document.body.append(ta); ta.select();
    try { document.execCommand('copy'); } finally { ta.remove(); }
  }
  toast(`Copied ${what}`);
}
/** GitHub URL and local file references: stored and shown as plain text, never turned into links. */
function repoPanel(app) {
  const gh = h('input', {
    class: 'input mono', type: 'text', value: app.github || '', placeholder: 'https://github.com/you/repo', inputmode: 'url',
    autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'GitHub repository URL', dataset: { focusKey: 'github' },
  });
  const saveGh = debounce(() => edit(app.id, a => { a.github = gh.value.trim(); }), 350);
  gh.addEventListener('input', saveGh);
  gh.addEventListener('change', () => saveGh.flush());
  const fp = h('textarea', {
    class: 'textarea mono', rows: 2, placeholder: '~/AndroidStudioProjects/MyApp\n~/Design/myapp-icons.fig', autocapitalize: 'off', spellcheck: 'false',
    'aria-label': 'File paths', dataset: { focusKey: 'files' },
  });
  fp.value = app.filePath || '';
  autosize(fp);
  const saveFp = debounce(() => edit(app.id, a => { a.filePath = fp.value.replace(/\s+$/, ''); }), 400);
  fp.addEventListener('input', saveFp);
  fp.addEventListener('blur', () => saveFp.flush());
  const copy = (get, what) => h('button', { class: 'btn small', 'aria-label': `Copy ${what}`, onclick: () => copyText(get(), what) }, icon('copy', 'sm'), 'Copy');
  return h('div', null,
    h('div', { class: 'field' }, h('label', null, 'GitHub repository'),
      h('div', { class: 'row' }, h('div', { class: 'grow' }, gh), copy(() => gh.value, 'GitHub URL')),
      h('div', { class: 'hint' }, 'Plain text: kept exactly as typed, never turned into a link.')),
    h('div', { class: 'field', style: 'margin-bottom:0' }, h('label', null, 'File paths'), fp,
      h('div', { class: 'row', style: 'justify-content:space-between;align-items:flex-start;margin-top:6px' },
        h('div', { class: 'hint' }, 'Local file references, one per line. Slipway only stores the text; it never opens or uploads files.'),
        copy(() => fp.value, 'file paths'))));
}

// ---------------- Network map ----------------
function networkSummary(state, app) {
  const n = depsOf(state, app).length;
  return [domainOf(state, app)?.name, n ? `${n} asset${n > 1 ? 's' : ''}` : ''].filter(Boolean).join(' · ');
}
/** Domain, shared assets and next step: the fields the Network view draws, edited here like any other. */
function networkPanel(state, app) {
  const NEW = '__new';
  const color = domainColor(state, app);
  const dom = h('select', { class: 'select', 'aria-label': 'Domain' },
    h('option', { value: '' }, 'No domain'),
    state.domains.map(d => h('option', { value: d.id, selected: d.id === app.domain }, d.name)),
    h('option', { value: NEW }, 'New domain…'));
  dom.addEventListener('change', async () => {
    if (dom.value !== NEW) { change(app.id, a => { if (dom.value) a.domain = dom.value; else delete a.domain; }); return; }
    const name = (await promptDialog({ title: 'New domain', label: 'Name', placeholder: 'e.g. Health & fitness', confirm: 'Add' }))?.trim();
    if (!name) { dom.value = find(app.id)?.domain || ''; return; }
    change(app.id, (a, s) => {
      const found = s.domains.find(d => d.name.toLowerCase() === name.toLowerCase());
      const d = found || { id: slugId(name, new Set(s.domains.map(x => x.id))), name: name.slice(0, 60) };
      if (!found) s.domains.push(d);
      a.domain = d.id;
    });
  });

  const mine = depsOf(state, app);
  const others = state.deps.filter(d => !(app.deps || []).includes(d.id));
  const add = h('select', { class: 'select', 'aria-label': 'Add a shared asset' },
    h('option', { value: '' }, 'Add a shared asset…'),
    DEP_KINDS.map(k => { const list = others.filter(d => d.kind === k); return list.length ? h('optgroup', { label: DEP_KIND_LABEL[k] }, list.map(d => h('option', { value: d.id }, d.name))) : null; }),
    h('option', { value: NEW }, 'New asset…'));
  add.addEventListener('change', async () => {
    const v = add.value;
    if (v && v !== NEW) { change(app.id, a => { a.deps = [...new Set([...(a.deps || []), v])]; }); return; }
    add.value = '';
    if (!v) return;
    const d = await newAssetSheet();
    if (!d) return;
    change(app.id, (a, s) => {
      const found = s.deps.find(x => x.name.toLowerCase() === d.name.toLowerCase());
      const dep = found || { id: slugId(d.name, new Set(s.deps.map(x => x.id))), ...d };
      if (!found) s.deps.push(dep);
      a.deps = [...new Set([...(a.deps || []), dep.id])];
    });
  });

  const links = linkedApps(state, app);
  const next = h('input', { class: 'input', value: app.next || '', placeholder: nextTask(app)?.text || 'What happens next', 'aria-label': 'Next step', dataset: { focusKey: 'net-next' } });
  const saveNext = debounce(() => edit(app.id, a => { const v = next.value.trim(); if (v) a.next = v; else delete a.next; }), 350);
  next.addEventListener('input', saveNext);
  next.addEventListener('change', () => saveNext.flush());
  next.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); next.blur(); } });

  const stage = netStage(state, app);
  const manual = stage === 'building' && Number.isFinite(app.progress);
  return h('div', null,
    h('div', { class: 'field' },
      h('label', null, color ? h('span', { class: 'net-dot', style: { '--c': color }, 'aria-hidden': 'true' }) : null, 'Domain'), dom,
      h('div', { class: 'hint' }, 'Colour and shape on the map. Up to 22 domains get their own; more share one.')),
    h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Shared assets'),
      mine.length ? h('div', { class: 'chips', style: 'margin-bottom:8px' }, mine.map(d => h('button', {
        class: 'chip on', title: [DEP_KIND_NAMES[d.kind], d.note].filter(Boolean).join(': '), 'aria-label': `Remove ${d.name}`,
        onclick: () => change(app.id, a => { a.deps = (a.deps || []).filter(x => x !== d.id); }),
      }, d.name, icon('close', 'xs x')))) : null,
      add,
      h('div', { class: 'hint' }, 'Data, APIs, libraries and frameworks this app uses. Apps that share one are linked on the map.')),
    links.length ? h('div', { class: 'field' }, h('div', { class: 'field-label' }, `Linked to ${links.length} app${links.length > 1 ? 's' : ''}`),
      h('div', { class: 'chips' }, links.slice(0, 8).map(x => h('button', { class: 'chip', title: `${x.shared} shared`, onclick: () => openDetail(x.app.id, { panel: 'network' }) },
        `${x.app.emoji} ${x.app.name}`, x.shared > 1 ? ` ×${x.shared}` : ''))),
      links.length > 8 ? h('div', { class: 'hint' }, `…and ${links.length - 8} more`) : null) : null,
    h('div', { class: 'field' }, h('label', null, 'Next step'), next,
      h('div', { class: 'hint' }, 'Shown on the map. Leave empty to use the next open exit criterion.')),
    h('div', { class: 'field', style: 'margin-bottom:0' }, h('div', { class: 'field-label' }, 'On the map'),
      h('div', { class: 'row', style: 'justify-content:space-between;flex-wrap:wrap' },
        h('span', null, app.archived ? 'Not shown (archived)' : `${NET_STAGES[stage]} · ${netProgress(state, app)}%${manual ? ' (set on the map)' : ''}`),
        manual ? h('button', { class: 'btn small', onclick: () => change(app.id, a => { delete a.progress; }) }, 'Use checklist progress') : null),
      app.archived ? null : h('button', { class: 'btn', style: 'margin-top:10px', onclick: () => revealOnMap(app.id) }, icon('network', 'sm'), 'Show on network map')));
}
function newAssetSheet() {
  return new Promise((resolve) => {
    let result = null;
    let kind = 'library';
    const name = h('input', { class: 'input', placeholder: 'e.g. Room database', autofocus: true, enterkeyhint: 'next', 'aria-label': 'Name' });
    const note = h('input', { class: 'input', placeholder: 'What it is, in a line (optional)', enterkeyhint: 'done', 'aria-label': 'Note' });
    const submit = () => {
      if (!name.value.trim()) { name.focus(); return; }
      result = { name: name.value.trim().slice(0, 80), kind, note: note.value.trim().slice(0, 300) };
      sheet.close();
    };
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); note.focus(); } });
    note.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    const sheet = openSheet({
      title: 'New shared asset',
      body: h('div', null,
        h('div', { class: 'field' }, h('label', null, 'Name'), name),
        h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Kind'), segmented(DEP_KINDS.map(k => ({ value: k, label: DEP_KIND_NAMES[k] })), kind, (v) => { kind = v; })),
        h('div', { class: 'field' }, h('label', null, 'Note'), note)),
      onClose: () => resolve(result),
      footer: [
        h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: submit }, 'Add'),
      ],
    });
  });
}

// ---------------- ICE ----------------
function icePanel(app) {
  const scoreEl = h('b', null, iceScore(app).toFixed(1));
  const row = (key, label, hint) => {
    const num = h('span', { class: 'num' }, app.ice[key]);
    const r = h('input', { type: 'range', min: 1, max: 10, step: 1, value: app.ice[key], 'aria-label': label });
    r.addEventListener('input', () => {
      num.textContent = r.value;
      edit(app.id, a => { a.ice[key] = Number(r.value); });
      scoreEl.textContent = iceScore(find(app.id)).toFixed(1);
    });
    return h('div', null, h('div', { class: 'ice-row' }, h('label', null, label), r, num), h('div', { class: 'hint muted small-text', style: 'margin:-4px 0 8px' }, hint));
  };
  return h('div', null,
    h('div', { class: 'ice-score' }, scoreEl, h('span', { class: 'muted small-text' }, 'average of Impact, Confidence, Ease · sort the Idea column by it in Settings')),
    row('i', 'Impact', 'Value to users / revenue potential'),
    row('c', 'Confidence', 'How sure you are people want it'),
    row('e', 'Ease', '10 = ship in a weekend, 1 = months of work'));
}

// ---------------- Closed testing ----------------
function testSummary(state, app) {
  const t = testInfo(state, app);
  if (!t) return 'not started';
  return t.ready ? 'requirements met' : `day ${Math.min(t.elapsed, t.days)}/${t.days}`;
}
function testPanel(state, app) {
  const t = testInfo(state, app);
  const req = state.settings.closedTest;
  const date = h('input', { class: 'input', type: 'date', value: app.test.startedAt || '' });
  date.addEventListener('change', () => change(app.id, a => { a.test.startedAt = date.value; if (date.value) logEvent(a, { type: 'test', text: `Closed test start set to ${fmtDate(date.value)}` }); }));
  return h('div', null,
    t ? h('div', { class: 'countdown' + (t.ready ? ' done' : '') },
      h('div', { class: 'big' }, t.ready ? '✅ Ready for production' : t.daysOk ? 'Days done — need testers' : `${t.left} day${t.left === 1 ? '' : 's'} to go`),
      h('div', { class: 'track' }, h('i', { style: { width: Math.round(t.pct * 100) + '%' } })),
      h('div', { class: 'muted small-text' }, `Day ${Math.min(t.elapsed, t.days)} of ${t.days} · ${t.testers}/${t.reqTesters} testers opted in${t.testersOk ? ' ✓' : ''}`))
      : h('p', { class: 'msg small-text' }, `New personal Play Console accounts must run a closed test with ${req.testers}+ testers for ${req.days} days before production. Track it here (requirement editable in Settings).`),
    h('div', { class: 'grid2' },
      h('div', { class: 'field' }, h('label', null, 'Test started'), date,
        !app.test.startedAt ? h('button', { class: 'btn small tonal', style: 'margin-top:6px', onclick: () => change(app.id, a => { a.test.startedAt = ymd(); logEvent(a, { type: 'test', text: 'Closed test started' }); }) }, 'Start today') : null),
      h('div', { class: 'field' }, h('label', null, 'Testers opted in'),
        stepper(Number(app.test.testers) || 0, { min: 0, max: 9999, onchange: (v) => change(app.id, a => { a.test.testers = v; }) }))));
}

// ---------------- Launch ----------------
function launchPanel(state, app) {
  const m = app.metrics;
  const field = (key, label, placeholder, mode = 'decimal') => {
    const el = h('input', { class: 'input', value: m[key] ?? '', placeholder, inputmode: mode, dataset: { focusKey: 'm-' + key } });
    const d = debounce(() => edit(app.id, a => { a.metrics[key] = el.value.trim(); }), 350);
    el.addEventListener('input', d); el.addEventListener('change', () => d.flush());
    return h('div', { class: 'field' }, h('label', null, label), el);
  };
  const launched = isLaunched(state, app);
  const ld = h('input', { class: 'input', type: 'date', value: app.launchedAt ? ymd(app.launchedAt) : '', disabled: !launched });
  ld.addEventListener('change', () => { if (ld.value) change(app.id, a => { a.launchedAt = new Date(ld.value + 'T12:00').getTime(); }); });
  const doneStage = state.stages.find(s => s.done);
  return h('div', null,
    !launched && doneStage ? h('p', { class: 'msg small-text' }, `Moving the app to ${doneStage.name} records the launch date and counts it toward your studio goal.`) : null,
    h('div', { class: 'field' }, h('label', null, 'Launch date'), ld),
    h('div', { class: 'grid2', style: 'margin-bottom:12px' }, field('installs', 'Installs', 'e.g. 1200'), field('rating', 'Rating', 'e.g. 4.6')),
    field('revenue', 'Revenue / month', 'e.g. 85'));
}

// ---------------- Links ----------------
function linkIcon(url) {
  if (/github|gitlab|bitbucket|codeberg/.test(url)) return 'branch';
  if (/play\.google|apps\.apple|appgallery|amazon\.com\/.*apps/.test(url)) return 'store';
  if (/figma|dribbble|canva/.test(url)) return 'palette';
  return 'globe';
}
function linksPanel(ctx, app) {
  const label = h('input', { class: 'input', placeholder: 'Label (Repo, Store, Design…)' });
  const url = h('input', { class: 'input', placeholder: 'https://…', type: 'url', inputmode: 'url', autocapitalize: 'off' });
  const add = () => {
    let u = url.value.trim();
    if (!u) { url.focus(); return; }
    if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
    let l = label.value.trim();
    if (!l) { try { l = new URL(u).hostname.replace(/^www\./, ''); } catch { l = 'Link'; } }
    change(app.id, a => { a.links.push({ id: uid(), label: l, url: u }); });
  };
  url.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } });
  const quick = ['Repo', 'Play Console', 'Store listing', 'Design', 'Privacy policy'].filter(q => !app.links.some(l => l.label === q));
  return h('div', null,
    app.links.map(l => h('div', { class: 'link-row' },
      h('span', { class: 'link-ic' }, icon(linkIcon(l.url), 'sm')),
      h('a', { href: safeUrl(l.url), target: '_blank', rel: 'noopener noreferrer' }, h('div', { class: 'l' }, l.label), h('div', { class: 'u' }, l.url)),
      h('button', { class: 'icon-btn', 'aria-label': `Remove ${l.label}`, onclick: () => change(app.id, a => { a.links = a.links.filter(x => x.id !== l.id); }) }, icon('close', 'sm')))),
    h('div', { class: 'stack', style: 'margin-top:10px' }, label, h('div', { class: 'row' }, h('div', { class: 'grow' }, url), h('button', { class: 'btn tonal', onclick: add }, 'Add'))),
    quick.length ? h('div', { class: 'chips', style: 'margin-top:8px' }, quick.map(q => h('button', { class: 'chip', onclick: () => { label.value = q; url.focus(); } }, q))) : null);
}
function safeUrl(u) { return /^(https?:|mailto:)/i.test(u) ? u : '#'; }

// ---------------- Notes ----------------
function notesPanel(app) {
  const ta = h('textarea', { class: 'textarea', rows: 6, placeholder: 'Feature ideas, store copy drafts, tech decisions, TODOs…', dataset: { focusKey: 'notes' } });
  ta.value = app.notes;
  autosize(ta);
  const save = debounce(() => edit(app.id, a => { a.notes = ta.value; }), 400);
  ta.addEventListener('input', save);
  ta.addEventListener('blur', () => save.flush());
  return ta;
}

// ---------------- Time ----------------
export function parseDuration(s) {
  s = String(s).trim().toLowerCase();
  if (!s) return 0;
  if (/^\d+(\.\d+)?$/.test(s)) return Math.round(Number(s));
  let total = 0;
  const hm = s.match(/(\d+(?:\.\d+)?)\s*h/); if (hm) total += Number(hm[1]) * 60;
  const mm = s.match(/(\d+)\s*m/); if (mm) total += Number(mm[1]);
  else if (hm) { const rest = s.match(/h\s*(\d+)\s*$/); if (rest) total += Number(rest[1]); } // "1h30"
  const colon = s.match(/^(\d+):(\d{1,2})$/); if (colon) total = Number(colon[1]) * 60 + Number(colon[2]);
  return Math.round(total);
}
function timePanel(ctx, app) {
  const running = app.time.running;
  const byWeek = (() => { const wk = Date.now() - 7 * DAY; return app.time.entries.filter(e => e.start >= wk).reduce((a, e) => a + e.minutes, 0); })();
  return h('div', null,
    h('div', { class: 'timer-box' + (running ? ' running' : '') },
      h('div', { class: 'clock' }, running ? fmtClock(Date.now() - running) : fmtMinutes(totalMinutes(app))),
      h('button', { class: 'btn ' + (running ? 'danger filled' : 'primary'), onclick: () => toggleTimer(app.id) }, icon(running ? 'stop' : 'play', 'sm'), running ? 'Stop' : 'Start')),
    h('div', { class: 'muted small-text', style: 'margin-bottom:8px' }, `Total ${fmtMinutes(totalMinutes(app))} · last 7 days ${fmtMinutes(byWeek)}`),
    h('button', {
      class: 'btn small', onclick: async () => {
        const v = await promptDialog({ title: 'Log time', label: 'Duration', placeholder: 'e.g. 1h 30m, 45m, 90', confirm: 'Next' });
        const min = parseDuration(v || '');
        if (!min) { if (v) toast('Could not read that duration'); return; }
        const note = await promptDialog({ title: `Log ${fmtMinutes(min)} — what did you do?`, placeholder: 'Optional note', confirm: 'Log' });
        if (note == null) return;
        change(app.id, a => { a.time.entries.unshift({ id: uid(), start: Date.now() - min * 60000, minutes: min, note: note.trim() }); });
      },
    }, icon('plus', 'sm'), 'Log time manually'),
    app.time.entries.slice(0, 30).map(e => h('div', { class: 'time-entry' },
      h('span', { class: 'd' }, fmtDate(e.start)), h('span', { class: 'n' }, e.note || '—'), h('span', { class: 'm' }, fmtMinutes(e.minutes)),
      h('button', { class: 'icon-btn', style: 'width:32px;height:32px', 'aria-label': 'Delete entry', onclick: () => change(app.id, a => { a.time.entries = a.time.entries.filter(x => x.id !== e.id); }, { undo: 'delete time entry' }) }, icon('close', 'xs')))),
    app.time.entries.length > 30 ? h('div', { class: 'muted small-text' }, `+${app.time.entries.length - 30} older entries`) : null);
}

// ---------------- Log ----------------
function describe(state, e) {
  const sn = (id) => state.stages.find(s => s.id === id)?.name || id;
  switch (e.type) {
    case 'created': return [`Created in ${sn(e.stage)}${e.note ? ` — ${e.note}` : ''}`, 'stage', state.stages.find(s => s.id === e.stage)?.color];
    case 'stage': return [`${sn(e.from)} → ${sn(e.to)}`, state.stages.find(s => s.id === e.to)?.done ? 'good' : 'stage', state.stages.find(s => s.id === e.to)?.color];
    case 'note': return [e.text, 'note'];
    case 'paused': return ['Paused', ''];
    case 'resumed': return ['Resumed', ''];
    case 'blocked': return [`Blocked: ${e.reason}`, 'bad'];
    case 'unblocked': return ['Unblocked', 'good'];
    case 'archived': return [`Archived${e.reason ? `: ${e.reason}` : ''}`, 'bad'];
    case 'restored': return ['Restored', 'good'];
    case 'test': return [e.text || 'Closed test updated', 'note'];
    case 'verify': return e.status ? [`PM verification: ${VERIFY[e.status]?.label || e.status}${e.stage ? ` (${sn(e.stage)}${e.version ? ` · v${e.version}` : ''})` : ''}`, e.status === 'pass' ? 'good' : 'bad'] : ['PM verification cleared', ''];
    default: return [e.text || e.type, ''];
  }
}
function logPanel(ctx, state, app) {
  const input = h('textarea', { class: 'textarea', rows: 2, placeholder: 'Write a devlog entry: what changed, what you learned…', style: 'min-height:64px', dataset: { focusKey: 'devlog' } });
  autosize(input);
  const add = () => {
    const t = input.value.trim();
    if (!t) return;
    change(app.id, a => logEvent(a, { type: 'note', text: t }));
    toast('Devlog entry added');
  };
  const durs = stageDurations(app);
  const durRow = state.stages.filter(s => durs[s.id]).map(s => h('span', { class: 'tag', style: { background: `color-mix(in srgb, ${s.color} 18%, transparent)` } }, `${s.name} ${Math.max(0, Math.round(durs[s.id] / DAY))}d`));
  return h('div', null,
    durRow.length ? h('div', { class: 'chips', style: 'margin-bottom:12px' }, durRow) : null,
    input,
    h('div', { class: 'row', style: 'justify-content:flex-end;margin:8px 0 12px' }, h('button', { class: 'btn tonal small', onclick: add }, 'Add entry')),
    h('div', { class: 'timeline' }, [...app.history].sort((a, b) => b.t - a.t).slice(0, 80).map(e => {
      const [text, cls, color] = describe(state, e);
      return h('div', { class: 'tl-item ' + cls, style: color ? { '--c': color } : null }, h('div', { class: 'when' }, fmtDateTime(e.t)), h('div', { class: 'what' }, text));
    })));
}

// ---------------- Menu / share ----------------
async function moreMenu(id) {
  const { cardMenu } = await import('./actions.js');
  cardMenu(id);
}
function share(id) {
  const state = getState();
  const app = find(id);
  shareText(app.name, appToMarkdown(state, app));
}
