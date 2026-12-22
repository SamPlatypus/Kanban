// Finding out which handoff a pasted or shared answer belongs to.
//
// Every handoff has a short code that its brief asks for on the first line of
// the answer. AI apps bold it, fence it, change its hyphen or put a preamble
// in front, so the code is looked for anywhere and through all of that.
import { fenceStart, fenceEnds } from './markdown.js';
import { randomBelow } from './util.js';

const PREFIX = 'RLY';
// No 0, 1, I, L, O or U: nothing that gets misread, and few accidental words.
const LETTERS = 'ABCDEFGHJKMNPQRSTVWXYZ';
const DIGITS = '23456789';
const LENGTH = 5;

/** A new code, e.g. RLY-7K3FQ. Always with a letter and a digit, so that no ordinary word looks like one. */
export function newCode(taken = []) {
  const used = new Set(taken);
  for (;;) {
    let c = '';
    while (c.length < LENGTH) c += (LETTERS + DIGITS)[randomBelow(LETTERS.length + DIGITS.length)];
    const code = `${PREFIX}-${c}`;
    if (/[A-Z]/.test(c) && /\d/.test(c) && !used.has(code)) return code;
  }
}

// Between RLY and the code: any dash, space, line break or Markdown mark.
const CODE = /(?<![\p{L}\p{N}])RLY[\s\p{Pd}\u2212_*`~\\:.|]{0,8}([2-9A-HJKMNP-TV-Z]{5})(?![\p{L}\p{N}])/giu;
const INVISIBLE = /[\u00ad\u200b-\u200f\u2060\ufeff]/g;
/** Full-width letters and invisible characters out of the way. */
const plain = (s) => s.normalize('NFKC').replace(INVISIBLE, '');

/** Every code in a text, in order, once each. */
export function findCodes(text) {
  const out = new Set();
  for (const m of plain(String(text ?? '')).matchAll(CODE)) {
    const c = m[1].toUpperCase();
    if (/\d/.test(c) && /[A-Z]/.test(c)) out.add(`${PREFIX}-${c}`);
  }
  return [...out];
}
export const hasCode = (text, code) => findCodes(text).includes(code);

/**
 * The handoff a text answers. `handoffs` is [{ id, code, status }]. Returns
 *   { id, code, others }  the handoff, and the other known ones the text names
 *   { id: null, code }    a code, but of no handoff on this phone
 *   null                  no code: not a reply
 * The first code wins, except that a handoff still waiting for an answer goes
 * before one that is not: an answer may quote an earlier handoff.
 */
export function matchReply(text, handoffs) {
  const codes = findCodes(text);
  if (!codes.length) return null;
  const by = new Map(handoffs.map(x => [x.code, x]));
  const known = codes.map(c => by.get(c)).filter(Boolean);
  if (!known.length) return { id: null, code: codes[0], others: [] };
  const hit = known.find(x => x.status === 'waiting') || known[0];
  return { id: hit.id, code: hit.code, others: known.filter(x => x !== hit).map(x => x.id) };
}

const squash = (s) => plain(String(s ?? '')).replace(/\s+/g, ' ').trim();
/** Whether two texts are the same apart from spacing: a reply shared twice, or our own brief coming back. */
export const sameText = (a, b) => squash(a) === squash(b);

/** A line that is only the code: with a label, quotes, brackets, emphasis or a heading mark around it. */
function onlyCode(l, code) {
  if (!hasCode(l, code)) return false;
  const rest = plain(l).replace(CODE, '').replace(/\b(?:relay|code|reference|ref|handoff|id)\b/gi, '');
  return !/[\p{L}\p{N}]/u.test(rest);
}

/**
 * An answer as it reads: without the line that carries the code, and out of the
 * code fence some apps put around everything. For showing and for quoting in a
 * later brief; the full text is what gets stored.
 */
export function cleanReply(text, code) {
  let lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const trim = () => { while (lines.length && !lines[0].trim()) lines.shift(); while (lines.length && !lines.at(-1).trim()) lines.pop(); };
  if (code) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (!onlyCode(l, code)) { out.push(l); continue; }
      const start = out.length ? fenceStart(out.at(-1)) : null;
      if (start && i + 1 < lines.length && fenceEnds(lines[i + 1], start)) { out.pop(); i++; } // the code alone in a fence: the fence goes too
      else if (fenceStart(l)) out.push(fenceStart(l).mark); // the code next to the opening of a fence
      else if (out.length && !out.at(-1).trim() && lines[i + 1]?.trim() === '') i++; // it stood in a paragraph of its own: one gap is enough
    }
    lines = out;
  }
  trim();
  if (wrapped(lines)) { lines = lines.slice(1, -1); trim(); }
  return lines.join('\n');
}
/** Whether one fence is around the whole text, as opposed to a text that starts and ends with separate code blocks. */
function wrapped(lines) {
  const outer = lines.length > 2 && fenceStart(lines[0]);
  if (!outer || !/^(?:markdown|md|text|txt|plaintext)?$/i.test(outer.lang) || !fenceEnds(lines.at(-1), outer)) return false;
  // Every block opened inside has to be closed inside. A bare fence first would be the end of the outer one.
  let open = null;
  for (const l of lines.slice(1, -1)) {
    if (open) { if (fenceEnds(l, open)) open = null; } else if (fenceEnds(l, outer)) return false; else open = fenceStart(l);
  }
  return !open;
}
