// Relay's part of the owner's full backup: everything in, checked on the way back, merged without losing text.
import test from 'node:test';
import assert from 'node:assert/strict';
import { contents, makeBackup, mergeBackup, readBackup } from '../../www/relay/core/backup.js';
import { Book } from '../../www/relay/core/book.js';
import { conflict, create, dataOf, edit, history, isDeleted, LIMITS, resolve } from '../../www/relay/core/records.js';
import { acceptSuggestion, mergeAs, mergeRecord, rejectSuggestion, suggestions } from '../../www/relay/core/merge.js';
import { addReply, markSent, newHandoff } from '../../www/relay/core/handoff.js';
import { replaceEntry } from '../../www/relay/core/memory.js';
import { person } from '../../www/relay/core/people.js';
import { json, phone } from './helpers.mjs';

const grok = { id: 'grok', name: 'Grok', kind: 'agent', role: 'agent', skills: ['copy'] };
/** The backup as it comes back from a file. */
const file = (p, local) => json(makeBackup(p.book, local));
const read = (raw) => { const r = readBackup(raw); assert.ok(r.ok, r.error); return r.backup; };
/** Merge into a phone as the store does. */
function merge(p, backup, local = {}) {
  const m = mergeBackup(p.book, local, backup);
  p.book.setPeople(m.people); p.book.put(m.records);
  return m;
}
const all = (book) => json([...book.records.values()]);

function full() {
  const p = phone('Dana', [grok, { id: 'kim', name: 'Kim', kind: 'human', role: 'reviewer', gone: true, was: ['Kimmy'] }]);
  const secret = p.add('space', { name: 'Mine', private: true });
  const n = p.add('note', { title: 'Private plan', body: 'first', space: secret.id });
  p.put(edit(n, { body: 'second' }, p.by()));
  const h = p.put(newHandoff(p.book, { title: 'Text', goal: 'g', need: 'n', recipient: 'grok' }, p.by()));
  p.put(markSent(p.book, h.id, { text: 'THE BRIEF', via: 'share' }, p.by()));
  p.put(addReply(p.book, h.id, 'answer', p.by('grok', { how: 'pasted' })).records);
  const m = p.add('memory', { kind: 'fact', text: 'A', scope: 'studio' });
  p.put(replaceEntry(m, { text: 'B' }, p.by()));
  const c = p.add('note', { title: 'Two ways', body: 'x' });
  p.put(mergeRecord(edit(c, { body: 'left' }, p.by()), edit(c, { body: 'right' }, p.by())));
  const s = p.add('note', { title: 'Suggested', body: 'x' });
  p.put(mergeAs(s, edit(s, { body: 'by Kim' }, p.by('kim')), () => 'suggest').record);
  const t = p.add('note', { title: 'Turned down', body: 'x' });
  const asked = mergeAs(t, edit(t, { body: 'no' }, p.by('kim')), () => 'suggest').record;
  p.put(rejectSuggestion(asked, suggestions(asked)[0].v));
  const d = p.add('note', { title: 'Gone', body: 'x' });
  p.put(p.book.removal(d, p.by()));
  return { p, n, h, c, s, d };
}

test('a backup holds everything and comes back the same', () => {
  const { p, n, h } = full();
  const drafts = new Map([['new', { title: 'half a', body: 'thought', to: ['grok'], app: { id: 'a1', name: 'X' }, pinned: false, base: null }], [`note:${n.id}`, { body: 'more' }]]);
  const b = read(file(p, { unread: [h.id], drafts, at: 5 }));
  assert.deepEqual(b, { at: 5, me: p.me, people: p.book.people, records: all(p.book), unread: [h.id], drafts });
  const text = JSON.stringify(b.records);
  for (const s of ['Private plan', 'first', 'second', 'THE BRIEF', 'left', 'right', 'by Kim']) assert.ok(text.includes(s), s);
  assert.deepEqual(contents(b.records), { notes: 5, memory: 2 });
  // And merged into the phone it came from it changes nothing.
  const m = mergeBackup(p.book, { unread: [h.id], drafts }, b);
  assert.deepEqual([m.records, m.unread, m.drafts.size, m.added, m.updated], [[], [], 0, 0, 0]);
  assert.equal(m.people, p.book.people);
});

test('whatever Relay can hold, its backup can be read', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 60; round++) {
    const p = phone('Dana', [grok]);
    for (let i = 0; i < 25; i++) {
      const notes = p.book.all('note'), n = notes[rnd(notes.length || 1)];
      const act = n ? rnd(7) : 0;
      if (act === 0) p.add('note', { title: `n${i}`, body: 'x' });
      else if (act === 1 && dataOf(n)) p.put(edit(n, { body: `b${i}` }, p.by()));
      else if (act === 2 && dataOf(n)) p.put(mergeRecord(edit(n, { body: `l${i}` }, p.by()), edit(n, { body: `r${i}` }, p.by())));
      else if (act === 3 && dataOf(n)) p.put(p.book.removal(n, p.by()));
      else if (act === 4 && conflict(n)) p.put(resolve(n, { title: 'both', body: `m${i}` }, p.by()));
      else if (act === 5 && dataOf(n)) p.put(mergeAs(n, edit(n, { body: `s${i}` }, p.by('grok')), () => 'suggest').record);
      else if (act === 6 && suggestions(n).length) { const v = suggestions(n)[0].v; p.put(rnd(2) ? acceptSuggestion(n, v) : rejectSuggestion(n, v)); }
    }
    assert.deepEqual(read(file(p)).records, all(p.book));
  }
});

test('merging a backup: what changed on both sides keeps both texts, and doing it again changes nothing', () => {
  const p = phone('Dana', [grok]);
  const a = p.add('note', { title: 'A', body: 'old' }), b = p.add('note', { title: 'B', body: 'old' }), gone = p.add('note', { title: 'C', body: 'x' });
  const other = phone('Dana', [grok]);
  merge(other, read(file(p)));
  assert.deepEqual(all(other.book), all(p.book), 'a new phone gets the lot');

  other.put(edit(other.get(a.id), { body: 'from the other phone' }, other.by()));
  other.put(edit(other.get(b.id), { body: 'newer' }, other.by()));
  const extra = other.add('note', { title: 'D', body: 'new' });
  p.put(edit(a, { body: 'from this phone' }, p.by()));
  p.put(p.book.removal(gone, p.by()));

  const back = read(file(other));
  const m = merge(p, back);
  assert.deepEqual([m.added, m.updated, m.conflicts], [1, 2, 1]);
  assert.deepEqual(conflict(p.get(a.id)).map(x => x.data.body), ['from this phone', 'from the other phone']);
  assert.equal(dataOf(p.get(b.id)).body, 'newer');
  assert.ok(isDeleted(p.get(gone.id)), 'deleted here, and an old backup does not undo it');
  assert.ok(p.get(extra.id));
  const again = mergeBackup(p.book, {}, back);
  assert.equal(again.records.length, 0);
});

test('suggestions still waiting come along, and ones turned down stay down', () => {
  const { p, s } = full();
  const next = phone('Dana');
  merge(next, read(file(p)));
  assert.equal(suggestions(next.get(s.id))[0].data.body, 'by Kim');
  const old = read(file(p));
  p.put(rejectSuggestion(p.get(s.id), suggestions(p.get(s.id))[0].v));
  merge(p, old);
  assert.equal(suggestions(p.get(s.id)).length, 0);
});

test("a backup from the owner's other phone: the two owners are one, and people keep their roles", () => {
  const { p, h } = full();
  const other = new Book({ me: 'me2', people: [person({ id: 'me2', name: 'You', kind: 'human', role: 'owner' }), person({ id: 'g2', name: 'grok', kind: 'agent', role: 'agent' })] });
  const m = mergeBackup(other, {}, read(file(p)));
  other.setPeople(m.people); other.put(m.records);
  assert.ok(other.isMe(p.me));
  assert.equal(other.person('grok').id, 'g2');
  assert.equal(other.person(dataOf(other.get(h.id)).recipient).name, 'grok');
  const kim = other.person('kim');
  assert.deepEqual([kim.role, kim.gone, kim.was, kim.guest], ['reviewer', true, ['Kimmy'], undefined]);
  assert.equal(mergeBackup(other, {}, read(file(p))).people, other.people, 'once');
});

test('read marks and drafts: new ones come along, and what happened here since then stays', () => {
  const { p, n, h, c } = full();
  const b = read(file(p, { unread: [h.id, c.id], drafts: new Map([['new', { body: 'old draft' }], [`note:${n.id}`, { body: 'long since saved' }]]) }));
  const here = mergeBackup(p.book, { unread: [], drafts: new Map([['new', { body: 'mine' }]]) }, b);
  assert.deepEqual([here.unread, [...here.drafts]], [[], []]);
  const fresh = mergeBackup(phone('Dana').book, {}, b);
  assert.deepEqual([fresh.unread, [...fresh.drafts.keys()]], [[h.id, c.id], ['new', `note:${n.id}`]]);
});

test('a damaged or strange backup is refused as a whole, with the reason', () => {
  const { p } = full();
  const bad = (change) => { const raw = file(p); const out = change(raw) ?? raw; const r = readBackup(out); assert.equal(r.ok, false, String(change)); return r.error; };
  for (const x of [null, 'text', [], 5, {}]) assert.equal(readBackup(x).ok, false);
  assert.match(bad(b => { b.version = 2; }), /newer Slipway/);
  bad(b => { b.version = '1'; });
  bad(b => { delete b.records; });
  bad(b => { b.people = {}; });
  bad(b => { b.me = 'nobody'; });
  bad(b => { b.people.push(b.people[0]); });
  bad(b => { b.people.push({ id: '../x', name: 'X' }); });
  bad(b => { b.people.push(null); });
  bad(b => { b.records.push(b.records[0]); });
  bad(b => { b.records.push({ id: 'x', type: 'script', versions: [] }); });
  bad(b => { b.records[1].versions[1].parents = ['nowhere']; });
  bad(b => { delete b.records[1].versions.at(-1).data; });
  bad(b => { b.records[1].versions.at(-1).data.body = 'x'.repeat(LIMITS.body + 1); });
  bad(b => { b.records[1].created = null; });
});

test('fields nobody knows are dropped, also from drafts', () => {
  const p = phone('Dana');
  p.add('note', { title: 't', body: 'b' });
  const raw = file(p);
  Object.assign(raw.records[0], { html: '<b>', extra: 1 });
  raw.records[0].versions[0].data.onclick = 'x';
  raw.people[0].token = 'x';
  raw.unread = ['not-here', 7, null];
  raw.drafts = { new: { body: 'ok', deep: { a: { b: 1 } }, list: [1, 2], fn: ['a'], n: 3 }, bad: 'text', ['k'.repeat(300)]: { body: 'x' } };
  const b = read(raw);
  assert.deepEqual(b.records, all(p.book));
  assert.ok(!('token' in b.people[0]));
  assert.deepEqual(b.unread, []);
  assert.deepEqual([...b.drafts], [['new', { body: 'ok', fn: ['a'], n: 3 }]]);
  assert.deepEqual([...read({ ...raw, drafts: 'x', unread: 5 }).drafts], []);
});

test('a note edited thousands of times can still be brought back', () => {
  const p = phone('Dana');
  const n = create('note', { title: 't', body: '' }, p.by());
  const versions = [...n.versions];
  for (let i = 0; i < LIMITS.versions + 10; i++) versions.push({ ...versions[0], v: `v${i}`, parents: [versions.at(-1).v], data: { ...versions[0].data, body: `${i}` } });
  p.book.put({ ...n, versions });
  assert.equal(history(read(file(p)).records[0]).length, LIMITS.versions + 11);
});
