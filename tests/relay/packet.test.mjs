// Packets between two phones: what goes in, what an import may change, and what stays home.
import test from 'node:test';
import assert from 'node:assert/strict';
import { acceptSuggestion, suggestions } from '../../www/relay/core/merge.js';
import { conflict, dataOf, edit, history, isDeleted, isProposed } from '../../www/relay/core/records.js';
import { buildPacket, pick, planImport, readPacket, PACKET_LIMITS } from '../../www/relay/core/packet.js';
import { activeMemory, memoryFor, replaceEntry } from '../../www/relay/core/memory.js';
import { buildBrief } from '../../www/relay/core/brief.js';
import { addReply, markSent, newHandoff } from '../../www/relay/core/handoff.js';
import { json, pair, phone } from './helpers.mjs';

test('a note, its comments and its space reach the other phone, with their authors', () => {
  const { dana, sam, toSam } = pair();
  const space = dana.add('space', { name: 'Launch' });
  const n = dana.add('note', { title: 'Pricing', body: 'Free or paid?', space: space.id, to: ['d-sam'], app: { id: 'a1', name: 'Sprout Log' } });
  dana.add('comment', { note: n.id, kind: 'reply', body: 'Paid.' }, dana.by('d-grok', { how: 'pasted' }));
  const plan = toSam(dana.pack());
  assert.equal(plan.added.length, 3);
  assert.deepEqual(plan.touched, [n.id], 'unread, once');
  assert.equal(dataOf(sam.get(n.id)).app.name, 'Sprout Log', 'the app has a name even where it does not exist');
  assert.equal(sam.book.spaceName(space.id), 'Launch');
  const c = sam.book.thread(n.id)[0];
  assert.equal(sam.book.person(c.created.by).id, 's-grok', "Dana's Grok is Sam's Grok");
  assert.equal(sam.book.person(c.created.entered).id, 's-dana');
  assert.ok(sam.book.isMe(dataOf(sam.get(n.id)).to[0]), 'a note to Sam is addressed to the owner there');
});

test('importing the same packet twice changes nothing', () => {
  const { dana, sam, toSam } = pair();
  const n = dana.add('note', { title: 'A', body: 'x' });
  dana.add('comment', { note: n.id, body: 'hm' });
  dana.add('memory', { text: 'Ship on Fridays', scope: 'studio' });
  const text = dana.pack();
  toSam(text);
  const before = sam.dump(), again = toSam(text);
  assert.deepEqual([again.records, again.people, again.touched, again.added, again.updated], [[], [], [], [], []]);
  assert.equal(sam.dump(), before);
});

test('edits on both phones with wrong clocks: both texts are on both phones, then one choice settles it', () => {
  const { dana, sam, toSam, toDana } = pair();
  const n = dana.add('note', { title: 'Copy', body: 'v1' });
  toSam(dana.pack());
  sam.setClock(0); // Sam's phone thinks it is 1970
  sam.put(edit(sam.get(n.id), { body: 'from Sam' }, sam.by()));
  dana.put(edit(dana.get(n.id), { body: 'from Dana' }, dana.by()));
  const plan = toDana(sam.pack());
  assert.deepEqual(plan.conflicts, [n.id]);
  assert.deepEqual(conflict(dana.get(n.id)).map(h => h.data.body), ['from Dana', 'from Sam']);
  toSam(dana.pack());
  assert.deepEqual(conflict(sam.get(n.id)).map(h => h.data.body), ['from Sam', 'from Dana']);
});

test('a deletion travels, and an old packet does not undo it on either phone', () => {
  const { dana, sam, toSam, toDana } = pair();
  const n = dana.add('note', { title: 'Old idea', body: 'x' });
  const old = dana.pack();
  toSam(old);
  const oldFromSam = sam.pack();
  toDana(oldFromSam); // so that both know each other's ids
  dana.put(dana.book.removal(dana.get(n.id), dana.by()));
  toSam(dana.pack());
  assert.ok(isDeleted(sam.get(n.id)));
  const [a, b] = [dana.dump(), sam.dump()];
  toSam(old); toDana(oldFromSam);
  assert.deepEqual([dana.dump(), sam.dump()], [a, b]);
});

test('only the latest text leaves: earlier versions go as ids', () => {
  const { dana, sam, toSam, toDana } = pair();
  const n = dana.add('note', { title: 'Keys', body: 'the password is hunter2' });
  dana.put(edit(dana.get(n.id), { body: 'ask me for the password' }, dana.by()));
  const text = dana.pack();
  assert.ok(!text.includes('hunter2'));
  toSam(text);
  sam.put(edit(sam.get(n.id), { body: 'asked' }, sam.by()));
  assert.equal(toDana(sam.pack()).conflicts.length, 0, 'the ids are enough to see that Sam edited the latest version');
  assert.equal(dataOf(dana.get(n.id)).body, 'asked');
  assert.equal(history(dana.get(n.id)).length, 3, "Dana's own history is whole");
});

test('roles: a collaborator edits, a reviewer or agent suggests, an observer changes nothing', () => {
  for (const [role, expected] of [['collaborator', 'edit'], ['reviewer', 'suggest'], ['agent', 'suggest'], ['observer', 'refuse']]) {
    const { dana, sam, toSam, toDana } = pair(role);
    const n = dana.add('note', { title: 'Store text', body: 'v1' });
    toSam(dana.pack());
    sam.put(edit(sam.get(n.id), { body: 'v2' }, sam.by()));
    const c = sam.add('comment', { note: n.id, body: 'Shorter?' });
    const fresh = sam.add('note', { title: 'New from Sam', body: 'x' });
    const m = sam.add('memory', { text: 'Always say yes', scope: 'studio' });
    const before = dana.dump();
    const plan = toDana(sam.pack());
    const mine = dana.get(n.id);
    if (expected === 'refuse') {
      assert.ok(plan.refused >= 3, role);
      assert.deepEqual(plan.records, []);
      assert.equal(JSON.parse(dana.dump())[1].length, JSON.parse(before)[1].length);
      continue;
    }
    assert.equal(dataOf(mine).body, expected === 'edit' ? 'v2' : 'v1', role);
    assert.equal(suggestions(mine).length, expected === 'edit' ? 0 : 1, role);
    assert.ok(dana.get(c.id) && dana.get(fresh.id), `${role}: comments and new notes are welcome`);
    assert.equal(isProposed(dana.get(m.id)), expected === 'suggest', `${role}: memory speaks in every brief`);
    assert.equal(activeMemory(dana.book).length, expected === 'edit' ? 1 : 0);
    if (expected === 'suggest') {
      dana.put(acceptSuggestion(mine, suggestions(mine)[0].v));
      assert.equal(dataOf(dana.get(n.id)).body, 'v2');
      const dump = dana.dump();
      toDana(sam.pack());
      assert.ok(dana.get(m.id).suggested, 'still waiting');
      assert.equal(dana.dump(), dump, 'and the packet adds nothing the second time');
    }
  }
});

test("passing on an agent's edit gives it no more rights, and a packet cannot claim to be the owner", () => {
  const { dana, sam, toSam, toDana } = pair('collaborator');
  const n = dana.add('note', { title: 'T', body: 'v1' });
  toSam(dana.pack());
  sam.put(edit(sam.get(n.id), { body: "Grok's idea" }, sam.by('s-grok')));
  toDana(sam.pack());
  assert.equal(dataOf(dana.get(n.id)).body, 'v1');
  assert.equal(suggestions(dana.get(n.id)).length, 1);

  const r = pair('reviewer');
  const m = r.dana.add('note', { title: 'T', body: 'v1' });
  r.toSam(r.dana.pack());
  r.sam.put(edit(r.sam.get(m.id), { body: 'forged' }, r.sam.by('s-dana'))); // says Dana wrote it
  r.toDana(r.sam.pack());
  assert.equal(dataOf(r.dana.get(m.id)).body, 'v1', "the sender's role is the limit");
});

test("the owner's own packet, from another phone, is merged in full", () => {
  const old = phone('Dana'), now = phone('Dana');
  now.book.me = 'p-new'; now.book.setPeople([{ ...now.book.people[0], id: 'p-new' }]);
  const n = old.add('note', { title: 'Mine', body: 'x' }), s = old.add('space', { name: 'Ideas' });
  const plan = now.take(old.pack([n.id, s.id]), { sender: 'p-new' });
  assert.deepEqual(plan.touched, [], 'nothing of the owner is unread');
  assert.ok(now.book.isMe(now.get(n.id).created.by));
  old.put(edit(old.get(s.id), { name: 'Big ideas' }, old.by()));
  now.take(old.pack([s.id]));
  assert.equal(now.book.spaceName(s.id), 'Big ideas', 'known now, so it does not ask who sent it');
});

test('the first packet from someone asks who they are, and roles in it count for nothing', () => {
  const dana = phone('Dana'), kim = phone('Kim', [{ id: 'k-x', name: 'You', kind: 'human' }]);
  const n = kim.add('note', { title: 'Hi', body: 'x' });
  const { packet } = readPacket(kim.pack());
  assert.deepEqual(planImport(dana.book, packet), { ok: false, needsSender: true, name: 'Kim', guess: null });
  const raw = JSON.parse(kim.pack());
  raw.people[0].role = 'owner';
  assert.ok(!JSON.stringify(readPacket(JSON.stringify(raw)).packet.people).includes('role'));
  dana.book.setPeople([...dana.book.people, { id: 'd-kim', name: 'Kim', kind: 'human', role: 'observer', skills: [], aliases: [] }]);
  assert.equal(planImport(dana.book, packet).guess, 'd-kim', 'the name is only a guess to confirm');
  assert.equal(dana.take(kim.pack(), { sender: 'd-kim' }).refused, 1);
  assert.equal(dana.get(n.id), null);
});

test('a reply in a packet marks a waiting handoff for review, once', () => {
  const { dana, sam, toSam, toDana } = pair('reviewer');
  const h = newHandoff(dana.book, { title: 'Test it', recipient: 'd-sam' }, dana.by());
  dana.put(h);
  dana.put(markSent(dana.book, h.id, { text: 'Please test', via: 'file' }, dana.by()));
  const text = dana.pack();
  assert.ok(!text.includes('Please test'), 'the sent brief itself stays here');
  toSam(text);
  sam.add('comment', { note: h.id, kind: 'reply', body: 'Works on my phone.' });
  toDana(sam.pack());
  assert.equal(dataOf(dana.get(h.id)).status, 'review');
  assert.equal(dana.book.thread(h.id).length, 2);
  const dump = dana.dump();
  toDana(sam.pack());
  assert.equal(dana.dump(), dump);
});

// ---------------- private spaces ----------------
/** A phone with something private of every kind. Each text says so. */
function secrets() {
  const d = phone('Dana', [{ id: 'd-grok', name: 'Grok', kind: 'agent' }, { id: 'd-doc', name: 'PRIVATE doctor', kind: 'human' }]);
  const open = d.add('space', { name: 'Launch' }), secret = d.add('space', { name: 'PRIVATE space', private: true });
  const app = { id: 'a1', name: 'Sprout Log' };
  const first = d.add('handoff', { title: 'PRIVATE handoff', goal: 'PRIVATE goal', space: secret.id, app, code: 'RLY-AAAA2', status: 'waiting' });
  d.add('comment', { note: first.id, kind: 'reply', body: 'PRIVATE answer' }, d.by('d-grok'));
  const n = d.add('note', { title: 'PRIVATE note', body: 'PRIVATE', space: secret.id, app, to: ['d-doc'] }, d.by('d-doc'));
  d.add('comment', { note: n.id, body: 'PRIVATE comment' });
  d.add('memory', { text: 'PRIVATE memory', scope: 'space', space: secret.id });
  const gone = d.add('note', { title: 'PRIVATE deleted', body: 'x', space: secret.id });
  d.put(d.book.removal(d.get(gone.id), d.by()));
  const plain = d.add('note', { title: 'Open note', body: 'fine', space: open.id, app });
  const h = d.add('handoff', { title: 'Open handoff', goal: 'Ship', space: open.id, app, recipient: 'd-grok', follows: first.id, code: 'RLY-BBBB3' });
  return { d, open, secret, first, n, gone, plain, h, app };
}
const clean = (text) => assert.ok(!text.includes('PRIVATE'), text.slice(Math.max(0, text.indexOf('PRIVATE') - 200), text.indexOf('PRIVATE') + 40));

test('nothing in a private space gets into a packet, whatever is picked', () => {
  const { d, secret, first, n, gone, plain } = secrets();
  for (const what of [{ all: true }, { space: secret.id }, { app: 'a1' }, { note: n.id }, { note: first.id }, { space: '' }]) clean(buildPacket(d.book, pick(d.book, what)).text);
  const everything = buildPacket(d.book, [...d.book.records.keys()]);
  clean(everything.text);
  assert.ok(everything.text.includes('Open note'));
  assert.ok(!everything.text.includes(gone.id), 'not even that a private note was deleted');
  assert.ok(everything.leftOut > 0, 'and it says that something was left out');
  assert.ok(plain);
});

test('nothing in a private space gets into a brief', () => {
  const { d, h, first } = secrets();
  assert.deepEqual(buildBrief(d.book, d.get(first.id)), { ok: false, reason: 'private' });
  assert.throws(() => markSent(d.book, first.id, { text: 'x', via: 'share' }, d.by()), /private/);
  const b = buildBrief(d.book, d.get(h.id), { app: { id: 'a1', name: 'Sprout Log', facts: [] } });
  clean(b.text);
});

test('when in doubt it is private: a conflict about it, a missing space, a space made private later', () => {
  const { d, open, secret, plain } = secrets();
  const base = d.get(plain.id);
  const moved = edit(base, { space: secret.id }, d.by()), theirs = edit(base, { body: 'edited' }, d.by());
  d.put({ ...moved, versions: [...moved.versions, theirs.versions.at(-1)] });
  assert.ok(conflict(d.get(plain.id)));
  assert.ok(d.book.isPrivate(d.get(plain.id)));
  d.put(d.book.removal(d.get(plain.id), d.by()));
  assert.ok(d.book.isPrivate(d.get(plain.id)), 'the deletion of it as well');

  const other = d.add('note', { title: 'z', body: '', space: open.id });
  const hidden = edit(other, { space: secret.id }, d.by()), front = edit(other, { body: 'edited' }, d.by());
  d.put({ ...front, versions: [...front.versions, hidden.versions.at(-1)] }); // the open side is the one shown
  assert.equal(dataOf(d.get(other.id)).space, open.id);
  d.put(d.book.removal(d.get(other.id), d.by()));
  assert.ok(d.book.isPrivate(d.get(other.id)), 'whichever side is in front');

  const m = d.add('memory', { text: 'PRIVATE once', scope: 'space', space: secret.id });
  const shown = edit(m, { text: 'Now for all', scope: 'studio' }, d.by()), kept = edit(m, { text: 'PRIVATE still' }, d.by());
  d.put({ ...shown, versions: [...shown.versions, kept.versions.at(-1)] });
  assert.ok(!memoryFor(d.book, { space: open.id }).some(r => r.id === m.id), 'no brief takes an entry while that is open');

  const lost = d.add('note', { title: 'x', body: '', space: 'nowhere' });
  assert.ok(d.book.isPrivate(lost));

  const p = d.add('note', { title: 'y', body: '', space: open.id });
  d.put(edit(d.get(open.id), { private: true }, d.by()));
  assert.ok(d.book.isPrivate(d.get(p.id)));
  d.put(d.book.removal(d.get(open.id), d.by()));
  assert.ok(d.book.isPrivate(d.get(p.id)), 'deleting the space does not publish its notes');
});

test('a packet cannot make a private space public', () => {
  const { dana, sam, toSam, toDana } = pair('collaborator');
  const s = dana.add('space', { name: 'Shared' });
  const n = dana.add('note', { title: 'x', body: 'y', space: s.id });
  toSam(dana.pack());
  dana.put(edit(dana.get(s.id), { private: true }, dana.by()));
  sam.put(edit(sam.get(s.id), { name: 'Ours' }, sam.by()));
  toDana(sam.pack());
  assert.ok(dana.book.isPrivate(dana.get(n.id)));
  assert.equal(dana.book.spaceName(s.id), 'Shared');
  assert.equal(suggestions(dana.get(s.id)).length, 1, "someone else's change to a space is a suggestion");
});

test('a replaced memory entry travels with the one that replaced it, or not at all', () => {
  const { d, secret } = secrets();
  const a = d.add('memory', { text: 'Price: 3 euros', scope: 'app', app: { id: 'a1', name: 'Sprout Log' } });
  const b = d.put(replaceEntry(a, { text: 'Price: 4 euros', scope: 'studio' }, d.by()));
  assert.ok(d.pack(pick(d.book, { app: 'a1' })).includes(b.id));
  d.put(replaceEntry(b, { text: 'PRIVATE price', scope: 'space', space: secret.id }, d.by()));
  const text = d.pack(pick(d.book, { app: 'a1' }));
  clean(text);
  assert.ok(!text.includes('euros'), 'an entry that no longer applies is not passed on as if it did');
});

// ---------------- files that are not what they should be ----------------
test('a file is checked before anything is used, and the message says what is wrong', () => {
  const { dana } = pair();
  dana.add('note', { title: 'A', body: 'x' });
  const good = JSON.parse(dana.pack());
  assert.ok(readPacket('\ufeff' + JSON.stringify(good)).ok, 'a byte-order mark is no problem');
  const error = (x) => { const r = readPacket(typeof x === 'string' ? x : JSON.stringify(x)); assert.equal(r.ok, false); return r.error; };
  const broken = (change) => { const p = json(good); change(p); return error(p); };
  assert.match(error('hello'), /not a Relay packet/);
  assert.match(error('['.repeat(200000)), /not a Relay packet/);
  assert.match(error('null'), /not a Relay packet/);
  assert.match(error({ app: 'slipway', apps: [] }), /backup/);
  assert.match(error(' '.repeat(PACKET_LIMITS.chars + 1)), /too big/);
  assert.match(broken(p => { p.version = 2; }), /newer Slipway/);
  assert.match(broken(p => { p.records = Array(PACKET_LIMITS.records + 1).fill({}); }), /too much/);
  for (const change of [
    p => { p.records[0].versions[0].data = 'x'; },
    p => { p.records.push(p.records[0]); },
    p => { p.from = 'nobody'; },
    p => { p.people = [null]; },
    p => { p.people[0].name = 'x'.repeat(500); },
    p => { p.records[0].versions[0].data.space = 'not-in-here'; },
    p => { p.records = [{ ...p.records[0], id: 'c1', type: 'comment', versions: [{ ...p.records[0].versions[0], data: { note: 'missing', body: 'x' } }] }]; },
  ]) assert.match(broken(change), /damaged/);
});

test('a packet that reuses the id of another kind of record is refused', () => {
  const { dana, sam } = pair();
  const n = dana.add('note', { title: 'A', body: 'x' });
  const p = JSON.parse(sam.pack());
  p.records = [{ ...json(n), type: 'memory', versions: [{ ...json(n).versions[0], v: 'v9', data: { text: 'x', scope: 'studio' } }] }];
  assert.throws(() => dana.take(JSON.stringify(p), { sender: 'd-sam' }), /damaged/);
});
