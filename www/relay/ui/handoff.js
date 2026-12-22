// What a handoff's page has that a note's has not: where it stands and what to
// do next, its parts, the briefs that left, the answers, and a field to paste
// one. Nothing here changes the board by itself: the owner taps a button, and
// the board's own dialogs do it.
import { confirmDialog, h, icon, openPage, toast } from '../../js/ui.js';
import { dataOf, isDeleted } from '../core/records.js';
import { accept, addReply, canMove, cancel, reopen, repliesTo, sentFor, undoSent } from '../core/handoff.js';
import { cleanReply, hasCode, matchReply } from '../core/reply.js';
import { PARTS, titleOf } from '../core/notes.js';
import { attempt, banner, nameOf, smallBtn } from './parts.js';
import { didBy } from '../ways/index.js';
import { showMarkdown } from './markdown.js';
import { commentCard, composer, selectedIn, ticker } from './thread.js';
import { openBrief } from './brief.js';

const personOf = (rl, d) => (d.recipient ? nameOf(rl, d.recipient) : '');
/** Add a line to the app's devlog. A private handoff leaves no trace there, because the board can be shared. */
export function logged(rl, id, key, text) {
  const r = rl.book.get(id), { app } = dataOf(r);
  if (app && !rl.book.isPrivate(r)) rl.host.log(app.id, `${text}: ${titleOf(dataOf(r))}`, key);
}
/** The owner backed out of a share: the handoff is as it was before. */
export function takeBack(rl, id) {
  const last = sentFor(rl.book, id).at(-1), changes = attempt(() => undoSent(rl.book, id, rl.meta()));
  if (!changes) return;
  rl.save(changes);
  rl.host.unlog(last.id);
}
const acceptedKey = (id) => `${id}:accepted`;

/** @returns {import('./note.js').Parts} */
export function handoffParts(rl, id) {
  const note = () => rl.book.get(id), data = () => dataOf(note());
  const text = h('div'), stands = h('div'), links = h('div', { class: 'chips rl-links' });
  const parts = PARTS.map(([key, name]) => { const el = h('div'); return { key, el, box: h('section', { class: 'rl-part' }, h('h2', null, name), el) }; });
  const none = h('p', { class: 'muted' }, 'Nothing is written in it yet.');
  text.append(stands, h('div', { class: 'rl-text' }, none, ...parts.map(p => p.box)), links);

  // ---------------- where it stands ----------------
  const btn = (label, ic, onclick, cls = '') => h('button', { class: `btn ${cls}`, onclick }, icon(ic, 'sm'), label);
  function card(title, about, ...buttons) {
    return h('div', { class: 'rl-status' }, h('b', null, title), about ? h('p', null, about) : null, h('div', { class: 'row' }, ...buttons.filter(Boolean)));
  }
  function status(d) {
    const who = personOf(rl, d), secret = rl.book.isPrivate(note()), last = sentFor(rl.book, id).at(-1), answer = repliesTo(rl.book, id).at(-1);
    const stays = secret && ['draft', 'waiting', 'review'].includes(d.status)
      ? banner('lock', 'It is in a private space, so it stays on this device.', smallBtn('Edit', () => rl.write({ id }))) : null;
    const next = {
      draft: () => (secret ? null : card('Not shared yet', `The brief is the text ${who || 'they'} will get. You see all of it before it leaves this device.`, btn('See the brief', 'arrowRight', () => openBrief(rl, id), 'primary'))),
      waiting: () => card(who ? `Waiting for ${who}` : 'Waiting for a reply',
        last ? [`${didBy(dataOf(last).via, who)} `, h('time', { title: rl.host.date(last.created.at) }, rl.host.ago(last.created.at)), '. Paste the answer here when you have it.'] : 'Paste the answer here when you have it.',
        btn('Paste the answer', 'inbox', () => { end.scrollIntoView({ block: 'center' }); end.querySelector('textarea').focus({ preventScroll: true }); }, 'primary'),
        secret ? null : btn('Share again', 'share', () => openBrief(rl, id, { ask: last ? dataOf(last).ask : '' })),
        last ? btn("It didn't go out", 'restore', () => { takeBack(rl, id); toast('Taken back'); }, 'ghost') : null),
      review: () => card(answer ? `${nameOf(rl, answer.created.by)} answered` : 'To review', 'Look it over. Then accept it, or ask for more.',
        btn('Accept', 'check', take, 'primary'), secret ? null : btn('Follow up', 'comment', () => openBrief(rl, id, { follow: true }))),
      accepted: () => card('Accepted', null, btn('Hand off the next step', 'arrowRight', nextStep, 'primary')),
      cancelled: () => card('Cancelled', null, btn('Reopen', 'restore', again)),
    }[d.status]();
    stands.replaceChildren(...[stays, next].filter(Boolean));
  }
  function take() {
    const answered = repliesTo(rl.book, id).length, who = personOf(rl, data()), done = attempt(() => accept(rl.book, id, rl.meta()));
    if (!done) return;
    rl.save([done]);
    logged(rl, id, acceptedKey(id), answered && who ? `Accepted ${who}'s answer` : 'Accepted a handoff');
    toast('Accepted', { action: 'Undo', onAction: again });
  }
  function again() {
    if (isDeleted(note())) return;
    if (data().status === 'accepted') rl.host.unlog(acceptedKey(id));
    rl.save([reopen(rl.book, id, rl.meta())]);
  }
  function nextStep() {
    const { title, goal, space, app } = data();
    rl.handOff({ title, goal, space, app, follows: id });
  }

  // ---------------- its thread ----------------
  const sentCard = (c) => {
    const d = dataOf(c);
    return h('button', { class: 'rl-sent', dataset: { id: c.id }, onclick: () => openSent(rl, c.id) }, icon('share', 'sm'),
      h('span', { class: 'main' }, h('span', null, didBy(d.via, d.to ? nameOf(rl, d.to) : ''), d.ask ? ', with a follow-up:' : ''), d.ask ? h('span', { class: 'ask' }, d.ask) : null),
      h('time', { title: rl.host.date(c.created.at) }, rl.host.ago(c.created.at)));
  };
  function replyCard(c) {
    const says = cleanReply(dataOf(c).body, data().code), body = showMarkdown(h('div'), says), app = data().app && rl.host.app(data().app.id);
    let picked = '';
    const look = () => { picked = selectedIn(body); }; // before the tap clears it
    const small = (label, ic, onclick) => h('button', { class: 'btn small', onpointerdown: look, onclick }, icon(ic, 'sm'), label);
    return commentCard(rl, c, { cls: 'answer', body, below: h('div', { class: 'row rl-use' },
      small('Save to memory', 'database', () => rl.remember({ note: id, text: picked || says, picked: !!picked })),
      app ? small(`Update ${app.name}…`, 'edit', () => rl.host.changeApp(app.id, picked)) : null) });
  }

  // ---------------- pasting an answer ----------------
  async function attach(d) {
    let to = id;
    const hit = hasCode(d.body, data().code) ? null : matchReply(d.body, rl.book.live('handoff').map(r => ({ id: r.id, ...dataOf(r) })));
    if (hit?.id) {
      const how = await confirmDialog({
        title: 'This answer is for another handoff', message: `The code in it belongs to “${titleOf(dataOf(rl.book.get(hit.id)))}”.`, confirm: 'Attach it there', alt: 'Attach it here',
      });
      if (!how) return false;
      if (how === true) to = hit.id;
    }
    const got = attempt(() => addReply(rl.book, to, d.body, rl.meta(d.by)));
    if (!got) return false;
    if (got.echo) { toast('That is your own brief, not an answer'); return false; }
    if (got.duplicate) { toast('That answer is already here'); return true; }
    rl.save(got.records);
    toast('Answer attached. Look it over, then accept it.');
    const el = to === id && document.querySelector(`.rl-comment[data-id="${got.records.at(-1).id}"]`);
    if (el) el.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return true;
  }
  const paste = composer(rl, id, { what: 'answer', label: 'Answer', hint: 'All of it, as it is', button: 'Attach answer', rows: 4, by: () => data().recipient || rl.book.me, add: attach });
  const end = h('div', { class: 'rl-answer' }, h('h3', null, 'Paste the answer'), paste.el);

  return {
    name: 'Handoff', text, end, hint: 'Add a comment…',
    chips: (d) => [d.recipient ? h('span', { class: 'chip' }, icon('users', 'xs'), `To ${nameOf(rl, d.recipient)}`) : null],
    draw(d, typing) {
      status(d);
      for (const { key, el, box } of parts) { box.hidden = !d[key].trim(); showMarkdown(el, d[key], typing ? undefined : ticker(rl, id, key)); }
      none.hidden = parts.some(p => !p.box.hidden);
      const link = (r, ic, label) => h('button', { class: 'chip', onclick: () => rl.openNote(r.id) }, icon(ic, 'xs'), h('span', { class: 'rl-cut' }, `${label} “${titleOf(dataOf(r))}”`));
      const before = d.follows && rl.book.get(d.follows);
      links.replaceChildren(...[before && !isDeleted(before) ? link(before, 'arrowUp', 'After') : null,
        ...rl.book.live('handoff').filter(r => dataOf(r).follows === id).map(r => link(r, 'arrowRight', 'Next:'))].filter(Boolean));
      end.hidden = ['draft', 'cancelled'].includes(d.status);
      paste.name();
    },
    said: (all) => all,
    card: (c) => ({ sent: sentCard, reply: replyCard }[dataOf(c).kind] || ((x) => commentCard(rl, x)))(c),
    items: (d) => [
      d.status === 'waiting' ? { label: 'Accept without an answer', icon: 'check', value: 'accept' } : null,
      d.status === 'accepted' ? { label: 'Reopen', icon: 'restore', value: 'reopen' } : null,
      canMove(note(), 'cancelled') ? { label: 'Cancel this handoff', icon: 'close', value: 'cancel' } : null,
    ],
    act(what) {
      if (what === 'accept') take();
      else if (what === 'reopen') again();
      else {
        const done = attempt(() => cancel(rl.book, id, rl.meta()));
        if (!done) return;
        rl.save([done]);
        toast('Cancelled', { action: 'Undo', onAction: again });
      }
    },
  };
}

/** The exact text that left. */
function openSent(rl, id) {
  const c = rl.book.get(id), d = dataOf(c);
  openPage({ title: 'What was shared', className: 'rl-page' }).body.append(
    h('p', { class: 'rl-by' }, `${didBy(d.via, d.to ? nameOf(rl, d.to) : '')} · ${rl.host.date(c.created.at)}`), h('pre', { class: 'rl-exact' }, d.body));
}
