// Search over every note, handoff, comment and memory entry. All words must
// match, as in the board's search, in the text or in the names around it
// (app, space, people).
import { plainText } from './markdown.js';
import { current, dataOf, heads, isDeleted, isProposed } from './records.js';

const textOf = (type, d) => (type === 'handoff' ? [d.title, d.goal, d.done, d.need, d.code] : type === 'memory' ? [d.text, d.kind] : [d.title, d.body]).filter(Boolean).join('\n');
const cache = new WeakMap(); // record → its text in lower case; records never change
function hay(record) {
  let s = cache.get(record);
  // Both sides of a conflict are found.
  if (s === undefined) cache.set(record, s = heads(record).filter(h => !h.deleted).map(h => textOf(record.type, h.data)).join('\n').toLowerCase());
  return s;
}
/** The words of a search, as the board reads them: in lower case, a leading # ignored. */
export const words = (q) => [...new Set(String(q ?? '').trim().toLowerCase().split(/\s+/).map(w => w.replace(/^#/, '')).filter(Boolean))];

/**
 * @param {import('./book.js').Book} book
 * @param {string} q
 * @param {{ limit?: number, types?: string[] }} [opts]
 * @returns {{ total: number, hits: { record: object, note: string|null, title: boolean, snippet: { s: string, hit: boolean }[] }[] }}
 *   note: the note a comment belongs to. title: every word is in the title. Titles first, then the latest.
 */
export function search(book, q, { limit = 100, types = ['note', 'handoff', 'comment', 'memory'] } = {}) {
  const ws = words(q);
  if (!ws.length) return { total: 0, hits: [] };
  const names = new Map(); // the names around a record, once per combination
  const around = (r, d) => {
    const home = r.type === 'comment' ? dataOf(book.get(d.note) || { versions: [] }) || {} : d;
    const key = [home.app?.name, home.space, r.created.by, home.recipient, ...(home.to || [])].join('\u0000');
    let s = names.get(key);
    if (s === undefined) {
      names.set(key, s = [home.app?.name, home.space && book.spaceName(home.space), ...[r.created.by, home.recipient, ...(home.to || [])].map(id => book.person(id)?.name)]
        .filter(Boolean).join('\n').toLowerCase());
    }
    return s;
  };
  const found = [];
  for (const r of book.all(...types)) {
    if (isDeleted(r) || isProposed(r)) continue;
    const s = hay(r);
    let near = null;
    if (!ws.every(w => s.includes(w) || (near ??= around(r, dataOf(r))).includes(w))) continue;
    const d = dataOf(r);
    if (r.type === 'comment' && !dataOf(book.get(d.note) || { versions: [] })) continue; // its note is deleted
    const title = (d.title || '').toLowerCase();
    found.push({ r, title: !!title && ws.every(w => title.includes(w)), at: current(r).at });
  }
  found.sort((a, b) => b.title - a.title || b.at - a.at);
  return {
    total: found.length,
    hits: found.slice(0, limit).map(({ r, title }) => ({ record: r, note: r.type === 'comment' ? dataOf(r).note : null, title, get snippet() { return snippet(readable(textOf(r.type, dataOf(r))), ws); } })), // made when it is shown
  };
}

/** Without its Markdown, unless it is so long that taking it out would be felt. */
const readable = (s) => (s.length > 200_000 ? s : plainText(s));

/** The part of a text around the first match, on one line, with the matches marked. */
export function snippet(source, ws, size = 140) {
  const low = source.toLowerCase();
  const same = low.length === source.length; // a few letters change length in lower case; then nothing is marked
  const first = same ? Math.min(...ws.map(w => low.indexOf(w)).filter(i => i >= 0), Infinity) : Infinity;
  // Start at a word a little before the match.
  let from = Number.isFinite(first) && first > 40 ? Math.max(source.lastIndexOf(' ', first - 30) + 1, first - 60, 0) : 0;
  if (/[\udc00-\udfff]/.test(source[from] || '')) from++;
  const part = source.slice(from, from + size).replace(/\s/g, ' ');
  const out = [];
  const push = (s, hit) => { if (s) out.push({ s, hit }); };
  const lower = part.toLowerCase();
  let i = 0;
  while (same && i < part.length) {
    let at = -1, len = 0;
    for (const w of ws) { const k = lower.indexOf(w, i); if (k >= 0 && (at < 0 || k < at || (k === at && w.length > len))) { at = k; len = w.length; } }
    if (at < 0) break;
    push(part.slice(i, at), false); push(part.slice(at, at + len), true);
    i = at + len;
  }
  push(part.slice(i), false);
  if (from > 0) out.unshift({ s: '…', hit: false });
  if (from + size < source.length) out.push({ s: '…', hit: false });
  return out;
}
