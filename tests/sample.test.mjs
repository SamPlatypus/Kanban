// The shared data layer (www/js/netdata.js) and the combined sample studio.
// Run: node --test tests/sample.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { emptyState, newApp, applyStageChange, pipelinePct } from '../www/js/model.js';
import {
  toNetworkDataset, boardAppFrom, mergeDataset, mergeCatalogs, netId, netStage, netProgress, boardStageFor, placement, appByNetId,
} from '../www/js/netdata.js';
import { validateDataset } from '../www/network/src/core/schema.js';
import { SAMPLE } from '../www/network/src/data/sample.js';
import { buildSample, sampleJSON, OUT } from '../scripts/export-sample.mjs';

const clone = (x) => JSON.parse(JSON.stringify(x));
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const BOARD_APPS = ['Sprout Log', 'Tab Splitter', 'Lo-fi Timer', 'Trail Notes', 'Pet Meds', 'Hydra', 'Flashdeck', 'Receipt Vault', 'Shift Clock',
  'Dice Night', 'Sleep Score', 'Habit Streaks', 'Battery Buddy', 'Quick Note Widget', 'Cast Counter', 'Grocery Genie'];

/** A small board: one app per stage, plus whatever `extra` adds. */
function board(extra = (s) => s) {
  const s = emptyState();
  s.domains = [{ id: 'tools', name: 'Tools' }];
  s.deps = [{ id: 'room', name: 'Room', kind: 'library', note: '' }];
  for (const stage of ['idea', 'build', 'test', 'ready', 'launched']) s.apps.push(newApp(s, { id: `app-${stage}`, name: `App ${stage}`, stage, domain: 'tools', deps: ['room'] }));
  return extra(s);
}

test('the committed docs/combined-sample-data.json is current (npm run sample)', async () => {
  assert.equal(readFileSync(OUT, 'utf8'), await sampleJSON());
});

test('the combined sample is one studio: board apps and map apps, one set of domains and assets', async () => {
  const s = await buildSample();
  assert.equal(s.app, 'slipway');
  assert.equal(s.apps.length, BOARD_APPS.length + SAMPLE.apps.length);
  assert.equal(new Set(s.apps.map(a => a.id)).size, s.apps.length, 'ids are unique');
  assert.ok(s.apps.every(a => ID.test(a.id)), 'readable ids the map takes as they are');
  assert.deepEqual(s.domains.slice(0, 5), SAMPLE.domains, "the map's domains come first and keep their colours");
  assert.equal(s.deps.length, SAMPLE.deps.length + 11);
  const domains = new Set(s.domains.map(d => d.id));
  const deps = new Set(s.deps.map(d => d.id));
  for (const a of s.apps) {
    assert.ok(domains.has(a.domain), `${a.name}: domain ${a.domain}`);
    assert.ok(a.deps.length && a.deps.every(d => deps.has(d)), `${a.name}: deps ${a.deps}`);
    assert.ok(s.stages.some(st => st.id === a.stage), `${a.name}: stage ${a.stage}`);
  }
  for (const name of BOARD_APPS) assert.ok(s.apps.some(a => a.name === name), name);
  assert.ok(s.apps.find(a => a.name === 'Trail Notes').deps.includes('srtm'), 'board and map apps share assets');
  const used = new Set(s.apps.flatMap(a => a.deps));
  assert.deepEqual(s.deps.filter(d => !used.has(d.id)), [], 'every asset is used');
});

test("the map's view of the sample is valid and gives back the map's own sample", async () => {
  const s = await buildSample();
  const data = toNetworkDataset(s);
  const v = validateDataset(clone(data));
  assert.ok(v.ok, v.errors.join(' '));
  assert.deepEqual(v.warnings, []);
  assert.equal(data.apps.length, s.apps.length - 1, 'the archived app is left off');
  assert.equal(data.domains.length, 21, 'every domain in the registry, with apps or not');
  assert.deepEqual(data.domains.slice(7).map(d => d.name), ['Chemistry', 'Music & sound', 'Art & creative', 'Games', 'Biology', 'Utility', 'Health & Fitness', 'Finance', 'Education', 'Lifestyle', 'Social', 'Business', 'Trading Platforms', 'Websites']);
  assert.equal(new Set(s.domains.map(d => d.name.toLowerCase())).size, s.domains.length, 'no domain is listed twice');
  for (const n of SAMPLE.apps) {
    const m = data.apps.find(a => a.id === n.id);
    assert.ok(m, n.id);
    const { progress, ...rest } = m;
    const { progress: want, ...wantRest } = n;
    assert.deepEqual(rest, wantRest, n.id);
    assert.ok(Math.abs(progress - want) <= 2, `${n.id}: progress ${progress}, map sample ${want}`);
  }
});

test("importing the map's sample into the combined sample changes nothing", async () => {
  const s = await buildSample();
  const before = JSON.stringify(s);
  assert.deepEqual(mergeDataset(s, validateDataset(clone(SAMPLE)).data), { added: 0, updated: 0 });
  assert.equal(JSON.stringify(s), before);
});

test('ids: kept when the map accepts them, hashed (stably) when not', () => {
  assert.equal(netId('hydra'), 'hydra');
  assert.equal(netId('0a1b2c3d4e5f6a7b'), '0a1b2c3d4e5f6a7b');
  const odd = netId('my app / v2');
  assert.match(odd, /^x-[a-z0-9]+$/);
  assert.equal(netId('my app / v2'), odd);
  assert.ok(ID.test(netId('-leading-dash')) && ID.test(netId('')));
  const s = board(b => { b.apps[1].id = 'has space'; return b; });
  const data = toNetworkDataset(s);
  assert.ok(validateDataset(clone(data)).ok);
  assert.equal(appByNetId(s, netId('has space')), s.apps[1]);
});

test('stages: first → planned, done stage → done, the rest → in progress, and back', () => {
  const s = board();
  const by = (stage) => s.apps.find(a => a.stage === stage);
  assert.deepEqual(['idea', 'build', 'test', 'ready', 'launched'].map(st => netStage(s, by(st))), ['planned', 'building', 'building', 'building', 'done']);
  assert.equal(boardStageFor(s, by('build'), 'planned'), 'idea');
  assert.equal(boardStageFor(s, by('build'), 'done'), 'launched');
  assert.equal(boardStageFor(s, by('idea'), 'building'), 'build', 'starting work goes to the second stage');
  assert.equal(boardStageFor(s, by('launched'), 'building'), 'build');
  assert.equal(boardStageFor(s, by('test'), 'building'), 'test', 'an app in progress stays where it is');
});

test('progress: derived from the pipeline, a manual value only while in progress', () => {
  const s = board();
  const app = s.apps.find(a => a.stage === 'test');
  assert.equal(netProgress(s, app), Math.round(pipelinePct(s, app) * 100));
  app.progress = 63;
  assert.equal(netProgress(s, app), 63);
  applyStageChange(s, app, 'ready');
  assert.ok(!('progress' in app), 'a stage move clears the manual value');
  const done = s.apps.find(a => a.stage === 'launched');
  done.progress = 10;
  assert.equal(netProgress(s, done), 100);
});

test('placement: each stage before the done one is an equal share of 0–100', () => {
  const s = emptyState();
  assert.deepEqual(placement(s, 'building', 20), { stage: 'build', done: 0 });
  assert.deepEqual(placement(s, 'building', 30), { stage: 'build', done: 1 });
  assert.deepEqual(placement(s, 'building', 50), { stage: 'test', done: 0 });
  assert.deepEqual(placement(s, 'building', 85), { stage: 'ready', done: 4 });
  assert.deepEqual(placement(s, 'building', 100), { stage: 'ready', done: 9 });
  assert.deepEqual(placement(s, 'planned', 10), { stage: 'idea', done: 2 });
  assert.deepEqual(placement(s, 'done', 100), { stage: 'launched', done: 4 });
  const app = boardAppFrom(s, { id: 'x', name: 'X', domain: 'd', stage: 'building', progress: 20, platforms: [], started: '2026-01', updated: '2026-02', summary: '', next: '', deps: [] });
  assert.equal(app.stage, 'build');
  assert.equal(app.progress, 20, 'kept exactly when the checklist cannot get within 2 points');
  assert.equal(new Date(app.createdAt).getMonth(), 0);
  assert.equal(new Date(app.updatedAt).getMonth(), 1);
});

test('domains: every one in the registry, a catch-all for apps without one, at most 22', () => {
  const s = board(b => {
    b.apps.push(newApp(b, { id: 'loose', name: 'Loose', stage: 'idea' }));
    b.domains.push({ id: 'unused', name: 'Unused' });
    return b;
  });
  let data = toNetworkDataset(s);
  assert.deepEqual(data.domains.map(d => d.name), ['Tools', 'Unused', 'No domain'], 'a domain with no apps yet still gets its slot');
  assert.equal(data.apps.find(a => a.id === 'loose').domain, data.domains[2].id);

  const big = (every) => board(b => {
    for (let k = 0; k < 23; k++) {
      b.domains.push({ id: `d${k}`, name: `D${k}` });
      if (k % every === 0) b.apps.push(newApp(b, { id: `a${k}`, name: `A${k}`, stage: 'idea', domain: `d${k}` }));
    }
    return b;
  });
  data = toNetworkDataset(big(2));
  assert.deepEqual(data.domains.map(d => d.name), ['Tools', 'D0', 'D2', 'D4', 'D6', 'D8', 'D10', 'D12', 'D14', 'D16', 'D18', 'D20', 'D22'], 'past 22, only the domains in use');
  assert.ok(validateDataset(clone(data)).ok);
  data = toNetworkDataset(big(1));
  assert.equal(data.domains.length, 22);
  assert.equal(data.domains[21].name, 'Other');
  assert.ok(validateDataset(clone(data)).ok);
});

test('archived apps, duplicate ids and unknown deps stay off the map', () => {
  const s = board(b => {
    b.apps[0].archived = true;
    b.apps.push({ ...clone(b.apps[1]) }); // same id twice
    b.apps[2].deps.push('nope');
    return b;
  });
  const data = toNetworkDataset(s);
  assert.equal(data.apps.length, 4);
  assert.ok(!data.apps.some(a => a.id === 'app-idea'));
  assert.deepEqual(data.apps.find(a => a.id === 'app-test').deps, ['room']);
  assert.ok(validateDataset(clone(data)).ok);
});

test('importing a map dataset: new apps are added, known ones updated, catalogs merged', () => {
  const s = board();
  const data = validateDataset({
    domains: [{ id: 'tools', name: 'Tools' }, { id: 'space', name: 'Space' }, { id: 'unassigned', name: 'No domain' }],
    deps: [{ id: 'room', name: 'Room', kind: 'library' }, { id: 'nasa', name: 'NASA API', kind: 'api' }],
    apps: [
      { id: 'app-build', name: 'App build', domain: 'space', stage: 'done', progress: 100, deps: ['nasa'], summary: 'Now done' },
      { id: 'probe', name: 'Probe', domain: 'space', stage: 'building', progress: 60, deps: ['nasa', 'room'], started: '2026-03', updated: '2026-05' },
      { id: 'stray', name: 'Stray', domain: 'unassigned', stage: 'planned', progress: 0, deps: [] },
    ],
  }).data;
  assert.deepEqual(mergeDataset(s, data), { added: 2, updated: 1 });
  assert.deepEqual(s.domains.map(d => d.id), ['tools', 'space'], 'the catch-all is not a domain');
  assert.ok(s.deps.some(d => d.id === 'nasa' && d.kind === 'api'));
  const built = s.apps.find(a => a.id === 'app-build');
  assert.equal(built.stage, 'launched');
  assert.equal(built.domain, 'space');
  assert.equal(built.tagline, 'Now done');
  const probe = s.apps.find(a => a.id === 'probe');
  assert.equal(probe.stage, 'test');
  assert.equal(netProgress(s, probe), 61);
  assert.ok(!('domain' in s.apps.find(a => a.id === 'stray')));
  // A round trip through the map's own download changes nothing.
  const again = clone(s);
  assert.deepEqual(mergeDataset(again, validateDataset(toNetworkDataset(again)).data), { added: 0, updated: 0 });
});

test('a backup merge keeps both catalogs', () => {
  const a = { domains: [{ id: 'x', name: 'X' }], deps: [] };
  mergeCatalogs(a, { domains: [{ id: 'x', name: 'Other name' }, { id: 'y', name: 'Y' }], deps: [{ id: 'r', name: 'R', kind: 'weird' }] });
  assert.deepEqual(a.domains, [{ id: 'x', name: 'X' }, { id: 'y', name: 'Y' }]);
  assert.deepEqual(a.deps, [{ id: 'r', name: 'R', kind: 'library', note: '' }]);
});
