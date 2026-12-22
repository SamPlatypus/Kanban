// Text shared into Slipway from another app. With the code of a handoff in it,
// it is the answer to that handoff; anything else can be kept as a note.
import { confirmDialog, toast } from '../../js/ui.js';
import { dataOf, LIMITS } from '../core/records.js';
import { addReply, isMine } from '../core/handoff.js';
import { matchReply } from '../core/reply.js';
import { uid } from '../core/util.js';
import { attempt } from './parts.js';

/** Attach an answer to the handoff it names, for review, and show it. asIdea() goes on as if there were no code in it. */
export async function receive(rl, { title, text }, asIdea) {
  const all = title && !text.startsWith(title) ? `${title}\n\n${text}` : text;
  const hit = matchReply(all, rl.book.live('handoff').map(r => ({ id: r.id, ...dataOf(r) })));
  if (!hit?.id) {
    const how = await confirmDialog({
      title: 'Which handoff is this for?', confirm: 'Keep it as a note', alt: 'New app idea', cancel: 'Discard',
      message: `The text you shared has the code ${hit?.code}, but no handoff on this device has it. It may be deleted, or on another device.`,
    });
    if (how === 'alt') asIdea(); else if (how) takeIn(rl, { title, text });
    return;
  }
  const r = rl.book.get(hit.id), got = attempt(() => addReply(rl.book, hit.id, all, rl.meta(dataOf(r).recipient || rl.book.me, 'shared')));
  if (!got) { takeIn(rl, { title, text }); return; } // too long to be an answer, so perhaps in parts
  if (got.records.length) rl.save(got.records);
  rl.openNote(hit.id);
  toast(got.echo ? 'That is your own brief, not an answer' : got.duplicate ? 'That answer is already here' : isMine(rl.book, r) ? 'Answer attached. Look it over, then accept it.' : 'Answer added. Now send it back.');
}

/** Open a new note with all of a text. It is kept as a draft from the start, so closing the app does not lose it. */
export function takeIn(rl, { title, text }) {
  const key = `note-${uid()}`, short = title.replace(/\s+/g, ' ').trim(), fits = short.length <= LIMITS.title;
  rl.store.setDraft(key, { title: fits ? short : '', body: fits ? text : `${title}\n\n${text}`, how: 'shared', at: Date.now() });
  rl.write({ key });
}
