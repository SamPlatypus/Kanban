// What leaves the phone and what comes back: the ways out, a note as text,
// names and addresses, someone else's handoff, and changes that are only suggested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { didBy, WAYS, waysHere } from '../../www/relay/ways/index.js';
import { email, mailto } from '../../www/relay/ways/email.js';
import { file, fileName } from '../../www/relay/ways/file.js';
import { noteText } from '../../www/relay/core/text.js';
import { changePerson, isEmail, signature, syncRoster } from '../../www/relay/core/people.js';
import { buildPacket, countPlan, maybeMe, planImport, readPacket } from '../../www/relay/core/packet.js';
import { acceptSuggestion, rejectSuggestion, suggestions } from '../../www/relay/core/merge.js';
import { dataOf, edit, isDeleted, isProposed } from '../../www/relay/core/records.js';
import { addReply, asksMe, isForMe, isMine, markSent, newHandoff, removeReply } from '../../www/relay/core/handoff.js';
import { inbox } from '../../www/relay/core/notes.js';
import { makeBackup, readBackup } from '../../www/relay/core/backup.js';
import { json, pair, phone } from './helpers.mjs';

const date = () => 'Dec 7';
/** Two phones whose owners are both just "You" on their own boards, as Slipway starts. */
function strangers() {
  const dana = phone('You', [{ id: 'd-sam', name: 'Sam', kind: 'human', role: 'collaborator' }]);
  const sam = phone('you', []); // the same id on purpose is not possible: give it its own
  sam.book.me = sam.me = 'p-other';
  sam.book.setPeople([{ ...sam.book.people[0], id: 'p-other' }]);
  return { dana, sam };
}
const why = (p, id, opts) => { const { needs, waiting, rest } = inbox(p.book, opts); const x = needs.find(y => y.record.id === id); return x ? x.why : waiting.some(y => y.record.id === id) ? 'waiting' : rest.some(y => y.record.id === id) ? 'rest' : null; };

// ---------------- the ways ----------------
test('every file in ways/ is registered, and none of them claims that something was sent', async () => {
  const files = (await readdir(new URL('../../www/relay/ways/', import.meta.url))).filter(f => f !== 'index.js').map(f => f.replace('.js', '')).sort();
  assert.deepEqual(WAYS.map(w => w.id).sort(), files);
  for (const w of WAYS) for (const s of [w.said(''), w.said('Grok'), w.did(''), w.did('Grok'), ...Object.values(w.carries)]) assert.ok(s && !/\b(sent|delivered|undefined)\b/i.test(s), s);
  assert.equal(didBy('pigeon', 'Sam'), 'Shared with Sam', 'a way from a later version');
  const device = { canShare: () => false };
  assert.deepEqual(waysHere(device).map(w => w.id), ['copy', 'email', 'file'], 'no share sheet, no Share');
  assert.deepEqual(waysHere(device, 'packet').map(w => w.id), ['file']);
});

test('a mail link carries every character, and nothing in it adds a recipient or a field', () => {
  const body = 'Line 1\nLine 2 & more?\r\n#tag 100% “ä” 😀 \ud83d', url = mailto({ to: ['a@b.c', 'x@y.z'], subject: 'Hi & bye?cc=evil@x.y', body });
  const [head, query] = url.split('?');
  assert.equal(head, 'mailto:a@b.c,x@y.z');
  assert.deepEqual(query.split('&').map(p => p.split('=')[0]), ['subject', 'body']);
  assert.equal(decodeURIComponent(query.split('body=')[1]), 'Line 1\r\nLine 2 & more?\r\n#tag 100% “ä” 😀 \ufffd');
  assert.ok(mailto({}).startsWith('mailto:?subject='));
  for (const x of ['a@b.c', 'first.last+tag@mail.example.com']) assert.ok(isEmail(x), x);
  for (const x of ['', 'a', 'a@', '@b', 'a@b?cc=c@d.e', 'a@b,c@d.e', 'a b@c.d', 'a@b.c&body=x', null]) assert.ok(!isEmail(x), String(x));
});

test('a text too long for a mail link is copied, and the owner is told', async () => {
  const did = [], device = { mailRoom: () => 2000, copy: async (t) => { did.push(['copy', t.length]); return true; }, email: async (m) => { did.push(['email', m.subject, m.body.length]); return true; } };
  assert.equal(await email.send(device, { title: 'T', text: 'short' }), true);
  assert.match(await email.send(device, { title: 'T', text: 'ä'.repeat(500) }), /copied/, 'it counts what the link holds, not the letters');
  assert.deepEqual(did, [['email', 'T', 5], ['copy', 500], ['email', 'T', 0]]);
});

test('files get a name every system takes', async () => {
  assert.equal(fileName('a/b\\c: "v1.4" <x>|?*\n#%', '.md'), 'a b c v1.4 x.md');
  assert.equal(fileName('../..', '.md'), 'Relay.md');
  assert.equal([...fileName('😀'.repeat(99), '')].length, 60);
  const did = [], device = { saveFile: async (...a) => { did.push(a.slice(0, 2)); return true; } };
  await file.send(device, { kind: 'text', title: 'Plan', text: 'x' }); await file.send(device, { kind: 'packet', title: 'Plan', text: '{}' });
  assert.deepEqual(did, [['Plan.md', 'text/markdown'], ['Plan.relay.json', 'application/json']]);
});

// ---------------- a note as text ----------------
test('a note as text: who, for whom, what was said, never a brief that left, and nothing private', () => {
  const { dana } = pair();
  const n = dana.add('note', { title: 'Launch', body: 'On **Friday**, see [the plan](https://x.test/plan)\n\n- [x] Text\n\n```\nopen', to: ['d-sam', 'd-grok'], app: { id: 'a', name: 'Hydra' } });
  dana.add('comment', { note: n.id, kind: 'sent', body: 'SECRET BRIEF', via: 'copy' });
  assert.equal(noteText(dana.book, n, { date }), '# Launch\n\nBy Dana · For Sam, Grok · About Hydra\n\nOn **Friday**, see [the plan](https://x.test/plan)\n\n- [x] Text\n\n```\nopen\n');
  dana.add('comment', { note: n.id, body: '_Why_ Friday?' }, dana.by('d-sam'));
  const plain = noteText(dana.book, n, { comments: true, plain: true, date });
  assert.equal(plain, 'Launch\n\nBy Dana · For Sam, Grok · About Hydra\n\nOn Friday, see the plan (https://x.test/plan)\n✓ Text\nopen\n\nComments\n\nSam · Dec 7\n\nWhy Friday?\n', 'a code block left open does not swallow the rest');
  const h = dana.put(newHandoff(dana.book, { title: '', goal: 'Win', need: 'A text', recipient: 'd-grok' }, dana.by()));
  dana.put(addReply(dana.book, h.id, `**${dataOf(h).code}**\n\nHere.`, dana.by('d-grok', { how: 'pasted' })).records);
  const text = noteText(dana.book, dana.get(h.id), { comments: true, date });
  assert.ok(text.includes('## Goal\n\nWin\n\n## What is needed\n\nA text') && text.includes('## Answers and comments\n\n**Grok** · Dec 7\n\nHere.') && !text.includes('RLY-'), text);
  const s = dana.add('space', { name: 'S', private: true });
  assert.equal(noteText(dana.book, dana.add('note', { title: 'x', space: s.id }), { date }), null);
});

// ---------------- names and addresses ----------------
test('the name you sign with is what others see; it and addresses are kept, and no address leaves', () => {
  const { dana, sam } = strangers();
  assert.equal(signature(dana.book), '', '"You" is no name');
  dana.book.setPeople(changePerson(changePerson(dana.book.people, dana.me, { signs: ' Dana  K. ' }), 'd-sam', { email: 'sam@example.com' }));
  const n = dana.add('note', { title: 'Hi', to: ['d-sam'] }), { text } = buildPacket(dana.book, [n.id]);
  assert.ok(!text.includes('sam@example.com') && !text.includes('signs'));
  assert.deepEqual(json(readPacket(text).packet.people.map(p => p.name)).sort(), ['Dana K.', 'Sam']);
  const board = [{ name: 'You', kind: 'human', role: 'owner', skills: [] }, { name: 'Sam', kind: 'human', role: 'reviewer', skills: [] }];
  const after = syncRoster(dana.book.people, board, dana.me);
  assert.deepEqual([after.find(p => p.id === 'd-sam').email, after.find(p => p.id === dana.me).signs], ['sam@example.com', 'Dana K.'], 'a change on the board keeps them');
  dana.book.setPeople(after);
  const back = readBackup(json(makeBackup(dana.book, { unread: [], drafts: [] })));
  assert.equal(back.backup.people.find(p => p.id === 'd-sam').email, 'sam@example.com', 'the full backup has it');
  assert.equal(changePerson(after, 'd-sam', { email: '' }).find(p => p.id === 'd-sam').email, undefined);
  assert.equal(planImport(sam.book, readPacket(text).packet).name, 'Dana K.');
});

test('a first packet: the sender is new, and "Sam" in it is the owner here', () => {
  const { dana, sam } = strangers();
  dana.book.setPeople(changePerson(dana.book.people, dana.me, { signs: 'Dana' }));
  const h = dana.put(newHandoff(dana.book, { need: 'An icon', recipient: 'd-sam' }, dana.by())), { packet } = readPacket(dana.pack());
  assert.deepEqual(maybeMe(sam.book, packet), [{ id: 'd-sam', name: 'Sam' }]);
  const plan = planImport(sam.book, packet, { newcomer: 'Dana from work', same: { 'd-sam': sam.me } });
  assert.deepEqual([plan.ok, plan.people.map(p => [p.name, p.role, !!p.guest])], [true, [['you', 'owner', false], ['Dana from work', 'reviewer', true]]]);
  sam.book.setPeople(plan.people); sam.put(plan.records);
  assert.ok(isForMe(sam.book, sam.get(h.id)));
  assert.deepEqual(maybeMe(sam.book, packet), [], 'asked once');
  // Somebody here who has the sender's name already is not taken for them when the owner says it is someone else.
  const other = phone('X', [{ id: 'x-dana', name: 'Dana', kind: 'human', role: 'collaborator' }]);
  assert.equal(planImport(other.book, packet).guess, 'x-dana');
  assert.equal(planImport(other.book, packet, { newcomer: 'Dana' }).people.filter(p => p.name === 'Dana').length, 2);
  // Whoever signed as Sam before is not asked.
  const signed = strangers().sam;
  signed.book.setPeople(changePerson(signed.book.people, signed.me, { signs: 'sam' }));
  assert.deepEqual(maybeMe(signed.book, packet), []);
  const p2 = planImport(signed.book, packet, { newcomer: 'Dana' });
  signed.book.setPeople(p2.people); signed.put(p2.records);
  assert.ok(isForMe(signed.book, signed.get(h.id)));
});

// ---------------- a handoff between two phones ----------------
test("someone else's handoff: it asks its recipient, whose answer goes back and is reviewed there", () => {
  const { dana, sam, toSam, toDana } = pair();
  const h = dana.put(newHandoff(dana.book, { title: 'Icon', need: 'Blue', recipient: 'd-sam' }, dana.by()));
  dana.put(markSent(dana.book, h.id, { text: '', via: 'file' }, dana.by()));
  toSam(dana.pack());
  const there = () => sam.get(h.id);
  assert.deepEqual([isMine(sam.book, there()), isForMe(sam.book, there()), asksMe(sam.book, there())], [false, true, true]);
  assert.deepEqual(why(sam, h.id), ['review']);
  const got = addReply(sam.book, h.id, 'Here it is', sam.by());
  assert.equal(got.records.length, 1, 'where it stands is for Dana to say');
  sam.put(got.records);
  assert.deepEqual([asksMe(sam.book, there()), dataOf(there()).status, why(sam, h.id)], [false, 'waiting', 'waiting']);
  assert.equal(addReply(sam.book, h.id, ' Here it  is', sam.by()).duplicate, true);
  // Taken back, it asks again, and still nothing changes about Dana's handoff.
  const [gone, ...more] = removeReply(sam.book, sam.get(got.records[0].id), sam.by());
  assert.deepEqual([gone.type, more.length], ['comment', 0]);

  const plan = toDana(sam.pack());
  assert.deepEqual([countPlan(plan).comment.added, dataOf(dana.get(h.id)).status], [1, 'review']);
  assert.deepEqual(why(dana, h.id, { unread: new Set(plan.touched) }), ['review', 'unread']);
  dana.put(edit(dana.get(h.id), { need: 'Green', status: 'waiting' }, dana.by()));
  toSam(dana.pack());
  assert.ok(asksMe(sam.book, there()), 'changed since the answer');
  dana.put(edit(dana.get(h.id), { status: 'accepted' }, dana.by()));
  toSam(dana.pack());
  assert.deepEqual([asksMe(sam.book, there()), why(sam, h.id)], [false, 'rest']);
});

test("a reviewer's own handoff: where it stands comes through, any other change waits for the owner", () => {
  const { dana, sam, toSam, toDana } = pair('reviewer');
  const h = sam.put(newHandoff(sam.book, { title: 'Icon', need: 'Blue', recipient: 's-dana' }, sam.by())), n = sam.add('note', { title: 'Mine', body: '1' });
  sam.put(edit(h, { status: 'waiting' }, sam.by()));
  toDana(sam.pack());
  sam.put(edit(sam.get(h.id), { status: 'accepted' }, sam.by())); sam.put(edit(n, { body: '2' }, sam.by()));
  let plan = toDana(sam.pack());
  assert.deepEqual([dataOf(dana.get(h.id)).status, dataOf(dana.get(n.id)).body, plan.suggested], ['accepted', '1', [n.id]]);
  sam.put(edit(sam.get(h.id), { status: 'waiting', need: 'Red' }, sam.by()));
  plan = toDana(sam.pack());
  assert.deepEqual([dataOf(dana.get(h.id)).status, dataOf(dana.get(h.id)).need, plan.suggested], ['accepted', 'Blue', [h.id]]);
  // Dana's own handoff is not Sam's to accept.
  const mine = dana.put(newHandoff(dana.book, { need: 'x', recipient: 'd-sam' }, dana.by()));
  toSam(dana.pack());
  sam.put(edit(sam.get(mine.id), { status: 'accepted' }, sam.by()));
  assert.ok(toDana(sam.pack()).suggested.includes(mine.id));
  assert.equal(dataOf(dana.get(mine.id)).status, 'draft');
});

test("a handoff between two others is no one's task here", () => {
  const { dana, sam, toSam } = pair();
  const h = dana.put(newHandoff(dana.book, { need: 'Blue', recipient: 'd-grok' }, dana.by()));
  dana.put(markSent(dana.book, h.id, { text: 'b', via: 'share' }, dana.by()));
  toSam(dana.pack());
  assert.equal(why(sam, h.id), 'rest');
  dana.put(addReply(dana.book, h.id, 'Done', dana.by('d-grok')).records);
  toSam(dana.pack());
  assert.equal(why(sam, h.id), 'rest', 'to review, but by Dana');
});

// ---------------- suggestions ----------------
test('suggested changes need the owner: on a note, a comment, a space, and for the memory', () => {
  const { dana, sam, toSam, toDana } = pair('reviewer');
  const s = dana.add('space', { name: 'Launch' }), n = dana.add('note', { title: 'Plan', body: 'Friday', space: s.id }), c = dana.add('comment', { note: n.id, body: 'ok' }), m = dana.add('memory', { text: 'Free', scope: 'studio' });
  toSam(dana.pack());
  for (const [id, patch] of [[n.id, { body: 'Tuesday' }], [c.id, { body: 'not ok' }], [m.id, { text: 'Paid' }], [s.id, { name: 'Take-off' }]]) sam.put(edit(sam.get(id), patch, sam.by()));
  const fresh = sam.add('memory', { text: 'No Fridays', scope: 'studio' });
  const plan = toDana(sam.pack()), { needs } = inbox(dana.book);
  assert.deepEqual([plan.suggested.length, plan.records.length, countPlan(plan)], [5, 5, {}]);
  assert.deepEqual(needs.map(x => [x.record.id, x.why.join()]).sort(), [[n.id, 'suggested'], [m.id, 'suggested'], [s.id, 'suggested'], [fresh.id, 'suggested']].sort());
  assert.equal(needs.find(x => x.record.id === fresh.id).data.text, 'No Fridays', 'something to show for what is not there yet');
  for (const id of [n.id, c.id, m.id, s.id, fresh.id]) { const r = dana.get(id), [v] = suggestions(r); dana.put(id === m.id ? rejectSuggestion(r, v.v) : acceptSuggestion(r, v.v)); }
  assert.deepEqual(inbox(dana.book).needs, []);
  assert.deepEqual([dataOf(dana.get(n.id)).body, dataOf(dana.get(m.id)).text, dana.book.spaceName(s.id), isProposed(dana.get(fresh.id))], ['Tuesday', 'Free', 'Take-off', false]);
  assert.deepEqual(toDana(sam.pack()).records, [], 'turned down for good');
});

test('what an import does is counted: deletions apart, a handoff as a note', () => {
  const { dana, sam, toSam } = pair();
  const a = dana.add('note', { title: 'a' }), b = dana.add('note', { title: 'b' });
  toSam(dana.pack());
  dana.put(dana.book.removal(a, dana.by())); dana.put(edit(b, { body: 'x' }, dana.by())); dana.put(newHandoff(dana.book, { need: 'x' }, dana.by())); dana.add('memory', { text: 'm', scope: 'studio' });
  const { packet } = readPacket(dana.pack());
  assert.deepEqual(countPlan(planImport(sam.book, packet)), { note: { added: 1, updated: 1, deleted: 1 }, memory: { added: 1, updated: 0, deleted: 0 } });
  toSam(dana.pack());
  assert.ok(isDeleted(sam.get(a.id)));
});
