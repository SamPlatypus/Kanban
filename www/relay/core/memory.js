// The shared AI memory: short entries that apply to the studio, a space or one app.
//
// An entry is replaced by a newer one that names it (`replaces`), so the old
// one does not change and two phones cannot disagree about it. It stays in the
// history and out of every brief, also when the newer entry is deleted later.
import { create, dataOf, heads, isProposed, MEMORY_KINDS } from './records.js';

/** The ids of the entries that a newer one has replaced. */
export function replacedIds(book) {
  const out = new Set();
  for (const r of book.all('memory')) if (!isProposed(r)) for (const h of heads(r)) if (h.data?.replaces && h.data.replaces !== r.id) out.add(h.data.replaces);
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
    const old = dataOf(r).replaces;
    if (old) by.set(old, [...(by.get(old) || []), r]);
  }
  return [...by.values()].filter(list => list.length > 1);
}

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
