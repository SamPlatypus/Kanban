// Relay's records and their versions.
//
// Everything that can travel between phones is a record: a note, a handoff, a
// comment, a memory entry or a space. A record is never changed in place. It
// holds a list of versions, and each version names the one(s) it was based on:
//
//   { id, type,
//     created:  { at, by, entered, how },
//     versions: [{ v, parents: [v…], at, by, entered, how, data }, …],
//     suggested: [version…],  // changes waiting for the owner (merge.js), if any
//     rejected:  [v…] }       // suggestions the owner turned down, if any
//
// A version nothing is based on is a head. One head is the normal case. Two
// heads with different data mean both sides changed the same version: a
// conflict, whatever the clocks say. `at` is only ever shown, never compared
// to decide who wins.
//
// - `by` is the stated author and `entered` is who put it into Relay. Relay
//   cannot check the first, so it always keeps both.
// - A version without `data` is a stub: Relay knows it existed, so an old copy
//   coming back is recognised, but has no text for it.
// - { deleted: true } is a deletion. It keeps only what is needed to know
//   where the record belonged, so that a private one stays private.
// - `versions` is always ordered with a version after the ones it is based on.
import { RelayError, isId, isObj, line, sameData, text, uid } from './util.js';

export const TYPES = ['space', 'note', 'handoff', 'comment', 'memory'];
export const STATUSES = ['draft', 'waiting', 'review', 'accepted', 'cancelled'];
export const MEMORY_KINDS = ['decision', 'plan', 'fact', 'preference', 'research'];
export const SCOPES = ['studio', 'space', 'app'];
/** comment: said about the note. reply: an answer to it. sent: a brief that left this phone (never exported). */
export const COMMENT_KINDS = ['comment', 'reply', 'sent'];
/** typed here, pasted, or shared into Slipway from another app. */
export const HOWS = ['typed', 'pasted', 'shared'];
export const LIMITS = { title: 200, name: 80, body: 1_000_000, part: 100_000, memory: 4_000, to: 100, versions: 5_000 };

// ---------------- data, by type ----------------
const oneOf = (x, list, what) => {
  if (!list.includes(x)) throw new RelayError(`Unknown ${what}.`);
  return x;
};
const ref = (x, what) => {
  if (x == null || x === '') return '';
  if (!isId(x)) throw new RelayError(`Bad ${what}.`);
  return x;
};
/** An app is referenced, never copied: its id, and its name for when the app is gone or on someone else's board. */
const appRef = (x) => {
  if (x == null) return null;
  if (!isObj(x) || x.id == null || x.id === '') throw new RelayError('Bad app reference.');
  return { id: line(x.id, 200, 'app id'), name: line(x.name, 200, 'app name') };
};
const people = (x) => {
  if (x == null) return [];
  if (!Array.isArray(x) || x.length > LIMITS.to || !x.every(isId)) throw new RelayError('Bad list of people.');
  return [...new Set(x)];
};

const CLEAN = {
  space: (d) => ({ name: line(d.name, LIMITS.name, 'space name') || 'Untitled space', private: d.private === true }),
  // space: '' is General, which every phone has and which is never private.
  note: (d) => ({
    title: line(d.title, LIMITS.title, 'title'), body: text(d.body, LIMITS.body, 'note'),
    space: ref(d.space, 'space'), app: appRef(d.app), to: people(d.to), pinned: d.pinned === true,
  }),
  handoff: (d) => ({
    title: line(d.title, LIMITS.title, 'title'),
    goal: text(d.goal, LIMITS.part, 'goal'), done: text(d.done, LIMITS.part, 'part on what is done'), need: text(d.need, LIMITS.part, 'part on what is needed'),
    space: ref(d.space, 'space'), app: appRef(d.app), recipient: ref(d.recipient, 'recipient'),
    status: oneOf(d.status ?? 'draft', STATUSES, 'status'), code: line(d.code, 20, 'code'),
    follows: ref(d.follows, 'earlier handoff'), pinned: d.pinned === true,
  }),
  comment: (d) => {
    if (!isId(d.note)) throw new RelayError('A comment without a note.');
    const kind = oneOf(d.kind ?? 'comment', COMMENT_KINDS, 'kind of comment');
    const out = { note: d.note, kind, body: text(d.body, LIMITS.body, 'comment') };
    if (kind === 'reply' && d.asked) out.asked = ref(d.asked, 'version'); // what of someone else's handoff it answers
    if (kind === 'sent') Object.assign(out, { via: line(d.via, 20, 'way out'), to: ref(d.to, 'recipient'), ask: text(d.ask, LIMITS.part, 'follow-up'), after: Number.isInteger(d.after) && d.after > 0 ? d.after : 0 });
    return out;
  },
  memory: (d) => {
    const scope = oneOf(d.scope ?? 'studio', SCOPES, 'scope');
    const out = {
      kind: oneOf(d.kind ?? 'decision', MEMORY_KINDS, 'kind of memory'), text: text(d.text, LIMITS.memory, 'memory entry').trim(),
      scope, space: scope === 'space' ? ref(d.space, 'space') : '', app: scope === 'app' ? appRef(d.app) : null,
      from: ref(d.from, 'source'), replaces: ref(d.replaces, 'replaced entry'),
    };
    if (scope === 'app' && !out.app) throw new RelayError('Pick the app this applies to.');
    return out;
  },
};
/** What a deletion keeps: where the record belonged, and nothing it said. */
const CLEAN_DELETED = {
  space: (d) => ({ private: d.private === true }),
  note: (d) => ({ space: ref(d.space, 'space'), app: appRef(d.app) }),
  handoff: (d) => ({ space: ref(d.space, 'space'), app: appRef(d.app) }),
  comment: (d) => {
    if (!isId(d.note)) throw new RelayError('A comment without a note.');
    return { note: d.note, kind: oneOf(d.kind ?? 'comment', COMMENT_KINDS, 'kind of comment') };
  },
  memory: (d) => ({ scope: oneOf(d.scope ?? 'studio', SCOPES, 'scope'), space: ref(d.space, 'space'), app: appRef(d.app), replaces: ref(d.replaces, 'replaced entry') }),
};
/** Known fields only, checked. Throws a RelayError on anything that does not fit. */
export function cleanData(type, data, deleted = false) {
  if (!isObj(data)) throw new RelayError('A record without content.');
  return (deleted ? CLEAN_DELETED : CLEAN)[type](data);
}

const stampOf = (raw) => {
  if (!isObj(raw) || !Number.isFinite(raw.at) || !isId(raw.by)) throw new RelayError('A record without an author or a time.');
  if (raw.entered != null && !isId(raw.entered)) throw new RelayError('Bad author.');
  return { at: raw.at, by: raw.by, entered: raw.entered ?? raw.by, how: HOWS.includes(raw.how) ? raw.how : 'typed' };
};
function cleanVersions(type, raw, known) {
  const out = [];
  for (const x of raw) {
    if (!isObj(x) || !isId(x.v) || known.has(x.v)) throw new RelayError('Bad version.');
    // Every parent has to come first. That also rules out loops.
    if (!Array.isArray(x.parents) || !x.parents.every(p => known.has(p))) throw new RelayError('A version based on one that is missing.');
    known.add(x.v);
    const v = { v: x.v, parents: [...new Set(x.parents)] };
    if (x.data !== undefined) {
      Object.assign(v, stampOf(x), { data: cleanData(type, x.data, x.deleted === true) });
      if (x.deleted === true) v.deleted = true;
    }
    out.push(v);
  }
  return out;
}
/**
 * A record from outside (a packet, a backup), checked field by field. Throws a
 * RelayError if anything is wrong. `local` also reads the fields that never
 * travel (suggestions and turned-down ones), and takes any number of versions,
 * so that the owner's own backup can always be read.
 */
export function cleanRecord(raw, { local = false } = {}) {
  if (!isObj(raw) || !isId(raw.id) || !TYPES.includes(raw.type) || !Array.isArray(raw.versions)) throw new RelayError('Not a Relay record.');
  if (!local && raw.versions.length > LIMITS.versions) throw new RelayError('A record with too many versions.');
  const known = new Set();
  const out = { id: raw.id, type: raw.type, created: stampOf(raw.created), versions: cleanVersions(raw.type, raw.versions, known) };
  if (heads(out).some(h => !h.data)) throw new RelayError('A record without its latest text.');
  if (local) {
    if (Array.isArray(raw.suggested) && raw.suggested.length) out.suggested = cleanVersions(raw.type, raw.suggested, known);
    if (Array.isArray(raw.rejected)) { const ids = raw.rejected.filter(isId); if (ids.length) out.rejected = [...new Set(ids)]; }
  }
  if (!out.versions.length && !out.suggested && !out.rejected) throw new RelayError('An empty record.');
  return out;
}

// ---------------- reading ----------------
const headCache = new WeakMap();
/** The versions of a list that no other version in it is based on. */
export function headsOf(versions) {
  let out = headCache.get(versions);
  if (!out) {
    const used = new Set();
    for (const x of versions) for (const p of x.parents) used.add(p);
    out = versions.filter(x => !used.has(x.v));
    headCache.set(versions, out);
  }
  return out;
}
export const heads = (record) => headsOf(record.versions);
/** A record that so far exists only as a suggestion. */
export const isProposed = (record) => record.versions.length === 0;
export const isDeleted = (record) => record.versions.length > 0 && heads(record).every(h => h.deleted);
/**
 * The version to show, or null for a deleted or merely suggested record. In a
 * conflict that is this phone's own side: local edits stay in front, merged
 * ones are added at the end.
 */
export const current = (record) => heads(record).find(h => !h.deleted) || null;
export const dataOf = (record) => current(record)?.data || null;
/** The versions the owner has to choose between, or null. Two sides that made the same change agree. */
export function conflict(record) {
  const out = [];
  for (const h of heads(record)) if (!out.some(o => !!o.deleted === !!h.deleted && (h.deleted || sameData(o.data, h.data)))) out.push(h);
  return out.length > 1 ? out : null;
}
/** Every version Relay has the text of, latest first. */
export const history = (record) => record.versions.filter(x => x.data && !x.deleted).reverse();

// ---------------- writing (each returns a new record) ----------------
const stamp = ({ by, entered = by, how = 'typed', at = Date.now() }) => stampOf({ by, entered, how, at });

/** meta: { by, entered, how, at } — entered defaults to by, at to now. */
export function create(type, data, meta, id = uid()) {
  const s = stamp(meta);
  return { id, type, created: s, versions: [{ v: uid(), parents: [], ...s, data: cleanData(type, data) }] };
}

/**
 * Save an edit. `base` is the version that was open in the editor: if another
 * one has arrived since, the edit becomes a second head instead of silently
 * replacing it. Editing one side of a conflict leaves the other side alone.
 */
export function edit(record, patch, meta, base = current(record)?.v) {
  const from = record.versions.find(x => x.v === base);
  if (!from?.data || from.deleted) throw new RelayError('That version is gone. Open the note again.', 'gone');
  const data = cleanData(record.type, { ...from.data, ...patch });
  if (sameData(data, from.data)) return record;
  // Heads that say the same as the one edited are the same side.
  const twins = heads(record).includes(from) ? heads(record).filter(h => !h.deleted && sameData(h.data, from.data)).map(h => h.v) : [base];
  const next = { v: uid(), parents: twins, ...stamp(meta), data };
  const at = Math.max(...twins.map(v => record.versions.findIndex(x => x.v === v)));
  return { ...record, versions: [...record.versions.slice(0, at + 1), next, ...record.versions.slice(at + 1)] };
}

/** End a conflict with the data the owner chose: one side as it is, or a text made from both. Every side stays in the history. */
export function resolve(record, data, meta) {
  return { ...record, versions: [...record.versions, { v: uid(), parents: heads(record).map(h => h.v), ...stamp(meta), data: cleanData(record.type, data) }] };
}

/**
 * Delete here: the text goes, the versions stay as stubs so that an old copy
 * cannot bring it back. `last` says which data tells where the record belonged
 * (Book.removal picks it, so that a private record stays private).
 */
export function remove(record, meta, last = dataOf(record) || headsOf(record.suggested || [])[0]?.data) {
  if (isDeleted(record)) return record;
  const tomb = { v: uid(), parents: heads(record).map(h => h.v), ...stamp(meta), data: cleanData(record.type, last, true), deleted: true };
  const { suggested, ...rest } = record;
  const out = { ...rest, versions: [...record.versions.map(stub), tomb] };
  if (suggested) out.rejected = [...new Set([...(record.rejected || []), ...suggested.map(x => x.v)])];
  return out;
}
export const stub = (x) => ({ v: x.v, parents: x.parents });

/** Bring a deleted record back, with the data it had. */
export const restore = (record, data, meta) => resolve(record, data, meta);
