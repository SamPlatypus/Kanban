// Giving a text or a packet to one of the ways out, with the buttons for them.
import { h, icon, openSheet, toast } from '../../js/ui.js';
import { changePerson, isEmail } from '../core/people.js';
import { nameOf } from './parts.js';
import { waysHere } from '../ways/index.js';

/** Ask for the addresses of these people, and remember them. Resolves to a list, or null. */
function askAddresses(rl, ids) {
  return new Promise((resolve) => {
    let done = null;
    const fields = ids.map((id) => {
      const el = h('input', { class: 'input', type: 'email', inputmode: 'email', autocapitalize: 'off', autocomplete: 'off', spellcheck: 'false', placeholder: 'name@example.com', value: rl.book.person(id).email || '', 'aria-label': `Email address of ${nameOf(rl, id)}`, onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); open(); } } });
      return { id, el, box: h('div', { class: 'field' }, h('div', { class: 'field-label' }, nameOf(rl, id)), el) };
    });
    async function open() {
      const wrong = fields.find(f => f.el.value.trim() && !isEmail(f.el.value.trim()));
      if (wrong) { toast('That is not an email address'); wrong.el.focus(); return; }
      const got = fields.map(f => ({ id: f.id, email: f.el.value.trim() }));
      done = got.map(x => x.email).filter(Boolean);
      const news = got.filter(x => (rl.book.person(x.id).email || '') !== x.email);
      if (news.length) rl.store.changePeople(people => news.reduce((list, x) => changePerson(list, x.id, { email: x.email }), people)).catch(e => console.warn('Relay:', e));
      sheet.close();
    }
    const sheet = openSheet({
      title: 'Email', body: h('div', null, ...fields.map(f => f.box), h('p', { class: 'muted small-text' }, 'Leave it empty to fill it in there. An address stays on this device.')),
      footer: [h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'), h('button', { class: 'btn primary', autofocus: true, onclick: open }, 'Open mail app')],
      onClose: () => resolve(done),
    });
  });
}

/**
 * Hand something over. Resolves to what to tell the owner, or null if nothing left.
 * @param {import('../ways/index.js').Way} way
 * @param {import('../ways/index.js').Load} load
 * @param {string[]} who  the ids of the people it is for
 */
export async function sendBy(rl, way, load, who) {
  if (way.fits && !way.fits(load)) { toast('It is too long for that. Make it shorter, or copy it.'); return null; }
  const people = who.filter(id => !rl.book.isMe(id) && rl.book.person(id)?.kind === 'human');
  const to = way.addressed && people.length ? await askAddresses(rl, people) : [];
  if (!to) return null;
  try {
    const out = await way.send(rl.host.device, { ...load, to });
    return out && (typeof out === 'string' ? out : way.said(who.map(id => nameOf(rl, id)).join(', ')));
  } catch (e) {
    console.warn('Relay:', e);
    toast(`${way.carries[load.kind]} did not work here. Try another way.`);
    return null;
  }
}

/** The buttons for the ways a text or a packet can leave this device. go(way) runs one at a time. */
export function wayButtons(rl, kind, go) {
  let busy = false;
  const run = async (way) => { if (busy) return; busy = true; try { await go(way); } finally { busy = false; } };
  return h('div', { class: 'rl-ways' }, waysHere(rl.host.device, kind).map((w, i) => h('button', { class: `btn ${i ? '' : 'primary'}`, onclick: () => run(w) }, icon(w.icon, 'sm'), w.carries[kind])));
}
