// The Schedule view's data layer (www/js/schedata.js): the board as a Team Scheduler board, and back.
// Run: node --test tests/schedata.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyState, newApp } from '../www/js/model.js';
import {
  toScheduleBoard, applyScheduleBoard, importSchedule, resetSchedule, renameScheduleMember, cleanSchedule,
  appTaskId, appIdOfTask, priorityToTask, priorityToApp, isoMinute, teamNames,
} from '../www/js/schedata.js';

const clone = (x) => JSON.parse(JSON.stringify(x));
const T0 = new Date(2026, 11, 7, 9, 30).getTime(); // Mon 7 Dec 2026 09:30, local time

/** A board with three apps in progress, one launched and one archived. */
function board() {
  const s = emptyState();
  const add = (id, fields) => s.apps.push(newApp(s, { id, createdAt: T0, updatedAt: T0, stageAt: T0, ...fields }));
  add('a1', { name: 'Sprout Log', priority: 1, targetDate: '2026-12-18', assignedTo: 'Claude, v0', notes: 'Ship the widget' });
  add('a2', { name: 'Tab Splitter', priority: 4, stage: 'build' });
  add('a3', { name: 'Pet Meds', blocked: 'Waiting on icons', assignedTo: 'Dana' });
  add('a4', { name: 'Lo-fi Timer', stage: 'launched', launchedAt: T0 });
  add('a5', { name: 'Old thing', archived: true });
  return s;
}
const task = (b, appId) => b.tasks.find(t => t.id === appTaskId(appId));
const member = (b, name) => b.members.find(m => m.name === name);
/** What Schedule saves after a change: the board it read, changed by `fn`. */
function edit(state, fn) {
  const base = toScheduleBoard(state);
  const next = clone(base);
  fn(next);
  const changed = applyScheduleBoard(state, next, base, { now: T0 + 1000 });
  return { base, next, changed };
}

test('ids, priorities and times map one to one', () => {
  assert.equal(appTaskId('abc'), 'app-abc');
  assert.equal(appIdOfTask('app-abc'), 'abc');
  assert.equal(appIdOfTask('t-1234'), null, 'a task made in Schedule');
  assert.deepEqual([1, 2, 3, 4].map(priorityToTask), ['P0', 'P1', 'P2', 'P3']);
  assert.deepEqual(['P0', 'P1', 'P2', 'P3'].map(priorityToApp), [1, 2, 3, 4]);
  assert.equal(priorityToTask(undefined), 'P2');
  assert.equal(priorityToApp('P9'), 3);
  assert.equal(isoMinute(T0), '2026-12-07T09:30');
});

test('every app on the board is a task; archived apps are not', () => {
  const b = toScheduleBoard(board());
  assert.equal(b.schemaVersion, 1);
  assert.deepEqual(b.tasks.map(t => t.id), ['app-a1', 'app-a2', 'app-a3', 'app-a4']);
  const t = task(b, 'a1');
  assert.equal(t.title, 'Sprout Log');
  assert.equal(t.notes, 'Ship the widget');
  assert.equal(t.priority, 'P0');
  assert.equal(t.due, '2026-12-18T17:00');
  assert.equal(t.status, 'TODO');
  assert.equal(t.start, null, 'unscheduled until placed in Schedule');
  assert.equal(t.durationMinutes, 60);
  assert.equal(t.createdAt, '2026-12-07T09:30');
  assert.equal(task(b, 'a2').due, null);
  assert.equal(task(b, 'a2').priority, 'P3');
  assert.equal(task(b, 'a3').status, 'BLOCKED');
  assert.equal(task(b, 'a3').statusNote, 'Waiting on icons');
  assert.equal(task(b, 'a4').status, 'DONE');
  assert.equal(task(b, 'a4').completedAt, '2026-12-07T09:30');
});

test('the AI team and the names in "Assigned to" are the studio, with the owner', () => {
  const s = board();
  assert.deepEqual(teamNames(s), ['Claude', 'Grok', 'Lovable', 'v0', 'Dana']);
  const b = toScheduleBoard(s);
  assert.deepEqual(b.members.map(m => m.name), ['You', 'Claude', 'Grok', 'Lovable', 'v0', 'Dana']);
  const owner = member(b, 'You');
  assert.equal(owner.role, 'OWNER');
  assert.equal(owner.kind, 'HUMAN');
  assert.equal(b.settings.viewerId, owner.id);
  const claude = member(b, 'Claude');
  assert.equal(claude.kind, 'AI_AGENT');
  assert.equal(claude.role, 'AGENT');
  assert.equal(claude.agent.supervisorId, owner.id);
  assert.equal(new Set(b.members.map(m => m.id)).size, b.members.length, 'ids are unique');
  assert.equal(new Set(b.members.map(m => m.colorIndex)).size, b.members.length, 'each has its own colour');
  assert.equal(task(b, 'a1').assigneeId, claude.id, 'the first name assigned');
  assert.equal(task(b, 'a3').assigneeId, member(b, 'Dana').id);
  assert.equal(task(b, 'a2').assigneeId, null);
});

test('reading is stable: a board saved unchanged reads back the same and changes no app', () => {
  const s = board();
  const before = clone(s.apps);
  const { next, changed } = edit(s, () => {});
  assert.deepEqual(changed, []);
  assert.deepEqual(s.apps, before);
  assert.deepEqual(toScheduleBoard(s), next);
  assert.deepEqual(toScheduleBoard(s), toScheduleBoard(clone(s)));
});

test('what only Schedule has is kept: slots, durations, tasks made there, members\' hours', () => {
  const s = board();
  edit(s, (b) => {
    Object.assign(task(b, 'a1'), { start: { date: '2026-12-08', minute: 600 }, durationMinutes: 90, status: 'IN_PROGRESS', requiredSkills: ['android'] });
    b.tasks.push({ id: 't-own', title: 'Weekly review', priority: 'P2', createdAt: '2026-12-07T09:30', start: { date: '2026-12-11', minute: 900 } });
    member(b, 'Claude').skills = ['android', 'kotlin'];
    member(b, 'You').name = 'Sam';
  });
  const b = toScheduleBoard(s);
  assert.deepEqual(task(b, 'a1').start, { date: '2026-12-08', minute: 600 });
  assert.equal(task(b, 'a1').durationMinutes, 90);
  assert.equal(task(b, 'a1').status, 'IN_PROGRESS', 'kept while the app stays in its stage');
  assert.ok(b.tasks.some(t => t.id === 't-own'));
  assert.deepEqual(member(b, 'Claude').skills, ['android', 'kotlin']);
  assert.ok(member(b, 'Sam'));
  assert.ok(!s.settings.team.includes('Sam'), 'people are not added to the AI team');
});

test('shared fields changed in Schedule are written to the app', () => {
  const s = board();
  const { changed } = edit(s, (b) => {
    Object.assign(task(b, 'a1'), { title: 'Sprout Log 2', notes: 'New notes', priority: 'P2', due: '2026-12-24T12:00' });
    task(b, 'a2').assigneeId = member(b, 'Grok').id;
    task(b, 'a3').assigneeId = null;
  });
  assert.deepEqual(changed.sort(), ['a1', 'a2', 'a3']);
  const [a1, a2, a3] = s.apps;
  assert.equal(a1.name, 'Sprout Log 2');
  assert.equal(a1.notes, 'New notes');
  assert.equal(a1.priority, 3);
  assert.equal(a1.targetDate, '2026-12-24');
  assert.equal(a1.updatedAt, T0 + 1000);
  assert.equal(a2.assignedTo, 'Grok');
  assert.equal(a3.assignedTo, '');
  assert.equal(task(toScheduleBoard(s), 'a1').due, '2026-12-24T12:00', 'the time of day stays in Schedule');
});

test('a new assignee goes first in "Assigned to", in place of the one before', () => {
  const s = board();
  edit(s, (b) => { task(b, 'a1').assigneeId = member(b, 'Grok').id; });
  assert.equal(s.apps[0].assignedTo, 'Grok, v0');
  edit(s, (b) => { task(b, 'a1').assigneeId = member(b, 'v0').id; });
  assert.equal(s.apps[0].assignedTo, 'v0');
});

test('a change made on the board wins over the copy Schedule saved', () => {
  const s = board();
  edit(s, (b) => { Object.assign(task(b, 'a1'), { due: '2026-12-18T09:00', start: { date: '2026-12-08', minute: 600 }, status: 'IN_PROGRESS' }); });
  const a1 = s.apps[0];
  a1.name = 'Renamed on the board';
  a1.priority = 4;
  a1.assignedTo = 'Lovable';
  a1.stage = 'launched';
  a1.launchedAt = T0 + 5000;
  const t = task(toScheduleBoard(s), 'a1');
  assert.equal(t.title, 'Renamed on the board');
  assert.equal(t.priority, 'P3');
  assert.equal(t.assigneeId, member(toScheduleBoard(s), 'Lovable').id);
  assert.equal(t.status, 'DONE', 'a stage change on the board sets the status again');
  assert.equal(t.due, '2026-12-18T09:00', 'the date did not change, so the time Schedule set stays');
  assert.deepEqual(t.start, { date: '2026-12-08', minute: 600 }, 'the slot stays');
  a1.targetDate = '2026-12-31';
  assert.equal(task(toScheduleBoard(s), 'a1').due, '2026-12-31T17:00');
});

test('a second name added on the board keeps the assignee Schedule picked', () => {
  const s = board();
  edit(s, (b) => { task(b, 'a1').assigneeId = member(b, 'v0').id; });
  assert.equal(s.apps[0].assignedTo, 'v0');
  s.apps[0].assignedTo = 'Claude, v0';
  assert.equal(task(toScheduleBoard(s), 'a1').assigneeId, member(toScheduleBoard(s), 'v0').id);
});

test('Schedule only writes what it changed, so a board edit made while it was open stays', () => {
  const s = board();
  const base = toScheduleBoard(s);
  s.apps[0].name = 'Board edit';
  s.apps[1].priority = 1;
  const next = clone(base);
  task(next, 'a1').notes = 'Schedule edit';
  applyScheduleBoard(s, next, base);
  assert.equal(s.apps[0].name, 'Board edit');
  assert.equal(s.apps[0].notes, 'Schedule edit');
  assert.equal(s.apps[1].priority, 1);
  assert.equal(task(toScheduleBoard(s), 'a1').title, 'Board edit');
});

test('members: an agent added in Schedule joins the AI team; renames and removals reach every app', () => {
  const s = board();
  edit(s, (b) => {
    b.members.push({ ...clone(member(b, 'Claude')), id: 'm-new', name: 'Cursor', colorIndex: 9 });
    b.members.push({ ...clone(member(b, 'You')), id: 'm-kim', name: 'Kim', role: 'COLLABORATOR' });
  });
  assert.deepEqual(s.settings.team, ['Claude', 'Grok', 'Lovable', 'v0', 'Cursor']);
  const { changed } = edit(s, (b) => { member(b, 'Claude').name = 'Claude Code'; });
  assert.deepEqual(changed, ['a1']);
  assert.deepEqual(s.settings.team, ['Claude Code', 'Grok', 'Lovable', 'v0', 'Cursor']);
  assert.equal(s.apps[0].assignedTo, 'Claude Code, v0');
  edit(s, (b) => { b.members = b.members.filter(m => m.name !== 'v0'); });
  assert.ok(!s.settings.team.includes('v0'));
  assert.equal(s.apps[0].assignedTo, 'Claude Code');
  const b = toScheduleBoard(s);
  assert.ok(!member(b, 'v0'), 'it does not come back');
  assert.ok(member(b, 'Kim'));
  assert.equal(member(b, 'Claude Code').id, member(toScheduleBoard(board()), 'Claude').id, 'same member, new name');
});

test('an app deleted in Schedule stays on the board and off Schedule until it changes stage', () => {
  const s = board();
  edit(s, (b) => { b.tasks = b.tasks.filter(t => t.id !== 'app-a2'); });
  assert.equal(s.apps.length, 5, 'the app is still on the board');
  assert.deepEqual(s.schedule.hidden, { a2: 'build' });
  assert.ok(!task(toScheduleBoard(s), 'a2'));
  edit(s, () => {});
  assert.ok(!task(toScheduleBoard(s), 'a2'), 'still off after another save');
  s.apps[1].stage = 'test';
  assert.ok(task(toScheduleBoard(s), 'a2'), 'back once it moved on');
  edit(s, () => {});
  assert.deepEqual(s.schedule.hidden, {});
});

test('undoing a delete in Schedule brings the app back', () => {
  const s = board();
  const { base } = edit(s, (b) => { b.tasks = b.tasks.filter(t => t.id !== 'app-a2'); });
  applyScheduleBoard(s, clone(base), toScheduleBoard(s));
  assert.deepEqual(s.schedule.hidden, {});
  assert.ok(task(toScheduleBoard(s), 'a2'));
  assert.equal(s.apps[1].name, 'Tab Splitter');
});

test('archived or deleted apps leave Schedule, with links to them', () => {
  const s = board();
  edit(s, (b) => {
    task(b, 'a1').dependsOn = ['app-a2', 'app-a3'];
    b.tasks.push({ id: 't-own', title: 'After a2', dependsOn: ['app-a2'], createdAt: '2026-12-07T09:30' });
  });
  s.apps[1].archived = true;
  s.apps = s.apps.filter(a => a.id !== 'a3');
  const b = toScheduleBoard(s);
  assert.deepEqual(b.tasks.map(t => t.id), ['app-a1', 'app-a4', 't-own']);
  assert.deepEqual(task(b, 'a1').dependsOn, []);
  assert.deepEqual(b.tasks.find(t => t.id === 't-own').dependsOn, []);
});

test('the AI team renamed in Settings renames the member in Schedule', () => {
  const s = board();
  edit(s, (b) => { member(b, 'Grok').skills = ['web']; });
  renameScheduleMember(s, 'Grok', 'Grok 5');
  s.settings.team = s.settings.team.map(n => (n === 'Grok' ? 'Grok 5' : n));
  const b = toScheduleBoard(s);
  assert.deepEqual(member(b, 'Grok 5').skills, ['web']);
  assert.ok(!member(b, 'Grok'));
});

test('importing a Team Scheduler backup keeps the board and the backup\'s calendar', () => {
  const s = board();
  const before = clone(s.apps);
  const backup = toScheduleBoard(s);
  task(backup, 'a1').start = { date: '2026-12-09', minute: 540 };
  task(backup, 'a1').title = 'Old name in the backup';
  backup.members = backup.members.filter(m => m.name !== 'Lovable');
  backup.tasks.push({ id: 't-1', title: 'From the backup', createdAt: '2026-12-01T10:00' });
  importSchedule(s, backup);
  assert.deepEqual(s.apps, before, 'the board is not changed');
  const b = toScheduleBoard(s);
  assert.deepEqual(task(b, 'a1').start, { date: '2026-12-09', minute: 540 });
  assert.equal(task(b, 'a1').title, 'Sprout Log', "the board's name");
  assert.ok(b.tasks.some(t => t.id === 't-1'));
  assert.ok(member(b, 'Lovable'), 'still on the AI team, so still a member');
});

test('starting over keeps the apps, the team, the look and the owner\'s name', () => {
  const s = board();
  edit(s, (b) => {
    member(b, 'You').name = 'Sam';
    task(b, 'a1').start = { date: '2026-12-08', minute: 600 };
    b.tasks.push({ id: 't-own', title: 'Mine', createdAt: '2026-12-07T09:30' });
    b.settings.theme = { paletteId: 'ocean', darkMode: 'DARK' };
  });
  resetSchedule(s);
  const b = toScheduleBoard(s);
  assert.equal(b.members[0].name, 'Sam');
  assert.equal(task(b, 'a1').start, null);
  assert.ok(!b.tasks.some(t => t.id === 't-own'));
  assert.deepEqual(b.settings.theme, { paletteId: 'ocean', darkMode: 'DARK' });
  assert.equal(b.tasks.length, 4);
  resetSchedule(s, { ownerName: 'Alex' });
  assert.equal(toScheduleBoard(s).members[0].name, 'Alex');
  const fresh = board();
  resetSchedule(fresh);
  assert.equal(fresh.schedule, undefined, 'nothing to keep on a board that never opened Schedule');
});

test('a new board follows the board\'s light or dark setting', () => {
  const s = board();
  s.settings.theme = 'dark';
  assert.equal(toScheduleBoard(s).settings.theme.darkMode, 'DARK');
});

test('a damaged schedule field is ignored, not fatal', () => {
  for (const bad of [null, 5, 'x', [], { board: 'x', sync: [], hidden: 3 }, { board: { members: 'no', tasks: [null, 7, { title: 'no id' }] } }]) {
    const s = board();
    s.schedule = bad;
    const b = toScheduleBoard(s);
    assert.equal(b.tasks.length, 4);
    assert.equal(b.members[0].role, 'OWNER');
  }
  assert.equal(cleanSchedule(undefined), undefined);
  assert.deepEqual(cleanSchedule({ hidden: { a: 'idea', b: 3 } }), { sync: {}, hidden: { a: 'idea' } });
});

test('starting empty takes the apps off Schedule until they move on the board', () => {
  const s = board();
  const before = clone(s.apps);
  resetSchedule(s, { ownerName: 'Sam', empty: true });
  assert.deepEqual(s.apps, before, 'the board is not changed');
  let b = toScheduleBoard(s);
  assert.deepEqual(b.tasks, []);
  assert.equal(b.members[0].name, 'Sam');
  assert.ok(member(b, 'Claude'), 'the AI team is still the studio');
  s.apps[0].stage = 'build';
  b = toScheduleBoard(s);
  assert.deepEqual(b.tasks.map(t => t.id), ['app-a1']);
});
