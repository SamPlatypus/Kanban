// Packets: the file one Slipway saves and another imports.
//
//   { format: 'slipway-relay', version: 1, at,
//     from:    person id,
//     people:  [{ id, name, kind, aliases }],   everyone the records mention
//     records: [record…] }                      see records.js
//
// A packet carries the latest text of each record. Earlier versions go along
// only as ids, so that the other phone can tell an update from a conflict but
// never sees what was taken out before sharing. Nothing in a private space is
// put in, and neither are sent briefs, suggestions, roles or read marks.
//
// Reading one is done in three steps, so that nothing is written before
// everything is checked: readPacket checks the file, planImport works out what
// it would change, and the caller saves the plan.
import { cleanRecord, conflict, current, dataOf, edit, heads, isDeleted, isProposed, stub } from './records.js';
import { mergeAs } from './merge.js';
import { cleanPacketPerson, person, signature, stricter, verdictFor } from './people.js';
import { isId, isObj, RelayError, sameData, sameName } from './util.js';

export const FORMAT = 'slipway-relay';
export const VERSION = 1;
export const PACKET_LIMITS = { chars: 10_000_000, records: 5_000, people: 500 };

// ---------------- making one ----------------
/**
 * The ids of what a packet is about: one note with its thread, a space, an
 * app, or everything. Memory for a space or an app comes along; deletions do
 * too, so that the other phone follows them.
 * @param {{ note?: string, space?: string, app?: string, all?: boolean }} what
 */
export function pick(book, { note, space, app, all = false }) {
  if (note !== undefined) return [note];
  const fits = (r) => heads(r).some(({ data: d }) => all || (app !== undefined && d.app?.id === app) || (space !== undefined && d.space === space && (r.type !== 'memory' || d.scope === 'space')));
  return book.all('note', 'handoff', 'memory').filter(r => !isProposed(r) && fits(r)).map(r => r.id);
}

/** Spaces first, then notes, then what hangs on them. */
const inOrder = (records) => records.sort((a, b) => ORDER[a.type] - ORDER[b.type]);
const ORDER = { space: 0, note: 1, handoff: 1, comment: 2, memory: 3 };
const exportable = (r) => {
  const now = new Set(heads(r));
  return { id: r.id, type: r.type, created: r.created, versions: r.versions.map(x => (now.has(x) ? x : stub(x))) };
};
const isSentBrief = (r) => heads(r).some(h => h.data.kind === 'sent') && r.type === 'comment';

/**
 * Build a packet from the records with these ids, with their threads and
 * spaces. Private ones are left out and counted, so the screen can say so.
 * @returns {{ packet: object, text: string, notes: number, memory: number, leftOut: number }}
 */
export function buildPacket(book, ids, { at = Date.now() } = {}) {
  const records = new Map();
  let leftOut = 0;
  const newer = new Map(); // memory id → the entries that replaced it
  for (const m of book.all('memory')) if (!isProposed(m)) for (const h of heads(m)) if (h.data.replaces) newer.set(h.data.replaces, [...(newer.get(h.data.replaces) || []), m]);
  /** Everything that replaced an entry, the entries that replaced those included. */
  const laterEntries = (id) => {
    const seen = new Set([id]), out = [];
    for (const x of seen) for (const m of newer.get(x) || []) if (!seen.has(m.id)) { seen.add(m.id); out.push(m); }
    return out;
  };
  const take = (r) => {
    if (!r || records.has(r.id) || isProposed(r) || isSentBrief(r)) return;
    // A replaced memory entry goes with the one that replaced it, or it would look as if it still applied.
    const later = r.type === 'memory' ? laterEntries(r.id) : [];
    if ([r, ...later].some(m => book.isPrivate(m))) { leftOut++; return; }
    records.set(r.id, r);
    for (const h of heads(r)) if (h.data.space) take(book.get(h.data.space));
    book.commentsOf(r.id).forEach(take);
    later.forEach(take);
  };
  for (const id of new Set(ids)) take(book.get(id));

  const people = new Map();
  const mention = (id) => { const p = id && book.person(id); if (p) people.set(p.id, { id: p.id, name: p.id === book.me ? signature(book) || p.name : p.name, kind: p.kind, aliases: p.aliases }); };
  mention(book.me);
  for (const r of records.values()) {
    mention(r.created.by); mention(r.created.entered);
    for (const h of heads(r)) for (const id of [h.by, h.entered, h.data.recipient, ...(Array.isArray(h.data.to) ? h.data.to : [])]) mention(id);
  }
  const list = inOrder([...records.values()]);
  const packet = { format: FORMAT, version: VERSION, at, from: book.me, people: [...people.values()], records: list.map(exportable) };
  const count = (...types) => list.filter(r => types.includes(r.type) && !isDeleted(r)).length;
  return { packet, text: JSON.stringify(packet), notes: count('note', 'handoff'), memory: count('memory'), leftOut };
}

// ---------------- reading one ----------------
const DAMAGED = 'This Relay packet is damaged, so nothing was imported. Ask for it again.';

/**
 * Check a packet's text. Nothing in it is used before all of it has passed.
 * @returns {{ ok: true, packet: object } | { ok: false, error: string }}
 */
export function readPacket(text) {
  const no = (error) => ({ ok: false, error });
  const s = String(text ?? '');
  if (s.length > PACKET_LIMITS.chars) return no('This file is too big for a Relay packet, so nothing was imported.');
  let raw;
  try { raw = JSON.parse(s.replace(/^\ufeff/, '')); } catch { return no('This is not a Relay packet.'); }
  if (!isObj(raw) || raw.format !== FORMAT) return no(isObj(raw) && raw.app === 'slipway' ? 'This is a Slipway backup, not a Relay packet. Restore it in Settings.' : 'This is not a Relay packet.');
  if (!Number.isInteger(raw.version) || raw.version < 1) return no(DAMAGED);
  if (raw.version > VERSION) return no('This packet comes from a newer Slipway. Update this one first.');
  if (!Array.isArray(raw.people) || !Array.isArray(raw.records) || !Number.isFinite(raw.at)) return no(DAMAGED);
  if (raw.records.length > PACKET_LIMITS.records || raw.people.length > PACKET_LIMITS.people) return no('This packet holds too much to be a real one, so nothing was imported.');
  try {
    const people = raw.people.map(cleanPacketPerson);
    const who = new Set(people.map(p => p?.id));
    if (people.includes(null) || who.size !== people.length || !who.has(raw.from)) return no(DAMAGED);
    const records = raw.records.map(r => cleanRecord(r));
    const byId = new Map(records.map(r => [r.id, r]));
    if (byId.size !== records.length) return no(DAMAGED);
    // Everything a record hangs on has to be in the packet too.
    for (const r of records) {
      for (const { data: d } of heads(r)) {
        if (d.space && byId.get(d.space)?.type !== 'space') return no(DAMAGED);
        if (r.type === 'comment' && (d.kind === 'sent' || !['note', 'handoff'].includes(byId.get(d.note)?.type))) return no(DAMAGED);
      }
    }
    return { ok: true, packet: { at: raw.at, from: raw.from, people, records: inOrder(records) } };
  } catch (e) {
    if (e instanceof RelayError) return no(DAMAGED);
    throw e;
  }
}

/**
 * Work out what importing a packet does. Nothing is written: the result says
 * which people and records to save, and what to tell the owner.
 *
 * What the packet may change depends on the sender's role here and on the
 * author's: an owner's or collaborator's edit is merged, a reviewer's or
 * agent's becomes a suggestion, and an observer's is refused. New notes and
 * comments change nothing that is there, so they are added; a new memory
 * entry would speak in every brief, so from a reviewer or agent it is a
 * suggestion too. Only the owner's own packet changes a space. Where a handoff
 * stands is for the one who made it to say, so that alone always comes through.
 *
 * @param {import('./book.js').Book} book
 * @param {object} packet  from readPacket
 * @param {{ sender?: string, newcomer?: string, same?: Record<string, string>, at?: number }} [opts]
 *   sender: the person here who sent it; the owner's own id for their other phone. Needed the first time.
 *   newcomer: instead of `sender`, the name of someone who is not known here yet.
 *   same: packet person id → the person here, where the owner said who is who.
 * @returns {{ ok: false, needsSender: true, name: string, guess: string|null }
 *   | { ok: true, sender: string, people: object[], records: object[], touched: string[],
 *       added: string[], updated: string[], conflicts: string[], suggested: string[], refused: number }}
 *   people: the whole list if it changed, else []. touched: notes with something new from someone else.
 */
export function planImport(book, packet, { sender, newcomer, same = {}, at = Date.now() } = {}) {
  const from = packet.people.find(p => p.id === packet.from);
  const senderId = book.person(sender ?? packet.from)?.id ?? (newcomer && packet.from);
  if (!senderId) return { ok: false, needsSender: true, name: from.name, guess: book.people.find(p => p.id !== book.me && sameName(p.name, from.name))?.id ?? null };

  const { people, find } = joinPeople(book, packet, senderId, same, { newcomer });
  const role = (id) => (id === book.me ? 'owner' : find(id)?.role ?? 'reviewer');
  const mine = senderId === book.me;
  const verdict = (v) => {
    // Something said to be by the owner, in someone else's packet, counts as the sender's.
    const author = find(v.by)?.id;
    return mine ? 'apply' : stricter(verdictFor(role(senderId)), author === book.me ? 'apply' : verdictFor(role(author)));
  };

  const plan = { ok: true, sender: senderId, people: people === book.people ? [] : people, records: [], touched: [], added: [], updated: [], conflicts: [], suggested: [], refused: 0 };
  const changed = new Map();
  const now = (id) => changed.get(id) || book.get(id);
  const touched = new Set(), answered = new Set();
  for (const theirs of packet.records) {
    const ours = book.get(theirs.id);
    if (ours && ours.type !== theirs.type) throw new RelayError(DAMAGED, 'damaged');
    const home = theirs.type === 'comment' ? heads(theirs)[0].data.note : theirs.id;
    if (theirs.type === 'comment' && !now(home)) { plan.refused++; continue; } // its note was refused
    const r = mergeAs(ours, theirs, (v) => {
      const does = verdict(v);
      if (mine || does === 'refuse') return does;
      if (ours && [ours.created.by, v.by].every(id => find(id)?.id === senderId) && onlyStatus(ours, v)) return 'apply';
      if (theirs.type === 'space') return ours ? 'suggest' : 'apply';
      return ours || theirs.type === 'memory' ? does : 'apply';
    });
    plan.refused += r.refused;
    if (!r.record || r.record === ours) continue;
    changed.set(theirs.id, r.record);
    if (r.suggested) plan.suggested.push(theirs.id);
    if (!r.applied || (!ours && isDeleted(r.record))) continue; // a deletion of something never seen here is kept, not reported
    (ours ? plan.updated : plan.added).push(theirs.id);
    if (conflict(r.record) && !(ours && conflict(ours))) plan.conflicts.push(theirs.id);
    if (theirs.type === 'space' || theirs.type === 'memory' || mine || find(heads(theirs)[0].by)?.id === book.me) continue;
    touched.add(home);
    if (!ours && dataOf(r.record)?.kind === 'reply') answered.add(home);
  }
  // A handoff that was waiting has its answer. Marking it is the owner's side of the story, so it is written as theirs.
  for (const id of answered) {
    const r = now(id);
    if (r?.type === 'handoff' && current(r) && dataOf(r).status === 'waiting') changed.set(id, edit(r, { status: 'review' }, { by: book.me, at }));
  }
  plan.records = [...changed.values()];
  plan.touched = [...touched].filter(id => now(id) && !isDeleted(now(id)));
  return plan;
}

/** Whether a version says something new about where a handoff stands, and nothing else. */
const onlyStatus = (ours, v) => ours.type === 'handoff' && !v.deleted && !!current(ours) && sameData({ ...dataOf(ours), status: '' }, { ...v.data, status: '' });

/**
 * The people a packet is addressed to, if one of them may be the owner and only
 * they can tell: nobody here is known by these ids yet, and the owner has not
 * signed with one of the names. On the board the owner is just "You".
 * @returns {{ id: string, name: string }[]}
 */
export function maybeMe(book, packet) {
  const to = new Set(packet.records.flatMap(r => heads(r).flatMap(h => [h.data.recipient, ...(Array.isArray(h.data.to) ? h.data.to : [])])).filter(Boolean));
  const known = (q) => [q.id, ...q.aliases].map(id => book.person(id)).find(Boolean), mine = signature(book);
  const list = packet.people.filter(q => to.has(q.id) && q.id !== packet.from && q.kind === 'human' && !sameName(q.name, 'You'));
  return list.some(q => known(q)?.id === book.me || (mine && sameName(q.name, mine))) ? [] : list.filter(q => !known(q)).map(({ id, name }) => ({ id, name }));
}

/**
 * What an import does, counted for the question before it: { note, comment,
 * memory, space } each with how many are new, changed and deleted.
 */
export function countPlan(plan) {
  const out = {};
  const byId = new Map(plan.records.map(r => [r.id, r]));
  const add = (id, what) => {
    const r = byId.get(id), type = r.type === 'handoff' ? 'note' : r.type;
    out[type] ||= { added: 0, updated: 0, deleted: 0 };
    out[type][isDeleted(r) ? 'deleted' : what]++;
  };
  plan.added.forEach(id => add(id, 'added'));
  plan.updated.forEach(id => add(id, 'updated'));
  return out;
}

/**
 * Work out who in the packet is who here: by id, by what the owner said, then
 * by name. The rest are added as guests with a cautious role, or with all that
 * is known about them when the list is `full` (the owner's own backup).
 */
export function joinPeople(book, packet, senderId, same, { full = false, newcomer = '' } = {}) {
  const people = book.people.map(p => ({ ...p, aliases: [...p.aliases] }));
  const byId = new Map(people.map(p => [p.id, p]));
  const known = new Map(people.flatMap(p => [[p.id, p], ...p.aliases.map(a => [a, p])]));
  let changed = false;
  const link = (p, id) => { if (!known.has(id)) { p.aliases.push(id); known.set(id, p); changed = true; } };
  for (const q of packet.people) {
    const named = Object.hasOwn(same, q.id) ? byId.get(same[q.id]) : null;
    let p = q.id === packet.from ? byId.get(senderId) : known.get(q.id) || q.aliases.map(a => known.get(a)).find(Boolean) || named;
    const isNew = !p && q.id === packet.from && newcomer; // also when somebody here has the same name
    // Everyone's own name starts as "You", so that name says nothing.
    const called = (x) => x.kind === q.kind && (sameName(x.name, q.name) || (!!x.signs && sameName(x.signs, q.name)));
    if (!p && !isNew && !sameName(q.name, 'You')) p = people.find(x => !x.gone && called(x)) || people.find(called);
    if (!p) {
      p = person(full ? { ...q, aliases: [] } : { id: q.id, name: isNew || q.name, kind: q.kind, guest: true });
      people.push(p); byId.set(p.id, p); known.set(p.id, p); changed = true;
    }
    for (const id of [q.id, ...q.aliases]) if (isId(id)) link(p, id);
  }
  return { people: changed ? people : book.people, find: (id) => known.get(id) || null };
}
