// End-to-end checks of Relay in a real browser (Playwright's Chromium):
//   npm run test:relay
// Its own database next to the board's, saving and drafts, backup, restore and
// erase through Settings, two tabs, and a database that fails to open.
import { createRequire } from 'node:module';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { serve } from '../network/serve.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const server = await serve(0);
const base = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch();
const tmp = await mkdtemp(join(tmpdir(), 'slipway-relay-'));

let passed = 0, failed = 0;
const assert = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
const same = (a, b, msg) => assert(JSON.stringify(a) === JSON.stringify(b), `${msg || 'not the same'}: ${JSON.stringify(a)} instead of ${JSON.stringify(b)}`);

/** A phone of its own: a separate browser profile. `init` runs in the page before Slipway does. */
async function phone({ init, sample = true, before, route } = {}) {
  const ctx = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true, ...(route ? { serviceWorkers: 'block' } : {}) });
  if (route) await ctx.route(...route);
  if (before) { const p = await ctx.newPage(); await p.goto(base + 'manifest.webmanifest'); await p.evaluate(before); await p.close(); }
  if (init) await ctx.addInitScript(init);
  const errors = [];
  const open = async (path = '') => {
    const page = await ctx.newPage();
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
const inRelay = (page, fn, arg) => page.evaluate(async ([src, arg]) => {
  const host = await import('/js/relay.js');
  await host.relayReady();
  const core = Object.assign({}, ...await Promise.all(['records', 'merge', 'people', 'handoff', 'memory', 'backup'].map(f => import(`/relay/core/${f}.js`))));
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
async function until(page, fn) {
  for (const end = Date.now() + 10000; !(await inRelay(page, fn));) { if (Date.now() > end) throw new Error(`never happened: ${fn}`); await page.waitForTimeout(30); }
}
const addNotes = (page, notes) => inRelay(page, ({ relay, create, me }, notes) => relay.save({ records: notes.map(([title, body]) => create('note', { title, body }, me)) }), notes);
const texts = (page) => inRelay(page, ({ texts }) => texts());
const board = (page) => page.evaluate(() => window.slipway.getState());
const settings = async (page) => { await page.click('.nav-item[data-view="settings"]'); await page.waitForSelector('text=Back up now'); };
const toasts = (page) => page.locator('#toasts').innerText();
const waitToast = (page, text) => page.waitForFunction((t) => document.getElementById('toasts').innerText.includes(t), text, { timeout: 12000 });
async function backUp(page, name) {
  await settings(page);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Back up now')]);
  const file = join(tmp, name);
  await dl.saveAs(file);
  return { file, data: JSON.parse(await readFile(file, 'utf8')) };
}
/** Restore a file through Settings, or on a new phone from the welcome screen; returns what the dialog said. */
async function restore(page, file, button, welcome = false) {
  if (!welcome) await settings(page);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click(welcome ? 'text=Restore a backup' : 'text=Restore from backup')]);
  await chooser.setFiles(file);
  await page.waitForSelector('.sheet.in .msg');
  const said = await page.locator('.sheet.in .msg').innerText();
  await page.click(`.sheet.in .btn:text-is("${button}")`);
  await waitToast(page, button === 'Merge' ? 'Merged' : 'Restored');
  return said;
}
async function eraseAll(page) {
  await settings(page);
  await page.click('text=Erase all data');
  await page.waitForSelector('.sheet.in .btn.danger');
  const said = await page.locator('.sheet.in .msg').innerText();
  await page.click('.sheet.in .btn.danger');
  return said;
}
const noErrors = (p) => same(p.errors, [], 'console errors');

const tests = {
  'a note, its draft and its read mark survive a reload, in a database of their own': async () => {
    const p = await phone();
    const before = await board(p.page);
    await inRelay(p.page, async ({ relay, create, me }) => {
      const n = create('note', { title: 'Plan', body: 'Ship it' }, me);
      if (!(await relay.save({ records: [n], unread: [n.id] }))) throw new Error('not saved');
      relay.setDraft(`note:${n.id}`, { body: 'typing…' });
      await window.slipwayFlush(); // what the APK calls when it goes to the background
    });
    await p.page.reload();
    await p.page.waitForSelector('body[data-ready]');
    const got = await inRelay(p.page, ({ relay, dataOf, byTitle }) => { const n = byTitle('Plan'); return [dataOf(n).body, relay.unread.has(n.id), relay.drafts.get(`note:${n.id}`), relay.book.isMe(n.created.by)]; });
    same(got, ['Ship it', true, { body: 'typing…' }, true]);
    const dbs = await p.page.evaluate(() => indexedDB.databases());
    same(dbs.sort((a, b) => a.name.localeCompare(b.name)), [{ name: 'slipway', version: 1 }, { name: 'slipway-relay', version: 1 }]);
    const after = await board(p.page);
    assert(!('relay' in after) && !JSON.stringify(after).includes('Ship it'), "nothing of Relay in the board's state");
    same(after.apps, before.apps);
    noErrors(p);
  },

  "a draft typed just before the app goes to the background is saved without waiting": async () => {
    const p = await phone();
    await inRelay(p.page, ({ relay }) => {
      const later = window.setTimeout;
      window.setTimeout = (fn, ms, ...a) => later(fn, ms === 300 ? 60000 : ms, ...a);
      relay.setDraft('new', { body: 'on the train' });
      window.setTimeout = later;
    });
    await p.page.evaluate(() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); });
    same((await inRelay(p.page, ({ disk }) => disk())).drafts, [{ body: 'on the train' }]);
    noErrors(p);
  },

  'undo on the board leaves Relay alone': async () => {
    const p = await phone();
    await p.page.evaluate(async () => { const s = await import('/js/store.js'); s.update(x => { x.apps[0].name = 'Renamed'; }, { undo: 'rename' }); });
    await addNotes(p.page, [['Late', 'came after the move']]);
    await p.page.evaluate(async () => { const s = await import('/js/store.js'); s.undo(); });
    assert((await board(p.page)).apps[0].name !== 'Renamed', 'undone');
    same(await texts(p.page), ['came after the move']);
    noErrors(p);
  },

  'data from 1.3.0 is untouched by the update': async () => {
    const old = JSON.parse(await readFile(new URL('../../docs/combined-sample-data.json', import.meta.url), 'utf8'));
    const p = await phone({ sample: false, before: `new Promise((ok, no) => {
      const req = indexedDB.open('slipway', 1);
      req.onupgradeneeded = () => { req.result.createObjectStore('kv'); req.result.createObjectStore('snapshots'); };
      req.onsuccess = () => { const t = req.result.transaction('kv', 'readwrite'); t.objectStore('kv').put(${JSON.stringify({ ...old, meta: { ...old.meta, onboarded: true } })}, 'state'); t.oncomplete = () => { req.result.close(); ok(); }; };
      req.onerror = () => no(req.error);
    })` });
    const s = await board(p.page);
    same(s.apps.map(a => a.name), old.apps.map(a => a.name));
    same([s.domains.length, s.deps.length, s.settings.team], [old.domains.length, old.deps.length, old.settings.team]);
    assert(await p.page.locator('.card').count() > 10, 'the board shows');
    same(await texts(p.page), []);
    noErrors(p);
  },

  'back up, erase, bring the notes back from the snapshot and from the file': async () => {
    const p = await phone();
    await inRelay(p.page, async ({ relay, create, edit, me, newHandoff, markSent }) => {
      const s = create('space', { name: 'Mine', private: true }, me);
      const n = create('note', { title: 'Secret', body: 'v1', space: s.id }, me);
      await relay.save({ records: [s, n] });
      await relay.save({ records: edit(n, { body: 'v2' }, me) });
      await relay.save({ records: newHandoff(relay.book, { title: 'Text', goal: 'g', recipient: relay.book.people.find(x => x.kind === 'agent').id }, me) });
      await relay.save({ records: markSent(relay.book, relay.book.live('handoff')[0].id, { text: 'THE BRIEF', via: 'share' }, me) });
      await relay.save({ records: create('memory', { kind: 'fact', text: 'A fact', scope: 'studio' }, me) });
      relay.setDraft('new', { body: 'half' });
    });
    const { file, data } = await backUp(p.page, 'full.json');
    const inFile = JSON.stringify(data.relay);
    for (const x of ['Secret', 'v1', 'v2', 'THE BRIEF', 'A fact', 'half']) assert(inFile.includes(x), `${x} is in the backup`);
    assert(data.app === 'slipway' && data.apps.length === 47, 'the board is in the backup as before');
    const everything = await inRelay(p.page, ({ everything }) => everything());

    assert((await eraseAll(p.page)).includes('2 notes and 1 memory entry in Relay'), 'the dialog says what goes');
    await waitToast(p.page, 'All data erased');
    same([(await board(p.page)).apps.length, await texts(p.page)], [0, []]);
    const disk = await inRelay(p.page, ({ disk }) => disk());
    same([disk.records.length, disk.drafts.length, disk.snapshots.length], [0, 0, 1]);

    // From the snapshot: Relay only.
    await p.page.click('text=Automatic snapshots');
    await p.page.click('.sheet.in .item:has-text("Before erase")', { trial: true });
    assert(await p.page.locator('.sheet.in .group-title:text-is("Relay")').count() === 1, 'Relay has its own list');
    await p.page.locator('.sheet.in .item', { hasText: '2 notes and 1 memory entry' }).click();
    await p.page.click('.sheet.in .btn:text-is("Restore")');
    await waitToast(p.page, 'Relay restored');
    assert(await inRelay(p.page, ({ everything }) => everything()) === everything, 'every version is back');
    same(await inRelay(p.page, ({ relay }) => relay.drafts.get('new')), { body: 'half' });
    assert((await board(p.page)).apps.length === 0, 'the board stays as it is');

    // From the file, on a phone that has never seen it.
    const q = await phone({ sample: false });
    const said = await restore(q.page, file, 'Replace all', true);
    assert(said.includes('From Relay it has 2 notes and 1 memory entry. Merge') && !/undefined|NaN/.test(said), said);
    assert((await toasts(q.page)).includes('Restored 47 apps, 2 notes and 1 memory entry'), await toasts(q.page));
    assert(await inRelay(q.page, ({ everything }) => everything()) === everything, 'the same on another phone');
    const s = await board(q.page);
    assert(s.apps.length === 47 && !('relay' in s), "Relay's part stays out of the board");
    await q.page.reload();
    await q.page.waitForSelector('body[data-ready]');
    assert(await inRelay(q.page, ({ everything }) => everything()) === everything, 'and after a reload');
    noErrors(p); noErrors(q);
  },

  'a backup without Relay, a board snapshot and the sample studio leave the notes as they are': async () => {
    const p = await phone();
    const { file, data } = await backUp(p.page, 'old.json');
    delete data.relay;
    await writeFile(file, JSON.stringify(data));
    await p.page.evaluate(async () => { const s = await import('/js/store.js'); await s.snapshot(); });
    await addNotes(p.page, [['Keep', 'me']]);
    const said = await restore(p.page, file, 'Replace all');
    assert(said.includes('It has nothing from Relay, so your notes there stay as they are'), said);
    same(await texts(p.page), ['me']);
    await p.page.evaluate(async () => { const s = await import('/js/store.js'); const m = (await s.listSnapshots()).find(x => x.key.startsWith('manual')); await s.restoreSnapshot(m.key); });
    same(await texts(p.page), ['me']);
    await settings(p.page);
    await p.page.click('text=Load sample studio');
    await p.page.click('.sheet.in .btn.danger');
    await waitToast(p.page, 'Sample studio loaded');
    same(await texts(p.page), ['me']);
    same((await inRelay(p.page, ({ disk }) => disk())).snapshots.length, 0, 'and no copy was needed');
    noErrors(p);
  },

  'replacing with a file from an empty Relay empties it, after keeping a copy': async () => {
    const p = await phone();
    const { file } = await backUp(p.page, 'empty.json');
    await addNotes(p.page, [['N', 'only here']]);
    const said = await restore(p.page, file, 'Replace all');
    assert(said.includes('From Relay it has nothing; you have 1 note.'), said);
    same(await texts(p.page), []);
    same(await inRelay(p.page, async ({ relay }) => (await relay.snapshots()).map(s => [s.why, s.notes])), [['import', 1]]);
    noErrors(p);
  },

  'merge: edits on two phones keep both texts, and merging again changes nothing': async () => {
    const a = await phone();
    await addNotes(a.page, [['Shared', 'start'], ['Other', 'same']]);
    const first = await backUp(a.page, 'a1.json');
    const b = await phone();
    await restore(b.page, first.file, 'Merge');
    same(await texts(b.page), ['same', 'start']);
    for (const [p, body] of [[a, 'from A'], [b, 'from B']]) await inRelay(p.page, ({ relay, edit, byTitle, me }, body) => relay.save({ records: edit(byTitle('Shared'), { body }, me) }), body);
    await addNotes(b.page, [['Extra', 'more']]);
    const second = await backUp(b.page, 'b.json');
    await restore(a.page, second.file, 'Merge');
    assert((await toasts(a.page)).includes('Relay: 1 added, 1 updated (1 with two versions, both kept)'), await toasts(a.page));
    const state = ({ relay, conflict, byTitle }) => [conflict(byTitle('Shared')).map(v => v.data.body), relay.book.records.size, relay.book.people.length];
    const once = await inRelay(a.page, state);
    same(once[0], ['from A', 'from B']);
    await restore(a.page, second.file, 'Merge');
    same(await inRelay(a.page, state), once);
    await a.page.reload();
    await a.page.waitForSelector('body[data-ready]');
    same(await inRelay(a.page, state), once, 'after a reload');
    noErrors(a); noErrors(b);
  },

  "a damaged Relay part: the board is restored, the notes stay, and the dialog says so": async () => {
    const p = await phone();
    const { file, data } = await backUp(p.page, 'bad.json');
    await addNotes(p.page, [['Mine', 'safe']]);
    data.relay.records = [{ id: '<img src=x>', type: 'note', versions: [] }];
    data.apps = data.apps.slice(0, 3);
    await writeFile(file, JSON.stringify(data));
    const said = await restore(p.page, file, 'Replace all');
    assert(said.includes("Relay stays as it is, because its part of this file can't be used: it is damaged"), said);
    same([(await board(p.page)).apps.length, await texts(p.page)], [3, ['safe']]);
    noErrors(p);
  },

  'two tabs: neither overwrites the other, and an erase is not undone by the tab that missed it': async () => {
    const p = await phone({ init: () => {
      const listen = BroadcastChannel.prototype.addEventListener;
      BroadcastChannel.prototype.addEventListener = function (type, fn) { listen.call(this, type, (e) => { if (!window.__asleep) fn(e); }); };
    } });
    await addNotes(p.page, [['Both', 'start']]);
    const q = await p.open();
    const ids = [p.page, q].map(x => inRelay(x, ({ relay }) => [relay.book.me, relay.book.people.map(y => y.id)]));
    same(await ids[0], await ids[1], 'the same people in both');
    await Promise.all([[p.page, 'left'], [q, 'right']].map(([x, body]) => inRelay(x, ({ relay, edit, byTitle, me }, body) => relay.save({ records: edit(byTitle('Both'), { body }, me) }), body)));
    const both = ({ conflict, byTitle }) => (conflict(byTitle('Both')) || []).map(v => v.data.body).sort();
    for (const x of [p.page, q]) await until(x, ({ relay }) => relay.book.live('note')[0].versions.length === 3);
    for (const x of [p.page, q]) same(await inRelay(x, both), ['left', 'right']);
    await inRelay(p.page, ({ relay, create, me }) => relay.save({ records: create('note', { title: 'New', body: 'seen at once' }, me) }));
    await until(q, ({ relay }) => relay.book.live('note').length === 2);

    // The second tab misses the news, as a sleeping one would, and then saves.
    await q.evaluate(() => { window.__asleep = true; });
    await inRelay(p.page, ({ relay }) => relay.erase());
    same((await texts(q)).length, 2, 'it has not heard');
    await inRelay(q, ({ relay, edit, byTitle, me }) => relay.save({ records: edit(byTitle('New'), { body: 'back again' }, me) }));
    same((await inRelay(p.page, ({ disk }) => disk())).records.length, 0, 'still erased');
    same(await texts(q), [], 'and the other tab knows');
    noErrors(p);
  },

  'no room left: the note stays on screen, is saved once there is room, and nothing is erased without a copy': async () => {
    const p = await phone({ init: () => {
      const put = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...a) {
        if (window.__full && this.transaction.db.name === 'slipway-relay') throw new DOMException('full', 'QuotaExceededError');
        return put.apply(this, a);
      };
    } });
    await addNotes(p.page, [['First', 'one']]);
    await p.page.evaluate(() => { window.__full = true; });
    same(await inRelay(p.page, ({ relay, create, me }) => { const n = create('note', { title: 'Second', body: 'two' }, me); return relay.save({ records: n, unread: [n.id] }); }), false);
    same(await texts(p.page), ['one', 'two']);
    await waitToast(p.page, "Couldn't save your notes (QuotaExceededError)");
    await eraseAll(p.page);
    await waitToast(p.page, 'Nothing was erased');
    same([(await board(p.page)).apps.length, await texts(p.page)], [47, ['one', 'two']]);
    const { data } = await backUp(p.page, 'unsaved.json');
    assert(JSON.stringify(data.relay).includes('two'), 'a backup has the unsaved note');
    await p.page.evaluate(() => { window.__full = false; });
    // A merge comes first: it takes the unsaved note along and is not undone by it.
    same(await inRelay(p.page, async ({ relay, create, me, readBackup }) => {
      const n = create('note', { title: 'Third', body: 'three' }, me), b = JSON.parse(JSON.stringify(relay.backup()));
      b.records.push(n); b.unread = [n.id];
      await relay.mergeWith(readBackup(b).backup);
      return [relay.unread.size, await relay.flush()];
    }), [2, true]);
    same([(await inRelay(p.page, ({ disk }) => disk())).records.length, await texts(p.page)], [3, ['one', 'three', 'two']]);
    noErrors(p);
  },

  "the board works when Relay's database is refused": async () => {
    const p = await phone({ init: () => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, ...v) { if (name === 'slipway-relay') throw new DOMException('no', 'SecurityError'); return open.call(this, name, ...v); };
    } });
    assert(await p.page.locator('.card').count() > 10, 'cards show');
    same(await inRelay(p.page, ({ relay }) => [relay.status, relay.book]), ['failed', null]);
    const { data, file } = await backUp(p.page, 'without.json');
    assert(!('relay' in data) && data.apps.length === 47, 'the backup has the board');
    await waitToast(p.page, 'without Relay');
    await p.page.evaluate(() => window.slipwayFlush());
    await eraseAll(p.page);
    await waitToast(p.page, 'its notes are still on this device');
    same((await board(p.page)).apps.length, 0);
    data.relay = { version: 1, at: 0, me: 'm', people: [{ id: 'm', name: 'D' }], records: [], unread: [], drafts: {} };
    await writeFile(file, JSON.stringify(data));
    await restore(p.page, file, 'Merge');
    same((await board(p.page)).apps.length, 47);
    await p.page.click('.nav-item[data-view="settings"]');
    await p.page.click('text=Automatic snapshots');
    await p.page.waitForSelector('.sheet.in .item');
    noErrors(p);
  },

  "the board works when Relay's database is from a newer version": async () => {
    const newer = `new Promise((ok) => { const r = indexedDB.open('slipway-relay', 9); r.onsuccess = () => { r.result.close(); ok(); }; })`;
    const p = await phone({ before: newer });
    assert(await p.page.locator('.card').count() > 10, 'cards show');
    same(await inRelay(p.page, ({ relay }) => [relay.status, relay.error.name]), ['failed', 'VersionError']);
    noErrors(p);
  },

  "the board works when Relay's database never answers, and a backup does not wait forever": async () => {
    const p = await phone({ init: () => {
      const open = IDBFactory.prototype.open;
      IDBFactory.prototype.open = function (name, ...v) { return name === 'slipway-relay' ? {} : open.call(this, name, ...v); };
    } });
    assert(await p.page.locator('.card').count() > 10, 'cards show');
    const { data } = await backUp(p.page, 'hung.json');
    assert(!('relay' in data) && data.apps.length === 47, 'the backup has the board');
    noErrors(p);
  },

  "the board works when Relay's files can't be loaded": async () => {
    const p = await phone({ route: ['**/relay/store.js', r => r.abort()] });
    assert(await p.page.locator('.card').count() > 10, 'cards show');
    const { data, file } = await backUp(p.page, 'nocode.json');
    assert(!('relay' in data) && data.apps.length === 47, 'the backup has the board');
    data.relay = { version: 1 };
    await writeFile(file, JSON.stringify(data));
    assert((await restore(p.page, file, 'Merge')).includes("Relay can't be opened right now"), 'and a restore says so');
    await p.page.evaluate(() => window.slipwayFlush());
  },

  'people follow the board: renames in Settings and in Schedule, and a removal that keeps their notes': async () => {
    const p = await phone();
    const who = (name) => inRelay(p.page, ({ relay }, name) => { const x = relay.book.people.find(y => y.name === name); return x && [x.id, x.kind, !!x.gone]; }, name);
    await until(p.page, ({ relay }) => relay.book.people.length > 1);
    const names = await inRelay(p.page, ({ relay }) => relay.book.people.filter(x => x.kind === 'agent').map(x => x.name));
    same(names.slice().sort(), (await board(p.page)).settings.team.slice().sort());
    const [first, second] = names;
    const id = (await who(first))[0], id2 = (await who(second))[0];
    await inRelay(p.page, ({ relay, create, me }, by) => relay.save({ records: create('note', { title: 'Answer', body: 'x' }, { by, entered: me.by, how: 'pasted' }) }), id);

    await settings(p.page);
    await p.page.click('.item:has-text("AI team")');
    const row = p.page.locator('.list-edit .le-row').nth((await board(p.page)).settings.team.indexOf(first)).locator('input');
    await row.fill('Agent One'); await row.press('Tab');
    await until(p.page, ({ relay }) => relay.book.people.some(x => x.name === 'Agent One'));
    same((await who('Agent One'))[0], id);
    assert(!(await who(first)), 'and nobody has the old name');

    // Schedule saves its board with a member renamed, through the bridge it uses.
    await p.page.evaluate(([from, to]) => { const s = window.slipwaySchedule, b = JSON.parse(s.read()); b.members.find(m => m.name === from).name = to; s.write(JSON.stringify(b)); }, [second, 'Agent Two']);
    await until(p.page, ({ relay }) => relay.book.people.some(x => x.name === 'Agent Two'));
    same((await who('Agent Two'))[0], id2);

    await p.page.evaluate(async () => { const s = await import('/js/store.js'); s.update(x => { x.settings.team = x.settings.team.filter(n => n !== 'Agent One'); for (const a of x.apps) a.assignedTo = ''; if (x.schedule?.board) x.schedule.board.members = x.schedule.board.members.filter(m => m.name !== 'Agent One'); }); });
    await inRelay(p.page, ({ host }) => host.syncPeople());
    same(await who('Agent One'), [id, 'agent', true]);
    same(await inRelay(p.page, ({ relay, authorLine, byTitle }) => authorLine(byTitle('Answer').versions[0], x => relay.book.person(x), relay.book.me)), 'Agent One, pasted by you');
    noErrors(p);
  },

  'offline after a reload the notes are there, and can be changed': async () => {
    const p = await phone();
    await addNotes(p.page, [['Train', 'no signal']]);
    await p.page.evaluate(() => navigator.serviceWorker.ready);
    await p.page.reload();
    await p.page.waitForSelector('body[data-ready]');
    await p.ctx.setOffline(true);
    await p.page.reload();
    await p.page.waitForSelector('body[data-ready]');
    same(await texts(p.page), ['no signal']);
    await addNotes(p.page, [['Tunnel', 'still none']]);
    await p.page.reload();
    await p.page.waitForSelector('body[data-ready]');
    same(await texts(p.page), ['no signal', 'still none']);
    noErrors(p);
  },

  '2,000 notes: the board starts as before, and saving one note writes one note': async () => {
    const p = await phone();
    await inRelay(p.page, ({ relay, create, me }) => {
      const records = [], body = 'Some words about the plan. '.repeat(80);
      for (let i = 0; i < 2000; i++) { const n = create('note', { title: `Note ${i}`, body: body + i }, me); records.push(n, create('comment', { note: n.id, body: `c${i}` }, me)); }
      return relay.save({ records });
    });
    await p.page.reload();
    await p.page.waitForSelector('body[data-ready]');
    const t = await inRelay(p.page, async ({ relay, create, me }) => {
      const load = performance.now();
      relay.status = 'closed'; await relay.open();
      const open = performance.now() - load, start = performance.now();
      await relay.save({ records: create('note', { title: 'One', body: 'more' }, me) });
      return { open: Math.round(open), save: Math.round(performance.now() - start), notes: relay.book.live('note').length };
    });
    console.log(`      opening ${t.open} ms, saving one note ${t.save} ms`);
    same(t.notes, 2001);
    assert(t.open < 1500 && t.save < 250, 'fast enough');
    noErrors(p);
  },
};

const only = process.argv[2];
const list = Object.entries(tests).filter(([name]) => !only || name.includes(only));
console.log(`Relay e2e @ ${base}`);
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
