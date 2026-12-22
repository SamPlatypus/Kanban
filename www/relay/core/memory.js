// The shared AI memory: short entries that apply to the studio, a space or one app.
//
// An entry is replaced by a newer one that names it (`replaces`), so the old
// one does not change and two phones cannot disagree about it. It stays in the
// history and out of every brief, also when the newer entry is deleted later.
import { conflict, create, current, dataOf, edit, heads, isProposed, MEMORY_KINDS } from './records.js';

/** The id of the entry this one took the place of. A deletion still knows it. */
const replacedBy = (r) => (dataOf(r) || heads(r)[0]?.data)?.replaces;
/** The ids in a circle of entries that each replaced the next, or []. It happens when two phones settle a choice the opposite way. */
function circle(book, r) {
  const ids = [];
  for (let x = r; x && !ids.includes(x.id);) {
    ids.push(x.id);
    const to = replacedBy(x);
    if (to === r.id) return ids;
    x = to && book.get(to);
  }
  return [];
}
/** The ids of the entries that a newer one has replaced. In a circle nobody replaced the others, only what came before it. */
export function replacedIds(book) {
  const out = new Set();
  for (const r of book.all('memory')) {
    if (isProposed(r)) continue;
    const ring = circle(book, r);
    for (const v of ring.length ? r.versions : heads(r)) if (v.data?.replaces && !ring.includes(v.data.replaces)) out.add(v.data.replaces);
  }
  return out;
}

const byKind = (a, b) => MEMORY_KINDS.indexOf(dataOf(a).kind) - MEMORY_KINDS.indexOf(dataOf(b).kind) || b.created.at - a.created.at;
/** The entries in force, decisions first and the newest of each kind first. */
export function activeMemory(book) {
  const old = replacedIds(book);
  return book.live('memory').filter(r => !old.has(r.id)).sort(byKind);
}

/** What applies to work on an app in a space: the studio's entries, the space's and the app's. Private ones are left out. */
export function memoryFor(book, { app = null, space = '' }) {
  return activeMemory(book).filter((r) => {
    const d = dataOf(r);
    if (book.isPrivate(r)) return false;
    return d.scope === 'studio' || (d.scope === 'space' && d.space === space) || (d.scope === 'app' && !!app && d.app?.id === app.id);
  });
}

/** Entries in force that replaced the same one, on two phones: the owner has to pick. Returns lists of records. */
export function rivals(book) {
  const by = new Map();
  for (const r of activeMemory(book)) {
    const old = circle(book, r).sort()[0] || dataOf(r).replaces;
    if (old) by.set(old, [...(by.get(old) || []), r]);
  }
  return [...by.values()].filter(list => list.length > 1);
}
/** What all of them took the place of, before anyone chose. */
function rootOf(list) {
  const ids = list.map(r => r.id);
  return list.flatMap(r => r.versions).map(v => v.data?.replaces).find(id => id && !ids.includes(id)) ?? null;
}
/** Settle rivals: one stays in force, and the others go into its history. Returns what changed. */
export function settle(list, keep, meta) {
  const order = [keep, ...list.filter(r => r.id !== keep.id)], root = rootOf(list);
  return order.map((r, i) => edit(r, { replaces: order[i + 1]?.id ?? root }, meta));
}
/** Settle rivals: all stay in force, next to each other. */
export const keepAll = (list, meta) => list.map((r, i) => edit(r, { replaces: i ? null : rootOf(list) }, meta));

/** The entries this one took the place of, the latest first. Deleted ones are left out. */
export function olderEntries(book, record) {
  const out = [], seen = new Set([record.id]);
  for (let id = dataOf(record)?.replaces; id && !seen.has(id);) {
    seen.add(id);
    const r = book.get(id);
    if (r && dataOf(r)) out.push(r);
    id = r && replacedBy(r);
  }
  return out;
}
/** The entries that took the place of this one; more than one when two phones each replaced it. */
export const newerEntries = (book, id) => book.live('memory').filter(r => r.id !== id && dataOf(r).replaces === id);
/** Everything that applies to one space, replaced entries included. Either side of a conflict counts. */
export const memoryIn = (book, space) => book.live('memory').filter(r => (conflict(r) || [current(r)]).some(h => !h.deleted && h.data.scope === 'space' && h.data.space === space));

/** The newer entry that takes the place of `record`. It applies to the same things unless `patch` says otherwise. */
export function replaceEntry(record, patch, meta) {
  const { kind, scope, space, app } = dataOf(record);
  return create('memory', { kind, scope, space, app, ...patch, replaces: record.id }, meta);
}

/**
 * The scope to offer when saving something from a note: its app, or the studio.
 * From a private space it is that space, so that nothing gets out by default.
 */
export function scopeFrom(book, note) {
  const d = dataOf(note);
  if (book.isPrivate(note)) return { scope: 'space', space: heads(note).find(h => book.isPrivateSpace(h.data.space))?.data.space ?? d.space, app: null };
  return d.app ? { scope: 'app', space: '', app: d.app } : { scope: 'studio', space: '', app: null };
}
