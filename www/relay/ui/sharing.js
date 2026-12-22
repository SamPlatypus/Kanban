// Sharing something with a person: as a text to read, or as a packet for their
// own Slipway. The owner sees what leaves before it does.
import { h, icon, openPage, segmented, switchEl, toast } from '../../js/ui.js';
import { dataOf, isDeleted } from '../core/records.js';
import { buildPacket, pick } from '../core/packet.js';
import { changePerson, signature } from '../core/people.js';
import { isMine, markSent, sentFor } from '../core/handoff.js';
import { noteText, talkOf } from '../core/text.js';
import { titleOf } from '../core/notes.js';
import { attempt, banner, count, number } from './parts.js';
import { sendBy, wayButtons } from './sending.js';
import { logged, toldOf, undoSend } from './handoff.js';

/** The people a note is for; of someone else's, the one it goes back to. */
function audience(rl, r) {
  const d = dataOf(r), others = [d.recipient, ...(d.to || [])].filter(id => id && !rl.book.isMe(id));
  return others.length && isMine(rl.book, r) ? others : rl.book.isMe(r.created.by) ? [] : [r.created.by];
}

/**
 * @param {{ note?: string, space?: string, app?: string, all?: boolean }} what  as in core/packet.js
 * @param {{ title?: string, packet?: boolean }} [opts] title: what it is called. packet: start with that
 */
export function openShare(rl, what, { title = '', packet = what.note === undefined } = {}) {
  const { note: id } = what, note = () => rl.book.get(id);
  const text = { plain: false, comments: false };
  const page = openPage({ title: 'Share', className: 'rl-page rl-share', onClose: () => stop() });
  const kind = segmented([{ value: false, label: 'As text' }, { value: true, label: 'For Slipway' }], packet, (x) => { packet = x; draw(); });
  const box = h('div');
  const marks = segmented([{ value: false, label: 'Markdown' }, { value: true, label: 'Plain text' }], text.plain, (x) => { text.plain = x; draw(); });
  const talk = h('div', { class: 'row rl-with' }, h('span', { class: 'grow' }, 'With what was said about it'), switchEl(text.comments, (on) => { text.comments = on; draw(); }, 'With what was said about it'));
  const name = h('input', { class: 'input', 'aria-label': 'Your name', placeholder: 'Your name', maxlength: 80, autocapitalize: 'words', value: signature(rl.book) });
  page.body.append(...(id === undefined ? [] : [kind]), box);
  const called = () => (id === undefined ? title : titleOf(dataOf(note())));

  // ---------------- as text ----------------
  function asText() {
    const says = noteText(rl.book, note(), { ...text, date: rl.host.date });
    if (says === null) return [banner('lock', 'This is in a private space, so it stays on this device.')];
    return [
      marks, talkOf(rl.book, id).length ? talk : null,
      h('pre', { class: 'rl-exact', tabIndex: 0 }, says),
      h('p', { class: 'hint' }, `Only this text leaves the device · ${number(says.length)} characters`),
      wayButtons(rl, 'text', async (way) => {
        const said = await sendBy(rl, way, { kind: 'text', title: called(), text: says }, audience(rl, note()));
        if (said) { page.close(); toast(said); }
      }),
    ];
  }

  // ---------------- as a packet ----------------
  function asPacket() {
    const made = buildPacket(rl.book, pick(rl.book, what)), live = made.packet.records.map(x => rl.book.get(x.id)).filter(r => !isDeleted(r));
    const notes = live.filter(r => r.type === 'note' || r.type === 'handoff'), said = live.filter(r => r.type === 'comment').length;
    if (!notes.length && !made.memory) return [made.leftOut ? banner('lock', `${id === undefined ? 'All of this' : 'This'} is in a private space, so it stays on this device.`) : h('p', { class: 'msg' }, 'There is nothing in it to share yet.')];
    const holds = [count(notes.length, 'note'), said && count(said, 'comment'), made.memory && count(made.memory, 'memory entry', 'memory entries')].filter(x => x && !x.startsWith('0 '));
    const list = [...notes.map(r => [r.type === 'handoff' ? 'share' : 'note', titleOf(dataOf(r))]), ...live.filter(r => r.type === 'memory').map(r => ['database', titleOf(dataOf(r))])];
    return [
      h('p', { class: 'msg' }, 'A packet is a file for someone who has Slipway too. They get the notes themselves, can change and answer them, and send a packet back.'),
      h('details', { class: 'panel rl-inside' }, h('summary', null, holds.join(', '), h('span', { class: 'chev sum' }, icon('chevDown', 'sm'))), h('ul', null, list.slice(0, 200).map(([ic, s]) => h('li', null, icon(ic, 'xs'), h('span', null, s)))),
        list.length > 200 ? h('p', { class: 'hint' }, `And ${list.length - 200} more.`) : null),
      made.leftOut ? banner('lock', `${count(made.leftOut, 'thing')} in a private space ${made.leftOut === 1 ? 'stays' : 'stay'} on this device.`) : null,
      h('div', { class: 'field' }, h('div', { class: 'field-label' }, 'Your name in it'), name),
      wayButtons(rl, 'packet', pack),
      h('p', { class: 'hint' }, 'They open it in Slipway: Relay, Packets, Import a packet.'),
    ];
  }
  async function pack(way) {
    const me = name.value.trim(), who = id === undefined ? [] : audience(rl, note());
    if (!me) { toast('Write your name, so that they know who it is from'); name.focus(); return; }
    if (me !== signature(rl.book)) await rl.store.changePeople((people, owner) => changePerson(people, owner, { signs: me }));
    // A handoff that goes out like this waits for its answer, and says so in the packet too.
    const first = id !== undefined && note().type === 'handoff' && isMine(rl.book, note()) && ['draft', 'waiting'].includes(dataOf(note()).status);
    const before = first && sentFor(rl.book, id).length, records = first ? attempt(() => markSent(rl.book, id, { text: '', via: way.id }, rl.meta())) : [];
    if (!records) return;
    const { text: load } = buildPacket(rl.book.with(records), pick(rl.book, what));
    const said = await sendBy(rl, way, { kind: 'packet', title: called(), text: load }, who);
    if (!said) return;
    page.close();
    if (records.length) { rl.save(records); logged(rl, id, records.at(-1).id, toldOf(rl, id, before)); }
    toast(said, records.length ? undoSend(rl, id, records.at(-1).id) : undefined);
  }

  function draw() {
    if (id !== undefined && (!note() || isDeleted(note()))) { page.close(); return; }
    const open = box.querySelector('details')?.open, scroll = page.body.scrollTop;
    box.replaceChildren(...(packet ? asPacket() : asText()).filter(Boolean));
    if (open) box.querySelector('details')?.setAttribute('open', '');
    page.body.scrollTop = scroll;
  }
  const stop = rl.follow({ draw });
  draw();
}
