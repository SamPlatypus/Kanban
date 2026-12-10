// Guards the offline promise for the whole app, board and network map alike:
// one service worker precaches every file under www/, and nothing reaches for
// the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const WWW = fileURLToPath(new URL('../www/', import.meta.url));
// src=/href= attributes, CSS url(), static and dynamic imports, fetch() — pointing off-origin.
const REMOTE = /(?:\b(?:src|href)\s*=\s*['"]?|url\(\s*['"]?|\bfrom\s*['"]|\bimport\(\s*['"]|\bfetch\(\s*['"])(?:https?:)?\/\//g;

// Generated code that names a remote URL it never loads in a browser.
const NEVER_LOADED = {
  // Kotlin/Wasm's loader: Deno's path module, imported only when the page runs under Deno.
  'schedule/schedule.js': ['import("https://deno.land/std/path/mod.ts")'],
};

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}
const rel = (f) => relative(WWW, f).split('\\').join('/');

test('service worker precaches every shipped file', async () => {
  const sw = await readFile(join(WWW, 'sw.js'), 'utf8');
  const start = sw.indexOf('const SHELL');
  const shell = sw.slice(start, sw.indexOf('];', start));
  const listed = new Set([...shell.matchAll(/'([^']*)'/g)].map((m) => m[1].replace(/^\.\//, '')));
  const shipped = (await walk(WWW)).map(rel).filter((f) => f !== 'sw.js');
  for (const f of shipped) assert.ok(listed.has(f), `sw.js SHELL is missing ${f}`);
  for (const f of listed) if (f) assert.ok(shipped.includes(f), `sw.js lists ${f}, which does not exist`);
});

test('no external URLs are loaded by either app', async () => {
  const files = (await walk(WWW)).filter((f) => /\.(html|css|js)$/.test(f));
  for (const f of files) {
    const text = await readFile(f, 'utf8');
    const allowed = NEVER_LOADED[rel(f)] || [];
    const hits = [...text.matchAll(REMOTE)].filter((m) => !allowed.some((a) => text.startsWith(a, m.index)));
    assert.equal(hits.length, 0, `${rel(f)} references a remote resource: ${hits.map((m) => text.slice(m.index, m.index + 60)).join(' | ')}`);
  }
});

test('the remote-URL check itself catches remote loads', () => {
  for (const bad of ['<script src="https://cdn.x/a.js">', "@import url('//fonts.x/a.css')", "import x from 'https://esm.sh/x'", "fetch('https://api.x')", '<link href=https://x/y.css>']) {
    assert.ok([...bad.matchAll(REMOTE)].length > 0, bad);
  }
  assert.equal([...'createElementNS("http://www.w3.org/2000/svg")'.matchAll(REMOTE)].length, 0);
});

test('both manifests are installable', async () => {
  for (const path of ['manifest.webmanifest', 'network/manifest.webmanifest']) {
    const m = JSON.parse(await readFile(join(WWW, path), 'utf8'));
    assert.ok(m.name && m.short_name && m.start_url && m.display === 'standalone', path);
    const sizes = m.icons.map((i) => i.sizes);
    assert.ok(sizes.includes('192x192') && sizes.includes('512x512'), path);
    assert.ok(m.icons.some((i) => i.purpose === 'maskable'), path);
  }
});
