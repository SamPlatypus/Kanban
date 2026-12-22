// Shared by Relay's browser checks: phones (a browser profile each), Relay's
// inside from the page, backup and restore through Settings, and the runner.
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../network/serve.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const server = await serve(0);
export const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
export const tmp = await mkdtemp(join(tmpdir(), 'slipway-relay-'));

let passed = 0, failed = 0;
export const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
export const same = (a, b, msg) => assert(JSON.stringify(a) === JSON.stringify(b), `${msg || 'not the same'}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);

/** A phone of its own: a separate browser profile. `init` runs in the page before Slipway does. */
export async function phone({ init, sample = true, before, route, size } = {}) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], ...(size ? { viewport: size } : {}), acceptDownloads: true, ...(route ? { serviceWorkers: 'block' } : {}) });
  if (route) await ctx.route(...route);
  if (before) { const p = await ctx.newPage(); await p.goto(base + 'manifest.webmanifest'); await p.evaluate(before); await p.close(); }
  if (init) await ctx.addInitScript(init);
  const errors = [];
  const open = async (path = '') => {
    const page = await ctx.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(base + path);
    await page.waitForSelector('body[data-ready]');
    return page;
  };
  const page = await open();
  if (sample && await page.locator('text=Explore a sample studio').count()) { await page.click('text=Explore a sample studio'); await page.waitForSelector('.card'); }
  return { ctx, page, open, errors };
}
/** Run fn(kit, arg) in the page, with Relay and its core at hand. */
export const inRelay = (page, fn, arg) => page.evaluate(async ([src, arg]) => {
  const host = await import('/js/relay.js');
  await host.relayReady();
  const core = Object.assign({}, ...await Promise.all(['records', 'merge', 'people', 'handoff', 'memory', 'notes', 'backup', 'packet'].map(f => import(`/relay/core/${f}.js`))));
  const { relay } = host;
  const kit = {
    ...core, host, relay, me: relay.book && { by: relay.book.me },
    /** Every live note and memory entry, by its text. */
    texts: () => relay.book.live('note', 'handoff', 'memory').map(r => { const d = core.dataOf(r); return d.body ?? d.text ?? d.title; }).sort(),
    /** Every version of everything, to compare. The database keeps records in the order of their ids. */
    everything: () => JSON.stringify([...relay.book.records.values()].sort((a, b) => (a.id < b.id ? -1 : 1))),
    byTitle: (t) => relay.book.live('note').find(r => core.dataOf(r).title === t),
    /** What is really in the database, past everything Relay has in memory. */
    disk: () => new Promise((ok, no) => {
      const req = indexedDB.open('slipway-relay');
      req.onerror = () => no(req.error);
      req.onsuccess = () => {
        const db = req.result, t = db.transaction(['records', 'drafts', 'snapshots']), out = {};
        for (const s of ['records', 'drafts', 'snapshots']) t.objectStore(s).getAll().onsuccess = (e) => { out[s] = e.target.result; };
        t.oncomplete = () => { db.close(); ok(out); };
      };
    }),
  };
  return (0, eval)(`(${src})`)(kit, arg);
}, [fn.toString(), arg]);
/** Wait until fn(kit) is true. (Playwright's waitForFunction does not wait for an async function's answer.) */
export async function until(page, fn) {
  for (const end = Date.now() + 10000; !(await inRelay(page, fn));) { if (Date.now() > end) throw new Error(`never happened: ${fn}`); await page.waitForTimeout(30); }
}
export const addNotes = (page, notes) => inRelay(page, ({ relay, create, me }, notes) => relay.save({ records: notes.map(([title, body]) => create('note', { title, body }, me)) }), notes);
export const texts = (page) => inRelay(page, ({ texts }) => texts());
export const board = (page) => page.evaluate(() => window.slipway.getState());
export const settings = async (page) => { await page.click('.nav-item[data-view="settings"]'); await page.waitForSelector('text=Back up now'); };
export const toasts = (page) => page.locator('#toasts').innerText();
export const waitToast = (page, text) => page.waitForFunction((t) => document.getElementById('toasts').innerText.includes(t), text, { timeout: 12000 });
export async function backUp(page, name) {
  await settings(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Back up now')]);
  const file = join(tmp, name);
  await dl.saveAs(file);
  return { file, data: JSON.parse(await readFile(file, 'utf8')) };
}
/** Restore a file through Settings, or on a new phone from the welcome screen; returns what the dialog said. */
export async function restore(page, file, button, welcome = false) {
  if (!welcome) await settings(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(welcome ? 'text=Restore a backup' : 'text=Restore from backup')]);
  await chooser.setFiles(file);
  await page.waitForSelector('.sheet.in .msg');
  const said = await page.locator('.sheet.in .msg').innerText();
  await page.click(`.sheet.in .btn:text-is("${button}")`);
  await waitToast(page, button === 'Merge' ? 'Merged' : 'Restored');
  return said;
}
export async function eraseAll(page) {
  await settings(page);
  await page.click('text=Erase all data');
  await page.waitForSelector('.sheet.in .btn.danger');
  const said = await page.locator('.sheet.in .msg').innerText();
  await page.click('.sheet.in .btn.danger');
  return said;
}
/** Android's bridge. What leaves by it is remembered in `shared`, `mailed` and `saved`. */
export const native = () => {
  Object.assign(window, { shared: [], mailed: [], saved: [] });
  window.SlipwayNative = {
    share: (title, text) => { window.shared.push({ title, text }); }, email: (to, subject, body) => { window.mailed.push({ to, subject, body }); },
    saveFile: (name, type, text) => { window.saved.push({ name, type, text }); }, vibrate() {}, setTheme() {}, version: () => '1.3.0',
  };
};
export const top = (page) => page.locator('.page.in').last();
export const sheet = (page) => page.locator('.sheet.in').last();
export const press = (page, name) => sheet(page).locator(`.btn:text-is("${name}"), .menu button:has-text("${name}"), .chip:text-is("${name}")`).first().click();
export const settled = (page) => page.waitForTimeout(330); // a page or a sheet has slid in or out
export const back = async (page) => { await page.goBack(); await settled(page); };
export const openRelay = async (page) => { await page.click('#viewToggle [data-view="relay"]'); await page.waitForSelector('.rl-quick'); };
/** Open a note or a handoff from Relay's list. */
export const show = async (page, id) => { await page.click(`.rl-row[data-id="${id}"]`); await page.waitForSelector('.page.in .rl-by'); await settled(page); };
export const noErrors = (p) => same(p.errors, [], 'console errors');

/** Run the tests, or those whose name contains the command line's argument. */
export async function run(title, tests) {
  const only = process.argv[2];
  const list = Object.entries(tests).filter(([name]) => !only || name.includes(only));
  console.log(`${title} @ ${base}`);
  // Each test has phones of its own, so a few can run side by side.
  const next = async () => {
    for (let t = list.shift(); t; t = list.shift()) {
      const [name, fn] = t, from = Date.now();
      try { await fn(); passed++; console.log(`  ✓ ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)`); }
      catch (e) { failed++; console.log(`  ✗ ${name}\n      ${String(e.stack || e).split('\n').slice(0, 6).join('\n      ')}`); }
    }
  };
  await Promise.all([next(), next(), next()]);
  await browser.close();
  server.close();
  await rm(tmp, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}
