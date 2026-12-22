// What the screens show of a note, and changes that touch more than one record.
import { conflict, create, current, dataOf, edit, history, isDeleted, restore } from './records.js';
import { mergeRecord } from './merge.js';
import { plainText } from './markdown.js';
import { RelayError } from './util.js';

const oneLine = (s) => s.replace(/\s+/g, ' ').trim();
const cut = (s, max) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);

/** A note's title, or the start of its text when it has none. */
export const titleOf = (d) => d.title || cut(oneLine(plainText(d.body || d.goal || '', 300).trim().split('\n')[0]), 80) || 'Untitled';
/** The start of its text on one line, without what already serves as the title. */
export function previewOf(d, max = 160) {
  const lines = plainText(d.body || d.goal || '', max * 2).trim().split('\n');
  return cut(oneLine((d.title ? lines : lines.slice(1)).join(' ')), max);
}

// ---------------- the list ----------------
/** The space to list a record under: its own, or General when that is gone. */
export const shownSpace = (book, d) => (d.space && dataOf(book.get(d.space) || { versions: [] }) ? d.space : '');

function item(book, r, unread) {
  let at = current(r).at, comments = 0, split = !!conflict(r);
  for (const c of book.commentsOf(r.id)) {
    const d = dataOf(c);
    if (!d) continue;
    at = Math.max(at, c.created.at);
    if (d.kind !== 'sent') comments++;
    split ||= !!conflict(c);
  }
  const data = dataOf(r), why = [];
  if (data.status === 'review') why.push('review');
  if (split) why.push('conflict');
  if (unread.has(r.id)) why.push('unread');
  return { record: r, data, at, comments, why };
}
const latest = (a, b) => b.at - a.at;
/**
 * The Relay view, in its order: what needs the owner (a reply to review, two
 * versions to choose from, something unread), what waits on others, the rest.
 * @param {{ unread?: Set<string>, space?: string|null }} [opts] space: only this one
 * @returns {{ needs: object[], waiting: object[], rest: object[] }} of { record, data, at, comments, why }
 */
export function inbox(book, { unread = new Set(), space = null } = {}) {
  const out = { needs: [], waiting: [], rest: [] };
  for (const r of book.live('note', 'handoff')) {
    if (space !== null && shownSpace(book, dataOf(r)) !== space) continue;
    const x = item(book, r, unread);
    out[x.why.length ? 'needs' : x.data.status === 'waiting' ? 'waiting' : 'rest'].push(x);
  }
  if (space === null) for (const r of book.live('space')) if (conflict(r)) out.needs.push({ record: r, data: dataOf(r), at: current(r).at, comments: 0, why: ['conflict'] });
  out.needs.sort(latest); out.waiting.sort(latest);
  out.rest.sort((a, b) => (b.data.pinned === true) - (a.data.pinned === true) || latest(a, b));
  return out;
}
/** The notes about an app, the latest first. */
export const notesFor = (book, appId, unread = new Set()) => book.live('note', 'handoff').filter(r => dataOf(r).app?.id === appId).map(r => item(book, r, unread)).sort(latest);

// ---------------- versions ----------------
const TICK = /^([ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)[xX](?=\])/gm;
/** The versions worth looking back at, latest first. One that only ticked a box or pinned the note is not. */
export function editions(record) {
  const out = [];
  let last = null;
  for (const v of history(record)) {
    const says = JSON.stringify({ ...v.data, pinned: false, body: v.data.body?.replace(TICK, '$1 ') });
    if (says !== last) out.push(v);
    last = says;
  }
  return out;
}
/** The lines of a text, and which of them at least one of the other texts lacks. */
export function ownLines(source, others) {
  const sets = others.map(o => new Set(o.split('\n').map(s => s.trim())));
  return source.split('\n').map(s => ({ s, own: !!s.trim() && sets.some(x => !x.has(s.trim())) }));
}
/** End a conflict by putting the texts of all sides below each other. */
export function joined(sides) {
  const texts = [...new Set(sides.filter(x => !x.deleted).map(x => x.data.body))];
  const first = sides.find(x => !x.deleted);
  return { ...first.data, body: texts.join('\n\n---\n\n') };
}

// ---------------- removing ----------------
/** Delete a note with everything said about it. */
export const removeNote = (book, id, meta) => [book.get(id), ...book.commentsOf(id)].filter(r => !isDeleted(r)).map(r => book.removal(r, meta));
/** Take a deletion back. `before` are the records as they were; their earlier versions come back too. */
export function undoRemoval(book, before, meta) {
  return before.filter(old => dataOf(old) && isDeleted(book.get(old.id))).map(old => mergeRecord(restore(book.get(old.id), dataOf(old), meta), old));
}

/** Everything in a space that would be left without one. Either side of a conflict counts. */
export const inSpace = (book, id) => book.live('note', 'handoff').filter(r => (conflict(r) || [current(r)]).some(h => h.data.space === id));
/** Delete a space. Its notes move to General, or go with it. */
export function removeSpace(book, id, meta, { withNotes = false } = {}) {
  const notes = inSpace(book, id);
  const moved = withNotes ? notes.flatMap(r => removeNote(book, r.id, meta))
    : notes.map(r => (conflict(r) || [current(r)]).filter(h => !h.deleted && h.data.space === id).reduce((out, h) => edit(out, { space: '' }, meta, h.v), r));
  return [book.removal(book.get(id), meta), ...moved];
}

// ---------------- drafts ----------------
/** A stored draft on top of what the editor starts with. It may come from a file, so fields of another kind are left out. */
export function readDraft(saved, start) {
  const kind = (x) => (Array.isArray(x) ? 'list' : typeof x);
  const out = { ...start };
  for (const k of Object.keys(start)) if (saved && k in saved && kind(saved[k]) === kind(start[k])) out[k] = saved[k];
  return out;
}
/**
 * Save what was typed over version `base` of a note. If the note was deleted
 * meanwhile, the text becomes a new note, so that it is not lost.
 * @returns {{ record: object, anew: boolean }}
 */
export function saveNote(book, id, data, meta, base) {
  const r = id ? book.get(id) : null;
  if (r && !isDeleted(r)) {
    try { return { record: edit(r, data, meta, base), anew: false }; } catch (e) { if (!(e instanceof RelayError) || e.code !== 'gone') throw e; }
  }
  return { record: create('note', data, meta), anew: !!id };
}
