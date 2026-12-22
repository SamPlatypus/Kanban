// The Relay panel on an app's page: the notes about that app.
import { h, icon } from '../../js/ui.js';
import { notesFor } from '../core/notes.js';
import { count, noteRow } from './parts.js';

const FEW = 5;

/** Fill `el` and keep it up to date for as long as it is on the page. */
export function appPanel(rl, el, appId, tell) {
  let all = false;
  const draw = () => {
    const list = notesFor(rl.book, appId, rl.store.unread), app = rl.host.app(appId), needs = list.filter(x => x.why.length).length;
    tell(!list.length ? '' : needs ? `${needs} of ${list.length} need${needs === 1 ? 's' : ''} you` : count(list.length, 'note'));
    el.replaceChildren(...[
      list.length ? h('div', { class: 'list-rows' }, list.slice(0, all ? undefined : FEW).map(x => noteRow(rl, x, { app: false, onclick: () => rl.openNote(x.record.id, { over: appId }) }))) : null,
      !all && list.length > FEW ? h('button', { class: 'btn ghost block', onclick: () => { all = true; draw(); } }, `Show all ${list.length}`) : null,
      app ? h('button', { class: 'btn small rl-add', onclick: () => rl.write({ preset: { app: { id: app.id, name: app.name } } }) }, icon('plus', 'sm'), 'New note') : null,
    ].filter(Boolean));
  };
  draw();
  rl.follow({ draw, gone: () => !el.isConnected });
}
