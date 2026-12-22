// Merging two copies of a record, and changes that wait for the owner.
//
// A version is identified by its id and never changes, so merging is adding
// the versions one side does not have. Doing it twice adds nothing, and the
// order does not matter. What it means follows from the result: one head is a
// plain update, two are a conflict (records.js), and an old copy of a deleted
// record adds nothing on top of the deletion.
import { headsOf, isDeleted, stub } from './records.js';
import { sameData, RelayError } from './util.js';

const withList = (record, key, list) => {
  const { [key]: _, ...rest } = record;
  return list.length ? { ...rest, [key]: list } : rest;
};

/** `versions` plus the ones of `more` it does not have. The same array when there is nothing to add. */
function union(versions, more, { fill, deleted }) {
  const mine = new Map(versions.map(x => [x.v, x]));
  const added = more.filter(x => !mine.has(x.v));
  // Still deleted: the old text an outdated copy carries is not taken back in.
  if (deleted && headsOf([...versions, ...added]).every(h => h.deleted)) {
    return added.length ? [...versions, ...added.map(x => (x.deleted ? x : stub(x)))] : versions;
  }
  const text = new Map(fill ? more.filter(x => x.data && mine.has(x.v) && !mine.get(x.v).data).map(x => [x.v, x]) : []);
  if (!added.length && !text.size) return versions;
  return [...versions.map(x => (text.has(x.v) ? { ...text.get(x.v), parents: x.parents } : x)), ...added];
}

/**
 * Merge `theirs` into `ours`, taking everything. Returns `ours` itself when
 * nothing changed. `fill` also takes text for versions known only by id.
 */
export function mergeRecord(ours, theirs, { fill = true } = {}) {
  if (ours.id !== theirs.id || ours.type !== theirs.type) throw new RelayError('Two different records with the same id.');
  const versions = union(ours.versions, theirs.versions, { fill, deleted: isDeleted(ours) });
  let out = versions === ours.versions ? ours : { ...ours, versions };
  const rejected = [...new Set([...(ours.rejected || []), ...(theirs.rejected || [])])];
  if (rejected.length !== (ours.rejected || []).length) out = { ...out, rejected };
  const next = settle(addSuggested(out, theirs.suggested || []));
  const ids = (list) => (list || []).map(x => x.v).join();
  return next.versions === out.versions && ids(next.suggested) === ids(out.suggested) ? out : next;
}

// ---------------- suggestions ----------------
/** The version `v` of a list with everything in the list it is based on, in order. */
function closure(versions, v) {
  const want = new Set([v]);
  for (let i = versions.length - 1; i >= 0; i--) if (want.has(versions[i].v)) for (const p of versions[i].parents) want.add(p);
  return versions.filter(x => want.has(x.v));
}
function addSuggested(record, more) {
  const have = new Set([...record.versions, ...(record.suggested || [])].map(x => x.v));
  const rejected = new Set(record.rejected);
  const fresh = more.filter(x => !have.has(x.v));
  if (!headsOf(fresh).some(h => h.data && !rejected.has(h.v))) return record;
  return { ...record, suggested: [...(record.suggested || []), ...fresh] };
}
/** Drop suggestions that have become part of the record or say what it already says. */
function settle(record) {
  if (!record.suggested) return record;
  const have = new Set(record.versions.map(x => x.v));
  const rejected = new Set(record.rejected);
  const now = headsOf(record.versions);
  const open = record.suggested.filter(x => !have.has(x.v));
  const wanted = new Set();
  for (const h of headsOf(open)) {
    if (!h.data || rejected.has(h.v) || now.some(c => !!c.deleted === !!h.deleted && sameData(c.data, h.data))) continue;
    for (const x of closure(open, h.v)) wanted.add(x.v);
  }
  const kept = open.filter(x => wanted.has(x.v));
  return kept.length === record.suggested.length ? record : withList(record, 'suggested', kept);
}
/** The changes waiting for the owner: the latest version of each. */
export const suggestions = (record) => headsOf(record.suggested || []);

/**
 * Take a suggestion. If the record has moved on since it was made, it becomes
 * the other side of a conflict, so nothing written in between is lost.
 */
export function acceptSuggestion(record, v) {
  if (!suggestions(record).some(x => x.v === v)) throw new RelayError('That suggestion is gone.', 'gone');
  return settle({ ...record, versions: [...record.versions, ...closure(record.suggested, v)] });
}
/** Turn a suggestion down, for good: the same packet does not bring it back. */
export function rejectSuggestion(record, v) {
  if (!suggestions(record).some(x => x.v === v)) throw new RelayError('That suggestion is gone.', 'gone');
  return settle({ ...record, rejected: [...new Set([...(record.rejected || []), ...closure(record.suggested, v).map(x => x.v)])] });
}

// ---------------- merging someone else's copy ----------------
/**
 * Merge a record from a packet, where `decide(version)` says for each of its
 * latest versions what the sender and the author may do: 'apply', 'suggest' or
 * 'refuse'. Returns { record, applied, suggested, refused }: `record` is `ours`
 * itself when nothing changed, and null for a new one that was refused.
 */
export function mergeAs(ours, theirs, decide) {
  let out = ours || { id: theirs.id, type: theirs.type, created: theirs.created, versions: [] };
  if (out.type !== theirs.type) throw new RelayError('Two different records with the same id.');
  const tally = { applied: 0, suggested: 0, refused: 0 };
  const have = new Set(out.versions.map(x => x.v));
  const seen = new Set([...(out.suggested || []).map(x => x.v), ...(out.rejected || [])]);
  for (const h of headsOf(theirs.versions)) {
    const verdict = have.has(h.v) ? 'known' : decide(h);
    if (verdict === 'refuse') { tally.refused++; continue; }
    if (verdict === 'apply') {
      out = mergeRecord(out, { ...theirs, versions: closure(theirs.versions, h.v), suggested: undefined, rejected: undefined });
      tally.applied++;
    } else if (verdict === 'suggest' && !seen.has(h.v)) {
      const next = settle(addSuggested(out, closure(theirs.versions, h.v)));
      if (next.suggested?.some(x => x.v === h.v)) { out = next; tally.suggested++; }
    }
  }
  return { record: out.versions.length || out.suggested || out.rejected ? out : null, ...tally };
}
