// Everything Relay holds, in memory: the people and the records, with the
// lookups the rest of the core and the screens need. Records are never changed
// in place (records.js), so a Book only swaps whole records.
import { conflict, dataOf, heads, headsOf, isDeleted, isProposed, remove } from './records.js';

export const GENERAL = ''; // the space every phone has: public, and not a record

export class Book {
  /** @param {{ me: string, people?: object[], records?: object[] }} init `me` is the owner's person id */
  constructor({ me, people = [], records = [] }) {
    this.me = me;
    this.records = new Map();
    this.byType = new Map();
    this.byNote = new Map(); // note id → ids of its comments
    this.setPeople(people);
    this.put(records);
  }

  // ---------------- people ----------------
  setPeople(people) {
    this.people = people;
    this.personById = new Map();
    for (const p of people) for (const id of p.aliases || []) this.personById.set(id, p);
    for (const p of people) this.personById.set(p.id, p);
  }
  /** The person with this id, on this phone or on another one. */
  person(id) { return this.personById.get(id) || null; }
  isMe(id) { return this.person(id)?.id === this.me; }

  // ---------------- records ----------------
  /** The same with these records in it, for a look at what they would change. */
  with(records) { return new Book({ me: this.me, people: this.people, records: [...new Map([...this.records, ...records.map(r => [r.id, r])]).values()] }); }
  put(records) {
    for (const r of Array.isArray(records) ? records : [records]) {
      if (!this.byType.has(r.type)) this.byType.set(r.type, new Set());
      this.byType.get(r.type).add(r.id);
      this.records.set(r.id, r);
      if (r.type === 'comment') {
        const note = anyData(r)?.note;
        if (!this.byNote.has(note)) this.byNote.set(note, new Set());
        this.byNote.get(note).add(r.id);
      }
    }
    return this;
  }
  get(id) { return this.records.get(id) || null; }
  /** Every record of these types, deleted ones and mere suggestions included. */
  all(...types) { return types.flatMap(t => [...(this.byType.get(t) || [])].map(id => this.records.get(id))); }
  /** The ones there are to show. */
  live(...types) { return this.all(...types).filter(r => !isDeleted(r) && !isProposed(r)); }
  /** Everything that hangs on a note, deleted ones included. */
  commentsOf(noteId) { return [...(this.byNote.get(noteId) || [])].map(id => this.records.get(id)); }
  /** A note's comments, replies and sent briefs, oldest first. */
  thread(noteId) {
    return this.commentsOf(noteId).filter(r => !isDeleted(r) && !isProposed(r))
      .sort((a, b) => a.created.at - b.created.at);
  }
  spaceName(id) { return id === GENERAL ? 'General' : dataOf(this.get(id) || { versions: [] })?.name || 'General'; }

  // ---------------- privacy ----------------
  /**
   * Whether a record is in a private space and so must not leave this phone,
   * except in the owner's own full backup. Every open question is answered
   * with yes: if one side of a conflict is private, or the space or note a
   * record belongs to is not known, it stays here.
   */
  isPrivate(record) {
    if (!record) return true;
    const sides = [...heads(record), ...headsOf(record.suggested || [])].map(h => h.data).filter(Boolean);
    if (!sides.length) return true;
    switch (record.type) {
      case 'space': return sides.some(d => d.private);
      case 'comment': return sides.some(d => this.isPrivate(this.get(d.note)));
      case 'memory': return sides.some(d => d.scope === 'space' && this.isPrivateSpace(d.space));
      default: return sides.some(d => this.isPrivateSpace(d.space));
    }
  }
  isPrivateSpace(id) {
    if (id === GENERAL) return false;
    const space = this.get(id);
    return space?.type !== 'space' || this.isPrivate(space);
  }

  /** Delete a record here. In a conflict the private side is the one the deletion remembers. */
  removal(record, meta) {
    const sides = conflict(record)?.map(h => h.data) || [];
    const secret = sides.find(d => (record.type === 'space' ? d.private : 'space' in d && this.isPrivateSpace(d.space)));
    return secret ? remove(record, meta, secret) : remove(record, meta);
  }
}

const anyData = (r) => (heads(r)[0] || headsOf(r.suggested || [])[0])?.data;
