// The brief: the exact text that will leave this device, to change and to share.
import { h, icon, openPage, segmented, toast } from '../../js/ui.js';
import { dataOf, isDeleted } from '../core/records.js';
import { buildBrief } from '../core/brief.js';
import { markSent, sentFor } from '../core/handoff.js';
import { hasCode } from '../core/reply.js';
import { titleOf } from '../core/notes.js';
import { attempt, banner, nameOf, smallBtn } from './parts.js';
import { waysHere } from '../ways/index.js';
import { draftOf } from './fields.js';
import { openCompare } from './versions.js';
import { logged, takeBack } from './handoff.js';

const number = (n) => n.toLocaleString('en-US');

/** @param {{ follow?: boolean, ask?: string }} [opts] follow: with a question on the last answer. ask: that question, if it is known */
export function openBrief(rl, id, { ask = '', follow = !!ask } = {}) {
  // text: the owner's own version of it, or '' for the one Relay writes. made: what Relay's was when they changed it.
  const { d, keep, done, left } = draftOf(rl, `${follow ? 'follow' : 'brief'}:${id}`, { text: '', made: '', ask, short: false });
  const page = openPage({ title: follow ? 'Follow up' : 'Brief', className: 'rl-page rl-editor rl-brief', onClose: () => { stop(); left(); } });
  const note = () => rl.book.get(id);
  const ways = waysHere(rl.host.device), tooLong = (way) => field.value.length > (way.max ?? Infinity);
  let brief = null, busy = false;

  const question = h('textarea', { class: 'textarea', rows: 3, placeholder: 'What do you want to ask or change?', 'aria-label': 'Your follow-up', value: d.ask, autofocus: follow && !d.ask, oninput: () => { d.ask = question.value; keep(); draw(); } });
  const how = segmented([{ value: false, label: 'New chat' }, { value: true, label: 'Same chat' }], d.short, (x) => { d.short = x; keep(); draw(); });
  const asking = h('div', { class: 'rl-ask' }, question, how, h('p', { class: 'hint' }));
  const says = h('div');
  const field = h('textarea', { class: 'textarea rl-exact', 'aria-label': 'The exact text', spellcheck: 'false', oninput: () => { d.text = field.value === brief.text ? '' : field.value; d.made = d.text && brief.text; keep(); draw(); } });
  const size = h('p', { class: 'hint' }), buttons = h('div', { class: 'row rl-ways' });

  /** Put Relay's text back. */
  const again = () => { d.text = d.made = ''; keep(); draw(); };
  function warnings() {
    const out = [], choose = (fn) => smallBtn('Choose', fn);
    for (const w of d.text ? [] : brief.warnings) {
      if (w.kind === 'conflict') out.push(banner('branch', `“${titleOf(dataOf(rl.book.get(w.ids[0])))}” was changed in two places. The brief has the latest version.`, choose(() => openCompare(rl, w.ids[0]))));
      if (w.kind === 'rivals') out.push(banner('branch', 'Two memory entries replaced the same one. The brief has both.', choose(() => rl.openRivals(w.ids[0]))));
      if (w.kind === 'app-gone') out.push(banner('alert', `${dataOf(note()).app.name || 'The app'} is not on this board any more, so its facts are missing.`));
      if (w.kind === 'cut') out.push(banner('alert', `An earlier answer is too long for one share. Its last ${number(w.left)} characters are left out.`));
    }
    if (d.text) out.push(banner('edit', d.made === brief.text ? 'You changed this text.' : 'You changed this text, and since then something it is made from has changed too.', smallBtn('Start again', again)));
    if (!hasCode(field.value, brief.code)) out.push(banner('alert', `The line ${brief.code} is missing. Relay finds the answer by it.`, smallBtn('Put it back', () => { field.value = `${field.value.trimEnd()}\n\nStart your answer with this line, exactly as it is:\n\n${brief.code}\n`; field.dispatchEvent(new Event('input')); })));
    if (ways.some(w => tooLong(w))) out.push(banner('alert', 'This is more than one share can carry. Make it shorter, or copy it.'));
    return out;
  }
  function draw() {
    const r = note();
    if (!r || isDeleted(r)) { page.close(); return; }
    const { app } = dataOf(r);
    brief = buildBrief(rl.book, r, { app: app && rl.host.facts(app.id), followUp: follow ? d.ask : '', short: d.short });
    if (!brief.ok) { page.body.replaceChildren(banner('lock', 'This handoff is in a private space, so it stays on this device.')); return; }
    if (!field.isConnected) page.body.replaceChildren(asking, says, field, size, buttons);
    // The question is part of the text: once that is changed by hand, it is changed there.
    asking.hidden = !follow || !!d.text;
    asking.lastChild.textContent = d.short ? 'Only your question and the code, for a chat that has the rest.' : 'Everything, with the last answer and your question.';
    if (field.value !== (d.text || brief.text)) field.value = d.text || brief.text;
    says.replaceChildren(...warnings());
    size.textContent = `Only this text leaves the device · ${number(field.value.length)} characters`;
  }

  async function go(way) {
    if (busy) return;
    if (follow && !d.text && !d.ask.trim()) { toast('Write what you want to ask first'); question.focus(); return; }
    if (!field.value.trim()) { field.focus(); return; }
    if (tooLong(way)) { toast('It is too long for that. Make it shorter, or copy it.'); return; }
    const text = field.value, title = titleOf(dataOf(note()));
    let out;
    busy = true;
    try { out = await way.send(rl.host.device, { title, text }); } catch (e) {
      console.warn('Relay:', e);
      toast(`${way.label} did not work here. Try another way.`);
      return;
    } finally { busy = false; }
    if (!out || !note() || isDeleted(note())) return;
    const before = sentFor(rl.book, id).length, who = dataOf(note()).recipient && nameOf(rl, dataOf(note()).recipient);
    const records = attempt(() => markSent(rl.book, id, { text, via: way.id, ask: follow ? d.ask.trim() : '' }, rl.meta()));
    if (!records) return;
    const sent = records.at(-1).id;
    done();
    page.close();
    rl.save(records);
    logged(rl, id, sent, follow ? `Followed up${who ? ` with ${who}` : ''}` : `Handed off${who ? ` to ${who}` : ''}${before ? ' again' : ''}`);
    toast(way.said(who), { action: 'Undo', onAction: () => { if (sentFor(rl.book, id).at(-1)?.id === sent) takeBack(rl, id); } });
  }
  buttons.append(...ways.map((w, i) => h('button', { class: `btn ${i ? '' : 'primary'}`, onclick: () => go(w) }, icon(w.icon, 'sm'), w.label)));
  const stop = rl.follow({ draw });
  draw();
}
