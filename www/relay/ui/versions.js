// Looking back at earlier versions of a note, and choosing between two that
// were made apart from each other.
import { h, icon, openPage, toast } from '../../js/ui.js';
import { conflict, current, dataOf, edit, isDeleted, resolve } from '../core/records.js';
import { editions, joined, ownLines, previewOf, titleOf } from '../core/notes.js';
import { appOf, attempt, author, nameOf, smallBtn } from './parts.js';
import { showMarkdown } from './markdown.js';

/** A page that follows a record, and closes when draw() returns false. */
function pageFor(rl, title, draw) {
  const page = openPage({ title, className: 'rl-page', onClose: () => stop() });
  const again = () => { const scroll = page.body.scrollTop, kids = draw(page); if (kids) { page.body.replaceChildren(...kids); page.body.scrollTop = scroll; } else page.close(); };
  const stop = rl.follow({ draw: again });
  again();
  return page;
}

export function openVersions(rl, id) {
  pageFor(rl, 'Earlier versions', () => {
    const r = rl.book.get(id);
    if (!r || isDeleted(r)) return null;
    const now = current(r).v;
    return [h('p', { class: 'muted' }, 'Every saved text. Boxes that were ticked in between do not count.'),
      h('div', { class: 'list-rows' }, editions(r).map(v => h('button', { class: 'rl-row', onclick: () => openVersion(rl, id, v) },
        h('span', { class: 'main' }, h('span', { class: 'top' }, h('span', { class: 'nm' }, titleOf(v.data)), v.v === now ? h('span', { class: 'tag acc' }, 'Now') : null, h('span', { class: 'when' }, rl.host.ago(v.at))),
          h('span', { class: 'pre' }, previewOf(v.data)), h('span', { class: 'sub' }, `${author(rl, v)} · ${rl.host.date(v.at)}`)))))];
  });
}
function openVersion(rl, id, v) {
  const page = pageFor(rl, 'Earlier version', () => {
    const r = rl.book.get(id);
    if (!r || isDeleted(r)) return null;
    const d = dataOf(r), same = d.title === v.data.title && d.body === v.data.body;
    return [v.data.title ? h('h1', { class: 'rl-title' }, v.data.title) : null, h('p', { class: 'rl-by' }, `${author(rl, v)} · ${rl.host.date(v.at)}`),
      same ? null : h('div', { class: 'rl-choose' }, h('button', { class: 'btn', onclick: () => {
        rl.save([edit(rl.book.get(id), { title: v.data.title, body: v.data.body }, rl.meta())]);
        page.close();
        toast('That text is back. The one it replaced is kept here too.');
      } }, icon('restore', 'sm'), 'Bring back this text')),
      showMarkdown(h('div', { class: 'rl-text' }), v.data.body)].filter(Boolean);
  });
}

/** What the sides of a conflict differ in, besides the text. */
function facts(rl, d) {
  return {
    Title: d.title, Name: d.name, Private: d.private === undefined ? undefined : d.private ? 'Yes' : 'No',
    App: d.app === undefined ? undefined : appOf(rl, d.app)?.name || 'None', Space: d.space === undefined ? undefined : rl.book.spaceName(d.space),
    To: d.to === undefined ? undefined : d.to.map(p => nameOf(rl, p)).join(', ') || 'No one', Pinned: d.pinned === undefined ? undefined : d.pinned ? 'Yes' : 'No',
  };
}
/** Both sides of a note, comment or space that was changed in two places. */
export function openCompare(rl, id) {
  const done = (record, said) => { if (!record) return; page.close(); rl.save([record]); toast(said); };
  const page = pageFor(rl, 'Two versions', () => {
    const r = rl.book.get(id), sides = r && conflict(r);
    if (!sides) return null;
    const alive = sides.filter(s => !s.deleted), all = alive.map(s => facts(rl, s.data));
    const differ = Object.keys(all[0]).filter(k => all.some(f => f[k] !== all[0][k]));
    const texts = alive.map(s => s.data.body).filter(b => b !== undefined), textsDiffer = new Set(texts).size > 1;
    return [
      h('p', { class: 'muted' }, `Changed in two places before they were brought together. Choose one${r.type === 'space' ? '.' : '; the other stays under Earlier versions.'}`),
      ...sides.map((s) => {
        const f = !s.deleted && facts(rl, s.data);
        return h('section', { class: 'panel rl-side' },
          h('div', { class: 'head' }, h('p', { class: 'rl-by' }, `${s.deleted ? 'Deleted by ' : ''}${author(rl, s).replace(/^You/, s.deleted ? 'you' : 'You')} · ${rl.host.date(s.at)}`),
            s.deleted ? smallBtn('Delete it', () => done(rl.book.removal(rl.book.get(id), rl.meta()), 'Deleted'), 'danger')
              : smallBtn('Keep this one', () => done(attempt(() => resolve(rl.book.get(id), s.data, rl.meta())), 'Kept that version'))),
          f && differ.length ? h('p', { class: 'rl-facts' }, differ.map(k => h('span', null, `${k}: `, h('b', null, f[k] || '—')))) : null,
          f && textsDiffer ? h('div', { class: 'rl-lines' }, ownLines(s.data.body, texts.filter(t => t !== s.data.body)).map(l => h('div', l.own ? { class: 'own' } : null, l.s || ' '))) : null,
          f && !textsDiffer && texts.length ? h('p', { class: 'muted rl-facts' }, 'The text is the same.') : null);
      }),
      textsDiffer ? h('div', { class: 'rl-choose' }, h('button', { class: 'btn', onclick: () => done(attempt(() => resolve(rl.book.get(id), joined(sides), rl.meta())), 'Both texts are below each other now. Edit to tidy up.') }, 'Keep both texts')) : null,
    ].filter(Boolean);
  });
}
