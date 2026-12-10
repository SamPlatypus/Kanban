// Local-first persistence: IndexedDB (falls back to localStorage), debounced
// writes, undo stack, daily rolling snapshots, cross-tab sync.
import { emptyState, defaultSettings, emptyVerification, SCHEMA_VERSION, ymd, uid } from './model.js';
import { cleanDomains, cleanDeps, cleanAppFields } from './netdata.js';

const DB_NAME = 'slipway';
const LS_KEY = 'slipway.state.v1';
const SNAP_KEEP = 10;

let db = null;
let useLocalStorage = false;
let state = null;
const listeners = new Set();
const undoStack = [];
let saveTimer = null;
let pendingSave = false;
let errorHandler = (e) => console.error(e);
const tabId = uid();
const channel = 'BroadcastChannel' in self ? new BroadcastChannel('slipway') : null;

export function getState() { return state; }
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function onSaveError(fn) { errorHandler = fn; }
export function storageBackend() { return useLocalStorage ? 'localStorage' : 'IndexedDB'; }
function emit(reason) { for (const fn of listeners) { try { fn(reason); } catch (e) { console.error(e); } } }

// ---------------- IndexedDB helpers ----------------
function openDB() {
  return new Promise((resolve, reject) => {
    if (!('indexedDB' in self)) return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
      if (!d.objectStoreNames.contains('snapshots')) d.createObjectStore('snapshots');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('IndexedDB blocked'));
  });
}
function tx(store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error || new Error('Transaction aborted'));
  });
}
const idbGet = (store, key) => tx(store, 'readonly', s => s.get(key));
const idbPut = (store, key, val) => tx(store, 'readwrite', s => s.put(val, key));
const idbDel = (store, key) => tx(store, 'readwrite', s => s.delete(key));
const idbKeys = (store) => tx(store, 'readonly', s => s.getAllKeys());

// ---------------- load / migrate ----------------
export async function load() {
  let raw = null;
  try {
    db = await openDB();
    raw = await idbGet('kv', 'state');
    if (!raw) {
      // migrate a localStorage copy if one exists (e.g. earlier fallback)
      const ls = localStorage.getItem(LS_KEY);
      if (ls) raw = JSON.parse(ls);
    }
  } catch (e) {
    console.warn('IndexedDB failed, using localStorage', e);
    useLocalStorage = true;
    try { raw = JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch { raw = null; }
  }
  state = raw ? migrate(raw) : null;
  return state;
}

/** Bring any stored/imported state up to the current schema, filling gaps. */
export function migrate(raw) {
  const base = emptyState();
  const s = { ...base, ...raw };
  s.schema = SCHEMA_VERSION;
  const ds = defaultSettings();
  s.settings = { ...ds, ...(raw.settings || {}) };
  s.settings.cardFields = { ...ds.cardFields, ...(raw.settings?.cardFields || {}) };
  s.settings.goal = { ...ds.goal, ...(raw.settings?.goal || {}) };
  s.settings.closedTest = { ...ds.closedTest, ...(raw.settings?.closedTest || {}) };
  if (!Array.isArray(s.settings.team)) s.settings.team = ds.team;
  if (!Number.isFinite(s.settings.dueSoonDays)) s.settings.dueSoonDays = ds.dueSoonDays;
  s.stages = Array.isArray(raw.stages) && raw.stages.length ? raw.stages.map(st => ({ wip: 0, hidden: false, done: false, criteria: [], color: '#8b7bff', ...st })) : base.stages;
  s.meta = { ...base.meta, ...(raw.meta || {}) };
  s.domains = cleanDomains(raw.domains);
  s.deps = cleanDeps(raw.deps);
  const stageIds = new Set(s.stages.map(x => x.id));
  s.apps = (Array.isArray(raw.apps) ? raw.apps : []).filter(a => a && a.id).map(a => normalizeApp(a, stageIds, s.stages[0].id));
  return s;
}
function normalizeApp(a, stageIds, firstStage) {
  const now = Date.now();
  const out = {
    emoji: '📱', color: '#8b7bff', tagline: '', priority: 3, platforms: [], category: '', monetization: '', effort: '',
    tags: [], ice: { i: 5, c: 5, e: 5 }, targetDate: '', launchedAt: null, version: '', packageId: '', links: [], notes: '',
    checklists: {}, test: { startedAt: '', testers: 0 }, metrics: { installs: '', rating: '', revenue: '' },
    time: { entries: [], running: null }, paused: false, blocked: '', focus: false, archived: false, archivedReason: '',
    archivedAt: null, github: '', assignedTo: '', filePath: '', history: [], createdAt: now, updatedAt: now, ...a,
  };
  for (const k of ['github', 'assignedTo', 'filePath']) if (typeof out[k] !== 'string') out[k] = out[k] == null ? '' : String(out[k]);
  out.verification = { ...emptyVerification(), ...(a.verification && typeof a.verification === 'object' ? a.verification : {}) };
  if (!['', 'pass', 'fail'].includes(out.verification.status)) out.verification.status = '';
  out.name = String(out.name || 'Untitled app');
  if (!stageIds.has(out.stage)) out.stage = firstStage;
  out.stageAt = out.stageAt || out.createdAt;
  out.rank = Number.isFinite(out.rank) ? out.rank : out.createdAt;
  out.ice = { i: 5, c: 5, e: 5, ...(a.ice || {}) };
  out.test = { startedAt: '', testers: 0, ...(a.test || {}) };
  out.metrics = { installs: '', rating: '', revenue: '', ...(a.metrics || {}) };
  out.time = { entries: [], running: null, ...(a.time || {}) };
  for (const k of ['tags', 'platforms', 'links', 'history']) if (!Array.isArray(out[k])) out[k] = [];
  if (typeof out.checklists !== 'object' || !out.checklists) out.checklists = {};
  return cleanAppFields(out);
}

// ---------------- mutations ----------------
/** Mutate state. opts.undo = label → snapshot for undo. */
export function update(mutator, opts = {}) {
  if (opts.undo) pushUndo(opts.undo);
  const result = mutator(state);
  scheduleSave();
  emit(opts.reason || 'update');
  return result;
}
export function setState(next, reason = 'replace') {
  state = migrate(next);
  undoStack.length = 0;
  scheduleSave(true);
  emit(reason);
}
function pushUndo(label) {
  undoStack.push({ label, json: JSON.stringify(state) });
  if (undoStack.length > 20) undoStack.shift();
}
export function canUndo() { return undoStack.length > 0; }
export function undo() {
  const last = undoStack.pop();
  if (!last) return null;
  state = JSON.parse(last.json);
  scheduleSave();
  emit('undo');
  return last.label;
}

// ---------------- saving ----------------
function scheduleSave(immediate = false) {
  pendingSave = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, immediate ? 0 : 250);
}
export async function flush() {
  clearTimeout(saveTimer);
  if (!pendingSave || !state) return;
  pendingSave = false;
  try {
    if (useLocalStorage) {
      localStorage.setItem(LS_KEY, JSON.stringify(state));
    } else {
      await idbPut('kv', 'state', JSON.parse(JSON.stringify(state)));
      await dailySnapshot();
    }
    channel?.postMessage({ type: 'saved', from: tabId });
    requestPersistence();
  } catch (e) {
    pendingSave = true;
    errorHandler(e);
  }
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
window.addEventListener('pagehide', () => flush());

let persistAsked = false;
async function requestPersistence() {
  if (persistAsked) return;
  persistAsked = true;
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* ignore */ }
}
export async function storageInfo() {
  const info = { backend: storageBackend(), persisted: null, usage: null, quota: null };
  try {
    if (navigator.storage?.persisted) info.persisted = await navigator.storage.persisted();
    if (navigator.storage?.estimate) { const e = await navigator.storage.estimate(); info.usage = e.usage; info.quota = e.quota; }
  } catch { /* ignore */ }
  return info;
}
export async function askPersistence() {
  try { return await navigator.storage?.persist?.(); } catch { return false; }
}

// ---------------- snapshots ----------------
async function dailySnapshot() {
  const key = 'day-' + ymd();
  if (state.meta.lastSnapshot === key) return;
  state.meta.lastSnapshot = key;
  await snapshot(key);
}
export async function snapshot(key = 'manual-' + Date.now()) {
  if (useLocalStorage || !db) return false;
  await idbPut('snapshots', key, { at: Date.now(), apps: state.apps.length, json: JSON.stringify(state) });
  const keys = (await idbKeys('snapshots')).map(String).sort();
  // keep the newest SNAP_KEEP of each kind
  for (const prefix of ['day-', 'manual-', 'pre-']) {
    const ks = keys.filter(k => k.startsWith(prefix));
    for (const k of ks.slice(0, Math.max(0, ks.length - SNAP_KEEP))) await idbDel('snapshots', k);
  }
  return true;
}
export async function listSnapshots() {
  if (useLocalStorage || !db) return [];
  const keys = await idbKeys('snapshots');
  const out = [];
  for (const k of keys) {
    const v = await idbGet('snapshots', k);
    if (v) out.push({ key: String(k), at: v.at, apps: v.apps });
  }
  return out.sort((a, b) => b.at - a.at);
}
export async function restoreSnapshot(key) {
  const v = await idbGet('snapshots', key);
  if (!v) throw new Error('Snapshot not found');
  await snapshot('pre-restore-' + Date.now());
  setState(JSON.parse(v.json), 'restore');
}

// ---------------- other tabs ----------------
channel?.addEventListener('message', async (e) => {
  if (e.data?.type !== 'saved' || e.data.from === tabId || pendingSave) return;
  try {
    const raw = useLocalStorage ? JSON.parse(localStorage.getItem(LS_KEY) || 'null') : await idbGet('kv', 'state');
    if (raw) { state = migrate(raw); emit('external'); }
  } catch { /* ignore */ }
});
