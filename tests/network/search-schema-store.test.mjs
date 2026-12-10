import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE } from '../../www/network/src/data/sample.js';
import { buildGraph } from '../../www/network/src/core/graph.js';
import { buildIndex, search } from '../../www/network/src/core/search.js';
import { validateDataset } from '../../www/network/src/core/schema.js';
import { datasetKey, Store } from '../../www/network/src/core/store.js';
import { stressDataset } from '../../www/network/src/data/stress.js';

const g = buildGraph(SAMPLE);
const idx = buildIndex(g);
const names = (q) => search(idx, q).results.map((r) => g.nodes[r.i].app.name);

test('name matches rank above dependency matches', () => {
  const r = names('kepler');
  assert.equal(r[0], 'Kepler Lens');
  assert.ok(r.includes('Transit Hunter'), 'uses Kepler data');
  const tr = search(idx, 'kepler').results.find((x) => g.nodes[x.i].app.name === 'Transit Hunter');
  assert.match(tr.why, /Kepler/);
});

test('every word must match (AND), case- and accent-insensitive', () => {
  assert.deepEqual(names('ÉRA5 ice'), ['Ice Ledger']);
  assert.deepEqual(names('zzzz'), []);
});

test('filters: is:, in:, uses:', () => {
  const done = search(idx, 'is:done').results;
  assert.equal(done.length, SAMPLE.apps.filter((a) => a.stage === 'done').length);
  const astroBuilding = names('in:astro is:building');
  assert.ok(astroBuilding.length > 0);
  for (const n of astroBuilding) {
    const a = SAMPLE.apps.find((x) => x.name === n);
    assert.equal(a.domain, 'astro');
    assert.equal(a.stage, 'building');
  }
  assert.deepEqual(names('uses:yale-solar').sort(), ['Aurora Watch', 'Solar Yield', 'Sunspot Diary']);
  assert.deepEqual(names('uses:yale-bsc').sort(), ['Spectra Lab', 'Star Atlas']);
});

test('empty query returns nothing and is not "filtered"', () => {
  const r = search(idx, '   ');
  assert.equal(r.results.length, 0);
  assert.equal(r.filtered, false);
});

test('schema accepts the sample and the stress set unchanged in shape', () => {
  for (const data of [SAMPLE, stressDataset(50)]) {
    const v = validateDataset(JSON.parse(JSON.stringify(data)));
    assert.ok(v.ok, v.errors.join('; '));
    assert.equal(v.data.apps.length, data.apps.length);
  }
});

test('schema rejects broken data with readable errors and soft-fixes small issues', () => {
  assert.equal(validateDataset(null).ok, false);
  assert.equal(validateDataset({ apps: [] }).ok, false);
  const bad = validateDataset({
    domains: [{ id: 'a', name: 'A' }],
    deps: [{ id: 'x', name: 'X', kind: 'weird' }],
    apps: [
      { id: 'one', name: 'One', domain: 'a', stage: 'shipping', deps: ['x', 'nope'] },
      { id: 'two', name: 'Two', domain: 'missing', stage: 'done', deps: [] },
    ],
  });
  assert.equal(bad.ok, false);
  assert.ok(bad.errors.some((e) => /domain "missing"/.test(e)));
  const soft = validateDataset({
    domains: [{ id: 'a', name: 'A' }],
    deps: [{ id: 'x', name: 'X', kind: 'weird' }],
    apps: [{ id: 'one', name: '<img src=x onerror=alert(1)>', domain: 'a', stage: 'shipping', progress: 250, deps: ['x', 'nope'] }],
  });
  assert.ok(soft.ok);
  assert.equal(soft.data.deps[0].kind, 'library');
  assert.equal(soft.data.apps[0].stage, 'planned');
  assert.equal(soft.data.apps[0].progress, 100);
  assert.deepEqual(soft.data.apps[0].deps, ['x']);
  // Names are kept verbatim as text; the UI only ever renders them with textContent.
  assert.equal(soft.data.apps[0].name, '<img src=x onerror=alert(1)>');
  assert.ok(soft.warnings.length >= 3);
});

test('schema caps domains at what colour + shape can tell apart', () => {
  const domains = (n) => Array.from({ length: n }, (_, i) => ({ id: `d${i}`, name: `D${i}` }));
  const check = (n) => validateDataset({ domains: domains(n), deps: [], apps: [{ id: 'a', domain: 'd0', stage: 'done' }] });
  assert.equal(check(13).ok, true);
  assert.equal(check(14).ok, false);
});

test('datasetKey is stable and id-sensitive', () => {
  const a = datasetKey(SAMPLE);
  assert.equal(a, datasetKey(JSON.parse(JSON.stringify(SAMPLE))));
  const changed = JSON.parse(JSON.stringify(SAMPLE));
  changed.apps[0].id = 'renamed';
  assert.notEqual(a, datasetKey(changed));
});

test('store survives missing or throwing localStorage', () => {
  const saved = globalThis.localStorage;
  globalThis.localStorage = {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
    removeItem() { throw new Error('denied'); },
  };
  try {
    const s = new Store();
    assert.equal(s.available, false);
    assert.equal(s.settings.rippleMode, true);
    s.setSetting('labels', 'all');
    s.save(true);
    assert.equal(s.settings.labels, 'all');
  } finally {
    globalThis.localStorage = saved;
  }
});

test('store round-trips through localStorage', () => {
  const mem = new Map();
  const saved = globalThis.localStorage;
  globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  try {
    const s = new Store();
    s.settings.rippleDepth = 2;
    s.edits['k:app'] = { stage: 'done', progress: 100 };
    s.saveLayout('k', { positions: { app: [1, 2] }, pinned: ['app'] });
    s.save(true);
    const t = new Store();
    assert.equal(t.settings.rippleDepth, 2);
    assert.deepEqual(t.edits['k:app'], { stage: 'done', progress: 100 });
    assert.deepEqual(t.layoutFor('k').pinned, ['app']);
  } finally {
    globalThis.localStorage = saved;
  }
});
