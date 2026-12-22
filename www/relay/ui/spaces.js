// Spaces: groups of notes, private or not.
import { confirmDialog, h, icon, openSheet, switchEl, toast } from '../../js/ui.js';
import { conflict, create, dataOf, edit, isDeleted } from '../core/records.js';
import { inSpace, removeSpace, undoRemoval } from '../core/notes.js';
import { sameName } from '../core/util.js';
import { attempt, byName, count, smallBtn } from './parts.js';
import { openCompare } from './versions.js';

/** Make a space, or change one. Resolves to its id, or null. */
export function editSpace(rl, id = null) {
  return new Promise((resolve) => {
    const r = id && rl.book.get(id), d = { name: '', private: false, ...(r && dataOf(r)) };
    let done = null;
    const name = h('input', { class: 'input', placeholder: 'Name', 'aria-label': 'Name of the space', value: d.name, maxlength: 80, autocapitalize: 'sentences', enterkeyhint: 'done', autofocus: true, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } } });
    const save = () => {
      const wanted = name.value.trim();
      if (!wanted) { name.focus(); return; }
      if (sameName(wanted, 'General') || rl.book.live('space').some(s => s.id !== id && sameName(dataOf(s).name, wanted))) { toast(`There already is a space called ${wanted}`); return; }
      const next = attempt(() => (r ? edit(rl.book.get(id), { name: wanted, private: d.private }, rl.meta()) : create('space', { name: wanted, private: d.private }, rl.meta())));
      if (!next) return;
      if (next !== r) rl.save([next]);
      done = next.id;
      sheet.close();
    };
    const sheet = openSheet({
      title: id ? 'Edit space' : 'New space',
      body: h('div', null, h('div', { class: 'field' }, name),
        h('div', { class: 'row' }, h('div', { class: 'grow' }, h('div', { class: 'field-label' }, 'Private'), h('div', { class: 'muted small-text' }, 'Its notes never leave this device, except in your own full backup.')), switchEl(d.private, (on) => { d.private = on; }, 'Private'))),
      footer: [h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')],
      onClose: () => resolve(done),
    });
  });
}

/** All spaces, to change or delete them. */
export function spacesSheet(rl) {
  const list = h('div', { class: 'list-rows' });
  const draw = () => list.replaceChildren(...rl.book.live('space').sort(byName).map(r => h('div', { class: 'item' },
    h('span', { class: 'ic' }, icon(rl.book.isPrivate(r) ? 'lock' : 'folder')),
    h('div', { class: 'txt' }, h('div', { class: 't' }, dataOf(r).name), h('div', { class: 's' }, count(inSpace(rl.book, r.id).length, 'note'), rl.book.isPrivate(r) ? ' · private' : '')),
    conflict(r) ? smallBtn('Two versions', () => openCompare(rl, r.id)) : h('button', { class: 'icon-btn', 'aria-label': `Edit ${dataOf(r).name}`, onclick: () => editSpace(rl, r.id) }, icon('edit', 'sm')),
    h('button', { class: 'icon-btn', 'aria-label': `Delete ${dataOf(r).name}`, onclick: () => drop(r.id) }, icon('trash', 'sm')))));
  draw();
  const stop = rl.follow({ draw });
  openSheet({ title: 'Spaces', body: list, footer: h('button', { class: 'btn', onclick: () => editSpace(rl) }, icon('plus', 'sm'), 'New space'), onClose: () => stop() });

  async function drop(id) {
    const r = rl.book.get(id), { name } = dataOf(r), notes = inSpace(rl.book, id);
    const how = await confirmDialog({
      title: `Delete ${name}?`, danger: true, confirm: notes.length ? 'Delete its notes too' : 'Delete', alt: notes.length ? 'Move them to General' : undefined,
      message: notes.length ? `There ${notes.length === 1 ? 'is 1 note' : `are ${notes.length} notes`} in it.${rl.book.isPrivate(r) ? ' In General they are not private any more.' : ''}` : 'It is empty.',
    });
    if (!how || isDeleted(rl.book.get(id))) return;
    const changes = removeSpace(rl.book, id, rl.meta(), { withNotes: how === true });
    const before = changes.map(x => rl.book.get(x.id));
    rl.save(changes);
    toast(`Deleted ${name}`, how === true || !notes.length ? { action: 'Undo', onAction: () => rl.save(undoRemoval(rl.book, before, rl.meta())) } : undefined);
  }
}
