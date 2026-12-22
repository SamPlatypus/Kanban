// The Relay panel on an app's page: its notes, handoffs and memory.
import { h, icon } from '../../js/ui.js';
import { activeMemory } from '../core/memory.js';
import { dataOf } from '../core/records.js';
import { notesFor } from '../core/notes.js';
import { count, noteRow } from './parts.js';
import { memoryRow } from './memory.js';

const FEW = 5;

/** Fill `el` and keep it up to date for as long as it is on the page. */
export function appPanel(rl, el, appId, tell) {
  const all = new Set();
  const draw = () => {
    const list = notesFor(rl.book, appId, rl.store.unread), app = rl.host.app(appId), needs = list.filter(x => x.why.length).length;
    const memory = activeMemory(rl.book).filter(r => dataOf(r).scope === 'app' && dataOf(r).app.id === appId);
    tell(needs ? `${needs} of ${list.length} need${needs === 1 ? 's' : ''} you` : list.length ? count(list.length, 'note') : memory.length ? count(memory.length, 'memory entry', 'memory entries') : '');
    const rows = (name, items, make) => (items.length ? [h('div', { class: 'list-rows' }, items.slice(0, all.has(name) ? undefined : FEW).map(make)),
      !all.has(name) && items.length > FEW ? h('button', { class: 'btn ghost block', onclick: () => { all.add(name); draw(); } }, `Show all ${items.length}`) : null] : []);
    const preset = app && { app: { id: app.id, name: app.name } };
    el.replaceChildren(...[
      ...rows('notes', list, x => noteRow(rl, x, { app: false, onclick: () => rl.openNote(x.record.id, { over: appId }) })),
      memory.length ? h('div', { class: 'field-label rl-sub' }, 'Memory') : null,
      ...rows('memory', memory, r => memoryRow(rl, r, { app: false })),
      app ? h('div', { class: 'row rl-add' },
        h('button', { class: 'btn small tonal', onclick: () => rl.handOff({ ...preset, over: appId }) }, icon('share', 'sm'), 'Hand off'),
        h('button', { class: 'btn small', onclick: () => rl.write({ preset }) }, icon('plus', 'sm'), 'New note')) : null,
    ].filter(Boolean));
  };
  draw();
  rl.follow({ draw, gone: () => !el.isConnected });
}
