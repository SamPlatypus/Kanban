// Shared data for the Board and Schedule views.
//
// The board owns the data, and its schema is the master. The Schedule view
// (www/schedule: Team Scheduler, compiled to WebAssembly) reads the board as a
// Team Scheduler board and writes its changes back through the board
// (schedule.js). This module maps between the two shapes. It is pure (no DOM,
// no store), so the view, the tests and the store use the same mapping.
//
// Every app that is not archived is a task with the id 'app-<app id>'. These
// fields belong to the app, and a change on either side shows on the other:
//   task title     ⇄ name
//   task notes     ⇄ notes
//   task priority  ⇄ priority      P0 Critical … P3 Low ⇄ P1 Urgent … P4 Low
//   task due       ⇄ target date   a date alone is due at 17:00, the scheduler's own default
//   task assignee  ⇄ Assigned to   the first name, unless Schedule picked another one
//   task status    ← stage         a launched stage is Done, a blocked app is Blocked
// The AI team list (settings.team) and every name in "Assigned to" are members
// of the studio: AI agents, unless they were made people in Schedule.
//
// What only the scheduler has is kept in one optional field:
//   state.schedule.board   the scheduler's board as it last saved it: members
//                          with their hours, skills and roles; tasks made in
//                          Schedule; when and how long each app is scheduled;
//                          recurring work, palettes, grid and lens
//   state.schedule.sync    { app id: the app's shared fields at that save }, so
//                          a field changed on the board since then wins over
//                          the scheduler's copy, and one changed in Schedule
//                          is written to the app
//   state.schedule.hidden  { app id: stage id } apps deleted from Schedule; they
//                          stay off it until they move to another stage
// A board without it shows every app, unscheduled, and the AI team.
import { isLaunched, assignees, joinAssignees } from './model.js';

export const SCHEDULE_SCHEMA = 1;
const APP_TASK = 'app-';
const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
/** A target date alone is due at the end of the working day, as the scheduler's date picker sets it. */
export const DUE_TIME = '17:00';
const OWNER_ID = 'owner';
/** The task fields that come from the app. */
const SHARED = ['title', 'notes', 'priority', 'due', 'assigneeId', 'status', 'completedAt', 'statusNote'];

const clone = (x) => JSON.parse(JSON.stringify(x));
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const same = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const pad = (n) => String(n).padStart(2, '0');

/** A timestamp as the scheduler's local date-time, e.g. 2026-12-10T09:30. */
export function isoMinute(t) {
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return isoMinute(0);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const appTaskId = (appId) => APP_TASK + appId;
/** The app id of an app's task, or null for a task made in Schedule. */
export const appIdOfTask = (taskId) => (typeof taskId === 'string' && taskId.startsWith(APP_TASK) ? taskId.slice(APP_TASK.length) : null);

export const priorityToTask = (p) => PRIORITIES[Math.min(4, Math.max(1, Math.round(Number(p) || 3))) - 1];
export const priorityToApp = (p) => (PRIORITIES.includes(p) ? PRIORITIES.indexOf(p) + 1 : 3);

/** The schedule field as stored: an object with board, sync and hidden, or undefined. */
export function cleanSchedule(raw) {
  if (!isObj(raw)) return undefined;
  const out = { sync: {}, hidden: {} };
  if (isObj(raw.board)) out.board = raw.board;
  if (isObj(raw.sync)) for (const [id, v] of Object.entries(raw.sync)) if (isObj(v)) out.sync[id] = v;
  if (isObj(raw.hidden)) for (const [id, v] of Object.entries(raw.hidden)) if (typeof v === 'string') out.hidden[id] = v;
  return out;
}

// ---------------- members ----------------
function week(days, startMinute, endMinute) {
  const out = {};
  for (const d of days) out[String(d)] = [{ startMinute, endMinute }];
  return { days: out };
}
/** The studio owner when Schedule has no members yet (the scheduler's own default). */
export function defaultOwner(name = 'You') {
  return {
    id: OWNER_ID, name, kind: 'HUMAN', role: 'OWNER', skills: ['project management'],
    availability: week([1, 2, 3, 4, 5], 9 * 60, 18 * 60), maxConcurrent: 1, dailyCapacityMinutes: 8 * 60, colorIndex: 0, active: true,
  };
}
/** A name from the AI team or "Assigned to" that Schedule has not seen: an agent that works 06:00–23:00 every day, two tasks at a time. */
export function agentMember(name, id, colorIndex, supervisorId) {
  return {
    id, name, kind: 'AI_AGENT', role: 'AGENT', skills: [],
    availability: week([1, 2, 3, 4, 5, 6, 7], 6 * 60, 23 * 60), maxConcurrent: 2, dailyCapacityMinutes: 16 * 60, colorIndex, active: true,
    agent: { engine: '', supervisorId: supervisorId ?? null, requiresSupervision: false, requiresReview: true },
  };
}
function slug(name) {
  return String(name).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'member';
}
function freeId(base, taken) {
  let id = base;
  for (let k = 2; taken.has(id); k++) id = `${base}-${k}`;
  taken.add(id);
  return id;
}
/** Every name the board assigns work to: the AI team, then names on apps, once each. */
export function teamNames(state) {
  const out = [];
  const add = (n) => { if (n && !out.some(x => same(x, n))) out.push(n); };
  for (const n of state.settings?.team || []) add(String(n).trim());
  for (const a of state.apps || []) if (!a.archived) for (const n of assignees(a)) add(n);
  return out;
}

function members(state, stored) {
  const list = Array.isArray(stored?.members) && stored.members.length ? clone(stored.members.filter(isObj)) : [defaultOwner()];
  const taken = new Set(list.map(m => String(m.id)));
  const owner = list.find(m => m.role === 'OWNER') || list[0];
  let color = list.reduce((mx, m) => Math.max(mx, Number(m.colorIndex) || 0), 0);
  for (const name of teamNames(state)) {
    if (list.some(m => same(m.name, name))) continue;
    list.push(agentMember(name, freeId('ai-' + slug(name), taken), ++color, owner?.id));
  }
  return list;
}

// ---------------- tasks ----------------
/** The app's fields the board and Schedule share, as compared between saves. */
export function syncOf(app) {
  return {
    name: app.name, notes: app.notes || '', priority: app.priority, targetDate: app.targetDate || '',
    assignedTo: app.assignedTo || '', stage: app.stage, blocked: app.blocked || '',
  };
}

function derivedStatus(state, app) {
  if (isLaunched(state, app)) return { status: 'DONE', completedAt: app.launchedAt ? isoMinute(app.launchedAt) : isoMinute(app.updatedAt), statusNote: '' };
  if (app.blocked) return { status: 'BLOCKED', completedAt: null, statusNote: String(app.blocked) };
  return { status: 'TODO', completedAt: null, statusNote: '' };
}

/** The app as a task, from the board alone. */
function derivedTask(state, app, idByName) {
  const first = assignees(app).find(n => idByName.has(n.toLowerCase()));
  return {
    id: appTaskId(app.id),
    title: app.name,
    notes: app.notes || '',
    priority: priorityToTask(app.priority),
    assigneeId: first ? idByName.get(first.toLowerCase()) : null,
    reviewerId: null,
    durationMinutes: 60,
    start: null,
    due: app.targetDate ? `${app.targetDate}T${DUE_TIME}` : null,
    dependsOn: [],
    resources: [],
    requiredSkills: [],
    assigneeConstraint: 'ANY',
    pinned: false,
    visibility: 'TEAM',
    autoComplete: 'MANUAL',
    createdAt: isoMinute(app.createdAt),
    updatedAt: isoMinute(app.updatedAt),
    ...derivedStatus(state, app),
  };
}

/** The app as a task: the scheduler's saved copy, with each shared field the board changed since taken from the app. */
function appTask(state, app, stored, sync, idByName, nameById) {
  const fresh = derivedTask(state, app, idByName);
  if (!stored) return fresh;
  const now = syncOf(app);
  const kept = (k) => !!sync && String(sync[k] ?? '') === String(now[k] ?? '');
  const t = { ...fresh, ...clone(stored), id: fresh.id };
  if (!kept('name')) t.title = fresh.title;
  if (!kept('notes')) t.notes = fresh.notes;
  if (!kept('priority')) t.priority = fresh.priority;
  if (!kept('targetDate') && !(stored.due && app.targetDate && String(stored.due).slice(0, 10) === app.targetDate)) t.due = fresh.due;
  if (!kept('assignedTo') && !assignees(app).some(n => same(n, nameById.get(stored.assigneeId)))) t.assigneeId = fresh.assigneeId;
  if (!kept('stage') || !kept('blocked')) Object.assign(t, derivedStatus(state, app));
  return t;
}

const hiddenNow = (schedule, app) => schedule?.hidden?.[app.id] === app.stage;

/**
 * The board as a Team Scheduler board (its JSON snapshot format, schema 1).
 * Apps come first in the order Schedule last saved them, new ones after.
 */
export function toScheduleBoard(state) {
  const schedule = state.schedule;
  const stored = isObj(schedule?.board) ? schedule.board : null;
  const list = members(state, stored);
  const idByName = new Map(list.map(m => [String(m.name).trim().toLowerCase(), m.id]));
  const nameById = new Map(list.map(m => [m.id, m.name]));
  const apps = new Map((state.apps || []).filter(a => !a.archived && !hiddenNow(schedule, a)).map(a => [a.id, a]));
  const tasks = [];
  const placed = new Set();
  for (const t of Array.isArray(stored?.tasks) ? stored.tasks : []) {
    if (!isObj(t) || typeof t.id !== 'string') continue;
    const appId = appIdOfTask(t.id);
    if (appId === null) { tasks.push(clone(t)); continue; }
    const app = apps.get(appId);
    if (!app || placed.has(appId)) continue;
    placed.add(appId);
    tasks.push(appTask(state, app, t, schedule?.sync?.[appId], idByName, nameById));
  }
  for (const app of apps.values()) if (!placed.has(app.id)) tasks.push(appTask(state, app, null, null, idByName, nameById));

  // Links to tasks, members or series that are gone (an app archived on the board, say) are dropped here.
  const taskIds = new Set(tasks.map(t => t.id));
  const memberIds = new Set(list.map(m => m.id));
  const seriesIds = new Set((Array.isArray(stored?.series) ? stored.series : []).map(s => s?.id));
  for (const t of tasks) {
    if (Array.isArray(t.dependsOn)) t.dependsOn = t.dependsOn.filter(id => taskIds.has(id) && id !== t.id);
    if (t.assigneeId != null && !memberIds.has(t.assigneeId)) t.assigneeId = null;
    if (t.reviewerId != null && !memberIds.has(t.reviewerId)) t.reviewerId = null;
    if (isObj(t.occurrence) && !seriesIds.has(t.occurrence.seriesId)) delete t.occurrence;
  }

  const owner = list.find(m => m.role === 'OWNER') || list[0];
  const theme = { system: 'SYSTEM', dark: 'DARK', light: 'LIGHT' }[state.settings?.theme] || 'SYSTEM';
  const settings = isObj(stored?.settings) ? clone(stored.settings) : { viewerId: owner.id, focusMode: false, theme: { paletteId: 'forest', darkMode: theme } };
  if (!memberIds.has(settings.viewerId)) settings.viewerId = owner.id;
  return {
    schemaVersion: SCHEDULE_SCHEMA,
    members: list,
    tasks,
    series: Array.isArray(stored?.series) ? clone(stored.series) : [],
    customPalettes: Array.isArray(stored?.customPalettes) ? clone(stored.customPalettes) : [],
    settings,
    revision: Number.isFinite(stored?.revision) ? stored.revision : 0,
  };
}

// ---------------- writing back ----------------
function renameIn(state, from, to) {
  if (!from || !to || same(from, to)) return;
  state.settings.team = (state.settings.team || []).map(n => (same(n, from) ? to : n));
  for (const a of state.apps) {
    const names = assignees(a);
    if (names.some(n => same(n, from))) a.assignedTo = joinAssignees(names.map(n => (same(n, from) ? to : n)));
  }
}
function removeIn(state, name) {
  state.settings.team = (state.settings.team || []).filter(n => !same(n, name));
  for (const a of state.apps) {
    const names = assignees(a);
    if (names.some(n => same(n, name))) a.assignedTo = joinAssignees(names.filter(n => !same(n, name)));
  }
}

/**
 * Write a board saved in Schedule back to the board (mutates `state`).
 * `base` is the board Schedule last read: a shared field is written to its app
 * only when Schedule changed it, so a change made on the board in the meantime
 * is not undone. `onRename(from, to)` hears of each member with a new name.
 * Returns the ids of the apps that changed.
 */
export function applyScheduleBoard(state, board, base, { now = Date.now(), onRename } = {}) {
  const before = base || toScheduleBoard(state);
  const changed = new Set();

  // Members: new agents join the AI team; renames and removals reach the team list and "Assigned to".
  const baseMembers = new Map((before.members || []).map(m => [m.id, m]));
  const boardMembers = new Map((board.members || []).map(m => [m.id, m]));
  const nameOf = (map, id) => (id == null ? null : map.get(id)?.name ?? null);
  for (const m of board.members || []) {
    const was = baseMembers.get(m.id);
    if (!was) {
      if (m.kind === 'AI_AGENT' && !(state.settings.team || []).some(n => same(n, m.name))) state.settings.team = [...(state.settings.team || []), m.name];
    } else if (was.name !== m.name) {
      renameIn(state, was.name, m.name);
      onRename?.(was.name, m.name);
      for (const a of state.apps) if (assignees(a).some(n => same(n, m.name))) changed.add(a.id);
    }
  }
  for (const m of before.members || []) {
    if (boardMembers.has(m.id)) continue;
    for (const a of state.apps) if (assignees(a).some(n => same(n, m.name))) changed.add(a.id);
    removeIn(state, m.name);
  }

  // App tasks: shared fields Schedule changed go to the app.
  const appsById = new Map(state.apps.map(a => [a.id, a]));
  const baseTasks = new Map((before.tasks || []).map(t => [t.id, t]));
  const schedule = cleanSchedule(state.schedule) || { sync: {}, hidden: {} };
  // For a task Schedule did not have when it read (a delete undone there): the app as it is now.
  const current = toScheduleBoard({ ...state, schedule: { ...schedule, hidden: {} } });
  const currentTasks = new Map(current.tasks.map(t => [t.id, t]));
  const kept = [];
  for (const t of board.tasks || []) {
    const appId = appIdOfTask(t.id);
    if (appId === null) { kept.push(t); continue; }
    const app = appsById.get(appId);
    if (!app || app.archived) continue;
    kept.push(t);
    delete schedule.hidden[appId];
    const prev = baseTasks.get(t.id) || currentTasks.get(t.id) || {};
    let touched = false;
    if (t.title !== prev.title) {
      const name = String(t.title || '').trim();
      if (name && name !== app.name) { app.name = name; touched = true; }
    }
    if (t.notes !== prev.notes && (t.notes || '') !== (app.notes || '')) { app.notes = t.notes || ''; touched = true; }
    if (t.priority !== prev.priority) {
      const p = priorityToApp(t.priority);
      if (p !== app.priority) { app.priority = p; touched = true; }
    }
    if (t.due !== prev.due) {
      const date = t.due ? String(t.due).slice(0, 10) : '';
      if (date !== (app.targetDate || '')) { app.targetDate = date; touched = true; }
    }
    if (t.assigneeId !== prev.assigneeId) {
      const from = nameOf(baseMembers, prev.assigneeId) ?? nameOf(boardMembers, prev.assigneeId);
      const to = nameOf(boardMembers, t.assigneeId);
      let names = assignees(app).filter(n => !same(n, from) && !same(n, to));
      if (to) names = [to, ...names];
      const next = joinAssignees(names);
      if (next !== (app.assignedTo || '')) { app.assignedTo = next; touched = true; }
    }
    if (touched) { app.updatedAt = now; changed.add(app.id); }
  }
  // An app task deleted in Schedule: the app stays on the board, off Schedule until it changes stage.
  const keptIds = new Set(kept.map(t => t.id));
  for (const t of before.tasks || []) {
    const appId = appIdOfTask(t.id);
    const app = appId === null ? null : appsById.get(appId);
    if (app && !app.archived && !keptIds.has(t.id)) schedule.hidden[appId] = app.stage;
  }
  for (const [id, stage] of Object.entries(schedule.hidden)) if (appsById.get(id)?.stage !== stage) delete schedule.hidden[id];

  // A shared field Schedule left alone keeps any change made on the board since Schedule read it.
  const stored = kept.map((t) => {
    const cur = currentTasks.get(t.id);
    if (!cur) return t;
    const prev = baseTasks.get(t.id) || cur;
    const out = { ...t };
    for (const k of SHARED) if (JSON.stringify(t[k] ?? null) === JSON.stringify(prev[k] ?? null)) out[k] = cur[k] ?? null;
    return out;
  });
  schedule.board = clone({ ...board, tasks: stored });
  schedule.sync = {};
  for (const a of state.apps) if (!a.archived) schedule.sync[a.id] = syncOf(a);
  state.schedule = schedule;
  return [...changed];
}

/**
 * A board imported in Schedule (a Team Scheduler backup) replaces what only
 * Schedule keeps. The board is not changed: apps in the backup that are still
 * on it keep their place on the calendar, with the board's names, dates and
 * people; tasks made in Schedule come along; every other app is unscheduled.
 */
export function importSchedule(state, board) {
  state.schedule = { board: clone(board), sync: {}, hidden: {} };
}

/**
 * Start Schedule over from the board: its own data (hours, tasks made there,
 * schedule slots, recurring work) is dropped; apps and the AI team remain.
 * The palette, appearance and owner's name are kept. `empty` also takes the
 * apps off Schedule, each until it moves to another stage on the board.
 * The board itself is not changed.
 */
export function resetSchedule(state, { ownerName, empty = false } = {}) {
  const old = state.schedule?.board;
  const ownerWas = Array.isArray(old?.members) ? old.members.find(m => m?.role === 'OWNER') : null;
  delete state.schedule;
  const hidden = {};
  if (empty) for (const a of state.apps || []) if (!a.archived) hidden[a.id] = a.stage;
  if (!old && !ownerName && !empty) return;
  const owner = defaultOwner(String(ownerName || ownerWas?.name || 'You').trim() || 'You');
  const fresh = toScheduleBoard({ ...state, schedule: { board: { members: [owner] }, sync: {}, hidden } });
  if (isObj(old?.settings?.theme)) fresh.settings.theme = clone(old.settings.theme);
  if (Array.isArray(old?.customPalettes)) fresh.customPalettes = clone(old.customPalettes);
  state.schedule = { board: { ...fresh, tasks: [] }, sync: {}, hidden };
}

/** A name renamed in the board's AI team list: Schedule's member of that name follows (settings.js). */
export function renameScheduleMember(state, from, to) {
  const sched = state.schedule;
  if (!sched || !from || !to) return;
  for (const m of Array.isArray(sched.board?.members) ? sched.board.members : []) if (isObj(m) && same(m.name, from)) m.name = to;
  for (const s of Object.values(sched.sync || {})) {
    const names = assignees(s);
    if (names.some(n => same(n, from))) s.assignedTo = joinAssignees(names.map(n => (same(n, from) ? to : n)));
  }
}
