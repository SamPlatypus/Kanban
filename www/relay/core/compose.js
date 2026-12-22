// Help with writing Markdown in a plain text field. Each function gets the
// text and the selection, and returns what to put where:
//   { from, to, text, start, end }: replace from..to with text, then select start..end
const lineStart = (src, i) => src.lastIndexOf('\n', i - 1) + 1;
const lineEnd = (src, i) => { const n = src.indexOf('\n', i); return n < 0 ? src.length : n; };
const put = (from, to, text, start = from + text.length, end = start) => ({ from, to, text, start, end });

const ITEM = /^([ \t]*)(?:([-*+])|(\d{1,9})([.)]))([ \t]+)(\[[ xX]\][ \t]+)?/;
/** What Enter does inside a list: start the next item, or end the list on an empty one. Null anywhere else. */
export function nextItem(src, pos) {
  const from = lineStart(src, pos), m = ITEM.exec(src.slice(from, pos));
  if (!m) return null;
  const to = lineEnd(src, pos);
  if (!src.slice(from + m[0].length, to).trim()) return put(from, to, '');
  return put(pos, pos, `\n${m[1]}${m[2] || `${Number(m[3]) + 1}${m[4]}`}${m[5]}${m[6] ? '[ ] ' : ''}`);
}

const MARKS = {
  heading: { is: /^#{1,6}[ \t]+/, strip: /^(?:#{1,6}[ \t]+)?/, add: '## ' },
  list: { is: /^[ \t]*[-*+][ \t]+(?!\[[ xX]\])/, strip: /^([ \t]*)(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/, add: '- ' },
  check: { is: /^[ \t]*[-*+][ \t]+\[[ xX]\][ \t]+/, strip: /^([ \t]*)(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?/, add: '- [ ] ' },
};
/** Make the selected lines headings, list items or things to tick; or plain again if they all are. */
export function markLines(src, start, end, kind) {
  const { is, strip, add } = MARKS[kind];
  const from = lineStart(src, start), to = lineEnd(src, end > start && src[end - 1] === '\n' ? end - 1 : end);
  const lines = src.slice(from, to).split('\n');
  const full = (s) => s.trim() || lines.length === 1; // blank lines between marked ones stay blank
  const off = lines.every(s => !full(s) || is.test(s));
  const text = lines.map(s => (full(s) ? s.replace(strip, (_, pad) => (typeof pad === 'string' ? pad : '') + (off ? '' : add)) : s)).join('\n');
  return lines.length === 1 ? put(from, to, text, Math.max(from, start + text.length - (to - from))) : put(from, to, text, from, from + text.length);
}
/** Put a mark such as ** on both sides of the selection, or take it off. */
export function wrap(src, start, end, mark) {
  const n = mark.length;
  if (src.slice(start - n, start) === mark && src.slice(end, end + n) === mark) return put(start - n, end + n, src.slice(start, end), start - n, end - n);
  return put(start, end, mark + src.slice(start, end) + mark, start + n, end + n);
}

const BLOCKS = {
  table: () => ['| ', 'Column', ' | Column |\n| --- | --- |\n|  |  |'],
  section: (inner) => ['<details>\n<summary>', 'Title', `</summary>\n\n${inner}\n\n</details>`],
};
/** Insert a table or a collapsible section (around the selection) in a paragraph of its own, with the part to type over selected. */
export function insertBlock(src, start, end, kind) {
  const [a, name, b] = BLOCKS[kind](src.slice(start, end).trim());
  const to = kind === 'section' ? end : start;
  const above = src.slice(0, start), below = src.slice(to);
  const pre = !above.trim() ? '' : above.endsWith('\n\n') ? '' : above.endsWith('\n') ? '\n' : '\n\n';
  const post = !below.trim() ? '\n' : below.startsWith('\n\n') ? '' : below.startsWith('\n') ? '\n' : '\n\n';
  const at = start + pre.length + a.length;
  return put(start, to, pre + a + name + b + post, at, at + name.length);
}
