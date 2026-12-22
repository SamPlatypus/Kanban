// A note as text, for people without Slipway: Markdown, or without any marks.
import { dataOf } from './records.js';
import { signature } from './people.js';
import { PARTS } from './notes.js';
import { cleanReply } from './reply.js';
import { plainText } from './markdown.js';

/** What is said about a note that may go along: never the briefs that left. */
export const talkOf = (book, id) => book.thread(id).filter(r => dataOf(r).kind !== 'sent');

/**
 * @param {import('./book.js').Book} book
 * @param {object} record  a note or a handoff
 * @param {{ comments?: boolean, plain?: boolean, date: (at: number) => string }} opts
 * @returns {string|null} null when it is private and so stays here
 */
export function noteText(book, record, { comments = false, plain = false, date }) {
  if (book.isPrivate(record)) return null;
  const d = dataOf(record), me = signature(book);
  const name = (id) => (book.isMe(id) ? me : book.person(id)?.name) || '';
  const to = [d.recipient, ...(d.to || [])].filter(Boolean).map(name).filter(Boolean).join(', ');
  const about = [name(record.created.by) && `By ${name(record.created.by)}`, to && `For ${to}`, d.app && `About ${d.app.name}`].filter(Boolean).join(' · ');
  const text = d.body ?? PARTS.filter(([k]) => d[k].trim()).map(([k, title]) => `## ${title}\n\n${d[k].trim()}`).join('\n\n');
  const talk = comments ? talkOf(book, record.id) : [];
  const out = [d.title && `# ${d.title}`, about, text.trim(), talk.length && `## ${talk.some(c => dataOf(c).kind === 'reply') ? 'Answers and comments' : 'Comments'}`,
    ...talk.flatMap(c => [`**${name(c.created.by) || 'Me'}** · ${date(c.created.at)}`, cleanReply(dataOf(c).body, d.code).trim()])].filter(Boolean);
  // Part by part, so that a code block left open in one of them does not swallow the marks of the next.
  return `${(plain ? out.map(s => plainText(s, Infinity, { links: true }).trim()) : out).join('\n\n')}\n`;
}
