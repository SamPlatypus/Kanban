// What the Relay view shows and in which order, looking back at versions,
// deleting with undo, spaces, drafts, and help with writing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { conflict, create, current, dataOf, edit, history, isDeleted } from '../../www/relay/core/records.js';
import { mergeRecord } from '../../www/relay/core/merge.js';
import { editions, inbox, inSpace, joined, notesFor, ownLines, previewOf, readDraft, removeNote, removeSpace, saveNote, shownSpace, titleOf, undoRemoval, wholeText } from '../../www/relay/core/notes.js';
import { insertBlock, markLines, nextItem, wrap } from '../../www/relay/core/compose.js';
import { accept, addReply, markSent, newHandoff } from '../../www/relay/core/handoff.js';
import { activeMemory, replaceEntry } from '../../www/relay/core/memory.js';
import { parse } from '../../www/relay/core/markdown.js';
import { json, phone } from './helpers.mjs';

const titles = (list) => list.map(x => x.data.title || x.data.name);
/** Two sides that changed the same version. */
function split(p, r, a, b) { return p.put(mergeRecord(edit(r, a, p.by()), edit(r, b, p.by('p-grok')))); }

test('the list: what needs the owner, then what waits on others, then the rest with pinned notes first', () => {
  const p = phone('Dana');
  const add = (title, more) => p.add('note', { title, ...more });
  add('old'); add('pinned', { pinned: true }); const read = add('unread'), two = add('two versions'); add('new');
  const h = (title, status) => p.add('handoff', { title, status });
  h('answered', 'review'); h('sent', 'waiting'); h('done', 'accepted');
  split(p, two, { body: 'mine' }, { body: 'theirs' });
  const said = add('said', { body: 'x' }), c = p.add('comment', { note: said.id, body: 'one' });
  const list = inbox(p.book, { unread: new Set([read.id, 'gone']) });
  assert.deepEqual(titles(list.needs), ['two versions', 'answered', 'unread']);
  assert.deepEqual(list.needs.map(x => x.why), [['conflict'], ['review'], ['unread']]);
  assert.deepEqual(titles(list.waiting), ['sent']);
  assert.deepEqual(titles(list.rest), ['pinned', 'said', 'done', 'new', 'old'], 'a new comment brings a note up');
  assert.equal(list.rest[1].comments, 1);
  split(p, c, { body: 'a' }, { body: 'b' });
  assert.deepEqual(titles(inbox(p.book).needs), ['said', 'two versions', 'answered'], 'a comment with two versions needs the owner too');
  p.put(removeNote(p.book, two.id, p.by()));
  assert.ok(!titles(inbox(p.book).needs).includes('two versions'));
});

test('a brief that was sent is not a comment, and a merely suggested note is not listed', () => {
  const p = phone('Dana'), n = p.add('note', { title: 'n' });
  p.add('comment', { note: n.id, kind: 'sent', body: 'brief', via: 'share' });
  const { versions, ...rest } = create('note', { title: 'suggested' }, p.by());
  p.put({ ...rest, versions: [], suggested: versions });
  const { rest: list } = inbox(p.book);
  assert.deepEqual([titles(list), list[0].comments], [['n'], 0]);
});

test('one space at a time, notes of a space that is gone under General, and the notes of one app', () => {
  const p = phone('Dana'), s = p.add('space', { name: 'Client', private: true });
  p.add('note', { title: 'in', space: s.id, app: { id: 'hydra', name: 'Hydra' } }); p.add('note', { title: 'general' }); p.add('note', { title: 'lost', space: 'unknown' });
  assert.deepEqual(titles(inbox(p.book, { space: s.id }).rest), ['in']);
  assert.deepEqual(titles(inbox(p.book, { space: '' }).rest), ['lost', 'general']);
  assert.equal(shownSpace(p.book, { space: s.id }), s.id);
  assert.deepEqual(titles(notesFor(p.book, 'hydra')), ['in']);
  split(p, s, { name: 'A' }, { name: 'B' });
  assert.deepEqual(titles(inbox(p.book).needs), ['A'], 'a space with two names needs the owner');
  assert.equal(inbox(p.book, { space: s.id }).needs.length, 0);
});

test('a note without a title is called by its first line, and the preview does not repeat it', () => {
  assert.equal(titleOf({ title: 'T', body: 'x' }), 'T');
  assert.equal(titleOf({ title: '', body: '\n## Plan **B**\n- [ ] one' }), 'Plan B');
  assert.equal(titleOf({ title: '', body: '  ' }), 'Untitled');
  assert.ok(titleOf({ title: '', body: 'word '.repeat(100) }).length <= 80);
  assert.equal(previewOf({ title: '', body: '## Plan\n- [ ] one\n- [x] two' }), '○ one ✓ two');
  assert.equal(previewOf({ title: 'T', body: 'a\n\nb' }), 'a b');
  assert.ok(previewOf({ title: 'T', body: 'word '.repeat(500) }).length <= 160);
});

test('looking back skips versions that only ticked a box or pinned the note', () => {
  const p = phone('Dana');
  let r = p.add('note', { title: 'T', body: '- [ ] a\n- [ ] b' });
  for (const patch of [{ body: '- [x] a\n- [ ] b' }, { pinned: true }, { body: '- [x] a\n- [X] b' }, { body: '- [x] a\n- [X] b\n\nmore' }, { title: 'U' }]) r = edit(r, patch, p.by());
  assert.equal(history(r).length, 6);
  assert.deepEqual(editions(r).map(v => [v.data.title, v.data.body]), [['U', '- [x] a\n- [X] b\n\nmore'], ['T', '- [x] a\n- [X] b\n\nmore'], ['T', '- [x] a\n- [X] b']]);
});

test('two versions: the lines that differ, and one text made of both', () => {
  assert.deepEqual(ownLines('a\n\n b\nc', ['a\nb\nd']).filter(l => l.own).map(l => l.s), ['c']);
  assert.deepEqual(ownLines('a\nb', ['a\nb', 'a']).filter(l => l.own).map(l => l.s), ['b'], 'missing in one of the others is enough');
  const p = phone('Dana'), r = split(p, p.add('note', { title: 'T', body: 'x' }), { body: 'mine', title: 'M' }, { body: 'theirs' });
  const d = joined(conflict(r));
  assert.deepEqual([d.title, d.body], ['M', 'mine\n\n---\n\ntheirs']);
  assert.equal(joined([{ deleted: true, data: {} }, conflict(r)[1]]).body, 'theirs');
});

test('deleting a note takes its comments along, and undo brings back all of it, earlier versions too', () => {
  const p = phone('Dana');
  let r = p.add('note', { title: 'T', body: 'one' });
  r = p.put(edit(r, { body: 'two' }, p.by()));
  const c = p.add('comment', { note: r.id, body: 'said' });
  const before = [r, c];
  p.put(removeNote(p.book, r.id, p.by()));
  assert.ok(isDeleted(p.get(r.id)) && isDeleted(p.get(c.id)));
  assert.ok(!p.dump().includes('said') && !p.dump().includes('two'), 'no text is left behind');
  const back = undoRemoval(p.book, before, p.by());
  p.put(back);
  assert.equal(dataOf(p.get(r.id)).body, 'two');
  assert.equal(p.book.thread(r.id).length, 1);
  assert.deepEqual(history(p.get(r.id)).map(v => v.data.body), ['two', 'two', 'one']);
  assert.equal(mergeRecord(p.get(r.id), json(r)), p.get(r.id), 'an old copy adds nothing after that');
});

test('deleting a space: its notes move to General or go along, also from the other side of a conflict', () => {
  for (const withNotes of [false, true]) {
    const p = phone('Dana'), s = p.add('space', { name: 'S' }), a = p.add('note', { title: 'a', space: s.id });
    const b = split(p, p.add('note', { title: 'b' }), { body: 'here' }, { space: s.id }), c = p.add('note', { title: 'c' });
    assert.deepEqual(inSpace(p.book, s.id).map(r => r.id), [a.id, b.id]);
    p.put(removeSpace(p.book, s.id, p.by(), { withNotes }));
    assert.ok(isDeleted(p.get(s.id)) && dataOf(p.get(c.id)));
    assert.equal(isDeleted(p.get(a.id)), withNotes);
    if (withNotes) continue;
    assert.equal(dataOf(p.get(a.id)).space, '');
    assert.deepEqual((conflict(p.get(b.id)) || [current(p.get(b.id))]).map(h => h.data.space), ['', '']);
    assert.equal(p.book.isPrivate(p.get(b.id)), false);
  }
});

test('a draft from a file fills in only fields of the right kind', () => {
  const start = { title: '', body: 'b', to: [], app: null, by: 'me' };
  assert.deepEqual(readDraft(undefined, start), start);
  assert.deepEqual(readDraft({ title: 'T', body: 5, to: 'x', app: { id: 'a', name: 'A' }, by: null, more: 1 }, start), { ...start, title: 'T', app: { id: 'a', name: 'A' } });
});

test('pinning a note or sharing a handoff while it is being edited is not a second version', () => {
  const p = phone('Dana', GROK), r = p.add('note', { title: 'T', body: 'one' }), h = handoff(p, { title: 'H', goal: 'G' });
  p.put(edit(r, { pinned: true }, p.by()));
  p.put(markSent(p.book, h.id, { text: 'brief', via: 'share' }, p.by()));
  const note = saveNote(p.book, r.id, { title: 'T', body: 'two' }, p.by(), r.versions[0].v).record;
  const later = saveNote(p.book, h.id, { title: 'H', goal: 'G2' }, p.by(), h.versions[0].v).record;
  assert.deepEqual([conflict(note), conflict(later)], [null, null]);
  assert.deepEqual([dataOf(note).body, dataOf(note).pinned, dataOf(later).goal, dataOf(later).status], ['two', true, 'G2', 'waiting']);
});

test('saving over an older version keeps both; over a deleted note it makes a new one', () => {
  const p = phone('Dana'), r = p.add('note', { title: 'T', body: 'one' }), base = current(r).v;
  p.put(edit(r, { body: 'two' }, p.by()));
  const late = saveNote(p.book, r.id, { body: 'late' }, p.by(), base);
  assert.ok(!late.anew);
  assert.deepEqual(conflict(late.record).map(h => h.data.body).sort(), ['late', 'two']);
  p.put(removeNote(p.book, r.id, p.by()));
  const saved = saveNote(p.book, r.id, { title: 'T', body: 'late' }, p.by(), base);
  assert.ok(saved.anew && saved.record.id !== r.id && dataOf(saved.record).body === 'late');
  assert.throws(() => saveNote(p.book, null, { title: 'x'.repeat(201), body: '' }, p.by()), /too long/);
});

// ---------------- writing ----------------
/** Apply an edit to a text where | marks the caret and [ ] the selection is given by two |. */
function type(marked, fn) {
  const [a, b, c] = marked.split('|');
  const src = a + b + (c ?? ''), start = a.length, end = c === undefined ? start : start + b.length;
  const e = fn(src, start, end);
  if (!e) return null;
  const out = src.slice(0, e.from) + e.text + src.slice(e.to);
  return e.start === e.end ? `${out.slice(0, e.start)}|${out.slice(e.start)}` : `${out.slice(0, e.start)}|${out.slice(e.start, e.end)}|${out.slice(e.end)}`;
}

test('Enter goes on with a list, and ends it on an empty item', () => {
  const enter = (s) => type(s, nextItem);
  assert.equal(enter('- a|'), '- a\n- |');
  assert.equal(enter('x\n  - [x] a|b'), 'x\n  - [x] a\n  - [ ] |b');
  assert.equal(enter('9. a|'), '9. a\n10. |');
  assert.equal(enter('- a\n- [ ] |\nb'), '- a\n|\nb');
  for (const s of ['plain|', '|- a', '-a|', '']) assert.equal(enter(s.includes('|') ? s : '|'), null, s);
});

test('the writing buttons switch a mark on and off', () => {
  const mark = (s, kind) => type(s, (...a) => markLines(...a, kind));
  assert.equal(mark('buy| milk', 'check'), '- [ ] buy| milk');
  assert.equal(mark('- [ ] buy| milk', 'check'), 'buy| milk');
  assert.equal(mark('- buy| milk', 'check'), '- [ ] buy| milk');
  assert.equal(mark('- [x] buy| milk', 'list'), '- buy| milk');
  assert.equal(mark('|', 'list'), '- |');
  assert.equal(mark('x\n|a\n\nb\n|c', 'list'), 'x\n|- a\n\n- b|\nc');
  assert.equal(mark('### a|', 'heading'), 'a|');
  assert.equal(mark('a|', 'heading'), '## a|');
  const bold = (s) => type(s, (...a) => wrap(...a, '**'));
  assert.equal(bold('a |b| c'), 'a **|b|** c');
  assert.equal(bold('a **|b|** c'), 'a |b| c');
  assert.equal(bold('|'), '**|**');
});

test('a table and a section are inserted as Markdown that Relay reads', () => {
  const insert = (s, kind) => type(s, (...a) => insertBlock(...a, kind));
  assert.equal(insert('a|', 'table'), 'a\n\n| |Column| | Column |\n| --- | --- |\n|  |  |\n');
  const plain = (s) => s.replaceAll('|', '');
  assert.deepEqual(parse(insert('a|b', 'table').replace('| |Column|', '| Column')).map(b => b.t), ['para', 'table', 'para']);
  const section = parse(plain(insert('a\n|- one\n- two|\nb', 'section')));
  assert.deepEqual(section.map(b => b.t), ['para', 'details', 'para']);
  assert.deepEqual(section[1].blocks.map(b => b.t), ['list']);
});

// ---------------- handoffs and memory in the same places ----------------
const GROK = [{ id: 'grok', name: 'Grok', kind: 'agent' }];
const handoff = (p, d) => p.put(newHandoff(p.book, { recipient: 'grok', ...d }, p.by()));

test('a handoff is called by its title or by what it says first', () => {
  const p = phone('Dana', GROK), d = (x) => dataOf(handoff(p, x));
  assert.equal(titleOf(d({ title: 'Store text', goal: 'Get listed' })), 'Store text');
  assert.equal(titleOf(d({ need: '- [ ] A **short** text\nand more' })), titleOf({ body: '- [ ] A **short** text' }));
  assert.equal(titleOf(d({})), 'Untitled');
  assert.equal(previewOf(d({ title: 'Store text', goal: 'Get listed', need: 'Words' })), 'Words', 'what is asked says more than what it is for');
  assert.equal(titleOf(d({ goal: 'Get listed', need: 'Words' })), 'Words');
  assert.equal(wholeText(d({ goal: 'Get listed\n', need: 'Words' })), '## Goal\nGet listed\n\n## What is needed\nWords');
  assert.equal(titleOf({ text: 'The app is free\nfor now' }), 'The app is free');
});

test("looking back at a handoff skips the steps of its life, and shows what was written", () => {
  const p = phone('Dana', GROK), h = handoff(p, { title: 'Store text', goal: 'Get listed' });
  p.put(markSent(p.book, h.id, { text: 'brief', via: 'share' }, p.by()));
  p.put(addReply(p.book, h.id, 'Done!', p.by('grok')).records);
  p.put(edit(p.get(h.id), { goal: 'Get listed by May' }, p.by()));
  p.put(accept(p.book, h.id, p.by()));
  assert.deepEqual(editions(p.get(h.id)).map(v => v.data.goal), ['Get listed by May', 'Get listed']);
});

test('two versions of a handoff or an entry become one text of both, part by part', () => {
  const p = phone('Dana', GROK), h = handoff(p, { title: 'T', goal: 'Same', need: 'One', done: '' });
  const two = mergeRecord(edit(h, { need: 'Two' }, p.by()), edit(h, { need: 'Three', done: 'New' }, p.by()));
  const d = joined(conflict(two));
  assert.deepEqual([d.goal, d.need, d.done], ['Same', 'Two\n\n---\n\nThree', 'New'], 'an empty side adds nothing');
  const m = p.add('memory', { text: 'A' });
  assert.equal(joined(conflict(mergeRecord(edit(m, { text: 'B' }, p.by()), edit(m, { text: 'C' }, p.by())))).text, 'B\n\n---\n\nC');
});

test('memory is listed only where it needs a choice, once', () => {
  const p = phone('Dana'), a = p.add('memory', { text: 'A' }), other = p.add('memory', { text: 'X' }), s = p.add('space', { name: 'S' });
  const needs = (opts) => inbox(p.book, opts).needs.map(x => x.data.text);
  assert.deepEqual(needs(), []);
  p.put(replaceEntry(a, { text: 'B' }, p.by())); p.put(replaceEntry(a, { text: 'C' }, p.by()));
  assert.equal(needs().length, 1, 'two entries for the same one are one thing to choose');
  p.put(mergeRecord(edit(other, { text: 'Y' }, p.by()), edit(other, { text: 'Z' }, p.by())));
  assert.deepEqual(needs().length, 2);
  assert.deepEqual(needs({ space: s.id }), [], 'not in the list of one space');
});

test("deleting a space: its memory applies to the whole studio, or goes along", () => {
  for (const withNotes of [false, true]) {
    const p = phone('Dana', GROK), s = p.add('space', { name: 'S', private: true }), t = p.add('space', { name: 'T' });
    const m = p.add('memory', { text: 'Ours', scope: 'space', space: s.id }), h = handoff(p, { title: 'H', space: s.id });
    const old = p.add('memory', { text: 'Old', scope: 'space', space: s.id }); p.put(replaceEntry(old, { text: 'New', scope: 'studio' }, p.by()));
    const theirs = p.add('memory', { text: 'Theirs', scope: 'space', space: t.id });
    const before = removeSpace(p.book, s.id, p.by(), { withNotes }).map(r => p.get(r.id));
    p.put(removeSpace(p.book, s.id, p.by(), { withNotes }));
    assert.equal(dataOf(p.get(theirs.id)).space, t.id);
    if (withNotes) {
      assert.ok([m, h, old].every(r => isDeleted(p.get(r.id))));
      assert.ok(p.book.isPrivate(p.get(m.id)), 'the deletion of something private stays private');
      p.put(undoRemoval(p.book, before, p.by()));
      assert.deepEqual([dataOf(p.get(m.id)).text, dataOf(p.get(m.id)).space, dataOf(p.get(h.id)).title], ['Ours', s.id, 'H']);
    } else {
      assert.deepEqual([dataOf(p.get(m.id)).scope, dataOf(p.get(m.id)).space, dataOf(p.get(h.id)).space], ['studio', '', '']);
      assert.ok(!activeMemory(p.book).some(r => r.id === old.id), 'a replaced entry stays replaced');
    }
  }
});

test('typing over a handoff that was deleted meanwhile makes a new one, with a code of its own', () => {
  const p = phone('Dana', GROK), h = handoff(p, { title: 'H' }), base = h.versions[0].v;
  const make = (d, m) => newHandoff(p.book, d, m);
  assert.equal(saveNote(p.book, h.id, { goal: 'G' }, p.by(), base, make).record.id, h.id);
  p.put(p.book.removal(h, p.by()));
  const { record, anew } = saveNote(p.book, h.id, { title: 'H', goal: 'G' }, p.by(), base, make);
  assert.ok(anew && record.type === 'handoff' && dataOf(record).code && dataOf(record).code !== dataOf(h).code);
});
