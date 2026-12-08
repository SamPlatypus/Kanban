// Guards the offline promise: every file the app loads is precached by the
// service worker, and nothing reaches for the network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
// src=/href= attributes, CSS url(), static and dynamic imports, fetch() — pointing off-origin.
const REMOTE = /(?:\b(?:src|href)\s*=\s*['"]?|url\(\s*['"]?|\bfrom\s*['"]|\bimport\(\s*['"]|\bfetch\(\s*['"])(?:https?:)?\/\//g;

async function walk(dir) {
  const out = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

test('service worker precaches every shipped file', async () => {
  const sw = await readFile(join(ROOT, 'sw.js'), 'utf8');
  const listed = new Set([...sw.matchAll(/'\.\/([^']*)'/g)].map((m) => m[1]));
  const shipped = [];
  for (const dir of ['src', 'styles', 'icons']) {
    for (const f of await walk(join(ROOT, dir))) shipped.push(relative(ROOT, f).split('\\').join('/'));
  }
  shipped.push('index.html', 'manifest.webmanifest');
  for (const f of shipped) assert.ok(listed.has(f), `sw.js ASSETS is missing ./${f}`);
  for (const f of listed) if (f) assert.ok(shipped.includes(f), `sw.js lists ./${f}, which does not exist`);
});

test('no external URLs are loaded by the app', async () => {
  const files = [join(ROOT, 'index.html'), join(ROOT, 'styles/app.css'), ...(await walk(join(ROOT, 'src')))];
  for (const f of files) {
    const text = await readFile(f, 'utf8');
    const hits = [...text.matchAll(REMOTE)];
    assert.equal(hits.length, 0, `${relative(ROOT, f)} references a remote resource`);
  }
});

test('the remote-URL check itself catches remote loads', () => {
  for (const bad of ['<script src="https://cdn.x/a.js">', "@import url('//fonts.x/a.css')", "import x from 'https://esm.sh/x'", "fetch('https://api.x')", '<link href=https://x/y.css>']) {
    assert.ok([...bad.matchAll(REMOTE)].length > 0, bad);
  }
  assert.equal([...'createElementNS("http://www.w3.org/2000/svg")'.matchAll(REMOTE)].length, 0);
});

test('manifest is installable', async () => {
  const m = JSON.parse(await readFile(join(ROOT, 'manifest.webmanifest'), 'utf8'));
  assert.ok(m.name && m.short_name && m.start_url && m.display === 'standalone');
  const sizes = m.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192') && sizes.includes('512x512'));
  assert.ok(m.icons.some((i) => i.purpose === 'maskable'));
});
