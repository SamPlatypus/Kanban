// Relay's screens. They draw into whatever the app around them gives them, and
// know that app only through the host below; from the board they use the UI kit
// (js/ui.js) and nothing else. js/relay.js is Slipway's host.
import { listView } from './list.js';
import { openNote } from './note.js';
import { openEditor } from './editor.js';
import { appPanel } from './panel.js';
import { inbox } from '../core/notes.js';

/**
 * What an app looks like at this moment. Relay keeps only its id and name.
 * @typedef {{ id: string, name: string, emoji: string, color: string, archived: boolean }} HostApp
 *
 * @typedef {object} RelayHost
 * @property {ReturnType<import('../store.js').relayStore>} store  Relay's data. Its book is there before any screen is drawn.
 * @property {() => HostApp[]} apps  the apps a note can be about
 * @property {(id: string) => HostApp|null} app  one of them, archived or not; null if it is not on this board
 * @property {(id: string) => void} openApp  show the app's own page
 * @property {() => Promise<void>} syncPeople  bring the store's people in line with the app's; asked before people are picked
 * @property {(at: number) => string} ago  a time as the board says it: "5m ago"
 * @property {(at: number) => string} date  the same in full: "Dec 7 · 09:30"
 */

/** @param {RelayHost} host */
export function relayUi(host) {
  const { store } = host;
  const parts = new Set(); // everything on screen that shows Relay's data: { draw(), gone() }
  let all = null; // the whole list, until something changes: the view and the count both need it
  const rl = {
    host, store,
    get book() { return store.book; },
    /** Who wrote something and who put it in. Someone else's words were pasted by the owner. */
    meta: (by = store.book.me) => ({ by, entered: store.book.me, how: store.book.isMe(by) ? 'typed' : 'pasted' }),
    save: (records, more) => store.save({ records, ...more }),
    /** Keep something up to date; gone() says when to stop. */
    follow(part) { parts.add(part); return () => parts.delete(part); },
    redraw() { all = null; for (const p of [...parts]) if (p.gone?.()) parts.delete(p); else p.draw(); },
    inbox: (space = null) => (space === null ? (all ||= inbox(store.book, { unread: store.unread })) : inbox(store.book, { unread: store.unread, space })),
    openNote: (id, opts) => openNote(rl, id, opts),
    /** @param {{ id?: string, key?: string, preset?: object }} [opts] a note, a draft by its key, or something new */
    write: (opts) => openEditor(rl, opts),
  };
  store.onChange(() => rl.redraw());
  const list = listView(rl);
  return {
    /** Show the Relay view in `el`, or bring it up to date. */
    show: (el) => list.show(el),
    /** Search instead of the list; '' goes back to it. */
    search: (q) => list.search(q),
    newNote: () => rl.write({ preset: { space: list.space() } }),
    /** How many things need the owner. */
    count: () => rl.inbox().needs.length,
    /** The Relay panel of an app's page, for `el`; tell(text) gets its summary. */
    panel: (el, appId, tell) => appPanel(rl, el, appId, tell),
  };
}
