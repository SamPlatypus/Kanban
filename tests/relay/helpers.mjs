// Shared by Relay's unit tests: a phone with an owner, a few people and records.
import { Book } from '../../www/relay/core/book.js';
import { create } from '../../www/relay/core/records.js';
import { person } from '../../www/relay/core/people.js';
import { buildPacket, pick, planImport, readPacket } from '../../www/relay/core/packet.js';

export const T0 = new Date(2026, 11, 7, 9, 30).getTime();
export const json = (x) => JSON.parse(JSON.stringify(x));

/** A phone: its owner's id is p-<name>, and `known` are the others on its board. */
export function phone(name, known = []) {
  const me = `p-${name.toLowerCase()}`;
  const book = new Book({ me, people: [person({ id: me, name, kind: 'human', role: 'owner' }), ...known.map(person)] });
  let clock = T0;
  const by = (who = me, more = {}) => ({ by: who, entered: me, at: (clock += 1000), ...more });
  return {
    book, me, by,
    setClock(t) { clock = t; },
    add(type, data, meta = by()) { const r = create(type, data, meta); book.put(r); return r; },
    put(r) { book.put(r); return Array.isArray(r) ? r : book.get(r.id); },
    get: (id) => book.get(id),
    /** The packet text for these ids, or for everything. */
    pack: (ids) => buildPacket(book, ids || pick(book, { all: true })).text,
    /** Import a packet's text as the app does: check, plan, save. */
    take(text, opts) {
      const r = readPacket(text);
      if (!r.ok) throw new Error(r.error);
      const plan = planImport(book, r.packet, opts);
      if (plan.ok) { if (plan.people.length) book.setPeople(plan.people); book.put(plan.records); }
      return plan;
    },
    /** Everything it holds, to compare before and after. */
    dump: () => JSON.stringify([book.people, [...book.records.values()]]),
  };
}
/** Two phones that know each other: Dana has Sam as `role`, and Sam has Dana as a collaborator. Both know Grok. */
export function pair(role = 'collaborator') {
  const dana = phone('Dana', [{ id: 'd-sam', name: 'Sam', kind: 'human', role }, { id: 'd-grok', name: 'Grok', kind: 'agent', role: 'agent' }]);
  const sam = phone('Sam', [{ id: 's-dana', name: 'Dana', kind: 'human', role: 'collaborator' }, { id: 's-grok', name: 'Grok', kind: 'agent', role: 'agent' }]);
  return { dana, sam, toSam: (text) => sam.take(text, { sender: 's-dana' }), toDana: (text) => dana.take(text, { sender: 'd-sam' }) };
}
