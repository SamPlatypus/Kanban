// A handoff's life: draft → waiting for reply → needs review → accepted, or
// cancelled on the way, or sent back with a follow-up. Each function takes the
// Book and returns the records to save; nothing here touches the board.
//
// Status only says what Relay knows. Android does not tell whether a share or
// an email went out, so `waiting` means that the owner opened the way out, and
// undoSent takes it back.
import { create, current, dataOf, edit } from './records.js';
import { newCode, sameText } from './reply.js';
import { RelayError } from './util.js';

const MOVES = {
  accepted: ['waiting', 'review'],
  cancelled: ['draft', 'waiting', 'review'],
};
export const canMove = (record, to) => (MOVES[to] || []).includes(dataOf(record)?.status);

const codes = (book) => book.all('handoff').map(r => dataOf(r)?.code).filter(Boolean);
export const newHandoff = (book, data, meta) => create('handoff', { ...data, status: 'draft', code: newCode(codes(book)) }, meta);

/** The next step after a handoff: same app and space, and the earlier answer goes into its brief. */
export function nextHandoff(book, from, data, meta) {
  const { title, space, app } = dataOf(from);
  return newHandoff(book, { title, space, app, ...data, follows: from.id }, meta);
}

// ---------------- whose it is ----------------
// A handoff can come in a packet from someone else. Then where it stands is for
// them to say: an answer to it is added here, and goes back in another packet.
export const isMine = (book, record) => book.isMe(record.created.by);
/** Someone else's handoff that is for the owner of this phone. */
export const isForMe = (book, record) => !isMine(book, record) && book.isMe(dataOf(record)?.recipient);
/** The last text of it that came from someone else. */
const askedIn = (book, record) => record.versions.findLast(x => x.data && !book.isMe(x.by))?.v ?? '';
/** Whether the owner still has to answer it, or again because it changed since. */
export function asksMe(book, record) {
  if (!isForMe(book, record) || !['draft', 'waiting'].includes(dataOf(record).status)) return false;
  const last = answersOfMine(book, record.id).at(-1);
  return !last || dataOf(last).asked !== askedIn(book, record);
}
export const answersOfMine = (book, id) => repliesTo(book, id).filter(r => book.isMe(r.created.by));

const entries = (book, id, kind) => book.thread(id).filter(r => dataOf(r).kind === kind);
export const repliesTo = (book, id) => entries(book, id, 'reply');
export const sentFor = (book, id) => entries(book, id, 'sent');

/** The status that follows from what is in the thread. */
function statusFrom(book, id, without = null) {
  const last = sentFor(book, id).filter(r => r.id !== without).at(-1), replies = repliesTo(book, id).filter(r => r.id !== without).length;
  if (!replies) return last ? 'waiting' : 'draft';
  // `after` is how many replies there were when it was sent: none since then means still waiting.
  return last && dataOf(last).after >= replies ? 'waiting' : 'review';
}

/** The brief was given to the share sheet, the clipboard, the mail app or a file. Keeps the exact text. */
export function markSent(book, id, { text, via, ask = '' }, meta) {
  const r = book.get(id);
  if (book.isPrivate(r)) throw new RelayError('This handoff is in a private space, so it stays on this device.', 'private');
  return [
    edit(r, { status: 'waiting' }, meta),
    create('comment', { note: id, kind: 'sent', body: text, via, to: dataOf(r).recipient, ask, after: repliesTo(book, id).length }, meta),
  ];
}
/** The owner backed out of the share sheet: the last sent brief goes, and the status returns to what it was. */
export function undoSent(book, id, meta) {
  const last = sentFor(book, id).at(-1);
  if (!last) throw new RelayError('Nothing was shared yet.', 'gone');
  return [edit(book.get(id), { status: statusFrom(book, id, last.id) }, meta), book.removal(last, meta)];
}

/**
 * An answer, attached in full and marked for review, never accepted. The same
 * answer shared twice is not added twice, and a brief of ours that comes back
 * unchanged is not an answer.
 * @returns {{ records: object[], duplicate?: true, echo?: true }}
 */
export function addReply(book, id, text, meta) {
  if (!String(text ?? '').trim()) throw new RelayError('There is no text to attach.', 'empty');
  if (repliesTo(book, id).some(r => sameText(dataOf(r).body, text))) return { records: [], duplicate: true };
  if (sentFor(book, id).some(r => sameText(dataOf(r).body, text))) return { records: [], echo: true };
  const r = book.get(id);
  if (!isMine(book, r)) return { records: [create('comment', { note: id, kind: 'reply', body: text, asked: askedIn(book, r) }, meta)] };
  const reply = create('comment', { note: id, kind: 'reply', body: text }, meta);
  const next = current(r) ? edit(r, { status: 'review' }, { ...meta, by: meta.entered ?? meta.by }) : r;
  return { records: next === r ? [reply] : [next, reply] };
}

/** Delete an answer. When it was the one to review, the handoff waits for a reply again. */
export function removeReply(book, reply, meta) {
  const r = book.get(dataOf(reply).note), gone = book.removal(reply, meta);
  return isMine(book, r) && dataOf(r)?.status === 'review' ? [edit(r, { status: statusFrom(book, r.id, reply.id) }, meta), gone] : [gone];
}

function move(book, id, status, meta) {
  const r = book.get(id);
  if (!canMove(r, status)) throw new RelayError('This handoff has moved on. Open it again.', 'moved');
  return edit(r, { status }, meta);
}
export const accept = (book, id, meta) => move(book, id, 'accepted', meta);
export const cancel = (book, id, meta) => move(book, id, 'cancelled', meta);
/** Take back an accept or a cancel. */
export const reopen = (book, id, meta) => edit(book.get(id), { status: statusFrom(book, id) }, meta);
