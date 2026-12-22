// The page of a note or a handoff: its text with boxes to tick, what was said
// about it, and the way to everything that can be done with it. What only a
// handoff has is in handoff.js.
import { h, icon, menuSheet, openPage, toast } from '../../js/ui.js';
import { conflict, dataOf, edit, isDeleted } from '../core/records.js';
import { removeNote, titleOf, undoRemoval, wholeText } from '../core/notes.js';
import { appOf, banner, byline, namesOf, section, smallBtn, spaceMark } from './parts.js';
import { showMarkdown } from './markdown.js';
import { commentCard, commentField, older, ticker } from './thread.js';
import { openCompare, openVersions } from './versions.js';
import { handoffParts } from './handoff.js';
import { suggested } from './suggestions.js';

const pages = new Map(); // note id → its open page

/**
 * What a kind of note adds to the page.
 * @typedef {object} Parts
 * @property {string} name  the page's title
 * @property {string} hint  in the empty comment field
 * @property {(d: object) => (Node|null)[]} [chips]
 * @property {(d: object, typing: boolean) => void} draw  fills `text`
 * @property {Element} text
 * @property {(c: object) => Element} card  one entry of the thread
 * @property {(all: object[]) => object[]} said  what of the thread to show
 * @property {Element|string} end  what is under the thread
 * @property {(d: object) => (object|null)[]} items  in its menu
 * @property {(what: string) => void} act  when one of them was chosen
 */

/** @param {{ over?: string }} [opts] over: the id of the app whose page is right under this one */
export function openNote(rl, id, { over } = {}) {
  pages.get(id)?.close();
  const as = rl.book.get(id).type === 'handoff' ? handoffParts(rl, id) : noteParts(rl, id);
  const page = openPage({
    title: as.name, className: 'rl-page',
    actions: [
      h('button', { class: 'icon-btn', 'aria-label': 'Edit', onclick: () => rl.write({ id }) }, icon('edit')),
      h('button', { class: 'icon-btn', 'aria-label': 'More', onclick: () => menu() }, icon('more')),
    ],
    onClose: () => { stop(); if (pages.get(id) === page) pages.delete(id); },
  });
  pages.set(id, page);
  const top = h('div'), thread = h('div', { class: 'rl-thread' }), stop = rl.follow({ draw });
  const note = () => rl.book.get(id);
  function draw() {
    const r = note();
    if (!r || isDeleted(r)) { page.close(); return; }
    const d = dataOf(r), scroll = page.body.scrollTop, app = appOf(rl, d.app), typing = rl.store.drafts.has(`note:${id}`);
    top.replaceChildren(...[
      typing ? banner('edit', 'You have changes here that are not saved.', smallBtn('Discard', () => { rl.store.setDraft(`note:${id}`, null); rl.redraw(); }), smallBtn('Continue', () => rl.write({ id }))) : null,
      conflict(r) ? banner('branch', `This ${as.name.toLowerCase()} was changed in two places. Both versions are kept.`, smallBtn('Choose', () => openCompare(rl, id))) : null,
      suggested(rl, r),
      d.title ? h('h1', { class: 'rl-title' }, d.title) : null, // without one, the text starts with it
      h('p', { class: 'rl-by' }, byline(rl, r)),
      h('div', { class: 'chips rl-about' },
        as.chips?.(d),
        app ? h('button', { class: 'chip', disabled: app.missing, onclick: () => { if (over === app.id) page.close(); else rl.host.openApp(app.id); } }, app.emoji ? `${app.emoji} ` : null, app.name, app.missing ? ' (not on this board)' : null) : null,
        d.to?.length ? h('span', { class: 'chip' }, icon('users', 'xs'), `To ${namesOf(rl, d.to)}`) : null,
        d.space ? h('span', { class: 'chip' }, rl.book.isPrivateSpace(d.space) ? null : icon('folder', 'xs'), spaceMark(rl, d)) : null,
        d.pinned ? h('span', { class: 'chip' }, icon('pin', 'xs'), 'Pinned') : null),
    ].filter(Boolean));
    as.draw(d, typing);
    const said = as.said(rl.book.thread(id)), comments = said.filter(c => dataOf(c).kind === 'comment').length;
    thread.replaceChildren(...(said.length ? [section(comments === said.length ? 'Comments' : 'What happened', said.length), ...said.map(as.card)] : []));
    page.body.scrollTop = scroll;
  }

  async function menu() {
    const d = dataOf(note());
    const what = await menuSheet({ title: titleOf(d), items: [
      ...as.items(d),
      { label: 'Share…', icon: 'upload', value: 'share' },
      { label: 'Save to memory…', icon: 'database', value: 'memory' },
      { label: d.pinned ? 'Unpin' : 'Pin to the top', icon: 'pin', value: 'pin' },
      { label: 'Mark as unread', icon: 'inbox', value: 'unread' },
      older(rl, id),
      { sep: true }, { label: 'Delete', icon: 'trash', value: 'delete', danger: true },
    ].filter(Boolean) });
    const r = note();
    if (!what || !r || isDeleted(r)) return;
    if (what === 'pin') rl.save([edit(r, { pinned: !dataOf(r).pinned }, rl.meta())]);
    else if (what === 'share') rl.share({ note: id });
    else if (what === 'versions') openVersions(rl, id);
    else if (what === 'memory') rl.remember({ note: id, text: wholeText(d) });
    else if (what === 'unread') { page.close(); rl.save([], { unread: [id] }); } else if (what !== 'delete') as.act(what);
    else {
      const before = [r, ...rl.book.commentsOf(id)];
      page.close();
      for (const k of ['note', 'comment', 'answer', 'brief', 'follow']) rl.store.setDraft(`${k}:${id}`, null);
      rl.save(removeNote(rl.book, id, rl.meta()));
      toast(`Deleted “${titleOf(d)}”`, { action: 'Undo', onAction: () => rl.save(undoRemoval(rl.book, before, rl.meta())) });
    }
  }

  page.body.append(top, as.text, thread, as.end, commentField(rl, id, as.hint, () => thread.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })));
  draw();
  if (rl.store.unread.has(id)) rl.save([], { read: [id] });
}

/** @returns {Parts} */
function noteParts(rl, id) {
  const text = h('div', { class: 'rl-text' });
  return {
    name: 'Note', hint: 'Add a comment, or paste an answer…', text, end: '',
    draw(d, typing) {
      // A box ticked now would be missing in the text that is still being written.
      showMarkdown(text, d.body, typing ? undefined : ticker(rl, id));
      if (!d.body) text.replaceChildren(h('p', { class: 'muted' }, 'No text yet.'));
    },
    said: (all) => all.filter(c => dataOf(c).kind !== 'sent'),
    card: (c) => commentCard(rl, c),
    items: () => [{ label: 'Hand off…', icon: 'share', value: 'handoff' }],
    act: () => { const { title, body, space, app, to } = dataOf(rl.book.get(id)); rl.handOff({ title, need: body, space, app, recipient: to.length === 1 ? to[0] : '' }); },
  };
}
