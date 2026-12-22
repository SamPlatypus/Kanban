// Draws the tree core/markdown.js makes of a text. Every node is built here
// from known types and plain strings, so nothing in a text can become markup.
import { h } from '../../js/ui.js';
import { parse } from '../core/markdown.js';

function inline(kids) {
  return kids.map((k) => {
    switch (k.t) {
      case 'text': return k.s;
      case 'code': return h('code', null, k.s);
      case 'br': return h('br');
      // An image is a link: loading it would use the network and tell its host that the note was opened.
      case 'link': return h('a', { href: k.href, target: '_blank', rel: 'noopener noreferrer', title: k.href }, k.image ? 'Image: ' : null, inline(k.kids));
      default: return h({ strong: 'strong', em: 'em', del: 'del' }[k.t], null, inline(k.kids));
    }
  });
}

function item(it, onTick) {
  const [first, ...rest] = it.blocks;
  const line = first?.t === 'para' ? [h('div', null, inline(first.kids)), blocks(rest, onTick)] : blocks(it.blocks, onTick);
  if (it.task === null) return h('li', null, line);
  const label = first?.t === 'para' ? say(first.kids).slice(0, 120) : 'Item';
  return h('li', { class: 'task' + (it.task ? ' done' : '') },
    h('label', { class: 'tick' }, h('input', { type: 'checkbox', checked: it.task, disabled: !onTick, 'aria-label': label, dataset: { line: it.line }, onchange: (e) => onTick(it.line, e.target.checked) })),
    h('div', { class: 'what' }, line));
}
const say = (kids) => kids.map(k => k.s ?? (k.t === 'br' ? ' ' : say(k.kids))).join('');

function blocks(list, onTick) {
  return list.map((b) => {
    switch (b.t) {
      // The note's own title is the h1 of its page.
      case 'heading': return h(`h${Math.min(b.level + 1, 6)}`, { class: `h${b.level}` }, inline(b.kids));
      case 'para': return h('p', null, inline(b.kids));
      case 'rule': return h('hr');
      case 'code': return h('pre', { tabIndex: 0 }, h('code', null, b.text));
      case 'quote': return h('blockquote', null, blocks(b.blocks, onTick));
      case 'list': return h(b.ordered ? 'ol' : 'ul', b.ordered && b.start !== 1 ? { start: b.start } : null, b.items.map(it => item(it, onTick)));
      case 'details': return h('details', { open: b.open }, h('summary', null, inline(b.summary)), blocks(b.blocks, onTick));
      case 'table': {
        const cell = (tag, kids, i) => h(tag, b.align[i] ? { style: { 'text-align': b.align[i] } } : null, inline(kids));
        return h('div', { class: 'table', tabIndex: 0 }, h('table', null,
          h('thead', null, h('tr', null, b.head.map((c, i) => cell('th', c, i)))),
          h('tbody', null, b.rows.map(r => h('tr', null, r.map((c, i) => cell('td', c, i)))))));
      }
      default: return null;
    }
  });
}

/**
 * Put a text into `el`. Drawn again, it keeps the sections that were opened or
 * closed, and the focus on a box that was ticked.
 * @param {(line: number, done: boolean) => void} [onTick] without it the boxes cannot be ticked
 */
export function showMarkdown(el, source, onTick) {
  const folds = [...el.querySelectorAll('details')].map(d => d.open);
  const focus = el.contains(document.activeElement) ? document.activeElement.dataset.line : undefined;
  el.classList.add('md');
  el.replaceChildren(...blocks(parse(source), onTick));
  const now = el.querySelectorAll('details');
  if (now.length === folds.length) now.forEach((d, i) => { d.open = folds[i]; });
  if (focus !== undefined) el.querySelector(`input[data-line="${focus}"]`)?.focus({ preventScroll: true });
  return el;
}
