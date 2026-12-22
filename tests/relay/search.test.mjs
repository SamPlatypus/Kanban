// Search over notes, handoffs, comments and memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { search } from '../../www/relay/core/search.js';
import { dataOf, edit } from '../../www/relay/core/records.js';
import { mergeRecord } from '../../www/relay/core/merge.js';
import { replaceEntry } from '../../www/relay/core/memory.js';
import { phone } from './helpers.mjs';

const app = { id: 'a1', name: 'Sprout Log' };
function filled() {
  const p = phone('Dana', [{ id: 'grok', name: 'Grok', kind: 'agent' }]);
  const s = p.add('space', { name: 'Launch' });
  const n = p.add('note', { title: 'Pricing plan', body: 'Three euros, once.', space: s.id, app });
  const c = p.add('comment', { note: n.id, kind: 'reply', body: 'Subscriptions earn more' }, p.by('grok', { how: 'pasted' }));
  const h = p.add('handoff', { title: 'Store text', goal: 'Write the listing', need: 'Pricing line', recipient: 'grok', code: 'RLY-7K3FQ' });
  const m = p.add('memory', { kind: 'decision', text: 'No ads, ever', scope: 'studio' });
  return { p, s, n, c, h, m };
}
const ids = (p, q, opts) => search(p.book, q, opts).hits.map(x => x.record.id);

test('every kind of record is found, and all words must match', () => {
  const { p, n, c, h, m } = filled();
  assert.deepEqual(ids(p, 'EUROS three'), [n.id]);
  assert.deepEqual(ids(p, 'euros weekly'), []);
  assert.deepEqual(ids(p, 'subscriptions'), [c.id]);
  assert.equal(search(p.book, 'subscriptions').hits[0].note, n.id, 'a comment leads to its note');
  assert.deepEqual(ids(p, 'no ads'), [m.id]);
  assert.deepEqual(ids(p, 'rly-7k3fq'), [h.id]);
  assert.deepEqual(ids(p, 'pricing'), [n.id, h.id], 'a match in the title comes first');
  assert.deepEqual(ids(p, '#pricing'), [n.id, h.id], 'a leading # is ignored, as on the board');
  assert.deepEqual(ids(p, '  '), []);
});

test('the names around a note count: its app, space and people', () => {
  const { p, n, c, h } = filled();
  assert.deepEqual(ids(p, 'sprout launch euros'), [n.id]);
  assert.deepEqual(ids(p, 'grok').sort(), [c.id, h.id].sort());
  assert.deepEqual(ids(p, 'grok', { types: ['handoff'] }), [h.id]);
});

test('an edit is found by its new text, both sides of a conflict are, and a deleted note is not', () => {
  const { p, n } = filled();
  const a = p.get(n.id);
  p.put(mergeRecord(edit(a, { body: 'Four euros' }, p.by()), edit(a, { body: 'Five euros' }, p.by())));
  assert.deepEqual(ids(p, 'three'), []);
  assert.deepEqual(ids(p, 'four'), [n.id]); assert.deepEqual(ids(p, 'five'), [n.id]);
  p.put(p.book.removal(p.get(n.id), p.by()));
  assert.deepEqual(ids(p, 'euros'), []);
  assert.deepEqual(ids(p, 'subscriptions'), [], "nor is a deleted note's comment");
});

test('a replaced memory entry can still be looked up', () => {
  const { p, m } = filled();
  p.put(replaceEntry(m, { text: 'One small banner' }, p.by()));
  assert.deepEqual(ids(p, 'ever'), [m.id]);
});

test('the snippet shows the match on one line, marked', () => {
  const p = phone('Dana');
  p.add('note', { title: 'Long', body: `${'before '.repeat(40)}\nthe Needle here\n${'after '.repeat(40)}` });
  const { snippet } = search(p.book, 'needle').hits[0];
  assert.deepEqual(snippet.filter(x => x.hit), [{ s: 'Needle', hit: true }]);
  const line = snippet.map(x => x.s).join('');
  assert.ok(line.startsWith('…') && line.endsWith('…') && !line.includes('\n') && line.length < 160, line);
  p.add('note', { title: 'İstanbul İİİ', body: 'x' });
  assert.equal(search(p.book, 'stanbul').total, 1, 'letters that change length in lower case do no harm');
});

test('2,000 notes with comments are searched in an instant', () => {
  const p = phone('Dana');
  const filler = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(30);
  for (let i = 0; i < 2000; i++) {
    const n = p.add('note', { title: `Note ${i}`, body: `${filler} word${i} end`, app: { id: `a${i % 30}`, name: `App ${i % 30}` } });
    p.add('comment', { note: n.id, body: `comment${i}` });
  }
  const first = performance.now();
  assert.equal(search(p.book, 'lorem word1999').total, 1);
  const cold = performance.now() - first, then = performance.now();
  for (let i = 0; i < 10; i++) search(p.book, `ipsum word${i}`);
  const warm = (performance.now() - then) / 10;
  assert.ok(cold < 500 && warm < 100, `first ${cold.toFixed(0)} ms, then ${warm.toFixed(0)} ms`);
  assert.equal(search(p.book, 'lorem').total, 2000);
  assert.equal(search(p.book, 'lorem').hits.length, 100);
  assert.ok(dataOf(p.book.live('note')[0]));
});
