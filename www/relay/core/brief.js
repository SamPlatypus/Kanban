// The text an AI app (or a person) gets with a handoff: plain Markdown that
// makes sense without anything else. The owner sees and edits exactly this
// text before it leaves the phone.
import { conflict, dataOf } from './records.js';
import { memoryFor, rivals } from './memory.js';
import { repliesTo } from './handoff.js';
import { cleanReply } from './reply.js';
import { titleOf } from './notes.js';
import { fenceStart, fenceEnds } from './markdown.js';

/**
 * What a brief says about an app, read live from the board by the host.
 * @typedef {object} AppFacts
 * @property {string} id
 * @property {string} name
 * @property {[label: string, value: string][]} facts  in the order to show them, e.g. ['Stage', 'Build']
 * @property {{ title: string, items: { text: string, done: boolean }[] }} [criteria]  the current stage's checklist
 */

/** Android refuses to pass on much more than this in one share. */
export const BRIEF_LIMIT = 100_000;
const KIND_TITLES = { decision: 'Decisions', plan: 'Plans', fact: 'Facts', preference: 'Preferences', research: 'Research' };

const section = (title, body) => (body?.trim() ? [`## ${title}`, body.trim()] : []);
/** A text put inside the brief must not leave a code fence open, or the rest would be read as code. */
function closeFence(s) {
  let open = null;
  for (const l of s.split('\n')) {
    if (!open) open = fenceStart(l);
    else if (fenceEnds(l, open)) open = null;
  }
  return open ? `${s}\n${open.mark}` : s;
}
/** At most `max` characters of a text, ending at a line, with a note of how much is missing. */
function cut(s, max) {
  if (s.length <= max) return { text: s, left: 0 };
  const at = s.lastIndexOf('\n', max);
  let kept = s.slice(0, at > max / 2 ? at : max);
  if (/[\ud800-\udbff]$/.test(kept)) kept = kept.slice(0, -1); // not in the middle of an emoji
  const left = s.length - kept.length;
  return { text: `${closeFence(kept)}\n\n[Cut here: ${left} more characters]`, left };
}
const quoted = (who, body) => `--- ${who}'s answer starts here ---\n${closeFence(body)}\n--- ${who}'s answer ends here ---`;

/**
 * Write the brief for a handoff.
 *
 * @param {import('./book.js').Book} book
 * @param {object} record  the handoff
 * @param {{ app?: AppFacts|null, followUp?: string, short?: boolean, limit?: number }} [opts]
 *   app: the facts, or null when the app is gone. followUp: the owner's question on the last answer.
 *   short: only the follow-up, for a chat that already has the rest.
 * @returns {{ ok: true, text: string, code: string, memory: string[], warnings: { kind: string, ids?: string[], left?: number }[] }
 *   | { ok: false, reason: 'private' }}
 *   warnings: 'conflict' (two versions of something in it), 'rivals' (two entries for the same thing), 'app-gone', 'cut' (an earlier answer was shortened), 'long'.
 */
export function buildBrief(book, record, { app = null, followUp = '', short = false, limit = BRIEF_LIMIT } = {}) {
  if (book.isPrivate(record)) return { ok: false, reason: 'private' };
  const d = dataOf(record);
  const warnings = [];
  const to = book.person(d.recipient)?.name || '';
  const lastAnswer = (r) => { const x = repliesTo(book, r.id).at(-1); return x && { who: book.person(x.created.by)?.name || 'Someone', body: cleanReply(dataOf(x).body, dataOf(r)?.code) }; };
  const ending = ['## Your answer', `Start your answer with this line, exactly as it is:\n\n${d.code}\n\nIt is how your answer finds its way back to this handoff.`];
  const done = (parts, memory = []) => {
    const text = parts.filter(Boolean).join('\n\n') + '\n';
    if (text.length > limit) warnings.push({ kind: 'long' });
    return { ok: true, text, code: d.code, memory, warnings };
  };

  if (short && followUp.trim()) return done([`# ${d.title || 'Handoff'}: follow-up`, followUp.trim(), ...ending]);

  const memory = memoryFor(book, { app: d.app, space: d.space });
  const unsettled = [record, ...memory].filter(conflict).map(r => r.id);
  if (unsettled.length) warnings.push({ kind: 'conflict', ids: unsettled });
  for (const list of rivals(book)) {
    const ids = list.filter(r => memory.includes(r)).map(r => r.id);
    if (ids.length > 1) warnings.push({ kind: 'rivals', ids });
  }
  if (d.app && !app) warnings.push({ kind: 'app-gone' });

  const head = [`# ${d.title || 'Handoff'}`];
  const about = [to && `For: ${to}`, d.app && `App: ${app?.name || d.app.name}${app ? '' : ' (no longer on the board)'}`].filter(Boolean);
  if (about.length) head.push(about.join('\n'));
  const work = [...section('Goal', d.goal), ...section('Done so far', d.done), ...section('What is needed', d.need)];
  const facts = [];
  if (app) {
    const lines = app.facts.filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => `- ${k}: ${String(v).trim().replace(/\s*\n\s*/g, ' ')}`);
    facts.push(...section('About the app', lines.join('\n')));
    const open = (app.criteria?.items || []).filter(x => !x.done);
    if (open.length) facts.push(...section(`Still open in ${app.criteria.title}`, open.map(x => `- [ ] ${x.text}`).join('\n')));
  }
  const known = Object.entries(KIND_TITLES).flatMap(([kind, title]) => section(title, memory.filter(r => dataOf(r).kind === kind)
    .map(r => `- ${dataOf(r).text.replace(/\n+/g, '\n  ')}`).join('\n')));

  // Earlier answers come last and give way first when the brief gets too long.
  const answers = [];
  const before = d.follows ? book.get(d.follows) : null;
  if (before && dataOf(before) && !book.isPrivate(before)) {
    const x = lastAnswer(before);
    if (x) answers.push({ title: `Earlier work: ${titleOf(dataOf(before))}`, ...x });
  }
  if (followUp.trim()) {
    const x = lastAnswer(record);
    if (x) answers.push({ title: 'The last answer', ...x });
  }
  const follow = section('Follow-up', followUp);
  const fixed = [...head, ...work, ...facts, ...known, ...follow, ...ending].join('\n\n').length;
  let room = Math.max(2_000, limit - fixed - 400);
  const earlier = [];
  for (const [i, x] of answers.entries()) {
    const body = cut(x.body, Math.floor(room / (answers.length - i)));
    if (body.left) warnings.push({ kind: 'cut', left: body.left });
    room -= body.text.length;
    earlier.push(...section(x.title, quoted(x.who, body.text)));
  }
  return done([...head, ...work, ...facts, ...known, ...earlier, ...follow, ...ending], memory.map(r => r.id));
}
