// Settings: studio, pipeline/stages, workflow rules, custom lists, appearance, data.
import { getState, update, storageInfo, askPersistence, listSnapshots, restoreSnapshot, snapshot, setState, storageBackend } from './store.js';
import {
  h, icon, openSheet, switchEl, stepper, segmented, confirmDialog, toast, menuSheet, promptDialog, debounce, clear,
} from './ui.js';
import { SWATCHES, SORTS, uid, ensureChecklist, emptyState, fmtDateTime, ago, defaultStages, assignees, joinAssignees } from './model.js';
import { exportBackup, importBackup, exportCsv, shareText, boardToMarkdown } from './io.js';
import { sampleState } from './seed.js';
import { renameScheduleMember } from './schedata.js';
import { eraseRelay, relayHolds, relaySnapshots, renameInRelay, restoreRelaySnapshot } from './relay.js';

export const APP_VERSION = '1.3.0';
let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

const set = (fn) => update(s => fn(s.settings));

export function renderSettings(view, rerender) {
  const state = getState();
  const s = state.settings;
  const old = view.querySelector('.scroll');
  const scrollTop = old?.scrollTop || 0;

  const item = ({ ic, t, sub, right, onclick, danger }) => h(onclick ? 'button' : 'div', { class: 'item' + (danger ? ' danger' : ''), onclick },
    ic ? h('span', { class: 'ic' }, icon(ic)) : null,
    h('div', { class: 'txt' }, h('div', { class: 't' }, t), sub ? h('div', { class: 's' }, sub) : null),
    right ?? (onclick ? icon('chevRight', 'sm') : null));
  const toggle = (ic, t, sub, key) => item({ ic, t, sub, right: switchEl(s[key], (v) => set(x => { x[key] = v; }), t) });

  const studioName = h('input', { class: 'input', value: s.studioName, placeholder: 'Studio name', 'aria-label': 'Studio name' });
  studioName.addEventListener('input', debounce(() => set(x => { x.studioName = studioName.value.trim() || 'My App Studio'; }), 400));
  const prefix = h('input', { class: 'input mono', value: s.packagePrefix, placeholder: 'com.mystudio.', autocapitalize: 'off', spellcheck: 'false', 'aria-label': 'Package prefix' });
  prefix.addEventListener('input', debounce(() => set(x => { x.packagePrefix = prefix.value.trim(); }), 400));
  const goalDate = h('input', { class: 'input', type: 'date', value: s.goal.by || '', 'aria-label': 'Goal date' });
  goalDate.addEventListener('change', () => set(x => { x.goal.by = goalDate.value; }));

  const stagesSummary = state.stages.map(st => st.name).join(' → ');
  const content = [
    h('div', { class: 'group-title' }, 'Studio'),
    h('div', { class: 'group' },
      h('div', { class: 'item-body' },
        h('div', { class: 'field' }, h('label', null, 'Studio name'), studioName),
        h('div', { class: 'grid2' },
          h('div', { class: 'field' }, h('label', null, 'Launch goal (apps)'), stepper(s.goal.count, { min: 0, max: 999, onchange: (v) => set(x => { x.goal.count = v; }) })),
          h('div', { class: 'field' }, h('label', null, 'Goal deadline'), goalDate)),
        h('div', { class: 'field', style: 'margin:14px 0 0' }, h('label', null, 'Package ID prefix'), prefix, h('div', { class: 'hint' }, 'New apps get a suggested ID like ', h('code', null, (s.packagePrefix || 'com.studio.') + 'habittracker'))))),

    h('div', { class: 'group-title' }, 'Board'),
    h('div', { class: 'group' },
      item({ ic: 'layers', t: 'Stages & exit criteria', sub: stagesSummary, onclick: () => stageEditor(rerender) }),
      item({ ic: 'sort', t: 'Sort cards within columns', sub: SORTS[s.sortWithinColumn]?.label, onclick: async () => { const v = await menuSheet({ title: 'Sort cards by', items: Object.entries(SORTS).map(([k, x]) => ({ label: x.label, value: k, current: k === s.sortWithinColumn })) }); if (v) set(x => { x.sortWithinColumn = v; }); } }),
      item({ ic: 'edit', t: 'What cards show', sub: Object.entries(s.cardFields).filter(([, v]) => v).length + ' fields on', onclick: () => cardFieldsSheet() }),
      item({ ic: 'list', t: 'Compact cards', sub: 'Fit more apps on screen', right: switchEl(s.density === 'compact', (v) => set(x => { x.density = v ? 'compact' : 'comfortable'; }), 'Compact cards') }),
      toggle('pause', 'Show paused apps on board', 'Paused apps are dimmed and skip WIP limits', 'showPaused')),

    h('div', { class: 'group-title' }, 'Workflow rules'),
    h('div', { class: 'group' },
      toggle('checklist', 'Exit-criteria gate', 'Warn before moving forward with unchecked criteria', 'gateOnCriteria'),
      toggle('wip', 'WIP limit warnings', 'Warn when a column is full', 'warnOnWip'),
      toggle('copy', 'Auto-apply stage templates', 'Give apps the stage checklist when they enter it', 'autoTemplates'),
      item({ ic: 'clock', t: 'Stale after', sub: 'Flag apps with no updates', right: stepper(s.staleDays, { min: 0, max: 120, onchange: (v) => set(x => { x.staleDays = v; }), format: (v) => (v ? v + 'd' : 'off') }) }),
      item({ ic: 'calendar', t: 'Due soon window', sub: 'Due badge turns amber this many days ahead', right: stepper(s.dueSoonDays, { min: 0, max: 60, onchange: (v) => set(x => { x.dueSoonDays = v; }), format: (v) => v + 'd' }) }),
      item({ ic: 'star', t: 'Focus limit', sub: 'Max apps pinned at once', right: stepper(s.focusLimit, { min: 0, max: 10, onchange: (v) => set(x => { x.focusLimit = v; }), format: (v) => (v || '∞') }) }),
      item({ ic: 'users', t: 'Closed-test testers', sub: 'Required opted-in testers', right: stepper(s.closedTest.testers, { min: 0, max: 200, onchange: (v) => set(x => { x.closedTest.testers = v; }) }) }),
      item({ ic: 'calendar', t: 'Closed-test days', sub: 'Required continuous days', right: stepper(s.closedTest.days, { min: 0, max: 90, onchange: (v) => set(x => { x.closedTest.days = v; }) }) })),

    h('div', { class: 'group-title' }, 'Custom lists'),
    h('div', { class: 'group' },
      listItem('phone', 'Platforms', 'platforms', 'platforms', rerender),
      listItem('tag', 'Categories', 'categories', 'category', rerender),
      listItem('dollar', 'Monetization models', 'monetization', 'monetization', rerender),
      listItem('bolt', 'Effort sizes', 'efforts', 'effort', rerender),
      listItem('bot', 'AI team', 'team', 'assignedTo', rerender)),

    h('div', { class: 'group-title' }, 'Appearance'),
    h('div', { class: 'group' },
      h('div', { class: 'item-body' },
        h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Theme'), segmented([{ value: 'system', label: 'System' }, { value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }], s.theme, (v) => set(x => { x.theme = v; }))),
        h('div', { class: 'field', style: 'margin:0' }, h('div', { class: 'field-label' }, 'Accent'),
          h('div', { class: 'swatches' }, SWATCHES.map(c => h('button', { class: 'swatch' + (c === s.accent ? ' on' : ''), style: { '--c': c }, 'aria-label': 'Accent ' + c, onclick: () => set(x => { x.accent = c; }) }))))),
      toggle('phone', 'Haptic feedback', 'Vibrate on drag, drop and check-off', 'haptics')),

    h('div', { class: 'group-title' }, 'Data & backup'),
    h('div', { class: 'group' },
      item({ ic: 'download', t: 'Back up now', sub: state.meta.lastBackupAt ? `Last backup ${ago(state.meta.lastBackupAt)}` : 'Never backed up — data lives only on this device', onclick: exportBackup }),
      item({ ic: 'upload', t: 'Restore from backup', sub: 'Merge or replace from a .json file', onclick: importBackup }),
      item({ ic: 'history', t: 'Automatic snapshots', sub: 'Daily copies kept on this device', onclick: () => snapshotsSheet() }),
      item({ ic: 'csv', t: 'Export spreadsheet (CSV)', sub: 'All apps with key fields', onclick: exportCsv }),
      item({ ic: 'share', t: 'Share pipeline as text', sub: 'Markdown summary of every column', onclick: () => shareText(`${s.studioName} pipeline`, boardToMarkdown(getState())) }),
      item({ ic: 'calendar', t: 'Backup reminder', sub: 'Nudge on the Focus tab', right: stepper(s.backupReminderDays, { min: 0, max: 60, onchange: (v) => set(x => { x.backupReminderDays = v; }), format: (v) => (v ? v + 'd' : 'off') }) }),
      storageRow()),

    h('div', { class: 'group-title' }, 'Start over'),
    h('div', { class: 'group' },
      item({ ic: 'sparkle', t: 'Load sample studio', sub: 'Replace everything with 47 demo apps', onclick: loadSample }),
      item({ ic: 'trash', t: 'Erase all data', sub: 'A snapshot is kept first', danger: true, onclick: eraseAll })),

    h('div', { class: 'group-title' }, 'About'),
    h('div', { class: 'group' },
      installPrompt ? item({ ic: 'download', t: 'Install Slipway', sub: 'Add to home screen, works offline', onclick: async () => { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; rerender(); } }) : null,
      item({ ic: 'info', t: 'Slipway ' + APP_VERSION, sub: window.SlipwayNative ? 'Android app · offline · data stored on this device' : (navigator.serviceWorker?.controller ? 'Offline-ready · data stored on this device' : 'Data stored on this device') }),
      item({ ic: 'bolt', t: 'Tips & shortcuts', onclick: tipsSheet })),
  ];
  const scroll = h('div', { class: 'scroll narrow-wrap' }, ...content);
  view.replaceChildren(scroll);
  scroll.scrollTop = scrollTop;
}

function storageRow() {
  const sub = h('div', { class: 's' }, 'Checking…');
  const right = h('span');
  const row = h('div', { class: 'item' }, h('span', { class: 'ic' }, icon('database')), h('div', { class: 'txt' }, h('div', { class: 't' }, 'Storage'), sub), right);
  storageInfo().then(info => {
    const mb = info.usage != null ? (info.usage / 1048576).toFixed(info.usage > 1048576 ? 1 : 2) + ' MB used' : '';
    sub.textContent = [info.backend, mb, info.persisted ? 'persistent ✓' : info.persisted === false ? 'may be cleared by the browser' : ''].filter(Boolean).join(' · ');
    if (info.persisted === false) right.replaceWith(h('button', { class: 'btn small', onclick: async () => { const ok = await askPersistence(); toast(ok ? 'Storage is now persistent' : 'The browser declined — install the app or back up regularly'); } }, 'Protect'));
  });
  return row;
}

// ---------------- Card fields ----------------
const FIELD_LABELS = { tagline: 'Pitch', priority: 'Priority (P1/P2/P3/Low)', platforms: 'Platforms', due: 'Due date (overdue / due soon / on track)', progress: 'Checklist progress', next: 'Next criterion', age: 'Days in stage', score: 'ICE score (first column)', tags: 'Tags', version: 'Version', assignee: 'Assigned to', verification: 'PM verification (pass / fail)', github: 'GitHub repository (plain text)', files: 'File paths (plain text)' };
function cardFieldsSheet() {
  const s = getState().settings;
  openSheet({
    title: 'What cards show',
    body: h('div', { class: 'group', style: 'margin:0' }, Object.entries(FIELD_LABELS).map(([k, label]) => h('div', { class: 'item' },
      h('div', { class: 'txt' }, h('div', { class: 't' }, label)),
      switchEl(s.cardFields[k], (v) => set(x => { x.cardFields[k] = v; }), label)))),
  });
}

// ---------------- Generic list editor ----------------
function listItem(ic, title, key, appField, rerender) {
  const s = getState().settings;
  return h('button', { class: 'item', onclick: () => listEditor(title, key, appField, rerender) },
    h('span', { class: 'ic' }, icon(ic)),
    h('div', { class: 'txt' }, h('div', { class: 't' }, title), h('div', { class: 's' }, s[key].join(', ') || 'None')),
    icon('chevRight', 'sm'));
}
function listEditor(title, key, appField, rerender) {
  const body = h('div', { class: 'list-edit' });
  const draw = () => {
    const items = getState().settings[key];
    const add = h('input', { class: 'input', placeholder: 'Add…', enterkeyhint: 'done' });
    const doAdd = () => { const v = add.value.trim(); if (!v || items.includes(v)) return; set(x => { x[key] = [...x[key], v]; }); draw(); body.querySelector('.add-row input')?.focus(); };
    add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
    h(clear(body), null,
      h('p', { class: 'msg small-text' }, 'Renaming updates every app that uses the value. Order here is the order shown in pickers.'),
      ...items.map((val, i) => {
        const input = h('input', { class: 'input', value: val, 'aria-label': title + ' item' });
        input.addEventListener('change', () => {
          const nv = input.value.trim();
          if (!nv || nv === val) { input.value = val; return; }
          update(st => {
            st.settings[key] = st.settings[key].map(x => (x === val ? nv : x));
            if (key === 'team') renameScheduleMember(st, val, nv);
            for (const a of st.apps) {
              if (appField === 'assignedTo') a.assignedTo = joinAssignees(assignees(a).map(x => (x.toLowerCase() === val.toLowerCase() ? nv : x)));
              else if (Array.isArray(a[appField])) a[appField] = a[appField].map(x => (x === val ? nv : x));
              else if (a[appField] === val) a[appField] = nv;
            }
          });
          if (key === 'team') renameInRelay(val, nv);
          draw();
        });
        return h('div', { class: 'le-row' }, h('div', { class: 'grow', style: 'flex:1' }, input),
          h('button', { class: 'icon-btn', 'aria-label': 'Move up', disabled: i === 0, onclick: () => { set(x => { const arr = [...x[key]]; [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; x[key] = arr; }); draw(); } }, icon('arrowUp', 'sm')),
          h('button', { class: 'icon-btn', 'aria-label': 'Remove', onclick: () => { set(x => { x[key] = x[key].filter(v => v !== val); }); draw(); } }, icon('close', 'sm')));
      }),
      h('div', { class: 'add-row' }, add, h('button', { class: 'btn tonal', onclick: doAdd }, 'Add')));
  };
  draw();
  openSheet({ title, body, onClose: rerender });
}

// ---------------- Stage editor ----------------
function stageEditor(rerender) {
  const body = h('div');
  const open = new Set();
  const draw = () => {
    const state = getState();
    const els = state.stages.map((st, i) => {
      const count = state.apps.filter(a => a.stage === st.id && !a.archived).length;
      const name = h('input', { class: 'input', value: st.name, 'aria-label': 'Stage name', maxlength: 30 });
      name.addEventListener('input', debounce(() => update(s => { const x = s.stages.find(y => y.id === st.id); x.name = name.value.trim() || x.name; }), 300));
      const crit = h('div', { class: 'list-edit' });
      const drawCrit = () => {
        const cur = getState().stages.find(y => y.id === st.id);
        const add = h('input', { class: 'input', placeholder: 'Add exit criterion…', enterkeyhint: 'done' });
        const doAdd = () => { const v = add.value.trim(); if (!v) return; update(s => { s.stages.find(y => y.id === st.id).criteria.push(v); }); drawCrit(); crit.querySelector('.add-row input')?.focus(); };
        add.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
        h(clear(crit), null, ...cur.criteria.map((c, ci) => {
          const inp = h('input', { class: 'input', value: c, 'aria-label': 'Criterion' });
          inp.addEventListener('change', () => update(s => { const arr = s.stages.find(y => y.id === st.id).criteria; if (inp.value.trim()) arr[ci] = inp.value.trim(); else arr.splice(ci, 1); }));
          return h('div', { class: 'le-row' }, h('div', { style: 'flex:1' }, inp),
            h('button', { class: 'icon-btn', 'aria-label': 'Move up', disabled: ci === 0, onclick: () => { update(s => { const arr = s.stages.find(y => y.id === st.id).criteria; [arr[ci - 1], arr[ci]] = [arr[ci], arr[ci - 1]]; }); drawCrit(); } }, icon('arrowUp', 'sm')),
            h('button', { class: 'icon-btn', 'aria-label': 'Remove criterion', onclick: () => { update(s => { s.stages.find(y => y.id === st.id).criteria.splice(ci, 1); }); drawCrit(); } }, icon('close', 'sm')));
        }), h('div', { class: 'add-row' }, add, h('button', { class: 'btn tonal', onclick: doAdd }, 'Add')));
      };
      drawCrit();
      const d = h('details', { class: 'stage-edit', style: { '--c': st.color }, open: open.has(st.id) },
        h('summary', null, h('span', { class: 'sdot' }), h('span', { class: 'nm' }, st.name),
          h('span', { class: 'meta' }, [count + ' apps', st.wip ? 'WIP ' + st.wip : null, st.criteria.length + ' criteria', st.hidden ? 'hidden' : null, st.done ? '🚀 launch' : null].filter(Boolean).join(' · ')),
          icon('chevDown', 'sm')),
        h('div', { class: 'body' },
          h('div', { class: 'field', style: 'margin-top:10px' }, h('label', null, 'Name'), name),
          h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Color'), h('div', { class: 'swatches' }, [...SWATCHES, '#f2b84b', '#a585ff'].filter((c, j, arr) => arr.indexOf(c) === j).map(c => h('button', { class: 'swatch' + (c === st.color ? ' on' : ''), style: { '--c': c }, 'aria-label': c, onclick: () => { update(s => { s.stages.find(y => y.id === st.id).color = c; }); draw(); } })))),
          h('div', { class: 'item', style: 'padding:6px 0;border:0' }, h('div', { class: 'txt' }, h('div', { class: 't' }, 'WIP limit'), h('div', { class: 's' }, 'Max active apps (0 = no limit)')),
            stepper(st.wip || 0, { min: 0, max: 50, onchange: (v) => update(s => { s.stages.find(y => y.id === st.id).wip = v; }), format: (v) => (v || '—') })),
          h('div', { class: 'item', style: 'padding:6px 0' }, h('div', { class: 'txt' }, h('div', { class: 't' }, 'Hide column on board'), h('div', { class: 's' }, 'Apps stay in Apps list & stats')),
            switchEl(st.hidden, (v) => { update(s => { s.stages.find(y => y.id === st.id).hidden = v; }); }, 'Hide column')),
          h('div', { class: 'item', style: 'padding:6px 0' }, h('div', { class: 'txt' }, h('div', { class: 't' }, 'Counts as launched'), h('div', { class: 's' }, 'Entering it records a launch date')),
            switchEl(st.done, (v) => { update(s => { s.stages.find(y => y.id === st.id).done = v; }); draw(); }, 'Counts as launched')),
          h('div', { class: 'field-label', style: 'margin:12px 0 6px' }, 'Exit criteria template'),
          crit,
          h('div', { class: 'row', style: 'flex-wrap:wrap;margin-top:12px;gap:8px' },
            count ? h('button', { class: 'btn small', onclick: () => syncTemplate(st.id) }, icon('checklist', 'sm'), `Add to ${count} app${count > 1 ? 's' : ''}`) : null,
            h('button', { class: 'btn small', disabled: i === 0, onclick: () => { moveStage(st.id, -1); draw(); } }, icon('arrowUp', 'sm'), 'Up'),
            h('button', { class: 'btn small', disabled: i === state.stages.length - 1, onclick: () => { moveStage(st.id, 1); draw(); } }, icon('arrowDown', 'sm'), 'Down'),
            h('button', { class: 'btn small danger', disabled: state.stages.length <= 1, onclick: async () => { if (await deleteStage(st.id)) draw(); } }, icon('trash', 'sm'), 'Delete'))));
      d.addEventListener('toggle', () => { if (d.open) open.add(st.id); else open.delete(st.id); });
      return d;
    });
    h(clear(body), null,
      h('p', { class: 'msg small-text' }, 'Columns of your pipeline. Exit criteria are the checklist an app must finish before it moves on — edit them to match how you ship.'),
      ...els,
      h('div', { class: 'row', style: 'gap:8px;flex-wrap:wrap' },
        h('button', { class: 'btn tonal', onclick: async () => { const n = await promptDialog({ title: 'New stage', placeholder: 'e.g. Design, Beta, Soft launch', confirm: 'Add stage' }); if (n?.trim()) { const id = addStage(n.trim()); open.add(id); draw(); } } }, icon('plus', 'sm'), 'Add stage'),
        h('button', { class: 'btn ghost', onclick: async () => { if (await confirmDialog({ title: 'Reset stage templates?', message: 'Restores default names, colors, WIP limits and criteria for the built-in stages. Your apps and custom stages are kept.', confirm: 'Reset' })) { resetStages(); draw(); } } }, 'Reset defaults')));
  };
  draw();
  openSheet({ title: 'Stages & exit criteria', body, onClose: rerender });
}
function syncTemplate(stageId) {
  let n = 0;
  update(s => {
    const st = s.stages.find(y => y.id === stageId);
    for (const a of s.apps) {
      if (a.stage !== stageId || a.archived) continue;
      if (ensureChecklist(a, st)) { n++; continue; }
      const have = new Set(a.checklists[stageId].map(x => x.text));
      let added = false;
      for (const t of st.criteria) if (!have.has(t)) { a.checklists[stageId].push({ id: uid(), text: t, done: false }); added = true; }
      if (added) n++;
    }
  }, { undo: 'sync template' });
  toast(n ? `Updated checklists on ${n} app${n > 1 ? 's' : ''}` : 'All apps already have these criteria');
}
function moveStage(id, dir) {
  update(s => { const i = s.stages.findIndex(x => x.id === id); const j = i + dir; if (j < 0 || j >= s.stages.length) return; [s.stages[i], s.stages[j]] = [s.stages[j], s.stages[i]]; });
}
function addStage(name) {
  const id = 'st-' + uid().slice(0, 6);
  update(s => {
    const doneIdx = s.stages.findIndex(x => x.done);
    const st = { id, name, color: SWATCHES[s.stages.length % SWATCHES.length], wip: 0, hidden: false, done: false, criteria: [] };
    if (doneIdx >= 0) s.stages.splice(doneIdx, 0, st); else s.stages.push(st);
  });
  return id;
}
async function deleteStage(id) {
  const state = getState();
  const st = state.stages.find(x => x.id === id);
  const apps = state.apps.filter(a => a.stage === id);
  let dest = null;
  if (apps.length) {
    dest = await menuSheet({ title: `Move ${apps.length} app${apps.length > 1 ? 's' : ''} from ${st.name} to…`, items: state.stages.filter(x => x.id !== id).map(x => ({ label: x.name, value: x.id, color: x.color })) });
    if (!dest) return false;
  } else if (!(await confirmDialog({ title: `Delete ${st.name}?`, confirm: 'Delete', danger: true }))) return false;
  update(s => {
    for (const a of s.apps) if (a.stage === id) { a.stage = dest; a.stageAt = Date.now(); a.history.push({ t: Date.now(), type: 'stage', from: id, to: dest }); }
    s.stages = s.stages.filter(x => x.id !== id);
  }, { undo: 'delete stage' });
  toast(`Deleted ${st.name}`, { action: 'Undo', onAction: () => import('./actions.js').then(m => m.undoWithToast()) });
  return true;
}
function resetStages() {
  update(s => {
    const defs = defaultStages();
    s.stages = s.stages.map(st => { const d = defs.find(x => x.id === st.id); return d ? { ...d } : st; });
    for (const d of defs) if (!s.stages.some(x => x.id === d.id)) s.stages.push(d);
  }, { undo: 'reset stages' });
}

// ---------------- Snapshots ----------------
async function snapshotsSheet() {
  const body = h('div', null, h('p', { class: 'msg' }, 'Loading…'));
  const sheet = openSheet({ title: 'Automatic snapshots', body });
  const draw = async () => {
    const [snaps, notes] = await Promise.all([listSnapshots(), relaySnapshots()]);
    if (sheet.closed) return;
    const label = (k) => k.startsWith('day-') ? 'Daily' : k.startsWith('pre-') ? 'Before ' + k.split('-')[1] : 'Manual';
    sheet.setBody(h('div', null,
      h('p', { class: 'msg small-text' }, storageBackend() === 'IndexedDB' ? 'Slipway keeps a copy of your data each day you use it (last 10), plus one before every import, restore, sample load or erase. These live on this device only — use Back up now for an off-device copy.' : 'Snapshots need IndexedDB, which is unavailable here.'),
      h('button', { class: 'btn tonal small', style: 'margin-bottom:10px', onclick: async () => { await snapshot(); toast('Snapshot saved'); draw(); } }, icon('plus', 'sm'), 'Take snapshot now'),
      snaps.length ? h('div', { class: 'group', style: 'margin:0' }, snaps.map(sn => h('button', {
        class: 'item', onclick: async () => {
          if (await confirmDialog({ title: 'Restore this snapshot?', message: `Replaces current data with the ${label(sn.key).toLowerCase()} snapshot from ${fmtDateTime(sn.at)} (${sn.apps} apps). Your current data is snapshotted first.`, confirm: 'Restore' })) {
            await restoreSnapshot(sn.key); sheet.close(); toast('Snapshot restored');
          }
        },
      }, h('span', { class: 'ic' }, icon('history')), h('div', { class: 'txt' }, h('div', { class: 't' }, `${label(sn.key)} · ${fmtDateTime(sn.at)}`), h('div', { class: 's' }, `${sn.apps} apps`)), icon('restore', 'sm')))) : h('p', { class: 'muted' }, 'No snapshots yet.'),
      notes.length ? h('div', { class: 'group-title' }, 'Relay') : null,
      notes.length ? h('p', { class: 'msg small-text' }, 'Relay keeps its own copy of your notes before every erase, import and restore (last 5). Restoring one leaves the board as it is.') : null,
      notes.length ? h('div', { class: 'group', style: 'margin:0' }, notes.map(sn => h('button', {
        class: 'item', onclick: async () => {
          if (!(await confirmDialog({ title: 'Restore these notes?', message: `Replaces everything in Relay with the copy from ${fmtDateTime(sn.at)} (${sn.holds}). What Relay holds now is copied first. The board stays as it is.`, confirm: 'Restore' }))) return;
          try { await restoreRelaySnapshot(sn.key); } catch (e) { toast(`Couldn't restore the notes. ${e.message}`, { duration: 8000 }); return; }
          sheet.close(); toast('Relay restored');
        },
      }, h('span', { class: 'ic' }, icon('history')), h('div', { class: 'txt' }, h('div', { class: 't' }, `Before ${sn.why} · ${fmtDateTime(sn.at)}`), h('div', { class: 's' }, sn.holds)), icon('restore', 'sm')))) : null));
  };
  draw();
}

// ---------------- Danger zone ----------------
async function loadSample() {
  const ok = await confirmDialog({ title: 'Load sample studio?', message: 'Replaces your current data with 47 demo apps across every stage, linked by their shared assets on the network map. A snapshot of your current data is saved first.', confirm: 'Load sample', danger: getState().apps.length > 0 });
  if (!ok) return;
  await snapshot('pre-sample-' + Date.now()).catch(() => {});
  const cur = getState();
  setState(sampleState(cur.settings), 'replace');
  toast('Sample studio loaded');
}
async function eraseAll() {
  const holds = await relayHolds();
  const ok = await confirmDialog({ title: 'Erase all data?', message: `Deletes every app${holds ? `, ${holds} in Relay` : ''} and resets settings. A snapshot is kept on this device (Settings → Automatic snapshots) in case you change your mind.`, confirm: 'Erase everything', danger: true });
  if (!ok) return;
  // Relay first: its erase and its snapshot are one step, so if there is no room for the copy nothing is lost.
  let relayErased;
  try { relayErased = await eraseRelay(); } catch (e) {
    console.warn('Relay erase failed', e);
    toast("Nothing was erased: there was no way to keep a copy of Relay's notes. Free some space or back up now.", { duration: 8000 });
    return;
  }
  await snapshot('pre-erase-' + Date.now()).catch(() => {});
  const fresh = emptyState();
  fresh.meta.onboarded = true;
  setState(fresh, 'replace');
  if (relayErased) toast('All data erased');
  else toast("The board is erased. Relay can't be opened right now, so its notes are still on this device.", { duration: 8000 });
}

function tipsSheet() {
  const tip = (t, d) => h('div', { class: 'item', style: 'align-items:flex-start' }, h('div', { class: 'txt' }, h('div', { class: 't' }, t), h('div', { class: 's' }, d)));
  openSheet({
    title: 'Tips & shortcuts',
    body: h('div', { class: 'group', style: 'margin:0' },
      tip('Long-press a card', 'Lift it to drag between columns. Let go without moving for quick actions (move, focus, timer, pause, block, archive).'),
      tip('Swipe the board', 'Each column snaps into place; tap a stage chip at the top to jump.'),
      tip('Exit criteria', 'Each stage has a checklist. Moving forward with open items asks first — or tick them all at once.'),
      tip('Focus', 'Pin the few apps you are actively shipping. Their next criteria appear on the Focus tab.'),
      tip('ICE score', 'Score ideas by Impact, Confidence and Ease. Sort the board by ICE to pick what to build next.'),
      tip('Closed testing', 'Set the start date and tester count in the Test stage to get a countdown to production access.'),
      tip('Bulk edit', 'In Apps, long-press a row (or tap Select) to move, tag, prioritise or archive many apps at once.'),
      tip('Back button', 'Android back closes sheets and pages first, then returns to the board.'),
      tip('Keyboard', 'N new app · / search · 1–5 switch tabs · Alt+←/→ moves the focused card · Esc closes.'),
      tip('Backups', 'Everything stays on this device. Export a backup to Drive or email now and then.')),
  });
}
