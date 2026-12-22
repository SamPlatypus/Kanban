// Relay's own database, slipway-relay. It is apart from the board's on purpose:
// the board's undo and snapshots rewrite its whole state, which would take
// notes along with it (see README).
//
//   records    one entry per record, so an edit writes one note and not all
//   kv         gen, me (the owner's person id), people, unread
//   drafts     what was typed and not saved yet, by key (core/backup.js: draftFor)
//   snapshots  copies made before an erase or a restore, the last SNAP_KEEP
//
// Everything is also held in memory (a Book), so reading is instant. A change
// shows at once and is then written; what could not be written stays marked and
// goes with the next write. Other tabs hear of each write. Records are merged
// with the copy on disk inside the writing transaction, so two tabs cannot
// overwrite each other. `gen` changes when everything is replaced: a tab that
// missed an erase must not write its old notes back.
import { Book } from './core/book.js';
import { contents, isEmpty, makeBackup, mergeBackup, readBackup } from './core/backup.js';
import { mergeRecord } from './core/merge.js';
import { person } from './core/people.js';
import { RelayError, uid } from './core/util.js';

const DB_VERSION = 1;
const DATA = ['records', 'kv', 'drafts'];
const SNAP_KEEP = 5;

function connect(name, patience) {
  return new Promise((resolve, reject) => {
    let over = false;
    const fail = (e) => { over = true; clearTimeout(timer); reject(e); };
    // Some WebViews never answer. The board does not wait for Relay, but a backup does.
    const timer = setTimeout(() => fail(new Error('The database did not open in time')), patience);
    const req = globalThis.indexedDB.open(name, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('records', { keyPath: 'id' });
      for (const s of ['kv', 'drafts', 'snapshots']) d.createObjectStore(s);
    };
    req.onsuccess = () => { if (over) req.result.close(); else { clearTimeout(timer); resolve(req.result); } };
    req.onerror = () => fail(req.error);
    req.onblocked = () => fail(new Error('The database is blocked by another tab'));
  });
}

const nothing = () => ({ records: new Set(), drafts: new Set(), people: false, unread: false });
const isClean = (d) => !d.records.size && !d.drafts.size && !d.people && !d.unread;

export function relayStore({ name = 'slipway-relay', patience = 8000 } = {}) {
  let db = null, gen = null, opening = null, timer = null, channel = null;
  let dirty = nothing();
  let queue = Promise.resolve();
  let errorHandler = (e) => console.error('Relay:', e);
  const listeners = new Set();

  const store = {
    /** 'closed' (not asked for yet), 'opening', 'ready' or 'failed'. */
    status: 'closed',
    error: null,
    /** @type {Book|null} null until it has opened once */
    book: null,
    unread: new Set(),
    drafts: new Map(),
    open, save, changePeople, setDraft, flush,
    backup: () => makeBackup(store.book, store),
    replaceWith, mergeWith, erase, snapshots, restoreSnapshot,
    /** fn(reason): 'change' here, 'external' from another tab, 'replace' for everything at once, 'status'. */
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); },
    onError(fn) { errorHandler = fn; },
  };
  const emit = (reason) => { for (const fn of listeners) { try { fn(reason); } catch (e) { console.error(e); } } };
  /** One thing at a time, in order. */
  const inTurn = (job) => { const p = queue.then(job); queue = p.catch(() => {}); return p; };

  // ---------------- transactions ----------------
  /** fn(transaction, on): on(request, callback) runs the callback with the result, and stops everything if it throws. */
  function tx(stores, mode, fn) {
    return new Promise((resolve, reject) => {
      const t = db.transaction(stores, mode);
      let error = null;
      const guard = (job) => { try { job(); } catch (e) { error = e; t.abort(); } };
      t.oncomplete = () => resolve();
      t.onabort = () => reject(error || t.error || new Error('Transaction aborted'));
      guard(() => fn(t, (req, cb) => { req.onsuccess = () => guard(() => cb(req.result)); }));
    });
  }
  /** Read everything but the snapshots, inside transaction `t`. */
  function readAll(t, on, done) {
    const kv = new Map(), drafts = new Map();
    const pairs = (from, into, next) => on(from.getAllKeys(), keys => on(from.getAll(), values => { keys.forEach((k, i) => into.set(k, values[i])); next(); }));
    pairs(t.objectStore('kv'), kv, () => pairs(t.objectStore('drafts'), drafts, () => on(t.objectStore('records').getAll(), (records) => {
      done({ gen: kv.get('gen'), me: kv.get('me'), people: kv.get('people'), unread: kv.get('unread') || [], records, drafts });
    })));
  }
  function writeAll(t, data) {
    for (const s of DATA) t.objectStore(s).clear();
    for (const k of ['gen', 'me', 'people', 'unread']) t.objectStore('kv').put(data[k], k);
    for (const r of data.records) t.objectStore('records').put(r);
    for (const [k, d] of data.drafts) t.objectStore('drafts').put(d, k);
  }
  /** Relay with nothing in it but its owner, whose name follows from the board. */
  function blank() {
    const me = uid();
    return { gen: uid(), me, people: [person({ id: me, name: 'You', kind: 'human', role: 'owner' })], unread: [], records: [], drafts: new Map() };
  }
  /** What is on disk, with the changes made here that are not written yet. */
  function withUnsaved(disk) {
    if (!store.book || disk.gen !== gen || isClean(dirty)) return disk;
    const records = new Map(disk.records.map(r => [r.id, r])), drafts = new Map(disk.drafts);
    for (const id of dirty.records) { const mine = store.book.get(id), theirs = records.get(id); records.set(id, theirs ? mergeRecord(mine, theirs) : mine); }
    for (const k of dirty.drafts) if (store.drafts.has(k)) drafts.set(k, store.drafts.get(k)); else drafts.delete(k);
    return { ...disk, records: [...records.values()], drafts, people: dirty.people ? store.book.people : disk.people, unread: dirty.unread ? [...store.unread] : disk.unread };
  }
  /** Make this what is in memory. Changes made here while it was being read or written stay on top of it. */
  function adopt(fresh) {
    const data = withUnsaved(fresh);
    if (data.gen !== gen) dirty = nothing();
    gen = data.gen;
    store.book = new Book(data);
    store.unread = new Set(data.unread);
    store.drafts = new Map(data.drafts);
  }

  // ---------------- opening ----------------
  /** Open it, or try again after it failed. Resolves to whether it is open; never rejects. */
  function open() {
    if (store.status === 'ready') return Promise.resolve(true);
    if (!opening) {
      store.status = 'opening';
      opening = connect(name, patience).then(async (d) => {
        db = d;
        // Another tab wants to upgrade or delete it: let it, rather than block it.
        db.onversionchange = () => { d.close(); failed(new Error('The database was changed by another tab')); };
        db.onclose = () => failed(new Error('The database was closed'));
        await load();
        listen();
        store.status = 'ready';
        store.error = null;
        return true;
      }).catch((e) => { db?.close(); failed(e); return false; }).then((ok) => { opening = null; emit('status'); return ok; });
    }
    return opening;
  }
  function failed(e) {
    console.warn('Relay could not open its database', e);
    store.status = 'failed';
    store.error = e;
    if (!opening) emit('status');
  }
  async function load() {
    let data;
    await tx(DATA, 'readwrite', (t, on) => readAll(t, on, (disk) => {
      data = disk.gen ? withUnsaved(disk) : blank();
      if (!disk.gen) writeAll(t, data);
    }));
    adopt(data);
  }

  // ---------------- other tabs ----------------
  function listen() {
    if (channel || !('BroadcastChannel' in globalThis)) return;
    channel = new BroadcastChannel(name);
    channel.addEventListener('message', (e) => { inTurn(() => hear(e.data)).catch(err => console.warn('Relay:', err)); });
  }
  const tell = (what) => channel?.postMessage({ gen, ...what });
  async function hear(news) {
    if (news.gen !== gen || news.all) { await load(); emit('replace'); return; }
    await tx(DATA, 'readonly', (t, on) => {
      for (const id of news.records) on(t.objectStore('records').get(id), (r) => { if (r) store.book.put(dirty.records.has(id) ? mergeRecord(store.book.get(id), r) : r); });
      for (const k of news.drafts) on(t.objectStore('drafts').get(k), (d) => { if (!dirty.drafts.has(k)) { if (d) store.drafts.set(k, d); else store.drafts.delete(k); } });
      if (news.people) on(t.objectStore('kv').get('people'), (p) => { if (!dirty.people) store.book.setPeople(p); });
      if (news.unread) on(t.objectStore('kv').get('unread'), (u) => { if (!dirty.unread) store.unread = new Set(u); });
    });
    emit('external');
  }

  // ---------------- changes ----------------
  const needOpen = () => { if (!store.book) throw new RelayError('Relay is not open on this device.', 'closed'); };
  /**
   * Put changes in the Book and save them, all or none. `unread` and `read` are note ids.
   * @returns {Promise<boolean>} whether they are safely stored; if not, they are still here and go with the next save
   */
  function save({ records = [], people, unread = [], read = [] } = {}) {
    needOpen();
    for (const r of [records].flat()) { store.book.put(r); dirty.records.add(r.id); }
    if (people) { store.book.setPeople(people); dirty.people = true; }
    for (const id of unread) if (!store.unread.has(id)) { store.unread.add(id); dirty.unread = true; }
    for (const id of read) if (store.unread.delete(id)) dirty.unread = true;
    emit('change');
    return flush();
  }
  /** Keep what is being typed; null when it is saved or thrown away. Written after a short pause, or by flush(). */
  function setDraft(key, data) {
    needOpen();
    if (data) store.drafts.set(key, { ...data }); else if (!store.drafts.delete(key)) return;
    dirty.drafts.add(key);
    clearTimeout(timer);
    timer = setTimeout(flush, 300);
  }
  /** Change the list of people with a function of the stored one, so that two tabs never give the same person two ids. */
  function changePeople(fn) {
    needOpen();
    return inTurn(async () => {
      let next, was;
      await tx('kv', 'readwrite', (t, on) => {
        on(t.objectStore('kv').get('gen'), (g) => on(t.objectStore('kv').get('people'), (stored) => {
          was = dirty.people ? store.book.people : stored;
          next = g === gen ? fn(was, store.book.me) : was;
          if (next !== was) t.objectStore('kv').put(next, 'people');
        }));
      });
      if (next === was) return;
      store.book.setPeople(dirty.people ? fn(store.book.people, store.book.me) : next);
      tell({ records: [], drafts: [], people: true });
      emit('change');
    });
  }

  /** Write everything that is not stored yet. Resolves to whether it all is; never rejects. */
  function flush() {
    clearTimeout(timer);
    return inTurn(write).catch((e) => { errorHandler(e); return false; });
  }
  function stillUnsaved(job) {
    dirty = {
      records: new Set([...job.records, ...dirty.records]), drafts: new Set([...job.drafts, ...dirty.drafts]),
      people: job.people || dirty.people, unread: job.unread || dirty.unread,
    };
  }
  async function write() {
    if (isClean(dirty)) return true;
    const job = dirty, merged = [];
    dirty = nothing();
    let replaced = false;
    try {
      await tx(DATA, 'readwrite', (t, on) => {
        const records = t.objectStore('records'), kv = t.objectStore('kv'), drafts = t.objectStore('drafts');
        on(kv.get('gen'), (g) => {
          if (g !== gen) { replaced = true; t.abort(); return; }
          for (const id of job.records) {
            on(records.get(id), (disk) => {
              const mine = store.book.get(id), next = disk ? mergeRecord(mine, disk) : mine;
              if (next !== mine) merged.push(next);
              records.put(next);
            });
          }
          for (const k of job.drafts) if (store.drafts.has(k)) drafts.put(store.drafts.get(k), k); else drafts.delete(k);
          if (job.people) kv.put(store.book.people, 'people');
          if (job.unread) kv.put([...store.unread], 'unread');
        });
      });
    } catch (e) {
      if (replaced) { await load(); emit('replace'); return false; }
      stillUnsaved(job);
      errorHandler(e);
      return false;
    }
    for (const r of merged) store.book.put(mergeRecord(store.book.get(r.id), r));
    if (merged.length) emit('external');
    tell({ records: [...job.records], drafts: [...job.drafts], people: job.people, unread: job.unread });
    return true;
  }

  // ---------------- everything at once ----------------
  /**
   * Replace what is stored with make(what is stored now), and keep a snapshot
   * of the latter. It is one transaction: if there is no room for the snapshot,
   * nothing is erased. make returns null to leave everything as it is.
   */
  function rewrite(why, make) {
    needOpen();
    return inTurn(async () => {
      let next = null, job = null;
      await tx([...DATA, 'snapshots'], 'readwrite', (t, on) => readAll(t, on, (disk) => {
        const now = withUnsaved(disk), at = Date.now();
        next = make(now);
        if (!next) return;
        job = dirty;
        dirty = nothing();
        const kept = t.objectStore('snapshots');
        if (!isEmpty(now)) kept.put({ at, why, ...contents(now.records), json: JSON.stringify(makeBackup(new Book(now), { ...now, at })) }, `${at}-${why}`);
        writeAll(t, next);
        on(kept.getAllKeys(), keys => keys.sort().slice(0, -SNAP_KEEP).forEach(k => kept.delete(k)));
      })).catch((e) => { if (job) stillUnsaved(job); throw e; });
      if (!next) return;
      adopt(next);
      tell({ all: true });
      emit('replace');
    });
  }
  /** @param {object} backup from readBackup */
  function replaceWith(backup, why = 'import') { return rewrite(why, () => ({ ...backup, gen: uid() })); }
  /** Merge a backup. Resolves to { added, updated, conflicts }. */
  async function mergeWith(backup) {
    let result;
    await rewrite('import', (now) => {
      const m = result = mergeBackup(new Book(now), now, backup);
      if (!m.records.length && !m.unread.length && !m.drafts.size && m.people === now.people) return null;
      const records = new Map(now.records.map(r => [r.id, r]));
      for (const r of m.records) records.set(r.id, r);
      return { ...now, people: m.people, records: [...records.values()], unread: [...now.unread, ...m.unread], drafts: new Map([...now.drafts, ...m.drafts]) };
    });
    return { added: result.added, updated: result.updated, conflicts: result.conflicts };
  }
  /** Erase everything, the owner's id included. */
  function erase() { return rewrite('erase', blank); }

  // ---------------- snapshots ----------------
  /** Latest first: { key, at, why: 'erase'|'import'|'restore', notes, memory }. */
  async function snapshots() {
    needOpen();
    const out = [];
    await tx('snapshots', 'readonly', (t, on) => {
      const s = t.objectStore('snapshots');
      on(s.getAllKeys(), keys => on(s.getAll(), all => all.forEach(({ json, ...about }, i) => out.push({ key: keys[i], ...about }))));
    });
    return out.sort((a, b) => b.at - a.at);
  }
  async function restoreSnapshot(key) {
    needOpen();
    let found;
    await tx('snapshots', 'readonly', (t, on) => on(t.objectStore('snapshots').get(key), (s) => { found = s; }));
    const r = found ? readBackup(JSON.parse(found.json)) : { ok: false, error: 'it is gone' };
    if (!r.ok) throw new RelayError(`That snapshot can't be used: ${r.error}.`, 'gone');
    return replaceWith(r.backup, 'restore');
  }
  return store;
}
