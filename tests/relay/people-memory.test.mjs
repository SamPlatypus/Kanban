// People following the board's names, authorship, and the shared memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { authorLine, removePerson, renamePerson, syncRoster, verdictFor } from '../../www/relay/core/people.js';
import { activeMemory, keepAll, memoryFor, newerEntries, olderEntries, replaceEntry, rivals, scopeFrom, settle } from '../../www/relay/core/memory.js';
import { dataOf, edit } from '../../www/relay/core/records.js';
import { mergeRecord } from '../../www/relay/core/merge.js';
import { phone } from './helpers.mjs';

const agent = (name) => ({ name, kind: 'agent', role: 'agent', skills: [] });
const owner = (name = 'You') => ({ name, kind: 'human', role: 'owner', skills: [] });
const find = (people, name) => people.find(p => p.name === name);

test("the board's people get lasting ids; the owner is known by role, not by name", () => {
  const a = syncRoster([], [owner(), agent('Claude'), agent('Grok')], 'me');
  assert.equal(find(a, 'You').id, 'me');
  assert.equal(syncRoster(a, [owner(), agent('Claude'), agent('Grok')], 'me'), a, 'nothing new, nothing written');
  const b = syncRoster(a, [owner('Dana'), agent('grok'), agent('Claude')], 'me');
  assert.equal(find(b, 'Dana').id, 'me');
  assert.equal(find(b, 'grok').id, find(a, 'Grok').id);
  assert.equal(b.length, 3);
});

test('odd names from the free-text field do not add someone new on every start', () => {
  const roster = [owner(), agent('  v0   by  Vercel '), agent('x'.repeat(300)), agent('   ')];
  const a = syncRoster([], roster, 'me');
  assert.equal(a.length, 3);
  assert.equal(syncRoster(a, roster, 'me'), a);
});

test('a rename keeps the person, and undoing it on the board does too', () => {
  const a = syncRoster([], [owner(), agent('Grok')], 'me'), id = find(a, 'Grok').id;
  const b = syncRoster(renamePerson(a, 'Grok', 'Grok 4', 'me'), [owner(), agent('Grok 4')], 'me');
  assert.equal(find(b, 'Grok 4').id, id);
  assert.equal(b.length, 2);
  const c = syncRoster(b, [owner(), agent('Grok')], 'me'); // the board's undo says nothing about a rename
  assert.equal(find(c, 'Grok').id, id);
  assert.equal(c.length, 2);
});

test('renaming someone to a name that exists makes them one person, and both ids still work', () => {
  const p = phone('Dana', [{ id: 'g1', name: 'Grok', kind: 'agent' }, { id: 'g2', name: 'Grok 4', kind: 'agent' }]);
  p.book.setPeople(renamePerson(p.book.people, 'Grok', 'Grok 4', p.me));
  assert.equal(p.book.people.length, 2);
  assert.equal(p.book.person('g1'), p.book.person('g2'));
});

test('removing someone keeps their notes and their name; the owner is never removed', () => {
  const p = phone('Dana', [{ id: 'g1', name: 'Grok', kind: 'agent' }]);
  const n = p.add('note', { title: 'By Grok', body: 'x' }, p.by('g1', { how: 'pasted' }));
  p.book.setPeople(removePerson(p.book.people, 'Grok', p.me));
  assert.equal(p.book.person('g1').gone, true);
  assert.ok(p.book.live('note').includes(n));
  assert.equal(authorLine(n.versions[0], id => p.book.person(id), p.me), 'Grok, pasted by you');
  assert.equal(removePerson(p.book.people, 'Dana', p.me), p.book.people);
  const back = syncRoster(p.book.people, [owner('Dana'), agent('Grok')], p.me);
  assert.equal(back.find(x => x.id === 'g1').gone, undefined);
});

test('someone known only from a packet is not marked as gone', () => {
  const people = [{ id: 'k', name: 'Kim', kind: 'human', role: 'reviewer', skills: [], aliases: [], guest: true }];
  assert.equal(find(syncRoster(people, [owner()], 'me'), 'Kim').gone, undefined);
});

test('the author line says who wrote it and who put it in', () => {
  const p = phone('Dana', [{ id: 'g', name: 'Grok', kind: 'agent' }, { id: 's', name: 'Sam', kind: 'human' }]);
  const say = (by, entered, how) => authorLine({ by, entered, how }, id => p.book.person(id), p.me);
  assert.equal(say('g', p.me, 'pasted'), 'Grok, pasted by you');
  assert.equal(say('g', p.me, 'shared'), 'Grok, shared in by you');
  assert.equal(say('g', 's', 'typed'), 'Grok, added by Sam');
  assert.equal(say(p.me, p.me, 'typed'), 'You');
  assert.equal(say('s', 's', 'typed'), 'Sam');
  assert.equal(say('ghost', 'ghost', 'typed'), 'Someone');
});

test("roles mean what they mean in Schedule: observers are read-only", () => {
  assert.deepEqual(['owner', 'collaborator', 'reviewer', 'agent', 'observer', 'nonsense'].map(verdictFor), ['apply', 'apply', 'suggest', 'suggest', 'refuse', 'suggest']);
});

test('memory applies to the studio, a space or an app; a replaced entry is out for good', () => {
  const p = phone('Dana');
  const app = { id: 'a1', name: 'Sprout Log' }, s = p.add('space', { name: 'Launch' });
  const add = (text, more) => p.add('memory', { text, ...more });
  add('Studio fact', { kind: 'fact', scope: 'studio' });
  add('Space plan', { kind: 'plan', scope: 'space', space: s.id });
  const old = add('Free app', { kind: 'decision', scope: 'app', app });
  add('Other app', { kind: 'decision', scope: 'app', app: { id: 'a2', name: 'Tab Splitter' } });
  const texts = (where) => memoryFor(p.book, where).map(r => dataOf(r).text);
  assert.deepEqual(texts({ app, space: s.id }), ['Free app', 'Space plan', 'Studio fact'], 'decisions first');
  assert.deepEqual(texts({ app: null, space: '' }), ['Studio fact']);

  const next = p.put(replaceEntry(old, { text: 'Paid app' }, p.by()));
  assert.deepEqual(texts({ app, space: '' }), ['Paid app', 'Studio fact']);
  assert.ok(p.get(old.id), 'the old one is still there to look up');
  p.put(p.book.removal(next, p.by()));
  assert.deepEqual(texts({ app, space: '' }), ['Studio fact'], 'deleting the newer one does not bring the old one back');
});

test('two entries that replaced the same one are pointed out', () => {
  const p = phone('Dana'), old = p.add('memory', { text: 'A', scope: 'studio' });
  p.put(replaceEntry(old, { text: 'B' }, p.by()));
  assert.deepEqual(rivals(p.book), []);
  p.put(replaceEntry(old, { text: 'C' }, p.by()));
  assert.deepEqual(rivals(p.book)[0].map(r => dataOf(r).text).sort(), ['B', 'C']);
  assert.equal(activeMemory(p.book).length, 2);
});

test('choosing between them keeps the others in the history, or keeps all in force', () => {
  for (const all of [false, true]) {
    const p = phone('Dana'), old = p.add('memory', { text: 'A' });
    for (const text of ['B', 'C', 'D']) p.put(replaceEntry(old, { text }, p.by()));
    const [list] = rivals(p.book), c = list.find(r => dataOf(r).text === 'C');
    p.put(all ? keepAll(list, p.by()) : settle(list, c, p.by()));
    assert.deepEqual(rivals(p.book), []);
    assert.deepEqual(activeMemory(p.book).map(r => dataOf(r).text).sort(), all ? ['B', 'C', 'D'] : ['C'], 'and never the one they replaced');
    if (!all) assert.deepEqual(olderEntries(p.book, p.get(c.id)).map(r => dataOf(r).text).sort(), ['A', 'B', 'D']);
  }
});

test('two phones that choose the opposite way ask again, and lose nothing', () => {
  const p = phone('Dana'), old = p.add('memory', { text: 'A' });
  const b = p.put(replaceEntry(old, { text: 'B' }, p.by())), c = p.put(replaceEntry(old, { text: 'C' }, p.by())), [list] = rivals(p.book);
  const here = settle(list, b, p.by()), there = settle(list, c, p.by());
  for (const r of [...here, ...there]) p.put(mergeRecord(p.get(r.id), r));
  const texts = () => activeMemory(p.book).map(r => dataOf(r).text).sort();
  assert.deepEqual(texts(), ['B', 'C'], 'not neither of them, and not the old one');
  const [again] = rivals(p.book);
  assert.equal(again.length, 2);
  p.put(settle(again, p.get(c.id), p.by()));
  assert.deepEqual([texts(), rivals(p.book)], [['C'], []]);
  assert.deepEqual(olderEntries(p.book, p.get(c.id)).map(r => dataOf(r).text), ['B', 'A']);
});

test('an entry knows what it replaced and what replaced it, also around a gap or a loop', () => {
  const p = phone('Dana'), a = p.add('memory', { text: 'A' }), b = p.put(replaceEntry(a, { text: 'B' }, p.by())), c = p.put(replaceEntry(b, { text: 'C' }, p.by()));
  const older = (r) => olderEntries(p.book, r).map(x => dataOf(x).text);
  assert.deepEqual([older(c), older(a)], [['B', 'A'], []]);
  assert.deepEqual(newerEntries(p.book, a.id).map(r => r.id), [b.id]);
  p.put(edit(p.get(a.id), { replaces: c.id }, p.by()));
  assert.deepEqual(older(c), ['B', 'A'], 'a loop ends');
  p.put(p.book.removal(p.get(b.id), p.by()));
  assert.deepEqual(older(c), ['A'], 'a deleted entry has nothing to show, and does not hide the ones before it');
});

test('memory saved from a private note stays in its space unless the owner says otherwise', () => {
  const p = phone('Dana'), s = p.add('space', { name: 'Mine', private: true }), app = { id: 'a1', name: 'X' };
  assert.deepEqual(scopeFrom(p.book, p.add('note', { title: 'n', space: s.id, app })), { scope: 'space', space: s.id, app: null });
  assert.equal(scopeFrom(p.book, p.add('note', { title: 'n', app })).scope, 'app');
  assert.equal(scopeFrom(p.book, p.add('note', { title: 'n' })).scope, 'studio');
});
