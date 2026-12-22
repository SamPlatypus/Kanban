// The page of one note: its text with boxes to tick, what was said about it,
// and the way to everything that can be done with it.
import { h, icon, menuSheet, openPage, openSheet, toast } from '../../js/ui.js';
import { conflict, create, current, dataOf, edit, isDeleted } from '../core/records.js';
import { setTask } from '../core/markdown.js';
import { editions, readDraft, removeNote, titleOf, undoRemoval } from '../core/notes.js';
import { appOf, attempt, author, banner, byline, nameOf, pickAuthor, section, smallBtn, spaceMark } from './parts.js';
import { showMarkdown } from './markdown.js';
import { openCompare, openVersions } from './versions.js';

const pages = new Map(); // note id → its open page

/** @param {{ over?: string }} [opts] over: the id of the app whose page is right under this one */
export function openNote(rl, id, { over } = {}) {
  pages.get(id)?.close();
  const page = openPage({
    title: 'Note', className: 'rl-page',
    actions: [
      h('button', { class: 'icon-btn', 'aria-label': 'Edit', onclick: () => rl.write({ id }) }, icon('edit')),
      h('button', { class: 'icon-btn', 'aria-label': 'More', onclick: () => menu() }, icon('more')),
    ],
    onClose: () => { stop(); if (pages.get(id) === page) pages.delete(id); },
  });
  pages.set(id, page);
  const top = h('div'), text = h('div', { class: 'rl-text' }), thread = h('div');
  const stop = rl.follow({ draw });
  const note = () => rl.book.get(id);
  function draw() {
    const r = note();
    if (!r || isDeleted(r)) { page.close(); return; }
    const d = dataOf(r), scroll = page.body.scrollTop, app = appOf(rl, d.app), typing = rl.store.drafts.has(`note:${id}`);
    top.replaceChildren(...[
      typing ? banner('edit', 'You have changes here that are not saved.', smallBtn('Discard', () => { rl.store.setDraft(`note:${id}`, null); rl.redraw(); }), smallBtn('Continue', () => rl.write({ id }))) : null,
      conflict(r) ? banner('branch', 'This note was changed in two places. Both versions are kept.', smallBtn('Choose', () => openCompare(rl, id))) : null,
      d.title ? h('h1', { class: 'rl-title' }, d.title) : null, // without one, the text starts with it
      h('p', { class: 'rl-by' }, byline(rl, r)),
      h('div', { class: 'chips rl-about' },
        app ? h('button', { class: 'chip', disabled: app.missing, onclick: () => { if (over === app.id) page.close(); else rl.host.openApp(app.id); } }, app.emoji ? `${app.emoji} ` : null, app.name, app.missing ? ' (not on this board)' : null) : null,
        d.to.length ? h('span', { class: 'chip' }, icon('users', 'xs'), `To ${d.to.map(p => nameOf(rl, p)).join(', ')}`) : null,
        d.space ? h('span', { class: 'chip' }, rl.book.isPrivateSpace(d.space) ? null : icon('folder', 'xs'), spaceMark(rl, d)) : null,
        d.pinned ? h('span', { class: 'chip' }, icon('pin', 'xs'), 'Pinned') : null),
    ].filter(Boolean));
    // A box ticked now would be missing in the text that is still being written.
    showMarkdown(text, d.body, typing ? undefined : tick(id));
    if (!d.body) text.replaceChildren(h('p', { class: 'muted' }, 'No text yet.'));
    const said = rl.book.thread(id).filter(c => dataOf(c).kind !== 'sent');
    thread.replaceChildren(...(said.length ? [section('Comments', said.length), ...said.map(comment)] : []));
    page.body.scrollTop = scroll;
  }
  /** Ticking a box in the note or in a comment. */
  function tick(rid) {
    return (line, done) => {
      const r = rl.book.get(rid);
      rl.save([edit(r, { body: setTask(dataOf(r).body, line, done) }, rl.meta())]);
    };
  }

  // ---------------- comments ----------------
  function comment(c) {
    const body = showMarkdown(h('div'), dataOf(c).body, tick(c.id));
    return h('article', { class: 'rl-comment', dataset: { id: c.id } },
      h('div', { class: 'head' }, h('p', { class: 'rl-by' }, byline(rl, c)), h('button', { class: 'icon-btn', 'aria-label': 'Comment options', onclick: () => commentMenu(c.id) }, icon('more', 'sm'))),
      conflict(c) ? banner('branch', 'This comment was changed in two places.', smallBtn('Choose', () => openCompare(rl, c.id))) : null, body);
  }
  /** The menu item that leads to earlier versions, if there are any. */
  function older(rid) {
    const n = editions(rl.book.get(rid)).length - 1;
    return n > 0 ? { label: 'Earlier versions', icon: 'history', value: 'versions', hint: String(n) } : null;
  }
  async function commentMenu(cid) {
    const what = await menuSheet({ title: 'Comment', items: [{ label: 'Edit', icon: 'edit', value: 'edit' }, older(cid), { sep: true }, { label: 'Delete', icon: 'trash', value: 'delete', danger: true }].filter(Boolean) });
    const c = rl.book.get(cid);
    if (!what || !c || isDeleted(c)) return;
    if (what === 'edit') editComment(rl, cid);
    else if (what === 'versions') openVersions(rl, cid);
    else {
      rl.save([rl.book.removal(c, rl.meta())]);
      toast('Comment deleted', { action: 'Undo', onAction: () => rl.save(undoRemoval(rl.book, [c], rl.meta())) });
    }
  }
  /** The field at the end of the page. What is typed is kept until it is added. */
  function composer() {
    const key = `comment:${id}`, d = readDraft(rl.store.drafts.get(key), { body: '', by: rl.book.me });
    if (!rl.book.person(d.by)) d.by = rl.book.me;
    const keep = () => rl.store.setDraft(key, d.body.trim() ? { ...d, at: Date.now() } : null);
    const field = h('textarea', { class: 'textarea', rows: 3, placeholder: 'Add a comment, or paste an answer…', 'aria-label': 'Comment', value: d.body, oninput: () => { d.body = field.value; keep(); } });
    const who = h('button', { class: 'chip', onclick: async () => { const by = await pickAuthor(rl, d.by); if (by) { d.by = by; name(); keep(); } } });
    const name = () => who.replaceChildren(icon('edit', 'xs'), `By ${nameOf(rl, d.by).replace('You', 'you')}`);
    name();
    const add = () => {
      if (!d.body.trim()) { field.focus(); return; }
      const c = attempt(() => create('comment', { note: id, body: d.body.trim() }, rl.meta(d.by)));
      if (!c) return;
      Object.assign(d, { body: '', by: rl.book.me });
      field.value = ''; name(); keep();
      rl.save([c]);
      thread.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };
    return h('div', { class: 'rl-composer' }, field, h('div', { class: 'row' }, who, h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: add }, 'Add comment')));
  }

  // ---------------- what can be done with it ----------------
  async function menu() {
    const d = dataOf(note());
    const what = await menuSheet({ title: titleOf(d), items: [
      { label: d.pinned ? 'Unpin' : 'Pin to the top', icon: 'pin', value: 'pin' },
      { label: 'Mark as unread', icon: 'inbox', value: 'unread' },
      older(id),
      { sep: true }, { label: 'Delete', icon: 'trash', value: 'delete', danger: true },
    ].filter(Boolean) });
    const r = note();
    if (!what || !r || isDeleted(r)) return;
    if (what === 'pin') rl.save([edit(r, { pinned: !dataOf(r).pinned }, rl.meta())]);
    else if (what === 'versions') openVersions(rl, id);
    else if (what === 'unread') { page.close(); rl.save([], { unread: [id] }); } else {
      const before = [r, ...rl.book.commentsOf(id)];
      page.close();
      rl.store.setDraft(`note:${id}`, null); rl.store.setDraft(`comment:${id}`, null);
      rl.save(removeNote(rl.book, id, rl.meta()));
      toast(`Deleted “${titleOf(d)}”`, { action: 'Undo', onAction: () => rl.save(undoRemoval(rl.book, before, rl.meta())) });
    }
  }

  page.body.append(top, text, thread, composer());
  draw();
  if (rl.store.unread.has(id)) rl.save([], { read: [id] });
}

function editComment(rl, id) {
  const key = `comment:${id}`, from = current(rl.book.get(id));
  const d = readDraft(rl.store.drafts.get(key), { body: from.data.body, base: from.v });
  const field = h('textarea', { class: 'textarea', rows: 8, 'aria-label': 'Comment', value: d.body, oninput: () => { d.body = field.value; rl.store.setDraft(key, d.body === from.data.body ? null : { ...d, at: Date.now() }); } });
  const sheet = openSheet({
    title: 'Edit comment', body: field,
    footer: [
      h('button', { class: 'btn ghost', onclick: () => { rl.store.setDraft(key, null); sheet.close(); } }, 'Cancel'),
      h('button', { class: 'btn primary', onclick: () => {
        if (!d.body.trim()) { field.focus(); return; }
        const r = attempt(() => edit(rl.book.get(id), { body: d.body.trim() }, rl.meta(), d.base));
        if (!r) return;
        rl.store.setDraft(key, null);
        rl.save([r]);
        sheet.close();
      } }, 'Save'),
    ],
  });
}
