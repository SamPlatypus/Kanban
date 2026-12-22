// Records and merging: versions, conflicts, deletions, suggestions.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanRecord, conflict, create, current, dataOf, edit, heads, history, isDeleted, remove, resolve, restore,
} from '../../www/relay/core/records.js';
import { acceptSuggestion, mergeAs, mergeRecord, rejectSuggestion, suggestions } from '../../www/relay/core/merge.js';
import { RelayError } from '../../www/relay/core/util.js';
import { json, T0 } from './helpers.mjs';

const me = { by: 'p-dana', at: T0 };
const sam = { by: 'p-sam', at: T0 - 9e8 }; // a phone whose clock is days behind
const note = (body = 'one') => create('note', { title: 'Plan', body }, me);
const bodies = (r) => heads(r).map(h => h.data.body).sort();

test('an edit is a new version, and the earlier one is kept', () => {
  const a = note(), b = edit(a, { body: 'two' }, me);
  assert.equal(dataOf(b).body, 'two');
  assert.equal(dataOf(b).title, 'Plan', 'fields not edited stay');
  assert.deepEqual(history(b).map(x => x.data.body), ['two', 'one']);
  assert.equal(dataOf(a).body, 'one', 'the old record object is untouched');
  assert.equal(edit(b, { body: 'two' }, me), b, 'saving without a change adds no version');
});

test('an update from the other phone is taken, whatever the clocks say', () => {
  const a = note(), theirs = edit(a, { body: 'two' }, sam);
  const merged = mergeRecord(a, theirs);
  assert.equal(dataOf(merged).body, 'two');
  assert.equal(conflict(merged), null);
  assert.equal(mergeRecord(merged, a), merged, 'the old copy coming back changes nothing');
});

test('edits on both sides are a conflict that keeps both texts, until the owner chooses', () => {
  const a = note(), mine = edit(a, { body: 'mine' }, me), theirs = edit(a, { body: 'theirs' }, sam);
  const m = mergeRecord(mine, theirs);
  assert.deepEqual(conflict(m).map(h => h.data.body), ['mine', 'theirs']);
  assert.equal(dataOf(m).body, 'mine', "this phone's side stays in front");
  assert.deepEqual(bodies(mergeRecord(theirs, mine)), bodies(m), 'the same two sides on the other phone');

  const later = edit(m, { body: 'mine, again' }, me);
  assert.deepEqual(conflict(later).map(h => h.data.body), ['mine, again', 'theirs'], 'editing one side does not drop the other');

  const done = resolve(later, conflict(later)[1].data, me);
  assert.equal(conflict(done), null);
  assert.equal(dataOf(done).body, 'theirs');
  assert.ok(history(done).some(x => x.data.body === 'mine, again'), 'the side not chosen is in the history');
  assert.equal(dataOf(mergeRecord(theirs, done)).body, 'theirs', 'the choice reaches the other phone as an update');
  assert.equal(conflict(mergeRecord(theirs, done)), null);
});

test('the same change on both sides is no conflict, and the next edit joins them', () => {
  const a = note(), m = mergeRecord(edit(a, { body: 'same' }, me), edit(a, { body: 'same' }, sam));
  assert.equal(heads(m).length, 2);
  assert.equal(conflict(m), null);
  assert.equal(heads(edit(m, { body: 'next' }, me)).length, 1);
});

test('saving an editor that was opened before an update arrived is a conflict, not an overwrite', () => {
  const a = note(), base = current(a).v;
  const updated = mergeRecord(a, edit(a, { body: 'theirs' }, sam));
  const saved = edit(updated, { body: 'typed meanwhile' }, me, base);
  assert.deepEqual(conflict(saved).map(h => h.data.body), ['typed meanwhile', 'theirs']);
});

test('a deleted note stays deleted when an old copy comes back, and its text does not return', () => {
  const a = edit(note('secret'), { body: 'secret two' }, me);
  const gone = remove(a, me);
  assert.ok(isDeleted(gone));
  assert.ok(!JSON.stringify(gone).includes('secret'), 'the text is gone from every version');
  assert.equal(mergeRecord(gone, a), gone);
  assert.ok(isDeleted(mergeRecord(a, gone)), 'the deletion reaches the other phone');
  assert.ok(JSON.stringify(mergeRecord(a, gone)).includes('secret'), 'which keeps the text in its history, to bring it back');
  assert.equal(remove(gone, me), gone);
  assert.equal(dataOf(restore(gone, dataOf(a), me)).body, 'secret two');
});

test('merging a full copy twice adds nothing the second time, also when it brought a deleted note back', () => {
  const a = edit(note(), { body: 'two' }, me), gone = remove(a, me);
  const theirs = edit(a, { body: 'three' }, sam); // with the text of every version, as in a backup
  const once = mergeRecord(gone, theirs);
  assert.deepEqual(history(once).map(x => x.data.body), ['three', 'two', 'one']);
  assert.equal(mergeRecord(once, theirs), once);
});

test('deleted here and edited there: the edit survives, and the owner chooses', () => {
  const a = note(), gone = remove(a, me), edited = edit(a, { body: 'still working on this' }, sam);
  const m = mergeRecord(gone, edited);
  assert.ok(!isDeleted(m));
  assert.equal(dataOf(m).body, 'still working on this');
  assert.equal(conflict(m).length, 2);
});

test('merging gives the same result in any order, any number of times', () => {
  let seed = 7;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  for (let round = 0; round < 200; round++) {
    const start = note('start');
    const phones = [start, start, start];
    const written = new Set(['start']);
    for (let step = 0; step < 12; step++) {
      const i = rnd(3), j = rnd(3), r = phones[i];
      if (rnd(3) === 0) { phones[i] = mergeRecord(r, phones[j]); continue; }
      if (isDeleted(r)) continue;
      if (rnd(12) === 0) { phones[i] = remove(r, me); continue; }
      const body = `r${round} s${step}`;
      written.add(body);
      phones[i] = conflict(r) && rnd(2) ? resolve(r, { title: 'Plan', body }, me) : edit(r, { body }, me);
    }
    const [a, b, c] = phones;
    const all = [mergeRecord(mergeRecord(a, b), c), mergeRecord(c, mergeRecord(b, a)), mergeRecord(mergeRecord(b, c), a)];
    const ids = (r) => heads(r).map(h => `${h.v} ${h.deleted ? 'deleted' : h.data.body}`).sort();
    assert.deepEqual(ids(all[1]), ids(all[0]));
    assert.deepEqual(ids(all[2]), ids(all[0]));
    for (const x of phones) {
      // Merged once more, a copy may at most bring back text for an earlier version. After that it adds nothing.
      const again = mergeRecord(all[0], x);
      assert.deepEqual(ids(again), ids(all[0]));
      assert.equal(mergeRecord(again, x), again);
    }
    assert.ok(heads(all[0]).every(h => h.deleted || written.has(h.data.body)));
    cleanRecord(json(all[0])); // still well formed: every version after the ones it is based on
  }
});

test("a suggestion waits beside the note; accepting applies it, and turning it down is remembered", () => {
  const a = note(), theirs = edit(a, { body: 'better' }, sam);
  const m = mergeAs(a, theirs, () => 'suggest');
  assert.equal(m.suggested, 1);
  assert.equal(dataOf(m.record).body, 'one', 'nothing changed yet');
  assert.deepEqual(suggestions(m.record).map(x => x.data.body), ['better']);
  assert.deepEqual(mergeAs(m.record, theirs, () => 'suggest'), { record: m.record, applied: 0, suggested: 0, refused: 0 }, 'once, however often it is imported');

  const v = suggestions(m.record)[0].v;
  const yes = acceptSuggestion(m.record, v);
  assert.equal(dataOf(yes).body, 'better');
  assert.equal(yes.suggested, undefined);
  assert.equal(conflict(yes), null);
  assert.equal(mergeAs(yes, theirs, () => 'suggest').record, yes);

  const no = rejectSuggestion(m.record, v);
  assert.equal(dataOf(no).body, 'one');
  assert.equal(mergeAs(no, theirs, () => 'suggest').record, no, 'it does not come back');
  assert.throws(() => acceptSuggestion(no, v), RelayError);
});

test('a suggestion for a note that has moved on becomes a conflict when accepted, and a newer one takes its place', () => {
  const a = note(), s1 = edit(a, { body: 'draft of theirs' }, sam), s2 = edit(s1, { body: 'theirs' }, sam);
  let r = mergeAs(a, s1, () => 'suggest').record;
  r = mergeAs(r, s2, () => 'suggest').record;
  assert.deepEqual(suggestions(r).map(x => x.data.body), ['theirs']);
  assert.equal(mergeAs(r, s1, () => 'suggest').record, r, 'the older packet adds nothing');
  r = acceptSuggestion(edit(r, { body: 'mine' }, me), suggestions(r)[0].v);
  assert.deepEqual(conflict(r).map(h => h.data.body), ['mine', 'theirs']);
});

test('records from outside are checked field by field', () => {
  const good = json(edit(note(), { body: 'two' }, me));
  assert.deepEqual(cleanRecord(good), good);
  const bad = (change) => { const r = json(good); change(r); assert.throws(() => cleanRecord(r), RelayError); };
  bad(r => { r.type = 'script'; });
  bad(r => { r.id = '__proto__'; });
  bad(r => { r.versions = []; });
  bad(r => { r.versions.reverse(); }); // a version before the one it is based on
  bad(r => { r.versions[0].parents = [r.versions[1].v]; }); // a loop
  bad(r => { r.versions[1].v = r.versions[0].v; });
  bad(r => { delete r.versions[1].data; }); // no text for the latest version
  bad(r => { r.versions[1].at = 'yesterday'; });
  bad(r => { r.versions[1].data.title = 'x'.repeat(201); });
  bad(r => { r.versions[1].data.to = [{}]; });
  const extra = json(good);
  extra.versions[1].data.onclick = 'alert(1)'; extra.evil = true;
  assert.ok(!/onclick|evil/.test(JSON.stringify(cleanRecord(extra))), 'unknown fields are dropped');
  const spoof = json(good);
  spoof.versions[1].data.title = 'Plan\u202egnp.exe\nsecond line';
  assert.equal(dataOf(cleanRecord(spoof)).title, 'Plan gnp.exe second line', 'no hidden or reversing characters in a title');
});
