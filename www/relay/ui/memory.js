// The shared memory: short entries that go into every brief they apply to.
import { h, icon, menuSheet, openPage, openSheet, toast } from '../../js/ui.js';
import { conflict, create, current, dataOf, edit, isDeleted, MEMORY_KINDS } from '../core/records.js';
import { activeMemory, keepAll, newerEntries, olderEntries, replacedIds, rivals, scopeFrom, settle } from '../core/memory.js';
import { saveNote, titleOf, undoRemoval } from '../core/notes.js';
import { uid } from '../core/util.js';
import { appOf, attempt, author, banner, byline, count, pickApp, pickSpace, section, smallBtn } from './parts.js';
import { choice, draftOf } from './fields.js';
import { showMarkdown } from './markdown.js';
import { editSpace } from './spaces.js';
import { older } from './thread.js';
import { openCompare, openVersions, pageFor } from './versions.js';
import { suggestions } from '../core/merge.js';
import { openSuggestion, suggested } from './suggestions.js';

export const KINDS = { decision: ['Decision', 'Decisions'], plan: ['Plan', 'Plans'], fact: ['Fact', 'Facts'], preference: ['Preference', 'Preferences'], research: ['Research', 'Research'] };
const isEntry = (text) => text.length <= 300 && !/\n\s*\n/.test(text.trim()); // anything longer is not one yet: the owner says what matters in it
const FEW = 20;

/** What an entry applies to. */
const where = (rl, d) => (d.scope === 'app' ? appOf(rl, d.app)?.name || 'An app' : d.scope === 'space' ? rl.book.spaceName(d.space) : 'Whole studio');
const lock = (rl, r) => (rl.book.isPrivate(r) ? h('span', { class: 'rl-space' }, icon('lock', 'xs'), 'Private') : null);

/** @param {{ kind?: boolean, app?: boolean, text?: Node[], onclick?: () => void }} [opts] kind, app: false leaves out what the list says already */
export function memoryRow(rl, r, { kind = true, app = true, text, rival = false, onclick, offer } = {}) {
  const d = offer?.data || dataOf(r);
  onclick ||= () => (offer ? openSuggestion(rl, r.id) : openEntry(rl, r.id));
  return h('button', { class: 'rl-row rl-entry', dataset: { id: r.id }, onclick },
    h('span', { class: 'em' }, icon('database')),
    h('span', { class: 'main' }, h('span', { class: 'says' }, text || d.text || titleOf(dataOf(r) || {})),
      h('span', { class: 'sub' }, [kind ? KINDS[d.kind][0] : null, app ? where(rl, d) : null, author(rl, offer || r.created), rl.host.ago((offer || r.created).at)].filter(Boolean).join(' · '), lock(rl, r),
        conflict(r) || rival ? h('span', { class: 'tag warn' }, rival ? 'Choose one' : 'Two versions') : null, offer ? h('span', { class: 'tag acc' }, offer.deleted ? 'Suggests deleting it' : dataOf(r) ? 'Suggested change' : 'Suggested') : null)));
}

// ---------------- the page with everything ----------------
export function openMemory(rl) {
  let only = ''; // '' for everything, 'studio', or the id of an app or a space
  const all = new Set(), key = (d) => (d.scope === 'studio' ? 'studio' : d.scope === 'app' ? d.app?.id : d.space);
  const page = pageFor(rl, 'Memory', () => {
    const offers = rl.book.all('memory').filter(r => suggestions(r).length && !isDeleted(r));
    const list = activeMemory(rl.book), old = replacedIds(rl.book), places = new Map(list.map(r => [key(dataOf(r)), dataOf(r)]));
    if (only && !places.has(only)) only = '';
    const here = (r) => !only || key(dataOf(r)) === only;
    const pick = (id, label) => h('button', { class: 'chip' + (only === id ? ' on' : ''), 'aria-pressed': String(only === id), onclick: () => { only = id; rl.redraw(); } }, label);
    const rows = (id, title, items) => (items.length ? [section(title, items.length), h('div', { class: 'list-rows' }, items.slice(0, all.has(id) ? undefined : FEW).map(r => memoryRow(rl, r, { kind: id === 'old', app: !only }))),
      items.length > FEW && !all.has(id) ? h('button', { class: 'btn ghost block', onclick: () => { all.add(id); rl.redraw(); } }, `Show all ${items.length}`) : null] : []);
    return [
      h('p', { class: 'muted' }, 'Short entries for you and your AI team. Each goes into every brief it applies to.'),
      ...rivals(rl.book).map(([first]) => banner('branch', `Two entries replaced the same one: “${titleOf(dataOf(first))}” and another.`, smallBtn('Choose', () => openRivals(rl, first.id)))),
      places.size > 1 ? h('div', { class: 'chips scroll rl-spaces', role: 'group', 'aria-label': 'Applies to' }, pick('', 'All'),
        [...places].sort(([a], [b]) => (b === 'studio') - (a === 'studio')).map(([id, d]) => pick(id, where(rl, d)))) : null,
      ...(offers.length && !only ? [section('Suggested', offers.length), h('div', { class: 'list-rows' }, offers.map(r => memoryRow(rl, r, { offer: suggestions(r)[0] })))] : []),
      ...MEMORY_KINDS.flatMap(kind => rows(kind, KINDS[kind][1], list.filter(r => dataOf(r).kind === kind && here(r)))),
      ...rows('old', 'Replaced', rl.book.live('memory').filter(r => old.has(r.id) && here(r)).sort((a, b) => b.created.at - a.created.at)),
      !list.length && !old.size && !offers.length ? h('div', { class: 'empty-state' }, h('h3', null, 'Nothing saved yet'), h('p', null, 'Save a decision from an answer or a note, or write one here.')) : null,
    ].flat().filter(Boolean);
  }, [h('button', { class: 'btn primary small', onclick: () => openEntryEditor(rl) }, icon('plus', 'sm'), 'New entry')]);
  return page;
}

// ---------------- one entry ----------------
export function openEntry(rl, id) {
  const page = pageFor(rl, 'Memory', () => {
    const r = rl.book.get(id);
    if (!r || isDeleted(r)) return null;
    const d = dataOf(r), [newer] = replacedIds(rl.book).has(id) ? newerEntries(rl.book, id) : [], gone = replacedIds(rl.book).has(id);
    const before = olderEntries(rl.book, r), from = d.from && rl.book.get(d.from), rival = rivals(rl.book).some(l => l.some(x => x.id === id));
    return [
      rl.store.drafts.has(`note:${id}`) ? banner('edit', 'You have changes here that are not saved.', smallBtn('Discard', () => { rl.store.setDraft(`note:${id}`, null); rl.redraw(); }), smallBtn('Continue', () => rl.write({ id }))) : null,
      conflict(r) ? banner('branch', 'This entry was changed in two places. Both versions are kept.', smallBtn('Choose', () => openCompare(rl, id))) : null,
      suggested(rl, r),
      rival ? banner('branch', 'Another entry replaced the same one.', smallBtn('Choose', () => openRivals(rl, id))) : null,
      gone ? banner('history', newer ? 'A newer entry took its place, so it is in no brief.' : 'It was replaced, so it is in no brief.', newer ? smallBtn('Open it', () => openEntry(rl, newer.id)) : null) : null,
      showMarkdown(h('div', { class: 'rl-text' }), d.text),
      h('p', { class: 'rl-by' }, byline(rl, r)),
      h('div', { class: 'chips rl-about' }, h('span', { class: 'chip' }, KINDS[d.kind][0]), h('span', { class: 'chip' }, rl.book.isPrivate(r) ? icon('lock', 'xs') : null, where(rl, d)),
        from && !isDeleted(from) ? h('button', { class: 'chip', onclick: () => rl.openNote(from.id) }, icon('note', 'xs'), h('span', { class: 'rl-cut' }, `From “${titleOf(dataOf(from))}”`)) : null),
      gone ? null : h('div', { class: 'rl-choose' }, h('button', { class: 'btn', onclick: () => openEntryEditor(rl, { preset: { kind: d.kind, scope: d.scope, space: d.space, app: d.app, replaces: id } }) }, icon('restore', 'sm'), 'Replace with a newer one')),
      ...(before.length ? [section('Replaced', before.length), h('div', { class: 'list-rows' }, before.map(x => memoryRow(rl, x)))] : []),
    ].filter(Boolean);
  }, [
    h('button', { class: 'icon-btn', 'aria-label': 'Edit', onclick: () => rl.write({ id }) }, icon('edit')),
    h('button', { class: 'icon-btn', 'aria-label': 'More', onclick: menu }, icon('more')),
  ]);
  async function menu() {
    const what = await menuSheet({ title: 'Memory entry', items: [older(rl, id), { label: 'Delete', icon: 'trash', value: 'delete', danger: true }].filter(Boolean) });
    const r = rl.book.get(id);
    if (!what || isDeleted(r)) return;
    if (what === 'versions') { openVersions(rl, id); return; }
    page.close();
    rl.store.setDraft(`note:${id}`, null);
    rl.save([rl.book.removal(r, rl.meta())]);
    toast('Entry deleted', { action: 'Undo', onAction: () => rl.save(undoRemoval(rl.book, [r], rl.meta())) });
  }
}

/** Two phones replaced the same entry: the owner says which of the new ones applies. */
export function openRivals(rl, id) {
  const find = () => rivals(rl.book).find(l => l.some(r => r.id === id));
  const done = (records, said) => { page.close(); rl.save(records); toast(said); };
  const page = pageFor(rl, 'Which one applies?', () => {
    const list = find();
    return list && [
      h('p', { class: 'muted' }, 'These entries replaced the same one, apart from each other. Until you choose, a brief has them all.'),
      ...list.map(r => h('section', { class: 'panel rl-side' },
        h('div', { class: 'head' }, h('p', { class: 'rl-by' }, byline(rl, r)), smallBtn('Keep this one', () => done(settle(find(), rl.book.get(r.id), rl.meta()), 'Kept. The other is in its history.'))),
        showMarkdown(h('div'), dataOf(r).text), h('p', { class: 'rl-by' }, `${KINDS[dataOf(r).kind][0]} · ${where(rl, dataOf(r))}`))),
      h('div', { class: 'rl-choose' }, h('button', { class: 'btn', onclick: () => done(keepAll(find(), rl.meta()), 'All of them apply') }, 'They all apply')),
    ];
  });
}

// ---------------- writing one ----------------
/** Save something from a note, an answer or a comment. `picked`: the owner selected this text. */
export function remember(rl, { note, text, picked = false }) {
  const r = rl.book.get(note);
  openEntryEditor(rl, { preset: { ...scopeFrom(rl.book, r), text: picked || isEntry(text) ? text.trim() : '', from: note }, long: !picked && !isEntry(text) });
}

const START = { kind: 'decision', text: '', scope: 'studio', space: '', app: null, from: '', replaces: '' };
/** @param {{ id?: string, key?: string, preset?: object, long?: boolean }} [opts] as for a note's editor */
export function openEntryEditor(rl, { id = null, key = id ? `note:${id}` : `memory-${uid()}`, preset = {}, long = false } = {}) {
  const was = id ? current(rl.book.get(id)) : null, start = { base: was?.v || '' };
  for (const k of Object.keys(START)) start[k] = (was?.data || preset)[k] ?? START[k];
  const { d, keep, done, left } = draftOf(rl, key, start);
  const text = h('textarea', { class: 'textarea', rows: 5, 'aria-label': 'Entry', value: d.text, autofocus: true, placeholder: long ? 'In a line or two: what should every later brief say about this?' : 'What should every later brief say?', oninput: () => { d.text = text.value; keep(); } });
  const body = h('div');
  const source = d.from && rl.book.get(d.from), secret = !!source && rl.book.isPrivate(source);

  /** Choose what it applies to. An app or a space has to be named; without one nothing changes. */
  async function apply(scope) {
    let { space, app } = START;
    if (scope === 'app') { app = (await pickApp(rl, d.app, { none: false }))?.app; if (!app) { draw(); return; } }
    if (scope === 'space') {
      space = await pickSpace(rl, d.space, { general: false });
      if (space === 'new') space = await editSpace(rl);
      if (!space) { draw(); return; }
    }
    Object.assign(d, { scope, space, app });
    keep(); draw();
  }
  async function pickOld() {
    const now = await menuSheet({ title: 'Which one does it replace?', items: [{ label: 'None', value: '', icon: 'close', current: !d.replaces }, ...rest().map(r => ({ label: titleOf(dataOf(r)), value: r.id, icon: 'database', current: r.id === d.replaces }))] });
    if (now !== null) { d.replaces = now; keep(); draw(); }
  }
  /** The entries in force for the same thing. */
  const rest = () => activeMemory(rl.book).filter((r) => { const x = dataOf(r); return r.id !== id && x.scope === d.scope && x.space === d.space && x.app?.id === d.app?.id; });
  function draw() {
    const old = d.replaces && rl.book.get(d.replaces), hidden = d.scope === 'space' && rl.book.isPrivateSpace(d.space);
    body.replaceChildren(...[
      h('div', { class: 'field' }, text),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Kind'), choice(MEMORY_KINDS.map(k => ({ value: k, label: KINDS[k][0] })), d.kind, (k) => { d.kind = k; keep(); })),
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Applies to'), choice([
        { value: 'studio', label: 'Whole studio' }, { value: 'app', label: d.scope === 'app' ? where(rl, d) : 'An app…' }, { value: 'space', label: d.scope === 'space' ? where(rl, d) : 'A space…' }], d.scope, apply),
      hidden ? h('div', { class: 'hint' }, 'That space is private, so the entry stays on this device and is in no brief.')
        : secret ? h('div', { class: 'hint rl-warn' }, 'It comes from a private space. Like this, it goes into briefs and leaves this device.') : null),
      !id && (old || rest().length) ? h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Replaces'), h('div', { class: 'chips' }, h('button', { class: 'chip rl-old' + (old ? ' on' : ''), onclick: pickOld }, h('span', { class: 'rl-cut' }, old ? titleOf(dataOf(old) || {}) : 'Nothing')))) : null,
    ].filter(Boolean));
  }
  draw();
  const sheet = openSheet({
    title: id ? 'Edit entry' : d.replaces ? 'Newer entry' : 'Save to memory', body, onClose: left,
    footer: [h('button', { class: 'btn ghost', onclick: () => { done(); sheet.close(); } }, 'Cancel'), h('button', { class: 'btn primary', onclick: save }, 'Save')],
  });
  function save() {
    if (!d.text.trim()) { text.focus(); return; }
    const { base, from, replaces, ...data } = d;
    const got = attempt(() => saveNote(rl.book, id, data, rl.meta(), base, (x, meta) => create('memory', { ...x, from: from || null, replaces: replaces || null }, meta)));
    if (!got) return;
    done();
    sheet.close();
    if (got.record !== rl.book.get(id)) rl.save([got.record]);
    toast(replaces && !id ? 'Saved. It takes the place of the old one.' : 'Saved to memory');
  }
}
