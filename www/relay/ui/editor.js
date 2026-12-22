// Writing a note. Everything typed is kept as a draft right away, so leaving
// the page, a call or a closed app loses nothing.
import { h, icon, openPage, toast } from '../../js/ui.js';
import { current } from '../core/records.js';
import { insertBlock, markLines, wrap } from '../core/compose.js';
import { saveNote } from '../core/notes.js';
import { uid } from '../core/util.js';
import { attempt } from './parts.js';
import { aboutChips, draftOf, writingField } from './fields.js';

const TOOLS = [
  ['heading', 'Heading', (...a) => markLines(...a, 'heading')],
  ['bold', 'Bold', (...a) => wrap(...a, '**')],
  ['list', 'List', (...a) => markLines(...a, 'list')],
  ['checklist', 'Checklist', (...a) => markLines(...a, 'check')],
  ['csv', 'Table', (...a) => insertBlock(...a, 'table')],
  ['fold', 'Section that folds', (...a) => insertBlock(...a, 'section')],
];

/** @param {{ id?: string, key?: string, preset?: object }} opts id: change this note. key: go on with this draft. preset: what a new one starts with */
export function openEditor(rl, { id = null, key = id ? `note:${id}` : `note-${uid()}`, preset = {} } = {}) {
  const from = id ? current(rl.book.get(id)) : null;
  const { title, body, space, app, to } = from?.data || { title: '', body: '', space: '', app: null, to: [], ...preset };
  const { d, keep, done: clear, left } = draftOf(rl, key, { title, body, space, app, to, by: rl.book.me, base: from?.v || '', how: '' }); // how: when the text was not typed here
  const page = openPage({
    title: id ? 'Edit note' : 'New note', className: 'rl-page rl-editor', onClose: left,
    actions: [h('button', { class: 'btn primary small', onclick: () => save() }, 'Save')],
  });
  const titleEl = h('input', {
    class: 'rl-title', placeholder: 'Title (optional)', 'aria-label': 'Title', value: d.title, maxlength: 200, autocapitalize: 'sentences', enterkeyhint: 'next', autofocus: !id,
    oninput: () => { d.title = titleEl.value; keep(); }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); field.focus(); } },
  });
  const { field, apply } = writingField({ class: 'rl-field', placeholder: 'Write a note…', 'aria-label': 'Text', value: d.body }, (s) => { d.body = s; keep(); });
  const tools = h('div', { class: 'rl-tools', role: 'toolbar', 'aria-label': 'Formatting' }, TOOLS.map(([ic, label, fn]) => h('button', {
    class: 'icon-btn', 'aria-label': label, title: label,
    onpointerdown: (e) => e.preventDefault(), // keep the keyboard and the selection
    onclick: () => apply(fn(field.value, field.selectionStart, field.selectionEnd)),
  }, icon(ic))));
  page.body.append(aboutChips(rl, d, ['to', 'app', 'space', 'by'], keep), titleEl, field, tools);

  function save() {
    if (!d.title.trim() && !d.body.trim()) { toast('Write something first'); field.focus(); return; }
    const done = attempt(() => saveNote(rl.book, id, { title: d.title, body: d.body, space: d.space, app: d.app, to: d.to }, rl.meta(d.by, d.how), d.base));
    if (!done) return;
    clear();
    page.close();
    if (done.record !== rl.book.get(id)) rl.save([done.record]);
    toast(done.anew ? 'That note was deleted, so your text is a new note' : 'Note saved');
  }
}
