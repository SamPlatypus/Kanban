// Writing a note. Everything typed is kept as a draft right away, so leaving
// the page, a call or a closed app loses nothing.
import { h, icon, openPage, toast } from '../../js/ui.js';
import { current } from '../core/records.js';
import { insertBlock, markLines, nextItem, wrap } from '../core/compose.js';
import { readDraft, saveNote, shownSpace } from '../core/notes.js';
import { uid } from '../core/util.js';
import { appOf, attempt, nameOf, pickApp, pickAuthor, pickPeople, pickSpace } from './parts.js';
import { editSpace } from './spaces.js';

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
  const { store } = rl, from = id ? current(rl.book.get(id)) : null;
  const { title, body, space, app, to } = from?.data || { title: '', body: '', space: '', app: null, to: [], ...preset };
  const start = { title, body, space, app, to, by: rl.book.me, base: from?.v || '' };
  const d = readDraft(store.drafts.get(key), start);
  // The people and the space may be gone since it was written.
  if (!rl.book.person(d.by)) d.by = rl.book.me;
  d.to = d.to.filter(p => rl.book.person(p));
  if (d.space !== start.space) d.space = shownSpace(rl.book, d);
  const same = () => JSON.stringify({ ...d, base: '' }) === JSON.stringify({ ...start, base: '' });
  const keep = () => store.setDraft(key, same() ? null : { ...d, at: Date.now() });

  let saved = false;
  const page = openPage({
    title: id ? 'Edit note' : 'New note', className: 'rl-page rl-editor',
    actions: [h('button', { class: 'btn primary small', onclick: () => save() }, 'Save')],
    onClose: () => {
      if (!saved && store.drafts.has(key)) toast('Kept as a draft', { action: 'Discard', onAction: () => { store.setDraft(key, null); rl.redraw(); } });
      rl.redraw();
    },
  });

  // ---------------- who, what, where ----------------
  const about = h('div', { class: 'chips scroll rl-about' });
  const pick = (ic, label, value, on, onclick) => h('button', { class: 'chip' + (on ? ' on' : ''), 'aria-label': `${label}: ${value}`, onclick }, ic, value);
  function drawAbout() {
    const app = appOf(rl, d.app), secret = rl.book.isPrivateSpace(d.space);
    about.replaceChildren(
      pick(icon('users', 'xs'), 'For', d.to.length ? `To ${d.to.map(p => nameOf(rl, p)).join(', ')}` : 'To…', d.to.length, () => change('to', pickPeople(rl, d.to))),
      pick(app?.emoji ? h('span', null, app.emoji) : icon('phone', 'xs'), 'App', app?.name || 'App…', app, async () => { const x = await pickApp(rl, d.app); if (x) set('app', x.app); }),
      pick(icon(secret ? 'lock' : 'folder', 'xs'), 'Space', shownSpace(rl.book, d) ? rl.book.spaceName(d.space) : secret ? 'Private' : 'General', !!d.space, async () => {
        const x = await pickSpace(rl, d.space);
        change('space', x === 'new' ? editSpace(rl) : x);
      }),
      pick(icon('edit', 'xs'), 'Written by', `By ${nameOf(rl, d.by).replace('You', 'you')}`, d.by !== rl.book.me, () => change('by', pickAuthor(rl, d.by))));
  }
  const set = (field, value) => { d[field] = value; drawAbout(); keep(); };
  /** Take what a picker returns, unless nothing was chosen. */
  async function change(field, picked) { const x = await picked; if (x != null) set(field, x); }
  drawAbout();

  // ---------------- the text ----------------
  const titleEl = h('input', {
    class: 'rl-title', placeholder: 'Title (optional)', 'aria-label': 'Title', value: d.title, maxlength: 200, autocapitalize: 'sentences', enterkeyhint: 'next', autofocus: !id,
    oninput: () => { d.title = titleEl.value; keep(); }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); field.focus(); } },
  });
  const field = h('textarea', { class: 'rl-field', placeholder: 'Write a note…', 'aria-label': 'Text', value: d.body, oninput: () => { d.body = field.value; keep(); } });
  function apply(e) {
    field.focus();
    field.setRangeText(e.text, e.from, e.to);
    field.setSelectionRange(e.start, e.end);
    d.body = field.value;
    keep();
  }
  field.addEventListener('beforeinput', (e) => {
    if (e.inputType !== 'insertLineBreak' || !e.cancelable || field.selectionStart !== field.selectionEnd) return;
    const next = nextItem(field.value, field.selectionStart);
    if (next) { e.preventDefault(); apply(next); }
  });
  const tools = h('div', { class: 'rl-tools', role: 'toolbar', 'aria-label': 'Formatting' }, TOOLS.map(([ic, label, fn]) => h('button', {
    class: 'icon-btn', 'aria-label': label, title: label,
    onpointerdown: (e) => e.preventDefault(), // keep the keyboard and the selection
    onclick: () => apply(fn(field.value, field.selectionStart, field.selectionEnd)),
  }, icon(ic))));
  page.body.append(about, titleEl, field, tools);

  function save() {
    if (!d.title.trim() && !d.body.trim()) { toast('Write something first'); field.focus(); return; }
    const done = attempt(() => saveNote(rl.book, id, { title: d.title, body: d.body, space: d.space, app: d.app, to: d.to }, rl.meta(d.by), d.base));
    if (!done) return;
    saved = true;
    store.setDraft(key, null);
    page.close();
    if (done.record !== rl.book.get(id)) rl.save([done.record]);
    toast(done.anew ? 'That note was deleted, so your text is a new note' : 'Note saved');
  }
}
