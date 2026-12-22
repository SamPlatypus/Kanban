// What is said under a note or a handoff: comments, and the field to add one.
import { h, icon, menuSheet, openSheet, toast } from '../../js/ui.js';
import { conflict, create, current, dataOf, edit, isDeleted } from '../core/records.js';
import { setTask } from '../core/markdown.js';
import { removeReply } from '../core/handoff.js';
import { editions, readDraft, undoRemoval } from '../core/notes.js';
import { attempt, banner, byline, nameOf, pickAuthor, smallBtn } from './parts.js';
import { showMarkdown } from './markdown.js';
import { openCompare, openVersions } from './versions.js';
import { suggested } from './suggestions.js';

/** For showMarkdown: ticking a box in a field of a record. */
export const ticker = (rl, id, field = 'body') => (line, done) => {
  const r = rl.book.get(id);
  rl.save([edit(r, { [field]: setTask(dataOf(r)[field], line, done) }, rl.meta())]);
};
/** The menu item that leads to earlier versions, if there are any. */
export function older(rl, id) {
  const n = editions(rl.book.get(id)).length - 1;
  return n > 0 ? { label: 'Earlier versions', icon: 'history', value: 'versions', hint: String(n) } : null;
}
/** What is selected inside `el`, or ''. */
export function selectedIn(el) {
  const s = window.getSelection();
  return s?.rangeCount && el.contains(s.getRangeAt(0).commonAncestorContainer) ? s.toString().trim() : '';
}

/** One comment. `body` instead of its text as it is; `below` goes under it. */
export function commentCard(rl, c, { body = showMarkdown(h('div'), dataOf(c).body, ticker(rl, c.id)), below = null, cls = '' } = {}) {
  return h('article', { class: `rl-comment ${cls}`, dataset: { id: c.id } },
    h('div', { class: 'head' }, h('p', { class: 'rl-by' }, byline(rl, c)), h('button', { class: 'icon-btn', 'aria-label': 'Comment options', onclick: () => commentMenu(rl, c.id) }, icon('more', 'sm'))),
    conflict(c) ? banner('branch', 'This comment was changed in two places.', smallBtn('Choose', () => openCompare(rl, c.id))) : null, suggested(rl, c), body, below);
}
async function commentMenu(rl, id) {
  const answer = dataOf(rl.book.get(id)).kind === 'reply', name = answer ? 'Answer' : 'Comment';
  const what = await menuSheet({ title: name, items: [
    { label: 'Edit', icon: 'edit', value: 'edit' }, answer ? null : { label: 'Save to memory…', icon: 'database', value: 'memory' }, older(rl, id),
    { sep: true }, { label: 'Delete', icon: 'trash', value: 'delete', danger: true }].filter(Boolean) });
  const c = rl.book.get(id);
  if (!what || !c || isDeleted(c)) return;
  if (what === 'edit') editComment(rl, id);
  else if (what === 'versions') openVersions(rl, id);
  else if (what === 'memory') rl.remember({ note: dataOf(c).note, text: dataOf(c).body });
  else {
    const changes = answer ? removeReply(rl.book, c, rl.meta()) : [rl.book.removal(c, rl.meta())], note = changes.length > 1 && dataOf(rl.book.get(changes[0].id));
    rl.save(changes);
    toast(`${name} deleted`, { action: 'Undo', onAction: () => {
      const back = undoRemoval(rl.book, [c], rl.meta()), now = note && rl.book.get(changes[0].id);
      if (now && dataOf(now)?.status === dataOf(changes[0]).status) back.push(edit(now, { status: note.status }, rl.meta()));
      rl.save(back);
    } });
  }
}
function editComment(rl, id) {
  const key = `comment:${id}`, from = current(rl.book.get(id));
  const d = readDraft(rl.store.drafts.get(key), { body: from.data.body, base: from.v });
  const field = h('textarea', { class: 'textarea', rows: 8, 'aria-label': 'Comment', value: d.body, oninput: () => { d.body = field.value; rl.store.setDraft(key, d.body === from.data.body ? null : { ...d, at: Date.now() }); } });
  const sheet = openSheet({
    title: from.data.kind === 'reply' ? 'Edit answer' : 'Edit comment', body: field,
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

/**
 * A field to write in under the note, with who wrote it. What is typed is kept until it is added.
 * Returns { el, name }: name() shows again who `by` is.
 * @param {{ what: string, hint: string, button: string, by?: () => string, rows?: number, add: (d: { body: string, by: string }) => boolean|Promise<boolean> }} opts
 *   what: the draft's kind. by: whose words these usually are, unless the owner picks someone. add: false keeps the text in the field
 */
export function composer(rl, id, { what, hint, label = 'Comment', button, by = () => rl.book.me, rows = 3, add }) {
  const key = `${what}:${id}`, d = readDraft(rl.store.drafts.get(key), { body: '', by: '' });
  const writer = () => (rl.book.person(d.by) ? d.by : by());
  const keep = () => rl.store.setDraft(key, d.body.trim() ? { ...d, at: Date.now() } : null);
  const field = h('textarea', { class: 'textarea', rows, placeholder: hint, 'aria-label': label, value: d.body, oninput: () => { d.body = field.value; keep(); } });
  const who = h('button', { class: 'chip', onclick: async () => { const p = await pickAuthor(rl, writer()); if (p) { d.by = p; name(); keep(); } } });
  const name = () => who.replaceChildren(icon('edit', 'xs'), `By ${nameOf(rl, writer()).replace('You', 'you')}`);
  name();
  const send = async () => {
    if (!d.body.trim()) { field.focus(); return; }
    if (!await add({ body: d.body, by: writer() })) return;
    Object.assign(d, { body: '', by: '' });
    field.value = ''; name(); keep();
  };
  const el = h('div', { class: 'rl-composer' }, field, h('div', { class: 'row' }, who, h('span', { class: 'spacer' }), h('button', { class: 'btn primary', onclick: send }, button)));
  return { el, name };
}
export const commentField = (rl, id, hint, added) => composer(rl, id, {
  what: 'comment', hint, button: 'Add comment',
  add(d) {
    const c = attempt(() => create('comment', { note: id, body: d.body.trim() }, rl.meta(d.by)));
    if (c) { rl.save([c]); added(); }
    return !!c;
  },
}).el;
