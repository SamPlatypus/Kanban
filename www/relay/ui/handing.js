// Writing a handoff: who gets it, what it is about, and its three parts. The
// board says how the app stands, to start from.
import { autosize, h, icon, openPage, toast } from '../../js/ui.js';
import { current } from '../core/records.js';
import { newHandoff } from '../core/handoff.js';
import { PARTS, saveNote } from '../core/notes.js';
import { uid } from '../core/util.js';
import { attempt, pickRecipient } from './parts.js';
import { aboutChips, draftOf, writingField } from './fields.js';
import { openBrief } from './brief.js';

const HINTS = { goal: 'What this is for', done: 'What there is already', need: 'What they should do or answer' };
const START = { title: '', goal: '', done: '', need: '', space: '', app: null, recipient: '', follows: '' };

/** Start one: ask who it is for, then open the editor with what the board knows. `over`: see openNote */
export async function handOff(rl, { over, ...preset } = {}) {
  const recipient = await pickRecipient(rl, preset.recipient || '');
  if (recipient === null) return;
  openHandoffEditor(rl, { preset: { ...suggest(rl, preset), recipient }, over });
}
/** The parts that are still empty, filled in from the app. After an earlier handoff only what is asked now is new. */
function suggest(rl, d) {
  const from = d.app && !d.need ? rl.host.suggest(d.app.id) : null, out = { ...d };
  if (from) for (const k of ['goal', 'done', 'need']) if (!out[k]?.trim()) out[k] = from[k];
  return out;
}

/** @param {{ id?: string, key?: string, preset?: object, over?: string }} opts as for a note's editor */
export function openHandoffEditor(rl, { id = null, key = id ? `note:${id}` : `handoff-${uid()}`, preset = {}, over } = {}) {
  const from = id ? current(rl.book.get(id)) : null, start = { base: from?.v || '' };
  for (const k of Object.keys(START)) start[k] = (from?.data || preset)[k] ?? START[k];
  const { d, keep, done: clear, left } = draftOf(rl, key, start);
  const page = openPage({
    title: id ? 'Edit handoff' : 'New handoff', className: 'rl-page rl-form', onClose: left,
    actions: [h('button', { class: 'btn primary small', onclick: () => save() }, 'Save')],
  });
  let was = d.app?.id, filled = d.app && rl.host.suggest(d.app.id); // what the board suggested for the app it was about
  const fields = {};
  const title = h('input', { class: 'rl-title', placeholder: 'Title (optional)', 'aria-label': 'Title', value: d.title, maxlength: 200, autocapitalize: 'sentences', enterkeyhint: 'next', oninput: () => { d.title = title.value; keep(); }, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); fields.goal.focus(); } } });
  const parts = PARTS.map(([k, name]) => {
    const { field } = writingField({ class: 'textarea', rows: 2, placeholder: HINTS[k], 'aria-label': name, value: d[k] }, (s) => { d[k] = s; keep(); });
    fields[k] = autosize(field);
    return h('div', { class: 'field' }, h('div', { class: 'field-label' }, name), field);
  });
  const next = h('div', { class: 'rl-next' });
  const drawNext = () => next.replaceChildren(...(rl.book.isPrivateSpace(d.space)
    ? [h('p', { class: 'hint' }, 'In a private space a handoff stays on this device.')]
    : [h('button', { class: 'btn primary block', onclick: () => save(true) }, 'See the brief', icon('arrowRight', 'sm')), h('p', { class: 'hint' }, 'Relay adds how the app stands and what is in memory.')]));
  /** Another app: what the owner did not touch follows it. */
  function changed() {
    if (d.app?.id !== was) {
      const now = d.app && rl.host.suggest(d.app.id);
      for (const [k, el] of Object.entries(fields)) if (!d[k].trim() || d[k] === filled?.[k]) { d[k] = el.value = now?.[k] || ''; el.dispatchEvent(new Event('input')); }
      was = d.app?.id; filled = now;
    }
    keep(); drawNext();
  }
  page.body.append(aboutChips(rl, d, ['recipient', 'app', 'space'], changed), title, ...parts, next);
  drawNext();

  function save(brief = false) {
    if (![d.title, d.goal, d.done, d.need].some(s => s.trim())) { toast('Write something first'); fields.goal.focus(); return; }
    const { base, follows, ...data } = d;
    const got = attempt(() => saveNote(rl.book, id, data, rl.meta(), base, (x, meta) => newHandoff(rl.book, { ...x, follows: follows || null }, meta)));
    if (!got) return;
    clear();
    page.close();
    if (got.record !== rl.book.get(id)) rl.save([got.record]);
    if (got.anew) toast('That handoff was deleted, so your text is a new one');
    else if (!brief) toast('Handoff saved');
    if (!id || got.anew) rl.openNote(got.record.id, { over });
    if (brief) openBrief(rl, got.record.id);
  }
}
