// Markdown to a plain tree, for notes and for answers from other apps.
//
// The text is not trusted: it may come from anyone's packet. The tree holds
// nothing but known node types, plain strings and checked links, and the
// screens build DOM nodes from it. HTML in the text stays text, except
// <details>/<summary> (a collapsible section) and <br>. An image becomes a
// link, because loading it would use the network and tell its host that the
// note was opened.
//
// Blocks:  { t: 'heading', level, kids } { t: 'para', kids } { t: 'rule' }
//          { t: 'code', lang, text } { t: 'quote', blocks }
//          { t: 'list', ordered, start, items: [{ task: null|false|true, line, blocks }] }
//          { t: 'table', align: [''|'left'|'center'|'right'], head: [kids], rows: [[kids]] }
//          { t: 'details', open, summary: kids, blocks }
// Inline:  { t: 'text', s } { t: 'code', s } { t: 'br' } { t: 'strong'|'em'|'del', kids }
//          { t: 'link', href, kids, image? }
//
// Every step is bounded (nesting, scanning), so no text can hang the app.

const MAX_BLOCKS_DEEP = 10;
const MAX_INLINE_DEEP = 16;

/** @returns {object[]} the blocks of a Markdown text */
export function parse(src) {
  const all = String(src ?? '').replace(/\r\n?/g, '\n').split('\n').map((s, n) => ({ s: s.replace(/^[ \t]+/, w => w.replace(/\t/g, '    ')), n }));
  const refs = new Map();
  const lines = all.length ? takeRefs(all, refs) : all;
  return blocks(lines, 0, refs);
}

/** Only links that open a web page or a mail are links at all. Returns the address, or null. */
export function safeHref(raw) {
  const s = String(raw ?? '').trim();
  if (!/^(?:https?:\/\/|mailto:)/i.test(s) || /[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff"<>\\`]/.test(s)) return null;
  try {
    const u = new URL(s);
    if (u.protocol === 'mailto:') return u.pathname ? u.href : null;
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname && !u.username && !u.password ? u.href : null;
  } catch { return null; }
}

/**
 * Tick or untick the checklist item on a source line (`line` of a list item).
 * Everything else in the text stays as it is.
 */
export function setTask(src, line, done) {
  const lines = String(src ?? '').split('\n');
  if (lines[line] === undefined) return src;
  lines[line] = lines[line].replace(/((?:^|[\s>])(?:[-*+]|\d{1,9}[.)])\s+\[)[ xX](\](?=\s|$))/, (_, a, b) => a + (done ? 'x' : ' ') + b);
  return lines.join('\n');
}

/** The text without its Markdown, for previews and plain-text shares. `links` keeps where a link goes, behind its words. */
export function plainText(src, max = Infinity, { links = false } = {}) {
  let out = '';
  const put = (s) => { if (out.length < max) out += s; };
  const inl = (kids) => { for (const k of kids) { if (k.t === 'text' || k.t === 'code') put(k.s); else if (k.t === 'br') put('\n'); else { const from = out.length; inl(k.kids); if (links && k.t === 'link' && !k.href.includes(out.slice(from).trim() || ' ')) put(` (${k.href})`); } } };
  const blk = (list, pad) => {
    for (const b of list) {
      if (out.length >= max) return;
      if (out && !out.endsWith('\n')) put('\n');
      if (b.t === 'heading' || b.t === 'para') { put(pad); inl(b.kids); } else if (b.t === 'code') put(b.text);
      else if (b.t === 'quote') blk(b.blocks, pad);
      else if (b.t === 'details') { put(pad); inl(b.summary); blk(b.blocks, pad); } else if (b.t === 'table') {
        for (const r of [b.head, ...b.rows]) { r.forEach((c, i) => { if (i) put(' · '); inl(c); }); put('\n'); }
      } else if (b.t === 'list') {
        b.items.forEach((it, i) => {
          if (out && !out.endsWith('\n')) put('\n');
          put(`${pad}${b.ordered ? `${b.start + i}.` : it.task === null ? '-' : it.task ? '✓' : '○'} `);
          const [first, ...rest] = it.blocks;
          if (first?.t === 'para') { inl(first.kids); blk(rest, pad + '  '); } else blk(it.blocks, pad + '  ');
        });
      }
    }
  };
  blk(parse(max === Infinity ? src : String(src ?? '').slice(0, max * 4 + 500)), ''); // a preview needs only the start
  return out.length > max ? out.slice(0, max) : out;
}

// ---------------- blocks ----------------
const blank = (l) => !l.s.trim();
const indentOf = (s) => { let i = 0; while (s[i] === ' ') i++; return i; };
const ITEM = /^( *)([-*+]|\d{1,9}[.)])(?:( +)(.*)|)$/;
const HEADING = /^ {0,3}(#{1,6})(?: +(.*)|)$/;
const DETAILS = /^ *<details( +open(?:="")?)? *>(.*)$/i;
const isRule = (s) => /^(?:-{3,}|\*{3,}|_{3,})$/.test(s.replace(/\s+/g, ''));

/** The start of a fenced code block: { mark, lang, indent }, or null. */
export function fenceStart(s) {
  const m = /^( *)(`{3,}|~{3,})(.*)$/.exec(s);
  if (!m || (m[2][0] === '`' && m[3].includes('`'))) return null;
  return { mark: m[2], lang: m[3].trim().split(/\s/)[0].slice(0, 40), indent: m[1].length };
}
/** Whether a line ends the code block that `fence` started. */
export function fenceEnds(s, fence) {
  const t = s.trim();
  return t.length >= fence.mark.length && t[0] === fence.mark[0] && [...t].every(c => c === t[0]);
}

/** Take out the link definitions ("[1]: https://…") that some apps put at the end. */
function takeRefs(lines, refs) {
  let fence = null;
  return lines.filter(({ s }) => {
    if (fence) { if (fenceEnds(s, fence)) fence = null; return true; }
    fence = fenceStart(s);
    if (fence || s.length > 3000) return true;
    const m = /^ {0,3}\[([^\]^[][^\][]{0,200})\]: *<?([^\s<>]+)>?(?: +(?:"[^"]*"|'[^']*'|\([^)]*\)))? *$/.exec(s);
    const href = m && safeHref(m[2]);
    if (!href) return true;
    const key = refKey(m[1]);
    if (!refs.has(key)) refs.set(key, href);
    return false;
  });
}
const refKey = (s) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** The cells of a table row, or null if the line has no bar in it. */
function cells(s) {
  if (!s.includes('|')) return null;
  const out = [];
  let cell = '';
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cell += '|'; i++; } else if (s[i] === '|') { out.push(cell.trim()); cell = ''; } else cell += s[i];
  }
  out.push(cell.trim());
  if (out[0] === '') out.shift();
  if (out.length && out.at(-1) === '') out.pop();
  return out.length ? out : null;
}
function tableAt(lines, i) {
  const rule = lines[i + 1] && /^[\s|:-]+$/.test(lines[i + 1].s) ? cells(lines[i + 1].s) : null;
  if (!rule || !rule.every(c => /^:?-+:?$/.test(c))) return null;
  const head = cells(lines[i].s);
  return head && head.length === rule.length ? { head, align: rule.map(c => (c.at(-1) === ':' ? (c[0] === ':' ? 'center' : 'right') : c[0] === ':' ? 'left' : '')) } : null;
}

/** Whether a line ends a paragraph above it by starting something else. */
function starts(lines, i) {
  const { s } = lines[i];
  if (HEADING.test(s) || fenceStart(s) || isRule(s) || /^ *>/.test(s) || DETAILS.test(s)) return true;
  const m = ITEM.exec(s);
  return m ? !!m[4]?.trim() && (!/\d/.test(m[2]) || parseInt(m[2], 10) === 1) : !!tableAt(lines, i);
}

function blocks(lines, depth, refs) {
  const out = [];
  const inl = (s) => inline(s, refs);
  if (depth > MAX_BLOCKS_DEEP) {
    const s = lines.map(l => l.s.trim()).join('\n').trim();
    return s ? [{ t: 'para', kids: [{ t: 'text', s }] }] : out;
  }
  let i = 0;
  while (i < lines.length) {
    const { s } = lines[i];
    let m;
    if (blank(lines[i])) { i++; continue; }

    const fence = fenceStart(s);
    if (fence) {
      const code = [];
      for (i++; i < lines.length && !fenceEnds(lines[i].s, fence); i++) code.push(lines[i].s.slice(Math.min(fence.indent, indentOf(lines[i].s))));
      i++;
      out.push({ t: 'code', lang: fence.lang, text: code.join('\n') });
      continue;
    }
    if ((m = HEADING.exec(s))) {
      out.push({ t: 'heading', level: m[1].length, kids: inl((m[2] || '').trimEnd().replace(/(?:^| )#+$/, '').trim()) });
      i++; continue;
    }
    if (isRule(s)) { out.push({ t: 'rule' }); i++; continue; }

    if (/^ *>/.test(s)) {
      const inner = [];
      for (; i < lines.length && /^ *>/.test(lines[i].s); i++) inner.push({ s: lines[i].s.replace(/^ *> ?/, ''), n: lines[i].n });
      out.push({ t: 'quote', blocks: blocks(inner, depth + 1, refs) });
      continue;
    }
    if ((m = DETAILS.exec(s))) {
      const [inner, next] = detailsBody(lines, i, m[2]);
      const summary = takeSummary(inner);
      out.push({ t: 'details', open: !!m[1], summary: inl(summary || 'Details'), blocks: blocks(inner, depth + 1, refs) });
      if (next.rest) { lines = [{ s: next.rest, n: lines[next.i].n }, ...lines.slice(next.i + 1)]; i = 0; } else i = next.i + 1;
      continue;
    }
    if (ITEM.test(s)) {
      const [list, next] = listAt(lines, i, depth, refs);
      out.push(list); i = next; continue;
    }
    const table = tableAt(lines, i);
    if (table) {
      const rows = [];
      for (i += 2; i < lines.length && !blank(lines[i]); i++) {
        const row = cells(lines[i].s);
        if (!row) break;
        rows.push(table.head.map((_, c) => inl(row[c] || '')));
      }
      out.push({ t: 'table', align: table.align, head: table.head.map(inl), rows });
      continue;
    }
    const para = [s.trim()];
    for (i++; i < lines.length && !blank(lines[i]) && !starts(lines, i); i++) para.push(lines[i].s.trim());
    out.push({ t: 'para', kids: inl(para.join('\n')) });
  }
  return out;
}

function listAt(lines, i, depth, refs) {
  const first = ITEM.exec(lines[i].s);
  const ordered = /\d/.test(first[2]), base = first[1].length;
  const list = { t: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items: [] };
  while (i < lines.length) {
    const m = ITEM.exec(lines[i].s);
    if (!m || isRule(lines[i].s) || /\d/.test(m[2]) !== ordered || m[1].length > base + 1) break;
    const offset = m[1].length + m[2].length + (m[3] && m[3].length <= 4 ? m[3].length : 1);
    const task = /^\[([ xX])\](?: +(.*)|)$/.exec(m[4] || '');
    const item = { task: task ? task[1] !== ' ' : null, line: lines[i].n, blocks: null };
    const inner = [{ s: task ? task[2] || '' : m[4] || '', n: lines[i].n }];
    let gap = false, fence = fenceStart(inner[0].s), shift = 0;
    for (i++; i < lines.length; i++) {
      const l = lines[i], ind = indentOf(l.s);
      if (blank(l)) { gap = true; inner.push(l); continue; }
      const own = ind >= m[1].length + 2;
      if (!own && (gap || fence || ITEM.test(l.s) || starts(lines, i))) break;
      shift ||= Math.min(ind, offset); // the first line under the item sets the margin for the rest
      const s = l.s.slice(Math.min(ind, shift));
      fence = fence ? (fenceEnds(s, fence) ? null : fence) : fenceStart(s);
      inner.push({ s, n: l.n });
      gap = false;
    }
    item.blocks = blocks(inner, depth + 1, refs);
    list.items.push(item);
  }
  return [list, i];
}

/** The lines inside a <details>, up to its own </details>, and where to go on. Not closed: up to the end. */
function detailsBody(lines, i, first) {
  const inner = [];
  let level = 1, fence = null;
  for (let j = i, s = first; j < lines.length; j++, s = lines[j]?.s) {
    if (!fence) {
      for (const m of s.matchAll(/<(\/?)details\b[^<>]{0,50}>/gi)) {
        level += m[1] ? -1 : 1;
        if (level) continue;
        if (s.slice(0, m.index).trim()) inner.push({ s: s.slice(0, m.index), n: lines[j].n });
        return [inner, { i: j, rest: s.slice(m.index + m[0].length).trim() }];
      }
    }
    fence = fence ? (fenceEnds(s, fence) ? null : fence) : fenceStart(s);
    inner.push({ s, n: lines[j].n });
  }
  return [inner, { i: lines.length - 1, rest: '' }];
}
/** Take the <summary> off the front of the lines, which may be spread over a few of them. */
function takeSummary(inner) {
  while (inner.length && blank(inner[0])) inner.shift();
  const open = inner.length && /^ *<summary> */i.exec(inner[0].s);
  if (!open) return '';
  let text = inner[0].s.slice(open[0].length);
  for (let k = 0; k < Math.min(inner.length, 10); k++) {
    if (k) text += ' ' + inner[k].s.trim();
    const end = text.search(/<\/summary>/i);
    if (end < 0) continue;
    const rest = text.slice(end + 10);
    inner.splice(0, k + 1, ...(rest.trim() ? [{ s: rest.trimStart(), n: inner[k].n }] : []));
    return text.slice(0, end).replace(/<\/?[a-z][a-z0-9]{0,10}>/gi, '').trim();
  }
  return '';
}

// ---------------- inline ----------------
// CommonMark's method: read the text once into a chain of nodes, remember the
// emphasis marks and brackets, and join them up when their other half comes.
const NEXT = /[\\`*_~[\]!<\n]|https?:\/\//gi;
const DEST = /\( {0,9}<?([^\s<>()]{0,2000}(?:\([^\s<>()]{0,500}\)[^\s<>()]{0,500}){0,9})>?(?:\s{1,9}(?:"[^"]{0,300}"|'[^']{0,300}'|\([^()]{0,300}\)))? {0,9}\)/y;
const LABEL = /\[([^\][]{0,200})\]/y;
const AUTO = /<((?:https?:\/\/|mailto:)[^\s<>]{1,2000}|[\w.+-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63}){1,8})>/iy;
const BREAK = /<br {0,3}\/?>/iy;
const URL_RUN = /https?:\/\/[^\s<>[\]`|]{1,2000}/iy;
const at = (re, s, i) => { re.lastIndex = i; return re.exec(s); };
const isSpace = (c) => c === '' || /\s/.test(c);
const isPunct = (c) => c !== '' && /[\p{P}\p{S}]/u.test(c);

function inline(src, refs) {
  const root = { first: null, last: null };
  const add = (node) => {
    node.prev = root.last; node.next = null;
    if (root.last) root.last.next = node; else root.first = node;
    return (root.last = node);
  };
  const say = (s) => { if (s) add({ t: 'text', s }); };
  const brackets = [];
  const noRun = new Set(); // lengths of backtick runs that have no partner further on
  let marks = null; // the last open emphasis mark, linked backwards
  let i = 0;
  while (i < src.length) {
    const m = at(NEXT, src, i);
    if (!m) { say(src.slice(i)); break; }
    say(src.slice(i, m.index));
    i = m.index;
    const c = src[i];
    if (c === '\\') {
      const n = src[i + 1] ?? '';
      if (n === '\n') { add({ t: 'br' }); i += 2; } else if (/[!-/:-@[-`{-~]/.test(n)) { say(n); i += 2; } else { say(c); i++; }
    } else if (c === '`') {
      let n = 1; while (src[i + n] === '`') n++;
      const end = noRun.has(n) ? -1 : backticks(src, i + n, n);
      if (end < 0) { noRun.add(n); say(src.slice(i, i + n)); i += n; continue; }
      const s = src.slice(i + n, end).replace(/\n/g, ' ');
      add({ t: 'code', s: /^ .*[^ ].* $/.test(s) ? s.slice(1, -1) : s });
      i = end + n;
    } else if (c === '*' || c === '_' || c === '~') {
      let n = 1; while (src[i + n] === c) n++;
      const before = charBefore(src, i), after = charAt(src, i + n);
      const left = !isSpace(after) && (!isPunct(after) || isSpace(before) || isPunct(before));
      const right = !isSpace(before) && (!isPunct(before) || isSpace(after) || isPunct(after));
      const node = add({ t: 'mark', c, n, id: i });
      if (c !== '~' || n === 2) {
        node.opens = c === '_' ? left && (!right || isPunct(before)) : left;
        node.closes = c === '_' ? right && (!left || isPunct(after)) : right;
        if (node.opens || node.closes) { node.below = marks; if (marks) marks.above = node; marks = node; }
      }
      i += n;
    } else if (c === '[' || (c === '!' && src[i + 1] === '[')) {
      const image = c === '!';
      i += image ? 2 : 1;
      brackets.push({ node: add({ t: 'text', s: image ? '![' : '[' }), image, from: i, marks, on: true });
    } else if (c === ']') {
      const open = brackets.pop();
      const link = open?.on ? target(src, open.from, i, refs) : null;
      if (!link) { say(']'); i++; continue; }
      // What is between the brackets moves into the link, with its own emphasis done first.
      marks = emphasis(root, marks, open.marks);
      const node = { t: 'link', href: link.href, first: open.node.next, last: open.node.next && root.last, prev: open.node.prev, next: null };
      if (open.image) node.image = true;
      if (node.first) node.first.prev = null;
      if (node.prev) node.prev.next = node; else root.first = node;
      root.last = node;
      if (!open.image) for (const b of brackets) if (!b.image) b.on = false; // no links inside links
      i = link.end;
    } else if (c === '<') {
      const auto = at(AUTO, src, i), br = !auto && at(BREAK, src, i);
      const href = auto && safeHref(/^(?:https?:|mailto:)/i.test(auto[1]) ? auto[1] : 'mailto:' + auto[1]);
      if (href) { add(textLink(href, auto[1])); i += auto[0].length; } else if (br) { add({ t: 'br' }); i += br[0].length; } else { say(c); i++; }
    } else if (c === '\n') {
      if (root.last?.t === 'text') root.last.s = root.last.s.trimEnd();
      add({ t: 'br' }); i++;
      while (src[i] === ' ') i++;
    } else if (c === '!') { say(c); i++; } else {
      const run = /[\p{L}\p{N}]/u.test(charBefore(src, i)) ? null : at(URL_RUN, src, i);
      const url = run && trimUrl(run[0]);
      const href = url && safeHref(url);
      if (href) { add(textLink(href, url)); i += url.length; } else { say(m[0]); i += m[0].length; }
    }
  }
  emphasis(root, marks, null);
  return toArray(root.first, 0, false);
}
const charBefore = (s, i) => (i <= 0 ? '' : /[\udc00-\udfff]/.test(s[i - 1]) && i > 1 ? s.slice(i - 2, i) : s[i - 1]);
const charAt = (s, i) => (i >= s.length ? '' : String.fromCodePoint(s.codePointAt(i)));
const textLink = (href, s) => { const n = { t: 'text', s, prev: null, next: null }; return { t: 'link', href, first: n, last: n }; };
function backticks(src, i, n) {
  while ((i = src.indexOf('`', i)) >= 0) {
    let k = 1; while (src[i + k] === '`') k++;
    if (k === n) return i;
    i += k;
  }
  return -1;
}
/** An address in running text, without the punctuation that belongs to the sentence. */
function trimUrl(s) {
  let open = 0;
  for (const c of s) open += c === '(' ? 1 : c === ')' ? -1 : 0;
  let end = s.length;
  for (; end > 0; end--) {
    const c = s[end - 1];
    if (c === ')' && open < 0) open++;
    else if (!'.,;:!?\'"*_~'.includes(c)) break;
  }
  return s.slice(0, end);
}
/** Where a "]" leads: (address "title"), [reference] or the label itself as a reference. */
function target(src, from, i, refs) {
  const dest = at(DEST, src, i + 1);
  if (dest) { const href = safeHref(dest[1]); return href && { href, end: i + 1 + dest[0].length }; }
  if (!refs.size) return null;
  const label = at(LABEL, src, i + 1);
  const href = refs.get(refKey(label?.[1] || (i - from <= 200 ? src.slice(from, i) : '')));
  return href ? { href, end: i + 1 + (label ? label[0].length : 0) } : null;
}

/** Whether a mark can be the start of what `closer` ends (CommonMark's rule of three included). */
function fits(x, closer) {
  if (x.c !== closer.c || !x.opens) return false;
  return x.c === '~' || !((closer.opens || x.closes) && (x.n + closer.n) % 3 === 0 && (x.n % 3 || closer.n % 3));
}
/** Join up the emphasis marks above `bottom`. Returns `bottom`: the ones above it are used up. */
function emphasis(root, top, bottom) {
  let closer = null;
  for (let x = top; x && x !== bottom; x = x.below) closer = x;
  const floor = new Map(); // how far down each kind of mark has already been looked for in vain
  const drop = (x) => { if (x.below) x.below.above = x.above; if (x.above) x.above.below = x.below; };
  if (closer) closer.below = null;
  while (closer) {
    const up = closer.above;
    if (!closer.closes) { closer = up; continue; }
    const key = closer.c + (closer.opens ? 'o' : '') + (closer.n % 3);
    let x = closer.below;
    while (x && x.id > (floor.get(key) ?? -1) && !fits(x, closer)) x = x.below;
    if (!x || x.id <= (floor.get(key) ?? -1) || x.next === closer) {
      floor.set(key, closer.below?.id ?? -1);
      if (!closer.opens) drop(closer);
      closer = up; continue;
    }
    const n = x.n >= 2 && closer.n >= 2 ? 2 : 1;
    const wrap = { t: x.c === '~' ? 'del' : n === 2 ? 'strong' : 'em', first: x.next, last: closer.prev, prev: x, next: closer };
    wrap.first.prev = null; wrap.last.next = null;
    x.next = wrap; closer.prev = wrap;
    closer.below = x; x.above = closer; // the marks in between are plain text now
    x.n -= n; closer.n -= n;
    if (!x.n) { drop(x); unlink(root, x); }
    if (!closer.n) { drop(closer); unlink(root, closer); closer = closer.above; }
  }
  if (bottom) bottom.above = undefined;
  return bottom;
}
function unlink(root, x) {
  if (x.prev) x.prev.next = x.next; else root.first = x.next;
  if (x.next) x.next.prev = x.prev; else root.last = x.prev;
}

/** The chain as arrays: neighbouring texts joined, no link inside a link, and very deep nesting flattened to text. */
function toArray(first, depth, inLink) {
  const out = [];
  const say = (s) => { if (!s) return; if (out.at(-1)?.t === 'text') out.at(-1).s += s; else out.push({ t: 'text', s }); };
  for (let x = first; x; x = x.next) {
    if (x.t === 'text') say(x.s);
    else if (x.t === 'mark') say(x.c.repeat(x.n));
    else if (x.t === 'code') out.push({ t: 'code', s: x.s });
    else if (x.t === 'br') out.push({ t: 'br' });
    else if (depth >= MAX_INLINE_DEEP) say(flat(x.first));
    else {
      const kids = toArray(x.first, depth + 1, inLink || x.t === 'link');
      if (x.t === 'link' && inLink) for (const k of kids) { if (k.t === 'text') say(k.s); else out.push(k); }
      else if (x.t === 'link') out.push({ t: 'link', href: x.href, kids: kids.length ? kids : [{ t: 'text', s: x.image ? 'Image' : x.href }], ...(x.image ? { image: true } : {}) });
      else if (kids.length) out.push({ t: x.t, kids });
    }
  }
  return out;
}
function flat(first) {
  let s = '';
  const todo = [first];
  while (todo.length) {
    let x = todo.pop();
    for (; x; x = x.next) {
      if (x.first) { todo.push(x.next, x.first); break; }
      s += x.t === 'mark' ? x.c.repeat(x.n) : x.t === 'br' ? '\n' : x.s ?? '';
    }
  }
  return s;
}
