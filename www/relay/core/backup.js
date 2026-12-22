// Relay's part of the owner's full backup: the `relay` key in Slipway's backup
// file, and the same shape for the snapshots Relay keeps on the phone.
//
//   { version: 1, at, me, people, records, unread: [note id…], drafts: { key: {…} } }
//
// Unlike a packet (packet.js) it never leaves the owner's hands, so it holds
// everything: private spaces, earlier versions, sent briefs, suggestions,
// roles, read marks and drafts. The file may still have been damaged or
// changed on the way, so reading one checks every field.
import { conflict, cleanRecord, isDeleted, isProposed, LIMITS } from './records.js';
import { mergeRecord } from './merge.js';
import { joinPeople } from './packet.js';
import { person } from './people.js';
import { isId, isObj, RelayError } from './util.js';

export const BACKUP_VERSION = 1;

/** @param {{ unread?: Iterable<string>, drafts?: Map<string, object>, at?: number }} [local] what only this phone knows */
export function makeBackup(book, { unread = [], drafts = new Map(), at = Date.now() } = {}) {
  return { version: BACKUP_VERSION, at, me: book.me, people: book.people, records: [...book.records.values()], unread: [...unread], drafts: Object.fromEntries(drafts) };
}

/** How much there is to see in a list of records: notes (handoffs included) and memory entries. */
export function contents(records) {
  const out = { notes: 0, memory: 0 };
  for (const r of records) {
    if (isDeleted(r) || isProposed(r)) continue;
    if (r.type === 'note' || r.type === 'handoff') out.notes++;
    else if (r.type === 'memory') out.memory++;
  }
  return out;
}

const DAMAGED = 'it is damaged';
/**
 * Check the `relay` key of a backup. There is no cap on its size: this is the
 * owner's own data, and it must always be possible to bring it back.
 * @returns {{ ok: true, backup: object } | { ok: false, error: string }} `error` completes "Relay's part can't be used: …"
 */
export function readBackup(raw) {
  const no = (error) => ({ ok: false, error });
  if (!isObj(raw) || !Number.isInteger(raw.version) || raw.version < 1) return no(DAMAGED);
  if (raw.version > BACKUP_VERSION) return no('it comes from a newer Slipway, so update this one first');
  if (!Array.isArray(raw.people) || !Array.isArray(raw.records)) return no(DAMAGED);
  try {
    if (!raw.people.every(p => isObj(p) && isId(p.id))) return no(DAMAGED);
    const people = raw.people.map(person);
    const who = new Set(people.map(p => p.id));
    if (who.size !== people.length || !who.has(raw.me)) return no(DAMAGED);
    const records = raw.records.map(r => cleanRecord(r, { local: true }));
    const ids = new Set(records.map(r => r.id));
    if (ids.size !== records.length) return no(DAMAGED);
    const drafts = new Map();
    for (const [key, d] of Object.entries(isObj(raw.drafts) ? raw.drafts : {})) if (key.length <= 200 && isObj(d)) drafts.set(key, cleanDraft(d));
    return {
      ok: true,
      backup: { at: Number.isFinite(raw.at) ? raw.at : 0, me: raw.me, people, records, unread: (Array.isArray(raw.unread) ? raw.unread : []).filter(id => ids.has(id)), drafts },
    };
  } catch (e) {
    if (e instanceof RelayError) return no(DAMAGED);
    throw e;
  }
}

/**
 * A draft is what was typed and not saved yet, by field: text, numbers, yes or
 * no, a list of texts (people), or an app's id and name. Fields of any other
 * shape are dropped, so that the screens can fill in the rest as it is.
 */
function cleanDraft(raw) {
  const isText = (x) => typeof x === 'string' && x.length <= LIMITS.body;
  const out = {};
  for (const [k, x] of Object.entries(raw)) {
    if (!isId(k)) continue;
    if (x === null || typeof x === 'boolean' || Number.isFinite(x) || isText(x)) out[k] = x;
    else if (Array.isArray(x) && x.length <= LIMITS.to && x.every(isText)) out[k] = [...x];
    else if (isObj(x) && isText(x.id) && isText(x.name)) out[k] = { id: x.id, name: x.name };
  }
  return out;
}

/**
 * Merge a backup into what is here, by the rules for the owner's own packet:
 * everything is taken, and where both sides changed the same note both texts
 * are kept. Nothing is written.
 * @returns {{ people: object[], records: object[], unread: string[], drafts: Map<string, object>, added: number, updated: number, conflicts: number }}
 *   people: the whole list. The others: only what is new or changed.
 */
export function mergeBackup(book, { unread = [], drafts = new Map() }, backup) {
  const out = { people: joinPeople(book, { from: backup.me, people: backup.people }, book.me, {}, { full: true }).people, records: [], unread: [], drafts: new Map(), added: 0, updated: 0, conflicts: 0 };
  const seen = (r) => !isDeleted(r) && !isProposed(r) && r.type !== 'comment' && r.type !== 'space';
  const here = new Set(unread), before = new Set(book.records.keys());
  for (const theirs of backup.records) {
    const ours = book.get(theirs.id);
    if (ours && ours.type !== theirs.type) throw new RelayError(DAMAGED, 'damaged');
    const r = ours ? mergeRecord(ours, theirs) : theirs;
    if (r === ours) continue;
    out.records.push(r);
    if (!seen(r)) continue;
    if (ours) out.updated++; else out.added++;
    if (conflict(r) && !(ours && conflict(ours))) out.conflicts++;
  }
  // What was read or written here since then stays that way.
  for (const id of backup.unread) if (!before.has(id) && !here.has(id)) out.unread.push(id);
  for (const [key, d] of backup.drafts) if (!drafts.has(key) && !before.has(draftFor(key))) out.drafts.set(key, d);
  return out;
}

/** The record a draft belongs to. Keys are '<what>' for something new, or '<what>:<record id>'. */
export const draftFor = (key) => (key.includes(':') ? key.slice(key.indexOf(':') + 1) : null);

/** Whether there is anything worth keeping a copy of. */
export const isEmpty = ({ records, drafts }) => !records.length && !drafts.size;
