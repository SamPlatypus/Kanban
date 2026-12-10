// Domain model: defaults, factories and derived values.

export const DAY = 86400000;
export const SCHEMA_VERSION = 1;

export const PRIORITIES = [
  { value: 1, label: 'P1', name: 'Urgent' },
  { value: 2, label: 'P2', name: 'High' },
  { value: 3, label: 'P3', name: 'Normal' },
  { value: 4, label: 'P4', name: 'Low' },
];

export const SWATCHES = ['#8b7bff', '#4ea1ff', '#2ad4d4', '#34c88a', '#a3d955', '#f2d04b', '#ffb547', '#ff8a4c', '#ff5f6d', '#ff7ac6', '#c084fc', '#94a3b8'];

export const EMOJIS = ['📱', '🚀', '💡', '🧩', '🎮', '🎯', '📝', '📊', '🔧', '⚡', '🌙', '☀️', '🎨', '🎵', '📸', '🧘', '💪', '🍎', '💰', '📚', '🧠', '🗺️', '⏱️', '✅', '🔒', '🌱', '🐾', '🎲', '🛒', '✈️', '🏠', '💬', '📅', '🔔', '🧪', '🛠️', '🌦️', '♟️', '🎧', '🏃', '🍳', '💧', '🛌', '🧾', '📦', '🔋', '🧭', '🎁', '🪴', '🐶', '🐱', '🦊', '👾', '🤖', '🔥', '❄️', '🌊', '⭐', '❤️', '🎬'];

const T = (...items) => items;

export function defaultStages() {
  return [
    {
      id: 'idea', name: 'Idea', color: '#f2b84b', wip: 0, hidden: false, done: false,
      criteria: T('Problem & target user in one sentence', 'Checked 3+ competitors and their reviews', 'MVP scope: 5 features or fewer', 'Monetization model picked', 'Name free on the store + domain/handle', 'ICE scored'),
    },
    {
      id: 'build', name: 'Build', color: '#4ea1ff', wip: 3, hidden: false, done: false,
      criteria: T('Repo + package ID set up', 'Core loop works end-to-end', 'Data persists across restarts', 'Adaptive icon & splash screen', 'Empty, error & offline states handled', 'Crash reporting + basic analytics wired', 'Signed release build (upload key backed up)'),
    },
    {
      id: 'test', name: 'Test', color: '#a585ff', wip: 3, hidden: false, done: false,
      criteria: T('Uploaded to internal testing track', 'Closed test running (testers × days met)', 'Tested on a low-end / older Android device', 'Tablet, foldable & landscape pass', 'Accessibility pass (TalkBack, font scale, contrast)', 'Crash-free sessions ≥ 99%, no ANRs', 'Tester feedback triaged & fixed'),
    },
    {
      id: 'ready', name: 'Market-Ready', color: '#34c88a', wip: 0, hidden: false, done: false,
      criteria: T('Store listing: title, short & full description', 'Phone + tablet screenshots', 'Feature graphic 1024×500', 'Privacy policy URL live', 'Data safety form completed', 'Content rating questionnaire done', 'Target API level meets current store requirement', 'Pricing, countries & in-app products set', 'Launch post / announcement drafted'),
    },
    {
      id: 'launched', name: 'Launched', color: '#ff7ac6', wip: 0, hidden: false, done: true,
      criteria: T('Production rollout at 100%', 'Watched vitals for 7 days', 'Replied to first reviews', 'Post-launch retro written'),
    },
  ];
}

export function defaultSettings() {
  return {
    studioName: 'My App Studio',
    goal: { count: 30, by: `${new Date().getFullYear() + 1}-12-31` },
    packagePrefix: 'com.mystudio.',
    theme: 'system',
    accent: '#8b7bff',
    density: 'comfortable',
    cardFields: { tagline: true, priority: true, platforms: true, due: true, progress: true, next: true, age: true, score: true, tags: false, version: false, assignee: true, verification: true, github: true, files: false },
    sortWithinColumn: 'manual',
    gateOnCriteria: true,
    warnOnWip: true,
    autoTemplates: true,
    staleDays: 14,
    focusLimit: 3,
    closedTest: { testers: 12, days: 14 },
    backupReminderDays: 7,
    haptics: true,
    showPaused: true,
    platforms: ['Android', 'iOS', 'Web', 'Wear OS', 'Desktop'],
    categories: ['Utility', 'Productivity', 'Health & Fitness', 'Finance', 'Education', 'Lifestyle', 'Game', 'Tools', 'Social'],
    monetization: ['Free', 'Ads', 'In-app purchases', 'Subscription', 'Paid', 'Freemium'],
    efforts: ['XS', 'S', 'M', 'L', 'XL'],
    team: ['Claude', 'Grok', 'Lovable', 'v0'],
    dueSoonDays: 7,
  };
}

export function emptyState() {
  return {
    schema: SCHEMA_VERSION,
    settings: defaultSettings(),
    stages: defaultStages(),
    // Optional, shared with the Network view (see netdata.js): subject areas and shared assets.
    // Apps may carry domain, deps, next and progress to match.
    domains: [],
    deps: [],
    apps: [],
    meta: { createdAt: Date.now(), lastBackupAt: 0, onboarded: false },
  };
}

// ---------------- ids & dates ----------------
export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}
const pad = (n) => String(n).padStart(2, '0');
export function ymd(d = new Date()) { d = new Date(d); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
export function parseYmd(s) { if (!s) return null; const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); }
export function startOfDay(t = Date.now()) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
/** Whole calendar days from a to b (b - a). Accepts timestamps or YYYY-MM-DD. */
export function dayDiff(a, b) {
  const ta = typeof a === 'string' ? parseYmd(a).getTime() : startOfDay(a);
  const tb = typeof b === 'string' ? parseYmd(b).getTime() : startOfDay(b);
  return Math.round((tb - ta) / DAY);
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function fmtDate(v, { year = 'auto' } = {}) {
  if (!v) return '';
  const d = typeof v === 'string' ? parseYmd(v) : new Date(v);
  const showYear = year === true || (year === 'auto' && d.getFullYear() !== new Date().getFullYear());
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${showYear ? ', ' + d.getFullYear() : ''}`;
}
export function fmtMonth(d) { return `${MONTHS[d.getMonth()]} ${String(d.getFullYear()).slice(2)}`; }
export function fmtDateTime(t) {
  const d = new Date(t);
  return `${fmtDate(t)} · ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function relDays(n) {
  if (n === 0) return 'today';
  if (n === 1) return 'tomorrow';
  if (n === -1) return 'yesterday';
  if (n > 0) return n < 60 ? `in ${n}d` : `in ${Math.round(n / 30)}mo`;
  return -n < 60 ? `${-n}d ago` : `${Math.round(-n / 30)}mo ago`;
}
export function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const hrs = Math.round(m / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return relDays(-Math.round(hrs / 24));
}
export function fmtMinutes(min) {
  min = Math.round(min);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60), m = min % 60;
  return m ? `${hr}h ${m}m` : `${hr}h`;
}
export function fmtClock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

// ---------------- factories ----------------
export function newApp(state, fields = {}) {
  const s = state.settings;
  const now = Date.now();
  const stage = fields.stage || state.stages[0].id;
  const app = {
    id: uid(),
    name: 'Untitled app',
    emoji: '📱',
    color: SWATCHES[Math.floor(Math.random() * SWATCHES.length)],
    tagline: '',
    stage,
    rank: now,
    priority: 3,
    platforms: s.platforms.length ? [s.platforms[0]] : [],
    category: '',
    monetization: '',
    effort: '',
    tags: [],
    ice: { i: 5, c: 5, e: 5 },
    targetDate: '',
    launchedAt: null,
    version: '0.1.0',
    packageId: '',
    links: [],
    notes: '',
    checklists: {},
    test: { startedAt: '', testers: 0 },
    metrics: { installs: '', rating: '', revenue: '' },
    time: { entries: [], running: null },
    paused: false,
    blocked: '',
    focus: false,
    archived: false,
    archivedReason: '',
    archivedAt: null,
    github: '',
    assignedTo: '',
    filePath: '',
    verification: emptyVerification(),
    history: [{ t: now, type: 'created', stage }],
    createdAt: now,
    updatedAt: now,
    stageAt: now,
    ...fields,
  };
  const st = state.stages.find(x => x.id === stage);
  if (st?.done && !app.launchedAt) app.launchedAt = now;
  if (st && s.autoTemplates) ensureChecklist(app, st);
  return app;
}

export function suggestPackageId(prefix, name) {
  let slug = String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
  if (!slug) slug = 'app';
  if (/^[0-9]/.test(slug)) slug = 'app' + slug;
  let p = String(prefix || '').trim();
  if (p && !p.endsWith('.')) p += '.';
  return p + slug;
}
export function validPackageId(id) {
  return /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+$/.test(id);
}

export function ensureChecklist(app, stage) {
  if (!app.checklists[stage.id]) {
    app.checklists[stage.id] = (stage.criteria || []).map(text => ({ id: uid(), text, done: false }));
    return true;
  }
  return false;
}

// ---------------- derived values ----------------
export function stageById(state, id) { return state.stages.find(s => s.id === id) || state.stages[0]; }
export function stageIndex(state, id) { const i = state.stages.findIndex(s => s.id === id); return i < 0 ? 0 : i; }
export function isLaunched(state, app) { return !!stageById(state, app.stage)?.done; }

export function progress(app, stageId = app.stage) {
  const list = app.checklists[stageId] || [];
  const done = list.filter(x => x.done).length;
  return { done, total: list.length, pct: list.length ? done / list.length : 0 };
}
/** 0..1 through the whole pipeline: stage position plus partial credit for the current stage's checklist. */
export function pipelinePct(state, app) {
  const st = stageById(state, app.stage);
  if (st.done) return 1;
  const work = state.stages.filter(s => !s.done);
  const idx = work.findIndex(s => s.id === app.stage);
  if (idx < 0) return 0;
  return Math.min(1, (idx + progress(app).pct) / work.length);
}
export function nextTask(app) { return (app.checklists[app.stage] || []).find(x => !x.done) || null; }
export function iceScore(app) {
  const { i = 5, c = 5, e = 5 } = app.ice || {};
  return Math.round(((i + c + e) / 3) * 10) / 10;
}
export function daysInStage(app) { return Math.max(0, dayDiff(app.stageAt || app.createdAt, Date.now())); }
export function isStale(state, app) {
  if (app.archived || isLaunched(state, app) || app.paused) return false;
  const days = state.settings.staleDays || 0;
  return days > 0 && Date.now() - app.updatedAt > days * DAY;
}
export function dueInfo(state, app) {
  if (!app.targetDate || isLaunched(state, app)) return null;
  const days = dayDiff(Date.now(), app.targetDate);
  const window = Number.isFinite(state.settings?.dueSoonDays) ? state.settings.dueSoonDays : 7;
  const overdue = days < 0, soon = days >= 0 && days <= window;
  const status = overdue ? 'overdue' : soon ? 'soon' : 'ontrack';
  return {
    days, overdue, soon, status,
    statusLabel: DUE_STATUS[status].label, cls: DUE_STATUS[status].cls,
    label: days < 0 ? `${-days}d overdue` : days === 0 ? 'due today' : `due ${relDays(days)}`,
  };
}
/** Due-date badge states: label + .tag colour class. */
export const DUE_STATUS = {
  overdue: { label: 'Overdue', cls: 'bad' },
  soon: { label: 'Due soon', cls: 'warn' },
  ontrack: { label: 'On track', cls: 'good' },
};

// ---------------- team & review ----------------
/** Names in the free-text "Assigned to" field ("Claude, v0" → ['Claude', 'v0']). */
export function assignees(app) {
  return String(app.assignedTo || '').split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
}
export function joinAssignees(names) { return [...new Set(names.map(s => s.trim()).filter(Boolean))].join(', '); }
export function emptyVerification() { return { status: '', notes: '', at: null, stage: '' }; }
/** Project-manager review: '' = not reviewed, 'pass', 'fail'. */
export const VERIFY = {
  pass: { label: 'Pass', badge: 'PM pass', cls: 'good', icon: 'check' },
  fail: { label: 'Fail', badge: 'PM fail', cls: 'bad', icon: 'close' },
};
/** Lines of the free-text file path field. */
export function filePaths(app) { return String(app.filePath || '').split('\n').map(s => s.trim()).filter(Boolean); }
export function testInfo(state, app) {
  if (!app.test?.startedAt) return null;
  const req = state.settings.closedTest || { testers: 12, days: 14 };
  const elapsed = Math.max(0, dayDiff(app.test.startedAt, Date.now()));
  const testers = Number(app.test.testers) || 0;
  const daysOk = elapsed >= req.days;
  const testersOk = testers >= req.testers;
  return { elapsed, days: req.days, left: Math.max(0, req.days - elapsed), testers, reqTesters: req.testers, daysOk, testersOk, ready: daysOk && testersOk, pct: Math.min(1, elapsed / Math.max(1, req.days)) };
}
export function totalMinutes(app) {
  const logged = (app.time?.entries || []).reduce((a, e) => a + (Number(e.minutes) || 0), 0);
  const running = app.time?.running ? (Date.now() - app.time.running) / 60000 : 0;
  return logged + running;
}

/** Time spent in each stage, from history. Returns {stageId: ms}. */
export function stageDurations(app, now = Date.now()) {
  const out = {};
  const events = (app.history || []).filter(e => e.type === 'created' || e.type === 'stage').sort((a, b) => a.t - b.t);
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const stage = e.type === 'created' ? e.stage : e.to;
    const end = i + 1 < events.length ? events[i + 1].t : now;
    out[stage] = (out[stage] || 0) + Math.max(0, end - e.t);
  }
  return out;
}

export function touch(app) { app.updatedAt = Date.now(); }
export function logEvent(app, ev) {
  app.history.push({ t: Date.now(), ...ev });
  if (app.history.length > 400) app.history.splice(0, app.history.length - 400);
}

/** Move an app to another stage (mutates). Returns true if moved. */
export function applyStageChange(state, app, toId) {
  if (app.stage === toId) return false;
  const from = app.stage;
  const to = stageById(state, toId);
  app.stage = toId;
  app.stageAt = Date.now();
  logEvent(app, { type: 'stage', from, to: toId });
  delete app.progress; // a manual value from the Network view is for the stage it was set in
  if (state.settings.autoTemplates) ensureChecklist(app, to);
  if (to.done) { if (!app.launchedAt) app.launchedAt = Date.now(); app.focus = false; stopTimer(app); }
  else if (stageById(state, from)?.done) app.launchedAt = null;
  if (to.id === 'test' && !app.test.startedAt && state.stages.some(s => s.id === 'test')) { /* user starts the closed test explicitly */ }
  touch(app);
  return true;
}

export function startTimer(app) { if (!app.time.running) { app.time.running = Date.now(); touch(app); } }
export function stopTimer(app, note = '') {
  if (!app.time?.running) return 0;
  const minutes = Math.round((Date.now() - app.time.running) / 60000);
  const start = app.time.running;
  app.time.running = null;
  if (minutes >= 1) app.time.entries.unshift({ id: uid(), start, minutes, note });
  touch(app);
  return minutes;
}

/** Unchecked exit criteria for the app's current stage. */
export function openCriteria(app) { return (app.checklists[app.stage] || []).filter(x => !x.done); }

export function wipCount(state, stageId) {
  return state.apps.filter(a => !a.archived && !a.paused && a.stage === stageId).length;
}

// ---------------- sorting ----------------
export const SORTS = {
  manual: { label: 'Manual', fn: (a, b) => a.rank - b.rank },
  priority: { label: 'Priority', fn: (a, b) => a.priority - b.priority || a.rank - b.rank },
  score: { label: 'ICE score', fn: (a, b) => iceScore(b) - iceScore(a) || a.priority - b.priority },
  due: { label: 'Due date', fn: (a, b) => (a.targetDate || '9999').localeCompare(b.targetDate || '9999') || a.priority - b.priority },
  updated: { label: 'Recently updated', fn: (a, b) => b.updatedAt - a.updatedAt },
  age: { label: 'Time in stage', fn: (a, b) => (a.stageAt || 0) - (b.stageAt || 0) },
  name: { label: 'Name', fn: (a, b) => a.name.localeCompare(b.name) },
};
