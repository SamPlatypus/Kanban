// Markdown to a tree: what notes and AI answers use, and text that means harm.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parse, plainText, safeHref, setTask } from '../../www/relay/core/markdown.js';

/** The tree in a short form that is easy to compare. */
const inl = (kids) => kids.map(k => ({
  text: () => k.s, code: () => `\`${k.s}\``, br: () => '⏎', strong: () => `<b>${inl(k.kids)}</b>`, em: () => `<i>${inl(k.kids)}</i>`,
  del: () => `<s>${inl(k.kids)}</s>`, link: () => `<${k.image ? 'img' : 'a'} ${k.href}>${inl(k.kids)}</a>`,
}[k.t]())).join('');
const one = (src) => { const b = parse(src); assert.equal(b.length, 1, JSON.stringify(b)); return b[0]; };
const line = (src) => { const b = one(src); assert.equal(b.t, 'para'); return inl(b.kids); };

test('headings, paragraphs, rules and code', () => {
  const b = parse('# Title #\n\nFirst line\nsecond line\n***\n```js title\nif (a < b) **x**\n\n  y\n```\n### Third\n####### seven');
  assert.deepEqual(b.map(x => x.t), ['heading', 'para', 'rule', 'code', 'heading', 'para']);
  assert.equal(b[0].level, 1); assert.equal(inl(b[0].kids), 'Title');
  assert.equal(inl(b[1].kids), 'First line⏎second line');
  assert.deepEqual([b[3].lang, b[3].text], ['js', 'if (a < b) **x**\n\n  y']);
  assert.equal(parse('```\nnever closed\n# x').length, 1);
  assert.equal(one('~~~~\n```\n~~~\n~~~~').text, '```\n~~~');
  assert.deepEqual(parse(''), []); assert.deepEqual(parse(null), []);
});

test('emphasis, code and line breaks inside a line', () => {
  for (const [src, want] of [
    ['**bold** and *it* and _it_ and __bold__', '<b>bold</b> and <i>it</i> and <i>it</i> and <b>bold</b>'],
    ['***both***', '<i><b>both</b></i>'],
    ['**bold with *it* inside**', '<b>bold with <i>it</i> inside</b>'],
    ['~~gone~~ ~kept~', '<s>gone</s> ~kept~'],
    ['snake_case_name and 2 * 3 * 4', 'snake_case_name and 2 * 3 * 4'],
    ['a * b*', 'a * b*'], ['**not closed', '**not closed'], ['**a* b', '*<i>a</i> b'],
    ['`**raw**` ``a`b`` `open', '`**raw**` `a`b` `open'],
    ['\\*no\\* \\q C:\\dir', '*no* \\q C:\\dir'],
    ['one  \ntwo<br>three', 'one⏎two⏎three'],
    ['**„Zitat“** und **日本語**', '<b>„Zitat“</b> und <b>日本語</b>'],
    ['🌱*x*🌱', '🌱<i>x</i>🌱'],
  ]) assert.equal(line(src), want, src);
});

test('lists: nested, numbered, with checkboxes, loose and lazy', () => {
  const l = one('- a\n  - a1\n    - a2\n- [ ] b\n- [x] c\n  more of c\n\n  second paragraph\n- d');
  assert.equal(l.items.length, 4);
  assert.deepEqual(l.items.map(i => i.task), [null, false, true, null]);
  assert.deepEqual(l.items.map(i => i.line), [0, 3, 4, 8]);
  assert.equal(inl(l.items[0].blocks[1].items[0].blocks[1].items[0].blocks[0].kids), 'a2');
  assert.deepEqual(l.items[2].blocks.map(b => inl(b.kids)), ['c⏎more of c', 'second paragraph']);

  const n = one('3. three\n  - under\n    - deeper\n4. four\n   ```\n   code\n     kept\n   ```\n5) five');
  assert.deepEqual([n.ordered, n.start, n.items.length], [true, 3, 3]);
  assert.equal(n.items[0].blocks[1].items[0].blocks[1].items.length, 1, 'two spaces are enough under a number, as AI apps write it');
  assert.equal(n.items[1].blocks[1].text, 'code\n  kept');

  assert.deepEqual(parse('Shopping:\n- milk\n- eggs').map(b => b.t), ['para', 'list']);
  assert.deepEqual(parse('It was in\n2023. A good year.').map(b => b.t), ['para'], 'a number at the start of a line is not a list');
  assert.deepEqual(parse('- a\n- b\n\n1. x\n2. y').map(b => b.items.length), [2, 2]);
  assert.deepEqual(parse('- a\n\nafter').map(b => b.t), ['list', 'para']);
});

test('tables', () => {
  const t = one('| Item | Cost |\n|:---|---:|\n| **A** | 3 \\| 4 |\n| B |');
  assert.deepEqual(t.align, ['left', 'right']);
  assert.deepEqual(t.head.map(inl), ['Item', 'Cost']);
  assert.deepEqual(t.rows.map(r => r.map(inl)), [['<b>A</b>', '3 | 4'], ['B', '']]);
  assert.deepEqual(parse('Text\na | b\n--|--\n1 | 2\n\nend').map(b => b.t), ['para', 'table', 'para']);
  assert.equal(parse('a | b\n\nc').length, 2);
  assert.equal(one('a | b\nc | d').t, 'para');
});

test('collapsible sections and quotes', () => {
  const [d, after] = parse('<details open>\n<summary>More <b>here</b> **now**</summary>\n\n- [ ] inside\n\n<details><summary>Deep</summary>x</details>\n</details>\nafter');
  assert.equal(d.open, true);
  assert.equal(inl(d.summary), 'More here <b>now</b>');
  assert.deepEqual(d.blocks.map(b => b.t), ['list', 'details']);
  assert.equal(inl(d.blocks[1].blocks[0].kids), 'x');
  assert.equal(inl(after.kids), 'after');
  assert.equal(inl(one('<details>\nno title').summary), 'Details', 'not closed, no title: still shown');
  assert.equal(one('<details>\n```\n</details>\n```\n</details>').blocks[0].text, '</details>');
  assert.equal(inl(one('> a\n> > b').blocks[1].blocks[0].kids), 'b');
});

test('links: web and mail addresses only', () => {
  for (const [src, want] of [
    ['[site](https://a.example/x_y_z "title")', '<a https://a.example/x_y_z>site</a>'],
    ['[wiki](https://en.wikipedia.org/wiki/A_(b))', '<a https://en.wikipedia.org/wiki/A_(b)>wiki</a>'],
    ['see https://a.example/x?b=1&c=2, or (https://b.example/).', 'see <a https://a.example/x?b=1&c=2>https://a.example/x?b=1&c=2</a>, or (<a https://b.example/>https://b.example/</a>).'],
    ['**https://a.example/**', '<b><a https://a.example/>https://a.example/</a></b>'],
    ['<https://a.example/> <me@a.example>', '<a https://a.example/>https://a.example/</a> <a mailto:me@a.example>me@a.example</a>'],
    ['[**bold** link](mailto:me@a.example)', '<a mailto:me@a.example><b>bold</b> link</a>'],
    ['[https://a.example](https://b.example/)', '<a https://b.example/>https://a.example</a>'],
    ['![A cat](https://a.example/cat.png)', '<img https://a.example/cat.png>A cat</a>'],
    ['[![alt](https://a.example/i.png)](https://b.example/)', '<a https://b.example/>alt</a>'],
    ['[a](docs/x.md) and [b](#part) and [c]', '[a](docs/x.md) and [b](#part) and [c]'],
  ]) assert.equal(line(src), want, src);
  assert.equal(inl(parse('As said [here][1], [too][], and [1].\n\n[1]: https://a.example/one "Title"\n[too]: <https://a.example/two>')[0].kids),
    'As said <a https://a.example/one>here</a>, <a https://a.example/two>too</a>, and <a https://a.example/one>1</a>.');
});

/** Everything in a tree, for checking that there is nothing else. */
const INLINE = { text: ['s'], code: ['s'], br: [], strong: ['kids'], em: ['kids'], del: ['kids'], link: ['href', 'kids', 'image'] };
const BLOCK = { heading: ['level', 'kids'], para: ['kids'], rule: [], code: ['lang', 'text'], quote: ['blocks'], list: ['ordered', 'start', 'items'], table: ['align', 'head', 'rows'], details: ['open', 'summary', 'blocks'] };
function check(blocks, depth = 0) {
  assert.ok(depth < 14, 'nesting is limited');
  const kids = (list, d = 0) => {
    assert.ok(Array.isArray(list) && d < 20);
    for (const k of list) {
      assert.ok(INLINE[k.t], `inline ${k.t}`);
      assert.ok(Object.keys(k).every(x => x === 't' || INLINE[k.t].includes(x)), JSON.stringify(Object.keys(k)));
      if ('s' in k) assert.equal(typeof k.s, 'string');
      if (k.t === 'link') { assert.match(k.href, /^(https?:\/\/|mailto:)/); assert.equal(safeHref(k.href), k.href); }
      if (k.kids) kids(k.kids, d + 1);
    }
  };
  for (const b of blocks) {
    assert.ok(BLOCK[b.t], `block ${b.t}`);
    assert.ok(Object.keys(b).every(x => x === 't' || BLOCK[b.t].includes(x)));
    if (b.kids) kids(b.kids);
    if (b.summary) kids(b.summary);
    if (b.t === 'table') { b.head.forEach(c => kids(c)); b.rows.flat().forEach(c => kids(c)); }
    if (b.blocks) check(b.blocks, depth + 1);
    if (b.items) for (const i of b.items) check(i.blocks, depth + 1);
  }
}
const all = (blocks) => JSON.stringify(blocks);

test('unsafe Markdown: scripts stay text and unsafe addresses are no links', () => {
  for (const src of [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '<a href="javascript:alert(1)">x</a>', '<iframe src="//evil.example"></iframe>',
    '[x](javascript:alert(1))', '[x](JaVaScRiPt:alert(1))', '[x]( javascript:alert(1))', '[x](java\nscript:alert(1))', '[x](java\tscript:alert(1))', '[x](\u0001javascript:alert(1))',
    '[x](javascript&#58;alert(1))', '[x](&#x6A;avascript:alert(1))', '[x](data:text/html;base64,PHNjcmlwdD4=)', '[x](vbscript:msgbox)', '[x](file:///etc/passwd)',
    '[x](intent://scan/#Intent;scheme=zxing;end)', '[x](content://sms)', '[x](blob:null/1)', '[x](//evil.example)', '[x](tel:123)',
    '![x](javascript:alert(1))', '![x](data:image/svg+xml,<svg onload=alert(1)>)', '<javascript:alert(1)>', '[x][1]\n\n[1]: javascript:alert(1)',
    '[x](https://good.example@evil.example/)', '[x](https://a.example\u202e/moc)', '[x](https://)', '[x](mailto:)',
  ]) {
    const tree = parse(src);
    check(tree);
    assert.ok(!all(tree).includes('"link"'), src);
    assert.ok(plainText(src).includes('x') || src.startsWith('<'), 'and the text is still there to read');
  }
  const frame = parse('<iframe src="https://evil.example"></iframe>');
  check(frame);
  assert.equal(inl(frame[0].kids).replace(/<\/?a[^>]*>/g, ''), '<iframe src="https://evil.example"></iframe>', 'shown as text, where at most the address can be tapped');
  const mixed = parse('<details><summary><img src=x onerror=alert(1)></summary><script>alert(1)</script></details>');
  check(mixed);
  assert.equal(mixed[0].t, 'details');
  assert.equal(inl(mixed[0].blocks[0].kids), '<script>alert(1)</script>', 'as text');
});

test('safeHref', () => {
  assert.equal(safeHref(' HTTPS://A.example/x '), 'https://a.example/x');
  assert.equal(safeHref('mailto:me@a.example?subject=Hi%20there'), 'mailto:me@a.example?subject=Hi%20there');
  for (const x of [null, '', 'a.example', 'javascript:alert(1)//https://a.example', 'https://a.example/"onclick="x', 'https://a b.example', 'http:/a.example', {}]) assert.equal(safeHref(x), null, String(x));
});

test('no text can hang the app or break the tree', () => {
  const n = 20000;
  const nasty = {
    stars: '*a '.repeat(n), pairs: '**a'.repeat(n), closing: 'a**'.repeat(n), mixed: '*a_ **b__ '.repeat(n), run: '*'.repeat(n * 3), nested: '**a '.repeat(n) + ' b**'.repeat(n),
    alternating: '*_'.repeat(n), brackets: '['.repeat(n * 3), images: '!['.repeat(n), links: '[a]('.repeat(n), closers: ']('.repeat(n), linkTitles: '[a](x ('.repeat(n), deepLinks: '['.repeat(n) + 'x' + '](https://a.example)'.repeat(n),
    ticks: '`'.repeat(n) + 'a', tickRuns: Array.from({ length: 300 }, (_, i) => '`'.repeat(i + 1)).join(' '), tickPairs: '`a``b```c'.repeat(n / 4),
    quotes: '>'.repeat(n), quoteLines: Array.from({ length: 300 }, (_, i) => '>'.repeat(i) + ' x').join('\n'), bullets: '- '.repeat(n) + 'a', steps: Array.from({ length: 400 }, (_, i) => ' '.repeat(i * 2) + '- x').join('\n'),
    details: '<details>'.repeat(n), detailLines: '<details>\n'.repeat(n), detailsOpen: '<details '.repeat(n), pipes: '|'.repeat(n * 2), table: '|a'.repeat(3000) + '\n' + '|-'.repeat(3000) + '\n' + '|b\n'.repeat(20),
    spaces: ' '.repeat(n * 3) + 'x', ref: '[a]: ' + ' '.repeat(n) + 'x', refs: '[a]: https://a.example\n'.repeat(n), hashes: '# '.repeat(n), hashRun: '#'.repeat(n * 3), urls: 'https://'.repeat(n), parens: 'https://a.example/' + ')'.repeat(n), urlMarks: 'https://a.example/' + '*)'.repeat(n),
    blanks: '- a' + '\n'.repeat(n), rule: '- '.repeat(n), items: '- [ ] a\n'.repeat(n), fences: '```\n'.repeat(n), breaks: 'a\n'.repeat(n), lt: '<'.repeat(n * 2), escapes: '\\'.repeat(n * 2), tildes: '~~a'.repeat(n), emails: '<a@'.repeat(n),
  };
  for (const [name, src] of Object.entries(nasty)) {
    const t = performance.now();
    const tree = parse(src);
    const ms = performance.now() - t;
    check(tree);
    assert.ok(ms < 1500, `${name} took ${ms.toFixed(0)} ms`);
  }
});

test('random text always gives a well-formed tree with nothing lost', () => {
  let seed = 11;
  const rnd = (n) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const bits = ['*', '**', '_', '__', '~~', '`', '```', '[', ']', '(', ')', '![', '](https://a.example/)', '](javascript:x)', '<', '>', '<details>', '</details>', '<summary>', '</summary>', '- ', '1. ', '[ ] ', '[x] ', '# ', '|', '|-|-|', '\n', '\n\n', '  ', '\\', 'a', 'b c', 'é', '🌱', '\t', 'https://b.example', '---', '\u0000', '[a]: https://a.example'];
  for (let i = 0; i < 6000; i++) {
    let src = '';
    for (let k = rnd(24); k >= 0; k--) src += bits[rnd(bits.length)];
    let tree;
    try { tree = parse(src); check(tree); } catch (e) { e.message = `${JSON.stringify(src)}: ${e.message}`; throw e; }
    // Every letter of the source is still somewhere in the tree.
    const count = (s, c) => s.split(c).length - 1;
    const shown = all(tree);
    if (!src.includes('[a]:') && !/<\/?(?:details|summary)/.test(src)) for (const c of ['é', '🌱']) assert.ok(count(shown, c) >= count(src, c) || src.includes('```'), JSON.stringify(src));
    plainText(src);
  }
});

test('ticking a checklist item changes that one character of the source', () => {
  const src = '# List\r\n- [ ] one\r\n- [x] two [ ] not this\r\n> 1. [ ] quoted\r\n  * - [ ] nested\r\n<details><summary>S</summary>- [ ] in a section</details>';
  const tasks = [];
  const walk = (bs) => bs.forEach(b => { b.items?.forEach(i => { if (i.task !== null) tasks.push(i); walk(i.blocks); }); if (b.blocks) walk(b.blocks); });
  walk(parse(src));
  assert.deepEqual(tasks.map(t => [t.line, t.task]), [[1, false], [2, true], [3, false], [4, false], [5, false]]);
  for (const t of tasks) {
    const next = setTask(src, t.line, !t.task);
    assert.equal(next.length, src.length);
    assert.equal([...next].filter((c, i) => c !== src[i]).length, 1, `line ${t.line}`);
    const again = []; const w = (bs) => bs.forEach(b => { b.items?.forEach(i => { if (i.task !== null) again.push(i); w(i.blocks); }); if (b.blocks) w(b.blocks); });
    w(parse(next));
    assert.deepEqual(again.map(x => x.task), tasks.map(x => (x === t ? !x.task : x.task)));
    assert.equal(setTask(next, t.line, t.task), src);
  }
  assert.equal(setTask(src, 0, true), src, 'a line without a checkbox is left alone');
  assert.equal(setTask(src, 99, true), src);
});

test('plain text for previews', () => {
  assert.equal(plainText('# Hi\n\n**Bold** [link](https://a.example)\n- [x] done\n- [ ] open\n  1. sub\n\n| a | b |\n|---|---|\n| 1 | 2 |'), 'Hi\nBold link\n✓ done\n○ open\n  1. sub\na · b\n1 · 2\n');
  assert.equal(plainText('word '.repeat(1000), 20).length, 20);
});
