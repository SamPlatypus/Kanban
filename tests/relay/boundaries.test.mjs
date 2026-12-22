// Relay's parts stay apart, so that it can be lifted out or given another way
// to send later: core knows nothing of the page, storage or the board; the
// screens know only the board's UI kit; one host file joins the two.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const WWW = fileURLToPath(new URL('../../www/', import.meta.url));
const IMPORT = /(?:^|;)\s*(?:import|export)\s*(?:[\w$*{},\s]*?\bfrom\s*)?['"]([^'"\n]+)['"]|\bimport\s*\(\s*([^)]*)\)/gm;
/** The code without comments, so that words in them don't count. */
const code = (s) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`\\])\/\/.*$/gm, '$1');

async function files(dir) {
  const out = [];
  let entries;
  try { entries = await readdir(join(WWW, dir), { withFileTypes: true, recursive: true }); } catch (e) { if (e.code === 'ENOENT') return out; throw e; }
  for (const e of entries) if (e.isFile() && /\.m?js$/.test(e.name)) out.push(relative(WWW, join(e.parentPath, e.name)).split('\\').join('/'));
  return out;
}
/** What a file imports, as paths under www/. */
function imports(file, text) {
  return [...text.matchAll(IMPORT)].map((m) => {
    const spec = m[1] ?? /^['"]([^'"]+)['"]$/.exec(m[2].trim())?.[1];
    assert.ok(spec, `${file} has an import that cannot be checked: ${m[0].trim()}`);
    assert.match(spec, /^\.\.?\//, `${file} imports ${spec}, which is not a file in www/`);
    return relative(WWW, join(WWW, dirname(file), spec)).split('\\').join('/');
  });
}
/** Why a file may not import another, or null. */
function trespass(file, target) {
  const inRelay = file.startsWith('relay/'), toRelay = target.startsWith('relay/');
  if (file.startsWith('relay/core/')) return target.startsWith('relay/core/') ? null : 'core imports only core';
  if (inRelay && !toRelay) return file.startsWith('relay/ui/') && target === 'js/ui.js' ? null : 'from the board, only the screens may import, and only ui.js';
  if (!inRelay && toRelay) return file === 'js/relay.js' ? null : 'only js/relay.js knows both sides';
  return null;
}

test("imports stay inside Relay's boundaries", async () => {
  const relay = await files('relay'), board = [...await files('js'), ...await files('network')];
  assert.ok(relay.some(f => f.startsWith('relay/core/')));
  for (const f of [...relay, ...board]) {
    for (const target of imports(f, code(await readFile(join(WWW, f), 'utf8')))) assert.equal(trespass(f, target), null, `${f} imports ${target}`);
  }
});

test('core uses no page, storage or network', async () => {
  const never = /\b(?:document|window|self|localStorage|sessionStorage|indexedDB|navigator|location|history\.(?:push|replace)State|fetch|XMLHttpRequest|WebSocket|EventSource|BroadcastChannel|innerHTML|outerHTML|insertAdjacentHTML|eval|Function|setTimeout|setInterval)\b(?!['"]?\s*:)/;
  for (const f of await files('relay/core')) {
    const hit = never.exec(code(await readFile(join(WWW, f), 'utf8')));
    assert.equal(hit?.[0], undefined, `${f} uses ${hit?.[0]}`);
  }
});

test('Relay never makes HTML out of text', async () => {
  for (const f of await files('relay')) {
    const text = code(await readFile(join(WWW, f), 'utf8'));
    assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment|\bhtml\s*:/.test(text), f);
  }
});

test('the checks themselves catch what they are for', () => {
  const see = (s) => imports('relay/core/x.js', code(s));
  assert.deepEqual(see("import a from './a.js'; import { b,\n c } from '../../js/ui.js';\nexport * from './c.js';\nimport './d.js';\nawait import('./e.js'); // import './f.js'"),
    ['relay/core/a.js', 'js/ui.js', 'relay/core/c.js', 'relay/core/d.js', 'relay/core/e.js']);
  assert.throws(() => see('import(name)'));
  assert.throws(() => see("import x from 'https://cdn.example/x.js'"));
  for (const [f, t] of [['relay/core/a.js', 'js/ui.js'], ['relay/core/a.js', 'relay/store.js'], ['relay/ui/a.js', 'js/store.js'], ['relay/store.js', 'js/ui.js'], ['js/main.js', 'relay/store.js']]) assert.ok(trespass(f, t), `${f} → ${t}`);
  for (const [f, t] of [['relay/core/a.js', 'relay/core/b.js'], ['relay/ui/a.js', 'js/ui.js'], ['relay/ui/a.js', 'relay/core/b.js'], ['js/relay.js', 'relay/store.js'], ['js/main.js', 'js/relay.js']]) assert.equal(trespass(f, t), null, `${f} → ${t}`);
});
