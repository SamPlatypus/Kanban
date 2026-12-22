// Pieces the screens share: who and when, the row of a note, and the pickers.
import { chipToggles, h, icon, menuSheet, openSheet, toast } from '../../js/ui.js';
import { current, dataOf } from '../core/records.js';
import { asksMe, isForMe, isMine } from '../core/handoff.js';
import { authorLine } from '../core/people.js';
import { previewOf, shownSpace, titleOf } from '../core/notes.js';
import { RelayError } from '../core/util.js';

/** Run something that may be refused, and tell the owner why. Returns undefined if it was. */
export function attempt(fn) {
  try { return fn(); } catch (e) {
    if (!(e instanceof RelayError)) throw e;
    toast(e.message);
    return undefined;
  }
}
export const nameOf = (rl, id) => (rl.book.isMe(id) ? 'You' : rl.book.person(id)?.name || 'Someone');
/** The same inside a sentence: "to you, Grok". */
export const namesOf = (rl, ids) => ids.map(id => nameOf(rl, id).replace(/^You$/, 'you')).join(', ');
/** "Grok, pasted by you" for a version or for how a record was created. */
export const author = (rl, stamp) => authorLine(stamp, id => rl.book.person(id), rl.book.me);
/** Who wrote a record and when, and who changed it last. */
export function byline(rl, r) {
  const last = current(r), first = r.created;
  return [
    `${author(rl, first)} · `, h('time', { title: rl.host.date(first.at) }, rl.host.ago(first.at)),
    last && r.versions.length > 1 ? [` · edited by ${author(rl, last).replace(/^You/, 'you')} `, h('time', { title: rl.host.date(last.at) }, rl.host.ago(last.at))] : null,
  ];
}

export const number = (n) => n.toLocaleString('en-US');
export const count = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;
/** The name of the space a note is in, with a lock if it is private; null for General. */
export function spaceMark(rl, d) {
  if (!d.space) return null;
  const secret = rl.book.isPrivateSpace(d.space), name = shownSpace(rl.book, d) ? rl.book.spaceName(d.space) : secret ? 'Private' : '';
  return name ? h('span', { class: 'rl-space' }, secret ? icon('lock', 'xs') : null, name) : null;
}
/** An app as it is on the board now, or what is known of one that is not on it. */
export const appOf = (rl, ref) => ref && (rl.host.app(ref.id) || { ...ref, name: ref.name || 'An app', emoji: '', missing: true });

const STATUS = { draft: ['', 'Draft'], waiting: ['info', 'Waiting for a reply'], review: ['acc', 'Reply to review'], accepted: ['good', 'Accepted'], cancelled: ['', 'Cancelled'] };
/** Where a handoff stands. */
function statusTag(rl, r, d) {
  const theirs = !isMine(rl.book, r), open = d.status === 'draft' || d.status === 'waiting';
  const [cls, text] = theirs && asksMe(rl.book, r) ? ['acc', 'For you to answer'] : theirs && open && isForMe(rl.book, r) ? ['info', 'You answered'] : theirs && d.status === 'review' ? ['info', 'Answered']
    : d.status === 'waiting' && d.recipient ? ['info', `Waiting for ${nameOf(rl, d.recipient)}`] : STATUS[d.status];
  return h('span', { class: `tag ${cls}` }, text);
}
/**
 * A note or a handoff in a list. `x` is an item of core/notes.js.
 * @param {{ onclick: () => void, text?: Node[], app?: boolean }} opts text: instead of the preview. app: false leaves out the app
 */
export function noteRow(rl, x, { onclick, text, app: withApp = true }) {
  const { record: r, data: d } = x, app = appOf(rl, d.app), unread = x.why.includes('unread');
  const about = [author(rl, r.created), withApp && app ? app.name : null, d.to?.length ? `to ${namesOf(rl, d.to)}` : d.recipient && d.status !== 'waiting' ? `to ${namesOf(rl, [d.recipient])}` : null];
  const preview = text || previewOf(d);
  return h('button', { class: 'rl-row' + (unread ? ' unread' : ''), dataset: { id: r.id }, onclick },
    h('span', { class: 'em' }, (withApp && app?.emoji) || icon(d.pinned ? 'pin' : d.status ? 'share' : 'note')),
    h('span', { class: 'main' },
      h('span', { class: 'top' }, unread ? h('span', { class: 'dot', role: 'img', 'aria-label': 'Unread' }) : null, h('span', { class: 'nm' }, titleOf(d)), h('span', { class: 'when' }, rl.host.ago(x.at))),
      preview.length ? h('span', { class: 'pre' }, preview) : null,
      h('span', { class: 'sub' }, about.filter(Boolean).join(' · '), spaceMark(rl, d),
        x.comments ? h('span', { class: 'said', 'aria-label': count(x.comments, 'comment') }, icon('comment', 'xs'), x.comments) : null,
        rl.store.drafts.has(`note:${r.id}`) ? h('span', { class: 'tag' }, 'Unsaved changes') : null,
        d.status ? statusTag(rl, r, d) : null, x.why.includes('conflict') ? h('span', { class: 'tag warn' }, 'Two versions') : null, x.why.includes('suggested') ? h('span', { class: 'tag acc' }, 'Suggested change') : null)));
}
export const section = (title, n) => h('div', { class: 'sec-h' }, h('h3', null, title), h('span', { class: 'n' }, n));
export const banner = (ic, text, ...buttons) => h('div', { class: 'banner rl-banner' }, h('span', { class: 'ic' }, icon(ic)), h('div', { class: 'txt' }, text), ...buttons);
export const smallBtn = (label, onclick, cls = '') => h('button', { class: `btn small ${cls}`, onclick }, label);

// ---------------- pickers ----------------
/** Everyone there is to choose from. Someone who left the board is offered only where they are chosen already. */
function choices(rl, chosen, withMe) {
  const { people, me } = rl.book, is = new Set(chosen.map(id => rl.book.person(id)?.id));
  return people.filter(p => is.has(p.id) || (!p.gone && (withMe || p.id !== me)));
}
const chip = (rl) => (p) => ({ value: p.id, label: nameOf(rl, p.id) });
async function peopleSheet(rl, { title, hint, chosen, withMe = false, single = false, later, onLater }) {
  await rl.host.syncPeople();
  return new Promise((resolve) => {
    let picked = [...new Set(chosen.map(id => rl.book.person(id)?.id).filter(Boolean))], done = false;
    const all = choices(rl, chosen, withMe);
    // Picking the author is one tap. Among several people the ones picked in the other group stay.
    const group = (label, kind) => {
      const list = all.filter(p => p.kind === kind);
      if (!list.length) return null;
      const chips = chipToggles(list.map(chip(rl)), picked, (now) => {
        picked = single ? now : [...picked.filter(id => !list.some(p => p.id === id)), ...now];
        if (single) { done = true; sheet.close(); }
      }, { single });
      return h('div', { class: 'field' }, h('div', { class: 'field-label' }, label), chips);
    };
    const sheet = openSheet({
      title,
      body: h('div', null, hint ? h('p', { class: 'msg' }, hint) : null, group('People', 'human'), group('AI team', 'agent'),
        all.length ? null : h('p', { class: 'msg' }, 'There is no one else yet. Add people in Schedule, or your AI team in Settings.')),
      footer: later ? h('button', { class: 'btn ghost', onclick: () => { picked = []; done = true; onLater(); sheet.close(); } }, later) : single ? null : h('button', { class: 'btn primary', onclick: () => { done = true; sheet.close(); } }, 'Done'),
      onClose: () => resolve(done ? picked : null),
    });
  });
}
/** The people a note is for: their ids, or null if nothing was chosen. */
export const pickPeople = (rl, chosen) => peopleSheet(rl, { title: 'Who is it for?', chosen });
/** Who a handoff is for: their id, '' for no one yet, or null if nothing was chosen. */
export async function pickRecipient(rl, chosen) {
  let later = false;
  const p = await peopleSheet(rl, { title: 'Hand off to', chosen: chosen ? [chosen] : [], single: true, later: 'Decide later', onLater: () => { later = true; } });
  return p && (p[0] ?? (later ? '' : chosen));
}
/** Who wrote it, or null. */
export async function pickAuthor(rl, by) {
  const p = await peopleSheet(rl, { title: 'Who wrote it?', hint: 'For something you paste in for someone else. It will say that you pasted it.', chosen: [by], withMe: true, single: true });
  return p && (p[0] ?? by);
}
/** { app } with the app or null for none, or undefined if nothing was chosen. */
export function pickApp(rl, chosen, { none = true } = {}) {
  return new Promise((resolve) => {
    let result;
    const take = (app) => { result = { app }; sheet.close(); };
    const list = h('div', { class: 'menu' });
    const option = (label, em, app, on) => h('button', { class: on ? 'current' : '', onclick: () => take(app) }, h('span', { class: 'rl-em' }, em), h('span', { style: 'flex:1' }, label), on ? icon('check', 'sm') : null);
    const draw = () => {
      const q = input.value.trim().toLowerCase();
      const apps = rl.host.apps().filter(a => a.name.toLowerCase().includes(q));
      list.replaceChildren(q || !none ? '' : option('No app', icon('close', 'sm'), null, !chosen), ...apps.map(a => option(a.name, a.emoji, { id: a.id, name: a.name }, a.id === chosen?.id)),
        apps.length ? '' : h('p', { class: 'msg' }, q ? 'No app with that name.' : 'There are no apps on the board yet.'));
    };
    const input = h('input', { class: 'input', type: 'search', placeholder: 'Find an app…', 'aria-label': 'Find an app', oninput: () => draw() });
    draw();
    const sheet = openSheet({ title: 'About which app?', body: h('div', null, input, list), onClose: () => resolve(result) });
  });
}
/** The id of a space ('' for General), 'new' to make one, or null. */
export const pickSpace = (rl, chosen, { general = true } = {}) => menuSheet({
  title: 'Space',
  items: [
    ...(general ? [{ label: 'General', icon: 'inbox', value: '', current: !chosen }] : []),
    ...rl.book.live('space').sort(byName).map(r => ({ label: dataOf(r).name, icon: rl.book.isPrivate(r) ? 'lock' : 'folder', value: r.id, current: r.id === chosen })),
    { sep: true }, { label: 'New space…', icon: 'plus', value: 'new' },
  ],
});
export const byName = (a, b) => dataOf(a).name.localeCompare(dataOf(b).name);
