// Shared app operations with confirmation, undo and feedback.
import { getState, update, undo } from './store.js';
import { h, icon, toast, confirmDialog, promptDialog, menuSheet, openSheet, haptic, segmented, chipToggles } from './ui.js';
import {
  newApp, stageById, stageIndex, openCriteria, wipCount, applyStageChange, logEvent, touch, uid,
  startTimer as startT, stopTimer as stopT, fmtMinutes, PRIORITIES, isLaunched, ensureChecklist, suggestPackageId,
  ymd, dueInfo, assignees, joinAssignees, emptyVerification, fmtDate, DAY,
} from './model.js';

let hooks = { openDetail: () => {}, handOff: () => {}, addToRelay: () => {} };
export function configure(h2) { hooks = { ...hooks, ...h2 }; }
export const openDetail = (id, opts) => hooks.openDetail(id, opts);

const find = (s, id) => s.apps.find(a => a.id === id);

export function undoWithToast() {
  const label = undo();
  if (label) toast(`Undid: ${label}`);
}
function undoToast(msg) { toast(msg, { action: 'Undo', onAction: undoWithToast }); }

/** Move an app to a stage (optionally with rank). Applies exit-criteria gate + WIP warning. */
export async function moveApp(id, toStage, { rank = null, silent = false } = {}) {
  const state = getState();
  const app = find(state, id);
  if (!app) return false;
  const from = app.stage;
  const to = stageById(state, toStage);
  if (toStage !== from) {
    const fromSt = stageById(state, from);
    const forward = stageIndex(state, toStage) > stageIndex(state, from);
    const open = forward && state.settings.gateOnCriteria ? openCriteria(app) : [];
    const wipFull = state.settings.warnOnWip && to.wip > 0 && !app.paused && wipCount(state, toStage) >= to.wip;
    if (open.length || wipFull) {
      const parts = [];
      if (wipFull) parts.push(`${to.name} is at its WIP limit (${wipCount(state, toStage)}/${to.wip}). Finishing something first keeps the pipeline flowing.`);
      if (open.length) parts.push(`${open.length} exit criteria for ${fromSt.name} still open:`);
      const res = await confirmDialog({
        title: open.length ? `${fromSt.name} isn't done yet` : `${to.name} is full`,
        message: parts.join(' '),
        list: open.slice(0, 8).map(x => x.text).concat(open.length > 8 ? [`…and ${open.length - 8} more`] : []),
        confirm: 'Move anyway',
        alt: open.length ? 'Check all & move' : null,
      });
      if (!res) { hooks.refresh?.(); return false; }
      if (res === 'alt') {
        update(s => { const a = find(s, id); (a.checklists[a.stage] || []).forEach(x => { x.done = true; }); touch(a); });
      }
    }
  }
  if (toStage === from && rank == null) return false;
  update(s => {
    const a = find(s, id);
    if (rank != null) a.rank = rank;
    if (toStage !== a.stage) applyStageChange(s, a, toStage);
    else touch(a);
  }, { undo: toStage !== from ? `move ${app.name}` : `reorder ${app.name}` });
  if (toStage !== from) {
    haptic(12);
    if (to.done) {
      celebrate(app.name);
    } else if (!silent) {
      undoToast(`${app.emoji} ${app.name} → ${to.name}`);
    }
  }
  return true;
}

function celebrate(name) {
  const s = getState();
  const launched = s.apps.filter(a => !a.archived && isLaunched(s, a)).length;
  const goal = s.settings.goal?.count || 0;
  haptic(40);
  toast(`🚀 ${name} launched! ${goal ? `${launched}/${goal} toward your goal.` : ''}`, { action: 'Undo', onAction: undoWithToast, duration: 6000 });
}

export function toggleFocus(id) {
  const s = getState();
  const app = find(s, id);
  const limit = s.settings.focusLimit || 0;
  const count = s.apps.filter(a => a.focus && !a.archived).length;
  if (!app.focus && limit && count >= limit) {
    toast(`Focus is limited to ${limit} app${limit > 1 ? 's' : ''}. Unpin one first (change in Settings).`);
    return;
  }
  update(st => { const a = find(st, id); a.focus = !a.focus; touch(a); });
  haptic();
  toast(app.focus ? `Pinned ${app.name} to Focus` : `Unpinned ${app.name}`);
}

export function togglePause(id) {
  const app = find(getState(), id);
  update(s => { const a = find(s, id); a.paused = !a.paused; if (a.paused) { a.focus = false; stopT(a); } logEvent(a, { type: a.paused ? 'paused' : 'resumed' }); touch(a); }, { undo: 'pause' });
  undoToast(app.paused ? `${app.name} paused — it won't count toward WIP` : `${app.name} resumed`);
}

export async function toggleBlocked(id) {
  const app = find(getState(), id);
  if (app.blocked) {
    update(s => { const a = find(s, id); logEvent(a, { type: 'unblocked', reason: a.blocked }); a.blocked = ''; touch(a); });
    toast(`${app.name} unblocked`);
    return;
  }
  const reason = await promptDialog({ title: 'What is blocking it?', placeholder: 'e.g. Waiting on Play review, API key, design…', confirm: 'Mark blocked' });
  if (reason == null) return;
  update(s => { const a = find(s, id); a.blocked = reason.trim() || 'Blocked'; logEvent(a, { type: 'blocked', reason: a.blocked }); touch(a); });
  haptic();
}

/** Only one timer runs at a time; starting one stops (and logs) any other. */
export function toggleTimer(id) {
  const s0 = getState();
  const app = find(s0, id);
  if (app.time.running) {
    let mins = 0;
    update(s => { mins = stopT(find(s, id)); });
    toast(mins >= 1 ? `Logged ${fmtMinutes(mins)} on ${app.name}` : 'Timer stopped (under a minute, not logged)');
    return;
  }
  let stopped = null;
  update(s => {
    for (const a of s.apps) if (a.time?.running && a.id !== id) { const m = stopT(a); stopped = { name: a.name, m }; }
    startT(find(s, id));
  });
  haptic();
  toast(stopped ? `Timer moved from ${stopped.name} (${fmtMinutes(stopped.m)} logged)` : `Timer started for ${app.name}`);
}

const ARCHIVE_REASONS = ['Not worth building', 'Merged into another app', 'Market too crowded', 'Lost interest', 'Technical blocker'];
export async function archiveApp(id) {
  const app = find(getState(), id);
  const choice = await menuSheet({
    title: `Archive ${app.name}?`,
    items: [...ARCHIVE_REASONS.map(r => ({ label: r, value: r, icon: 'archive' })), { sep: true }, { label: 'Other reason…', value: '__other', icon: 'edit' }],
  });
  if (!choice) return;
  let reason = choice;
  if (choice === '__other') {
    reason = await promptDialog({ title: 'Why archive it?', placeholder: 'Short reason (optional)', confirm: 'Archive' });
    if (reason == null) return;
  }
  update(s => { const a = find(s, id); a.archived = true; a.archivedReason = reason; a.archivedAt = Date.now(); a.focus = false; stopT(a); logEvent(a, { type: 'archived', reason }); touch(a); }, { undo: 'archive' });
  hooks.closeDetail?.(id);
  undoToast(`Archived ${app.name}`);
}
export function restoreApp(id) {
  update(s => { const a = find(s, id); a.archived = false; a.archivedReason = ''; a.archivedAt = null; logEvent(a, { type: 'restored' }); touch(a); }, { undo: 'restore' });
  toast('Restored to the board');
}
export async function deleteApp(id) {
  const app = find(getState(), id);
  const ok = await confirmDialog({ title: `Delete ${app.name}?`, message: 'This removes the app and its history for good. Archive instead if you might revisit it.', confirm: 'Delete', danger: true });
  if (!ok) return;
  update(s => { s.apps = s.apps.filter(a => a.id !== id); }, { undo: 'delete' });
  hooks.closeDetail?.(id);
  undoToast(`Deleted ${app.name}`);
}
export function duplicateApp(id) {
  let copyId;
  update(s => {
    const a = find(s, id);
    const c = JSON.parse(JSON.stringify(a));
    c.id = uid(); c.name = a.name + ' (copy)'; c.createdAt = c.updatedAt = c.stageAt = Date.now();
    c.rank = a.rank + 0.5; c.focus = false; c.time = { entries: [], running: null }; c.launchedAt = isLaunched(s, a) ? Date.now() : null;
    c.history = [{ t: Date.now(), type: 'created', stage: c.stage, note: `Duplicated from ${a.name}` }];
    c.verification = emptyVerification(); // a copy has not been reviewed
    s.apps.push(c); copyId = c.id;
  }, { undo: 'duplicate' });
  toast('Duplicated', { action: 'Open', onAction: () => openDetail(copyId) });
  return copyId;
}

/** Re-apply a stage's template to an app (adds missing items). */
export function applyTemplate(id, stageId) {
  update(s => {
    const a = find(s, id); const st = stageById(s, stageId);
    if (!ensureChecklist(a, st)) {
      const have = new Set(a.checklists[stageId].map(x => x.text));
      for (const text of st.criteria) if (!have.has(text)) a.checklists[stageId].push({ id: uid(), text, done: false });
    }
    touch(a);
  });
}

// ---------------- Long-press / overflow menu for a card ----------------
export async function cardMenu(id) {
  const s = getState();
  const app = find(s, id);
  if (!app) return;
  const items = [
    { label: 'Open', value: 'open', icon: 'arrowRight' },
    { sep: true },
    ...s.stages.map(st => ({ label: `Move to ${st.name}`, value: 'move:' + st.id, color: st.color, current: st.id === app.stage })),
    { sep: true },
    { label: 'Due date…', value: 'due', icon: 'calendar', hint: app.targetDate ? fmtDate(app.targetDate) : '' },
    { label: 'Assign to…', value: 'assign', icon: 'bot', hint: assignees(app).join(', ') },
    { label: 'Hand off…', value: 'handoff', icon: 'share' },
    { label: 'PM verification…', value: 'verify', icon: 'shield', hint: app.verification?.status === 'pass' ? 'Pass' : app.verification?.status === 'fail' ? 'Fail' : '' },
    { label: app.focus ? 'Unpin from Focus' : 'Pin to Focus', value: 'focus', icon: 'star' },
    { label: app.time.running ? 'Stop timer' : 'Start timer', value: 'timer', icon: app.time.running ? 'stop' : 'timer' },
    { label: app.paused ? 'Resume' : 'Pause', value: 'pause', icon: app.paused ? 'play' : 'pause' },
    { label: app.blocked ? 'Unblock' : 'Mark blocked…', value: 'block', icon: 'block' },
    { label: 'Duplicate', value: 'dup', icon: 'copy' },
    { label: 'Archive…', value: 'archive', icon: 'archive' },
    { label: 'Delete…', value: 'delete', icon: 'trash', danger: true },
  ];
  const v = await menuSheet({ title: `${app.emoji} ${app.name}`, items });
  if (!v) return;
  if (v === 'open') openDetail(id);
  else if (v.startsWith('move:')) moveApp(id, v.slice(5));
  else if (v === 'due') dueDateSheet(id);
  else if (v === 'assign') assignSheet([id]);
  else if (v === 'handoff') hooks.handOff(id);
  else if (v === 'verify') openDetail(id, { panel: 'verify' });
  else if (v === 'focus') toggleFocus(id);
  else if (v === 'timer') toggleTimer(id);
  else if (v === 'pause') togglePause(id);
  else if (v === 'block') toggleBlocked(id);
  else if (v === 'dup') duplicateApp(id);
  else if (v === 'archive') archiveApp(id);
  else if (v === 'delete') deleteApp(id);
}

// ---------------- Changes after an answer ----------------
/** What an answer from the AI team may lead to on the app. Nothing changes unless it is picked here. `text`: what was selected in the answer. */
export async function changesSheet(id, text = '') {
  const app = find(getState(), id);
  if (!app) return;
  const open = openCriteria(app);
  const what = await menuSheet({ title: `Update ${app.name}`, items: [
    open.length ? { label: 'Tick criteria…', value: 'tick', icon: 'checklist', hint: `${open.length} open` } : null,
    { label: 'Set the next step…', value: 'next', icon: 'arrowRight' },
    { label: 'Add to the devlog…', value: 'log', icon: 'history' },
    { label: 'Assign to…', value: 'assign', icon: 'bot', hint: assignees(app).join(', ') },
  ].filter(Boolean) });
  const save = (label, said, fn) => { update(s => { const a = find(s, id); if (a) { fn(a); touch(a); } }, { undo: label }); undoToast(said); };
  if (what === 'tick') tickSheet(app, open, (ids) => save('tick criteria', `Ticked ${ids.size} of ${app.name}`, (a) => { for (const list of Object.values(a.checklists)) for (const x of list) if (ids.has(x.id)) x.done = true; }));
  else if (what === 'next') {
    const v = await promptDialog({ title: 'Next step', value: text.replace(/\s+/g, ' ').slice(0, 200) || app.next || '', placeholder: 'What happens next', confirm: 'Set' });
    if (v != null) save('next step', v.trim() ? 'Next step set' : 'Next step cleared', (a) => { if (v.trim()) a.next = v.trim(); else delete a.next; });
  } else if (what === 'log') {
    const v = await promptDialog({ title: 'Devlog entry', value: text, placeholder: 'What changed, what you learned…', multiline: true, confirm: 'Add entry' });
    if (v?.trim()) save('devlog entry', 'Devlog entry added', (a) => logEvent(a, { type: 'note', text: v.trim() }));
  } else if (what === 'assign') assignSheet([id]);
}
function tickSheet(app, open, done) {
  const ids = new Set();
  const row = (x) => {
    const el = h('button', { class: 'check', role: 'checkbox', 'aria-checked': 'false', style: 'width:100%;text-align:left;background:none;border-width:1px 0 0', onclick: () => {
      if (!ids.delete(x.id)) ids.add(x.id);
      el.classList.toggle('done', ids.has(x.id)); el.setAttribute('aria-checked', String(ids.has(x.id)));
      haptic(8);
    } }, h('span', { class: 'box' }, icon('check', 'xs')), h('span', { class: 'ctext' }, x.text));
    return el;
  };
  const sheet = openSheet({
    title: `Open in ${stageById(getState(), app.stage).name}`, body: h('div', { class: 'checklist' }, open.map(row)),
    footer: [h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: () => { sheet.close(); if (ids.size) done(ids); } }, 'Done')],
  });
}

// ---------------- Due date & assignment sheets ----------------
/** Pick a due date for one app, with one-tap offsets. Writes the same field as the Details panel. */
export function dueDateSheet(id) {
  const app = find(getState(), id);
  if (!app) return;
  const input = h('input', { class: 'input', type: 'date', value: app.targetDate || '', 'aria-label': 'Due date' });
  const status = h('div', { class: 'due-line' });
  const drawStatus = () => {
    const d = input.value ? dueInfo(getState(), { ...app, targetDate: input.value }) : null;
    status.replaceChildren(...(d ? [h('span', { class: 'tag ' + d.cls }, icon('calendar', 'xs'), d.statusLabel), h('span', { class: 'hint' }, d.label)] : []));
  };
  input.addEventListener('input', drawStatus);
  input.addEventListener('change', drawStatus);
  const offset = (days) => { input.value = ymd(Date.now() + days * DAY); drawStatus(); };
  const endOfMonth = () => { const d = new Date(); input.value = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0)); drawStatus(); };
  const quick = [['Today', () => offset(0)], ['+3 days', () => offset(3)], ['+1 week', () => offset(7)], ['+2 weeks', () => offset(14)], ['+1 month', () => offset(30)], ['End of month', endOfMonth]];
  drawStatus();
  const save = (value) => {
    update(s => { const a = find(s, id); if (a) { a.targetDate = value; touch(a); } }, { undo: 'due date' });
    sheet.close();
  };
  const sheet = openSheet({
    title: `Due date · ${app.name}`,
    body: h('div', null,
      h('div', { class: 'field' }, input, status),
      h('div', { class: 'chips' }, quick.map(([label, fn]) => h('button', { type: 'button', class: 'chip', onclick: fn }, label)))),
    footer: [
      app.targetDate ? h('button', { class: 'btn ghost', onclick: () => save('') }, 'Clear') : null,
      h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => save(input.value) }, 'Save'),
    ].filter(Boolean),
  });
}

/** Set "Assigned to" for one or many apps (free text + team roster chips). */
export function assignSheet(ids, { onDone } = {}) {
  const s = getState();
  const apps = ids.map(id => find(s, id)).filter(Boolean);
  if (!apps.length) return;
  const same = apps.every(a => (a.assignedTo || '') === (apps[0].assignedTo || ''));
  const input = h('input', { class: 'input', value: same ? apps[0].assignedTo || '' : '', placeholder: same ? 'e.g. Claude, v0' : 'Mixed — type to replace for all', autocapitalize: 'words', autocomplete: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-label': 'Assigned to' });
  const chips = h('div', { class: 'chips', style: 'margin-top:10px' });
  const draw = () => {
    const cur = assignees({ assignedTo: input.value });
    const has = (n) => cur.some(x => x.toLowerCase() === n.toLowerCase());
    chips.replaceChildren(...s.settings.team.map(name => h('button', {
      type: 'button', class: 'chip' + (has(name) ? ' on' : ''), 'aria-pressed': String(has(name)),
      onclick: () => { input.value = joinAssignees(has(name) ? cur.filter(x => x.toLowerCase() !== name.toLowerCase()) : [...cur, name]); draw(); },
    }, icon(has(name) ? 'check' : 'plus', 'xs'), name)));
  };
  input.addEventListener('input', draw);
  draw();
  const save = () => {
    const value = joinAssignees(assignees({ assignedTo: input.value }));
    update(st => { for (const id of ids) { const a = find(st, id); if (a) { a.assignedTo = value; touch(a); } } }, { undo: ids.length > 1 ? 'assign apps' : 'assign' });
    toast(value ? `Assigned to ${value}` : (ids.length > 1 ? `Unassigned ${ids.length} apps` : 'Unassigned'));
    sheet.close();
    onDone?.();
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  const sheet = openSheet({
    title: ids.length > 1 ? `Assign ${ids.length} apps` : `Assign · ${apps[0].name}`,
    body: h('div', { class: 'field' }, input, chips, h('div', { class: 'hint', style: 'margin-top:8px' }, 'Tap names from your AI team, or type any role. Separate several with commas.')),
    footer: [h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')],
  });
}

// ---------------- Quick add ----------------
/** `shared` is a text from another app, { title, text }: more of it than fits here can go to Relay instead. */
export function quickAdd({ stage, name: preName = '', tagline: preTag = '', shared } = {}) {
  const s = getState();
  let stageId = stage || s.stages[0].id;
  let priority = 3;
  const name = h('input', { class: 'input', placeholder: 'App name', autofocus: true, enterkeyhint: 'next', autocapitalize: 'words', maxlength: 80 });
  const tagline = h('input', { class: 'input', placeholder: 'One-line pitch (optional)', enterkeyhint: 'done', maxlength: 140 });
  name.value = preName; tagline.value = preTag;
  const stageChips = chipToggles(s.stages.map(st => ({ value: st.id, label: st.name, color: st.color })), [stageId], (v) => { stageId = v[0] || s.stages[0].id; }, { single: true });
  const create = () => {
    const n = name.value.trim();
    if (!n) { name.focus(); name.classList.add('shake'); haptic(30); return null; }
    let id;
    update(st => {
      const ranks = st.apps.filter(a => a.stage === stageId).map(a => a.rank);
      const app = newApp(st, { name: n, tagline: tagline.value.trim(), stage: stageId, priority, rank: ranks.length ? Math.max(...ranks) + 1000 : Date.now() });
      app.packageId = st.settings.packagePrefix ? suggestPackageIdSafe(st.settings.packagePrefix, n) : '';
      st.apps.push(app); id = app.id;
    }, { undo: 'add app' });
    haptic();
    return id;
  };
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); tagline.focus(); } });
  tagline.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (create()) { sheet.close(); } } });
  const sheet = openSheet({
    title: 'New app',
    body: h('div', null,
      shared ? h('div', { class: 'field' },
        h('button', { class: 'btn tonal block', onclick: () => hooks.addToRelay(shared, () => sheet.close()) }, icon('inbox', 'sm'), 'Add to Relay'),
        h('div', { class: 'hint' }, 'Not an app? Keep the whole text as a note instead.')) : null,
      h('div', { class: 'field' }, name),
      h('div', { class: 'field' }, tagline),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Stage'), stageChips),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Priority'), segmented(PRIORITIES.map(p => ({ value: p.value, label: p.name })), priority, (v) => { priority = v; })),
      h('button', { class: 'btn ghost small', onclick: () => { sheet.close(); setTimeout(() => bulkAdd({ stage: stageId }), 50); } }, icon('bulk', 'sm'), 'Add many at once…'),
    ),
    footer: [
      h('button', { class: 'btn', onclick: () => { const id = create(); if (id) { toast(`Added ${name.value.trim()}`); name.value = ''; tagline.value = ''; name.focus(); } } }, 'Add another'),
      h('button', { class: 'btn primary', onclick: () => { const id = create(); if (id) { sheet.close(); toast('App added', { action: 'Open', onAction: () => openDetail(id) }); } } }, 'Add'),
    ],
  });
}
function suggestPackageIdSafe(prefix, name) { try { return suggestPackageId(prefix, name); } catch { return ''; } }

export function bulkAdd({ stage } = {}) {
  const s = getState();
  let stageId = stage || s.stages[0].id;
  const ta = h('textarea', { class: 'textarea', rows: 8, autofocus: true, placeholder: 'Habit Streaks — tiny daily habit tracker\nPlant Doctor — diagnose sick houseplants\nFocus Fox' });
  const sheet = openSheet({
    title: 'Add many apps',
    body: h('div', null,
      h('p', { class: 'msg' }, 'One app per line. Add a pitch after a dash: ', h('kbd', null, 'Name — pitch'), '. Great for getting your whole backlog in at once.'),
      h('div', { class: 'field' }, ta),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Into stage'),
        chipToggles(s.stages.map(st => ({ value: st.id, label: st.name, color: st.color })), [stageId], (v) => { stageId = v[0] || s.stages[0].id; }, { single: true })),
    ),
    footer: [
      h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'),
      h('button', {
        class: 'btn primary', onclick: () => {
          const lines = ta.value.split('\n').map(l => l.trim()).filter(Boolean);
          if (!lines.length) { ta.focus(); return; }
          update(st => {
            let rank = Math.max(Date.now(), ...st.apps.map(a => a.rank)) + 1000;
            for (const line of lines) {
              const [n, ...rest] = line.split(/\s+[—–-]\s+|\s*\|\s*/);
              const app = newApp(st, { name: n.slice(0, 80), tagline: rest.join(' — ').slice(0, 140), stage: stageId, rank: rank += 1000 });
              app.packageId = suggestPackageIdSafe(st.settings.packagePrefix, app.name);
              st.apps.push(app);
            }
          }, { undo: 'bulk add' });
          sheet.close();
          undoToast(`Added ${lines.length} app${lines.length > 1 ? 's' : ''}`);
        },
      }, 'Add all'),
    ],
  });
}

