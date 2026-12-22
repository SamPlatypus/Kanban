// A change somebody may only suggest: what it is, to take or to turn down.
import { h, icon, toast } from '../../js/ui.js';
import { conflict, dataOf, isDeleted, isProposed } from '../core/records.js';
import { acceptSuggestion, rejectSuggestion, suggestions } from '../core/merge.js';
import { ownLines, removeNote, undoRemoval } from '../core/notes.js';
import { attempt, author, banner, smallBtn } from './parts.js';
import { dropSpace } from './spaces.js';
import { factsOf, openCompare, pageFor, textOf } from './versions.js';

const who = (rl, s) => author(rl, s).replace(/^You/, 'you');
/** The banner on what the change is about, or null. */
export function suggested(rl, r) {
  const [s, ...more] = suggestions(r);
  return s ? banner('edit', `${who(rl, s)} suggests ${s.deleted ? 'deleting this' : 'a change'}.${more.length ? ` There ${more.length === 1 ? 'is one' : `are ${more.length}`} more.` : ''}`, smallBtn('Look', () => openSuggestion(rl, r.id))) : null;
}

const WHAT = { note: 'note', handoff: 'handoff', comment: 'comment', memory: 'memory entry', space: 'space' };
export function openSuggestion(rl, id) {
  pageFor(rl, 'Suggested', () => {
    const r = rl.book.get(id), [s] = r && !isDeleted(r) ? suggestions(r) : [];
    if (!s) return null;
    const now = dataOf(r), fresh = isProposed(r), a = !s.deleted && factsOf(rl, s.data), b = now && factsOf(rl, now);
    const facts = a ? Object.keys(a).filter(k => a[k] !== undefined && (fresh ? a[k] !== 'None' : a[k] !== b[k])) : [];
    const old = r.type !== 'space' && now ? textOf(now) : '', next = r.type !== 'space' && a ? textOf(s.data) : '';
    const then = !s.deleted && !fresh && rl.book.isPrivate(r) && rl.book.with([attempt(() => acceptSuggestion(r, s.v)) || r]);
    const opens = then && !then.isPrivate(then.get(id)); // it would leave a private space, or a space would stop being private
    const lines = (text, other, cls) => h('div', { class: `rl-lines ${cls}` }, ownLines(text, [other]).map(l => h('div', l.own && !fresh ? { class: 'own' } : null, l.s || ' ')));
    return [
      h('p', { class: 'msg' }, `${author(rl, s)} suggests ${s.deleted ? `deleting this ${WHAT[r.type]}` : fresh ? `this for the ${r.type === 'memory' ? 'memory' : 'notes'}` : `a change to this ${WHAT[r.type]}`}. Nothing changes until you take it.`),
      h('p', { class: 'rl-by' }, rl.host.date(s.at)),
      facts.length ? h('p', { class: 'rl-facts' }, facts.map(k => h('span', null, `${k}: `, b ? `${b[k] || '—'} → ` : null, h('b', null, a[k] || '—')))) : null,
      opens ? banner('lock', `It is private now. If you take this, ${r.type === 'space' ? 'nothing in it is' : 'it is not'} private any more.`) : null,
      next && next !== old ? h('section', { class: 'panel rl-side' }, old ? h('h3', null, 'With the change') : null, lines(next, old, '')) : null,
      old && next !== old ? h('section', { class: 'panel rl-side' }, h('h3', null, 'As it is now'), lines(old, next, 'gone')) : null,
      h('div', { class: 'row rl-choose' }, h('button', { class: 'btn primary', onclick: () => take(s) }, icon('check', 'sm'), s.deleted ? 'Delete it' : 'Take it'),
        h('button', { class: 'btn', onclick: () => { rl.save([rejectSuggestion(rl.book.get(id), s.v)]); toast('Turned down'); } }, 'Turn it down')),
    ].filter(Boolean);
  });
  function take(s) {
    const r = rl.book.get(id), { type } = r;
    if (s.deleted && type === 'space') { dropSpace(rl, id); return; } // it may hold things, also private ones
    if (s.deleted) {
      const gone = type === 'note' || type === 'handoff' ? removeNote(rl.book, id, rl.meta()) : [rl.book.removal(r, rl.meta())];
      const before = gone.map(x => rl.book.get(x.id));
      rl.save(gone);
      toast('Deleted', { action: 'Undo', onAction: () => rl.save(undoRemoval(rl.book, before, rl.meta())) });
      return;
    }
    const next = attempt(() => acceptSuggestion(r, s.v));
    if (!next) return;
    rl.save([next]);
    if (conflict(next)) { toast('It has changed here since. Choose one.'); openCompare(rl, id); } else toast(isProposed(r) ? 'Added' : 'Changed');
  }
}
