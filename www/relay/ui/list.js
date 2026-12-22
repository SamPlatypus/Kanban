// The Relay view: what needs the owner first, then what waits on others, then
// everything else; by space, or as search results.
import { debounce, h, icon } from '../../js/ui.js';
import { current, dataOf } from '../core/records.js';
import { readDraft, shownSpace, titleOf } from '../core/notes.js';
import { search } from '../core/search.js';
import { author, banner, byName, count, noteRow, section, smallBtn } from './parts.js';
import { editSpace, spacesSheet } from './spaces.js';
import { openCompare } from './versions.js';

const FIRST = 16, PAGE = 40; // rows drawn at first, and how many more each time as the owner scrolls

export function listView(rl) {
  const { store } = rl;
  const root = h('div', { class: 'scroll narrow-wrap relay' });
  let space = null, query = '', shown = {}, watcher = null; // shown: how many rows of each section are drawn
  // Under an open page it can wait until what was tapped there is on the screen. In another view, show() draws it.
  const soon = debounce(() => { if (root.isConnected) draw(); }, 150);
  rl.follow({ draw: () => { if (document.querySelector('.page.in')) soon(); else if (root.isConnected) draw(); } });

  /** A section: its first rows, and more of them when their end comes into view. */
  function rows(name, list, make, said = list.length) {
    if (!list.length) return null;
    shown[name] ||= FIRST;
    const box = h('div', { class: 'list-rows' }, list.slice(0, shown[name]).map(make)), all = [section(name, said), box];
    if (list.length > shown[name]) {
      const more = h('button', { class: 'btn ghost block', onclick: () => {
        box.append(...list.slice(shown[name], shown[name] + PAGE).map(make));
        shown[name] += PAGE;
        watcher.unobserve(more);
        if (shown[name] < list.length) watcher.observe(more); else more.remove();
      } }, 'Show more');
      watcher.observe(more);
      all.push(more);
    }
    return all;
  }
  const row = (x) => noteRow(rl, x, { onclick: () => (x.record.type === 'space' ? openCompare(rl, x.record.id) : rl.openNote(x.record.id)) });

  function draw() {
    soon.cancel();
    watcher?.disconnect();
    watcher = new IntersectionObserver((seen) => { for (const s of seen) if (s.isIntersecting) s.target.click(); }, { root, rootMargin: '800px' });
    if (space !== null && (shownSpace(rl.book, { space }) !== space || !rl.book.live('space').length)) space = null; // it was deleted, or there is no choice any more
    root.replaceChildren(...[
      store.status === 'failed' ? banner('alert', [h('b', null, 'Changes are not being saved. '), 'They stay here until you close Slipway.'], smallBtn('Try again', () => store.open())) : null,
      ...(query.trim() ? results() : [spaces(), ...everything()]),
    ].flat(2).filter(Boolean));
  }

  // ---------------- everything ----------------
  function spaces() {
    const list = rl.book.live('space').sort(byName);
    const pick = (id, label, ic) => h('button', { class: 'chip' + (space === id ? ' on' : ''), 'aria-pressed': String(space === id), onclick: () => { space = id; shown = {}; root.scrollTop = 0; draw(); } }, ic ? icon(ic, 'xs') : null, label);
    return h('div', { class: 'chips scroll rl-spaces', role: 'group', 'aria-label': 'Spaces' },
      list.length ? [pick(null, 'All'), pick('', 'General'), list.map(r => pick(r.id, dataOf(r).name, rl.book.isPrivate(r) ? 'lock' : null))] : null,
      list.length ? h('button', { class: 'chip', onclick: () => spacesSheet(rl) }, icon('edit', 'xs'), 'Spaces')
        : h('button', { class: 'chip', onclick: () => editSpace(rl) }, icon('plus', 'xs'), 'New space'));
  }
  /** What was typed for a new note and not saved. */
  function drafts() {
    return [...store.drafts].filter(([k]) => k.startsWith('note-')).map(([key, saved]) => ({ key, at: Number(saved.at) || 0, d: readDraft(saved, { title: '', body: '', space: '' }) }))
      .filter(x => space === null || shownSpace(rl.book, x.d) === space).sort((a, b) => b.at - a.at);
  }
  const draftRow = ({ key, at, d }) => h('button', { class: 'rl-row', dataset: { draft: key }, onclick: () => rl.write({ key }) },
    h('span', { class: 'em' }, icon('edit')),
    h('span', { class: 'main' }, h('span', { class: 'top' }, h('span', { class: 'nm' }, titleOf(d)), h('span', { class: 'when' }, at ? rl.host.ago(at) : '')), h('span', { class: 'sub' }, 'Not saved yet')));

  function everything() {
    const { needs, waiting, rest } = rl.inbox(space);
    const unsaved = drafts();
    if (!needs.length && !waiting.length && !rest.length && !unsaved.length) return [empty()];
    return [rows('Needs you', needs, row), rows('Waiting for others', waiting, row), rows('Drafts', unsaved, draftRow), rows('Notes', rest, row)];
  }
  const empty = () => h('div', { class: 'empty-state' }, h('div', { class: 'big' }, icon('inbox')),
    h('h3', null, space === null ? 'No notes yet' : 'No notes in this space'),
    h('p', null, 'Keep plans, answers and decisions here, for you and your AI team. They stay on this device.'),
    h('button', { class: 'btn primary', onclick: () => rl.write({ preset: { space: space || '' } }) }, icon('plus', 'sm'), 'New note'));

  // ---------------- search ----------------
  function results() {
    const { total, hits } = search(rl.book, query, { limit: Infinity, types: ['note', 'handoff', 'comment'] });
    if (!total) return [h('div', { class: 'empty-state' }, h('h3', null, 'Nothing found'), h('p', null, 'Every word has to be in the note, its comments, or the names on it.'))];
    const all = new Map(); // one row per note, at its best hit
    for (const x of hits) if (!all.has(x.note || x.record.id)) all.set(x.note || x.record.id, x);
    return [rows('Found', [...all], ([id, hit]) => {
      const r = rl.book.get(id), text = hit.snippet.map(p => (p.hit ? h('mark', null, p.s) : p.s));
      return noteRow(rl, { record: r, data: dataOf(r), at: current(r).at, comments: 0, why: store.unread.has(id) ? ['unread'] : [] },
        { text: hit.note ? [h('b', null, `${author(rl, hit.record.created)}: `), ...text] : text, onclick: () => rl.openNote(id) });
    }, count(all.size, 'note'))];
  }

  return {
    show(el) {
      if (root.parentNode !== el) { shown = {}; el.replaceChildren(root); root.scrollTop = 0; }
      draw();
    },
    search(q) {
      if (q === query) return;
      query = q; shown = {};
      if (root.isConnected) { root.scrollTop = 0; draw(); }
    },
    space: () => space || '',
  };
}
