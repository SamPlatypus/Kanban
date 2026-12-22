// Codes and replies, a handoff's life, and the brief.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanReply, findCodes, hasCode, matchReply, newCode } from '../../www/relay/core/reply.js';
import { accept, addReply, cancel, canMove, markSent, newHandoff, nextHandoff, removeReply, reopen, repliesTo, sentFor, undoSent } from '../../www/relay/core/handoff.js';
import { buildBrief } from '../../www/relay/core/brief.js';
import { dataOf, edit, history } from '../../www/relay/core/records.js';
import { replaceEntry } from '../../www/relay/core/memory.js';
import { parse } from '../../www/relay/core/markdown.js';
import { phone } from './helpers.mjs';

const CODE = 'RLY-7K3FQ';
const open = [{ id: 'h1', code: CODE, status: 'waiting' }, { id: 'h2', code: 'RLY-9AB4C', status: 'accepted' }];

test('codes are short, unique and never look like a word', () => {
  const taken = new Set();
  for (let i = 0; i < 2000; i++) {
    const c = newCode(taken);
    assert.match(c, /^RLY-[2-9A-HJKMNP-TV-Z]{5}$/);
    assert.match(c.slice(4), /\d/); assert.match(c.slice(4), /[A-Z]/);
    assert.ok(!taken.has(c));
    taken.add(c);
    assert.deepEqual(findCodes(c), [c]);
  }
});

test('a reply is recognised through whatever an AI app does to the first line', () => {
  for (const text of [
    `${CODE}\nHere it is.`,
    `**${CODE}**\n\nHere it is.`,
    `\`${CODE}\``,
    `\`\`\`\n${CODE}\nHere it is.\n\`\`\``,
    `\`\`\`markdown\n# ${CODE}\n\`\`\``,
    `Sure! Here is my answer.\n\nRelay code: ${CODE}\n\nThe plan…`,
    `[${CODE}]`, `"${CODE}"`, `(${CODE}).`, `> ${CODE}`, `### ${CODE}:`,
    'rly-7k3fq', 'RLY 7K3FQ', 'RLY7K3FQ', 'RLY – 7K3FQ',
    'RLY\u20117K3FQ', 'RLY\u22127K3FQ', 'RLY\\-7K3FQ', '**RLY**-7K3FQ', 'RLY-**7K3FQ**', 'RLY_7K3FQ',
    'RL\u200bY-7K3\u200bFQ', '\ufeffRLY-7K3FQ', 'RLY-\n7K3FQ', 'ＲＬＹ－７Ｋ３ＦＱ', 'RLY\u00a0-\u00a07K3FQ',
    `Grok said:\r\n${CODE}\r\nok`,
  ]) assert.equal(matchReply(text, open)?.id, 'h1', JSON.stringify(text));
});

test('ordinary text is not a reply', () => {
  for (const text of ['', 'rly great idea, rly happy', 'early-7K3FQ', 'RLY-7K3FQX', 'RLY-7K3F', 'https://play.google.com/store/apps/details?id=x', 'RLY', null, undefined]) {
    assert.equal(matchReply(text, open), null, String(text));
  }
});

test('an unknown code is reported, and a waiting handoff goes before one that is quoted', () => {
  assert.deepEqual(matchReply('RLY-ZZZZ9 hi', open), { id: null, code: 'RLY-ZZZZ9', others: [] });
  assert.deepEqual(matchReply(`As RLY-9AB4C said…\n${CODE}`, open), { id: 'h1', code: CODE, others: ['h2'] });
  assert.equal(matchReply('RLY-9AB4C, one more thing', open).id, 'h2', 'a late answer to a closed handoff still finds it');
});

test('a 50 KB reply, and a much longer one, are matched quickly', () => {
  const long = 'Some thoughts on the RLY plan. '.repeat(35000);
  const t = performance.now();
  assert.equal(matchReply(long + CODE, open).id, 'h1');
  assert.ok(performance.now() - t < 1000);
});

test('the code and the fence around an answer are taken off for reading, and nothing else is', () => {
  const body = '# Plan\n\n1. Ship it\n\n```js\nx()\n```';
  for (const wrap of [
    b => `${CODE}\n\n${b}`, b => `**Relay code: ${CODE}**\n${b}`, b => `\`\`\`\n${CODE}\n\`\`\`\n${b}`, b => `${b}\n\n${CODE}`, b => `\`\`\`\`markdown\n${CODE}\n${b}\n\`\`\`\``,
    b => `\`\`\`md\n${CODE}\n${b}\n\`\`\``, b => `\r\n${CODE}\r\n${b.replace(/\n/g, '\r\n')}\r\n`,
  ]) assert.equal(cleanReply(wrap(body), CODE), body, JSON.stringify(wrap('…')));
  assert.equal(cleanReply(`Sure!\n\n**${CODE}**\n\n${body}`, CODE), `Sure!\n\n${body}`, 'no double gap where it was');
  assert.equal(cleanReply(`Here you go (${CODE}): do it`, CODE), `Here you go (${CODE}): do it`, 'a sentence keeps its words');
  const two = '```js\na()\n```\ntext\n```js\nb()\n```';
  assert.equal(cleanReply(two, CODE), two, 'separate code blocks are not one big fence');
  assert.equal(cleanReply('```js\na()\n```', CODE), '```js\na()\n```', 'an answer that is code stays code');
});

// ---------------- the scenario of the build prompt, without a screen ----------------
const facts = {
  id: 'a1', name: 'Sprout Log', facts: [['Stage', 'Test'], ['Pitch', 'Track seedlings'], ['Version', ''], ['GitHub', 'github.com/dana/sprout']],
  criteria: { title: 'Test', items: [{ text: 'Closed test running', done: true }, { text: 'Low-end device', done: false }] },
};
function studio() {
  const p = phone('Dana', [{ id: 'grok', name: 'Grok', kind: 'agent' }, { id: 'claude', name: 'Claude', kind: 'agent' }]);
  const app = { id: 'a1', name: 'Sprout Log' };
  p.add('memory', { kind: 'preference', text: 'Plain words, no jargon', scope: 'studio' });
  const h = p.put(newHandoff(p.book, { title: 'Store text', goal: 'Get listed', done: 'Icon', need: 'A short description', app, recipient: 'grok' }, p.by()));
  return { p, app, h };
}

test('hand off to Grok, get the answer, accept it, save a decision, hand the next step to Claude', () => {
  const { p, app, h } = studio();
  const status = () => dataOf(p.get(h.id)).status;
  const brief = buildBrief(p.book, h, { app: facts });
  assert.ok(brief.ok); assert.deepEqual(brief.warnings, []);
  for (const s of ['Store text', 'For: Grok', 'Get listed', 'Icon', 'A short description', 'Stage: Test', 'Track seedlings', 'Low-end device', 'Plain words', dataOf(h).code]) assert.ok(brief.text.includes(s), s);
  for (const s of ['Closed test running', 'Version', 'undefined', 'null']) assert.ok(!brief.text.includes(s), s);
  assert.equal(status(), 'draft');

  p.put(markSent(p.book, h.id, { text: brief.text, via: 'share' }, p.by()));
  assert.equal(status(), 'waiting');
  assert.equal(dataOf(sentFor(p.book, h.id)[0]).body, brief.text, 'the exact text that left the phone is kept');

  const answer = `Sure!\n\n**${dataOf(h).code}**\n\nGrow more. ${'Seeds. '.repeat(8000)}`;
  const hit = matchReply(answer, p.book.live('handoff').map(r => ({ id: r.id, ...dataOf(r) })));
  assert.equal(hit.id, h.id);
  const got = addReply(p.book, hit.id, answer, p.by('grok', { how: 'shared' }));
  p.put(got.records);
  assert.equal(status(), 'review', 'for the owner to look at, not accepted');
  assert.equal(dataOf(repliesTo(p.book, h.id)[0]).body, answer, 'the full text');
  assert.equal(addReply(p.book, h.id, answer.replace(/\n/g, '\r\n'), p.by('grok')).duplicate, true);
  assert.equal(addReply(p.book, h.id, brief.text, p.by('grok')).echo, true, 'our own brief is not an answer');

  p.put(accept(p.book, h.id, p.by()));
  p.add('memory', { kind: 'decision', text: 'The slogan is “Grow more”', scope: 'app', app, from: h.id });
  const next = p.put(nextHandoff(p.book, p.get(h.id), { recipient: 'claude', need: 'Build the listing page' }, p.by()));
  assert.notEqual(dataOf(next).code, dataOf(h).code);
  const second = buildBrief(p.book, next, { app: facts });
  assert.ok(second.text.includes("Grok's answer starts here") && second.text.includes('Grow more. Seeds.'));
  assert.ok(second.text.includes('The slogan is “Grow more”'));
  assert.ok(!second.text.includes(dataOf(h).code), "the earlier code would send Claude's answer to the wrong place");
  assert.ok(hasCode(second.text, dataOf(next).code));
});

test('backing out of a share, sending back, and changing the mind', () => {
  const { p, h } = studio();
  const status = () => dataOf(p.get(h.id)).status;
  const send = (ask) => p.put(markSent(p.book, h.id, { text: `brief ${ask || ''}`, via: 'share', ask }, p.by()));
  const reply = (text) => p.put(addReply(p.book, h.id, text, p.by('grok')).records);
  send(); p.put(undoSent(p.book, h.id, p.by()));
  assert.equal(status(), 'draft'); assert.equal(sentFor(p.book, h.id).length, 0);
  assert.ok(!canMove(p.get(h.id), 'accepted'), 'a draft has nothing to accept');
  assert.throws(() => accept(p.book, h.id, p.by()));
  send(); reply('one');
  send('Shorter?');
  assert.equal(status(), 'waiting');
  p.put(undoSent(p.book, h.id, p.by()));
  assert.equal(status(), 'review', 'back to where it was');
  send('Shorter?'); p.put(cancel(p.book, h.id, p.by())); assert.equal(status(), 'cancelled');
  p.put(reopen(p.book, h.id, p.by())); assert.equal(status(), 'waiting', 'the follow-up is still out');
  reply('two'); p.put(accept(p.book, h.id, p.by()));
  p.put(reopen(p.book, h.id, p.by())); assert.equal(status(), 'review');
  p.put(accept(p.book, h.id, p.by())); reply('one more thing'); assert.equal(status(), 'review', 'a late answer is looked at too');
  assert.ok(history(p.get(h.id)).length > 8, 'every step is in the history');
});

test('deleting the answer to review makes the handoff wait again, unless there is another one', () => {
  const { p, h } = studio(), status = () => dataOf(p.get(h.id)).status;
  p.put(markSent(p.book, h.id, { text: 'brief', via: 'share' }, p.by()));
  p.put(addReply(p.book, h.id, 'one', p.by('grok')).records); p.put(addReply(p.book, h.id, 'two', p.by('grok')).records);
  const [one, two] = repliesTo(p.book, h.id);
  p.put(removeReply(p.book, two, p.by())); assert.equal(status(), 'review');
  p.put(removeReply(p.book, one, p.by())); assert.equal(status(), 'waiting');
  p.put(addReply(p.book, h.id, 'three', p.by('grok')).records); p.put(accept(p.book, h.id, p.by()));
  p.put(removeReply(p.book, repliesTo(p.book, h.id)[0], p.by())); assert.equal(status(), 'accepted', 'what was accepted stays so');
});

test('a follow-up carries the last answer, or only the question for a chat that has the rest', () => {
  const { p, h } = studio();
  p.put(markSent(p.book, h.id, { text: 'brief', via: 'share' }, p.by()));
  p.put(addReply(p.book, h.id, `${dataOf(h).code}\nMy long answer`, p.by('grok')).records);
  const full = buildBrief(p.book, p.get(h.id), { app: facts, followUp: 'Can it be shorter?' }).text;
  assert.ok(full.includes('My long answer') && full.includes('Can it be shorter?') && full.includes('Get listed'));
  const short = buildBrief(p.book, p.get(h.id), { app: facts, followUp: 'Can it be shorter?', short: true }).text;
  assert.ok(short.includes('Can it be shorter?') && hasCode(short, dataOf(h).code) && !short.includes('My long answer'));
});

test('a brief says when something about it needs a look', () => {
  const { p, h } = studio();
  const kinds = (b) => b.warnings.map(w => w.kind);
  const gone = buildBrief(p.book, h, { app: null });
  assert.deepEqual(kinds(gone), ['app-gone']);
  assert.ok(gone.text.includes('Sprout Log (no longer on the board)'));

  const old = p.add('memory', { kind: 'fact', text: 'Old fact', scope: 'studio' });
  p.put(replaceEntry(old, { text: 'New fact' }, p.by()));
  const b = buildBrief(p.book, h, { app: facts });
  assert.ok(b.text.includes('New fact') && !b.text.includes('Old fact'));

  const second = p.put(replaceEntry(old, { text: 'Newer fact' }, p.by()));
  const [w] = buildBrief(p.book, h, { app: facts }).warnings;
  assert.deepEqual([w.kind, w.ids.length], ['rivals', 2]);
  p.put(p.book.removal(second, p.by()));

  const m = p.add('memory', { kind: 'fact', text: 'Red', scope: 'studio' });
  const other = edit(m, { text: 'Blue' }, p.by()), mine = edit(m, { text: 'Green' }, p.by());
  p.put({ ...mine, versions: [...mine.versions, other.versions.at(-1)] });
  assert.deepEqual(buildBrief(p.book, h, { app: facts }).warnings, [{ kind: 'conflict', ids: [m.id] }]);
});

test('an earlier answer that is too long is cut, the instructions are not, and an open code fence is closed', () => {
  const { p, h } = studio();
  p.put(addReply(p.book, h.id, 'Intro\n```js\n' + 'let x = 1; // 🌱\n'.repeat(20000), p.by('grok')).records);
  const next = p.put(nextHandoff(p.book, p.get(h.id), { recipient: 'claude', need: 'Go on' }, p.by()));
  const b = buildBrief(p.book, next, { app: facts, limit: 20000 });
  assert.ok(b.text.length <= 20000, `${b.text.length}`);
  const w = b.warnings.find(x => x.kind === 'cut');
  assert.ok(w.left > 0 && b.text.includes(`${w.left} more characters`));
  const last = parse(b.text).at(-1);
  assert.equal(last.t, 'para');
  assert.ok(parse(b.text).some(x => x.t === 'heading' && x.kids[0].s === 'Your answer'), 'what follows is not swallowed by the fence');
});
