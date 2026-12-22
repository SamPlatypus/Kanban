// What the editors share: the chips for who, what and where, and a text field
// that goes on with a list by itself.
import { h, icon, toast } from '../../js/ui.js';
import { nextItem } from '../core/compose.js';
import { readDraft, shownSpace } from '../core/notes.js';
import { appOf, nameOf, pickApp, pickAuthor, pickPeople, pickRecipient, pickSpace } from './parts.js';
import { editSpace } from './spaces.js';

/** A draft may be old: leave out people who are gone from Relay, and a space that was deleted. */
function mend(rl, d, start) {
  if ('by' in d && !rl.book.person(d.by)) d.by = rl.book.me;
  if (d.to) d.to = d.to.filter(p => rl.book.person(p));
  if (d.recipient && !rl.book.person(d.recipient)) d.recipient = '';
  if (d.space !== start.space) d.space = shownSpace(rl.book, d);
  return d;
}

/**
 * What an editor works on: the fields as they were, as they are now with the
 * draft on top, and keep() to call after every change.
 */
export function draftOf(rl, key, start) {
  const d = mend(rl, readDraft(rl.store.drafts.get(key), start), start);
  const same = () => JSON.stringify({ ...d, base: '' }) === JSON.stringify({ ...start, base: '' });
  return {
    d, keep: () => rl.store.setDraft(key, same() ? null : { ...d, at: Date.now() }), done: () => rl.store.setDraft(key, null),
    /** When its page or sheet closes: say that what was typed is kept. */
    left() {
      if (rl.store.drafts.has(key)) toast('Kept as a draft', { action: 'Discard', onAction: () => { rl.store.setDraft(key, null); rl.redraw(); } });
      rl.redraw();
    },
  };
}

/**
 * Chips for these fields of `d`, which open a picker and change it.
 * @param {('to'|'recipient'|'app'|'space'|'by')[]} fields
 */
export function aboutChips(rl, d, fields, changed) {
  const el = h('div', { class: 'chips scroll rl-about' });
  const chip = (ic, label, value, on, onclick) => h('button', { class: 'chip' + (on ? ' on' : ''), 'aria-label': `${label}: ${value}`, onclick }, ic, value);
  const set = (field, value) => { d[field] = value; draw(); changed(); };
  /** Take what a picker returns, unless nothing was chosen. */
  const change = async (field, picked) => { const x = await picked; if (x != null) set(field, x); };
  const CHIPS = {
    to: () => chip(icon('users', 'xs'), 'For', d.to.length ? `To ${d.to.map(p => nameOf(rl, p)).join(', ')}` : 'To…', d.to.length, () => change('to', pickPeople(rl, d.to))),
    recipient: () => chip(icon('users', 'xs'), 'For', d.recipient ? `To ${nameOf(rl, d.recipient)}` : 'To…', d.recipient, () => change('recipient', pickRecipient(rl, d.recipient))),
    app: () => {
      const app = appOf(rl, d.app);
      return chip(app?.emoji ? h('span', null, app.emoji) : icon('phone', 'xs'), 'App', app?.name || 'App…', app, async () => { const x = await pickApp(rl, d.app); if (x) set('app', x.app); });
    },
    space: () => {
      const secret = rl.book.isPrivateSpace(d.space);
      return chip(icon(secret ? 'lock' : 'folder', 'xs'), 'Space', shownSpace(rl.book, d) ? rl.book.spaceName(d.space) : secret ? 'Private' : 'General', !!d.space, async () => {
        const x = await pickSpace(rl, d.space);
        change('space', x === 'new' ? editSpace(rl) : x);
      });
    },
    by: () => chip(icon('edit', 'xs'), 'Written by', `By ${nameOf(rl, d.by).replace('You', 'you')}`, d.by !== rl.book.me, () => change('by', pickAuthor(rl, d.by))),
  };
  const draw = () => el.replaceChildren(...fields.map(f => CHIPS[f]()));
  draw();
  return el;
}

/** Chips of which exactly one is on. */
export function choice(options, value, onchange) {
  const el = h('div', { class: 'chips', role: 'radiogroup' });
  const draw = () => el.replaceChildren(...options.map(o => h('button', { type: 'button', role: 'radio', class: 'chip' + (o.value === value ? ' on' : ''), 'aria-checked': String(o.value === value), onclick: () => { value = o.value; draw(); onchange(value); } }, o.label)));
  draw();
  return el;
}

/** A field for text of many lines. apply(edit) makes a change from core/compose.js in it. */
export function writingField(props, typed) {
  const field = h('textarea', { ...props, oninput: () => typed(field.value) });
  const apply = (e) => {
    field.focus();
    field.setRangeText(e.text, e.from, e.to);
    field.setSelectionRange(e.start, e.end);
    field.dispatchEvent(new Event('input'));
  };
  field.addEventListener('beforeinput', (e) => {
    if (e.inputType !== 'insertLineBreak' || !e.cancelable || field.selectionStart !== field.selectionEnd) return;
    const next = nextItem(field.value, field.selectionStart);
    if (next) { e.preventDefault(); apply(next); }
  });
  return { field, apply };
}
