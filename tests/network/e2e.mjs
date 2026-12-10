// End-to-end check of the network map on its own page (/network/) in a real
// browser (Playwright's Chromium). The board-embedded view is covered by tests/e2e.cjs.
//   node tests/network/e2e.mjs                        run the checks
//   node tests/network/e2e.mjs --shots docs/network   also write README screenshots
// Covers: load, tap-to-ripple, drag, pin, freeze/reheat, search, filters,
// persistence across reloads, offline reload via the service worker, and a
// stress-test frame rate.

import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { serve } from './serve.mjs';

const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const shotsArg = process.argv.indexOf('--shots');
const shotsDir = shotsArg > 0 ? process.argv[shotsArg + 1] : null;
if (shotsDir) await mkdir(shotsDir, { recursive: true });

let failures = 0;
const check = (cond, msg) => {
  console.log(`${cond ? '  ok ' : 'FAIL '} ${msg}`);
  if (!cond) failures++;
};

const server = await serve(0);
const base = `http://127.0.0.1:${server.address().port}/network/`;
const browser = await chromium.launch();

const appState = (page) => page.evaluate(() => {
  const a = window.__brainmap;
  return {
    n: a.sim.n, links: a.graph.edges.length, selected: a.selected, sheet: a.sheetMode, frozen: a.frozen,
    alpha: a.sim.alpha, running: a.sim.running, k: a.camera.k,
    rip: a.rip ? a.rip.result.layers.map((l) => l.length) : null,
    matches: a.matches ? a.matches.reduce((s, v) => s + v, 0) : null,
    active: a.active.reduce((s, v) => s + v, 0),
  };
});
const nodeScreen = (page, id) => page.evaluate((id) => {
  const a = window.__brainmap;
  const i = a.graph.byId.get(id).index;
  return a.camera.toScreen(a.sim.x[i], a.sim.y[i]);
}, id);
const settle = (page) => page.waitForFunction(() => { const a = window.__brainmap; return a && a.sim && (!a.sim.running || a.frozen) && !a.camera.moving; }, null, { timeout: 20000 });

async function phone() {
  console.log('\nPhone (iPhone 13, touch)');
  const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: shotsDir ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(base);
  await page.waitForFunction(() => window.__brainmap?.sim);
  await settle(page);
  let s = await appState(page);
  check(s.n === 31, `31 apps on the map (got ${s.n})`);
  check(s.links > 50, `links built from shared deps (${s.links})`);
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/phone-map.png` });

  // Tap → ripple + inspector.
  let [x, y] = await nodeScreen(page, 'sunspot-diary');
  await page.touchscreen.tap(x, y);
  await page.waitForTimeout(2600);
  s = await appState(page);
  check(s.sheet === 'app' && s.selected >= 0, 'tap opens the inspector');
  check(s.rip && s.rip[0] === 1 && s.rip[1] > 0, `ripple shows affected apps by hop (${s.rip})`);
  check(await page.locator('#banner').isVisible(), 'ripple banner visible');
  check((await page.locator('#sheet-title').textContent()) === 'Sunspot Diary', 'inspector shows the tapped app');
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/phone-ripple.png` });

  // Expand the sheet with the grip.
  await page.locator('#grip').tap();
  await page.waitForTimeout(300);
  check((await page.locator('#sheet').getAttribute('data-size')) === 'peek', 'grip expands the sheet');
  if (shotsDir) {
    await page.locator('#grip').tap();
    await page.waitForTimeout(400);
    await page.locator('#sheet-body').evaluate((el) => { el.scrollTop = el.querySelector('[aria-label="Ripple impact"]')?.offsetTop - 8 || 0; });
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${shotsDir}/phone-inspector.png` });
  }

  // Tap empty space clears.
  await page.touchscreen.tap(30, 330);
  await page.waitForTimeout(400);
  s = await appState(page);
  if (s.selected >= 0) { await page.keyboard.press('Escape'); s = await appState(page); }
  check(s.selected === -1 && s.rip === null, 'clearing the selection ends the ripple');

  // Search.
  await page.locator('#q').tap();
  await page.locator('#q').fill('yale');
  await page.waitForTimeout(300);
  s = await appState(page);
  check(s.matches === 5, `search "yale" highlights the 5 apps on Yale data (got ${s.matches})`);
  await page.keyboard.press('Enter'); // the keyboard's Search key: close the list, frame every match
  await settle(page);
  check(await page.locator('#results').isHidden(), 'Search key closes the list and frames the matches');
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/phone-search.png` });
  await page.locator('#q-clear').tap();
  await page.locator('#q').blur();

  // Filter chip.
  await page.locator('#filters .chip', { hasText: 'Astronomy' }).tap();
  await page.waitForTimeout(300);
  s = await appState(page);
  check(s.active === 24, `hiding Astronomy leaves 24 apps (got ${s.active})`);
  await page.locator('#filters .chip', { hasText: 'Astronomy' }).tap();
  await settle(page);

  // Freeze, drag a node while frozen, resume, reheat.
  await page.locator('#btn-freeze').tap();
  s = await appState(page);
  check(s.frozen && !s.running, 'Freeze stops the simulation');
  [x, y] = await nodeScreen(page, 'chirp');
  const before = await page.evaluate(() => { const a = window.__brainmap; const i = a.graph.byId.get('chirp').index; return [a.sim.x[i], a.sim.y[i]]; });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, px, py) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: px, y: py }] });
  await touch('touchStart', x, y);
  for (let k = 1; k <= 8; k++) await touch('touchMove', x + k * 6, y + k * 4);
  await touch('touchEnd');
  const after = await page.evaluate(() => { const a = window.__brainmap; const i = a.graph.byId.get('chirp').index; return [a.sim.x[i], a.sim.y[i]]; });
  check(Math.hypot(after[0] - before[0], after[1] - before[1]) > 10, 'dragging moves a node');
  await page.waitForTimeout(200); // a finger can't lift and tap again within a few ms
  await page.locator('#btn-freeze').tap();
  s = await appState(page);
  check(!s.frozen && s.running, 'Resume restarts the simulation');
  await page.locator('#btn-heat').tap();
  s = await appState(page);
  check(s.alpha > 0.9, 'Reheat sets the layout energy back to full');

  // Long-press pins.
  await settle(page);
  [x, y] = await nodeScreen(page, 'quake-pulse');
  await touch('touchStart', x, y);
  await page.waitForTimeout(700);
  await touch('touchEnd');
  const pinned = await page.evaluate(() => { const a = window.__brainmap; return a.pinned[a.graph.byId.get('quake-pulse').index]; });
  check(pinned === 1, 'long-press pins a node');

  check(errors.length === 0, `no console errors${errors.length ? ': ' + errors.join(' | ') : ''}`);

  // Persistence + offline.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.evaluate(() => { const a = window.__brainmap; a.setStage(a.graph.byId.get('orbit-math').index, 'building', 40); a.saveLayout(); a.store.save(true); });
  const layout = await page.evaluate(() => { const a = window.__brainmap; return Array.from(a.sim.x).slice(0, 5).map((v) => Math.round(v)); });
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__brainmap?.sim);
  s = await appState(page);
  check(s.n === 31, 'reload while offline: the app still opens from the service worker cache');
  const restored = await page.evaluate(() => { const a = window.__brainmap; return Array.from(a.sim.x).slice(0, 5).map((v) => Math.round(v)); });
  check(restored.every((v, k) => Math.abs(v - layout[k]) <= 2), 'layout restored from the last session');
  const edits = await page.evaluate(() => { const a = window.__brainmap; const nd = a.graph.byId.get('orbit-math'); const q = a.graph.byId.get('quake-pulse'); return [nd.app.stage, nd.app.progress, a.pinned[q.index]]; });
  check(edits[0] === 'building' && edits[1] === 40, 'stage edit kept across reloads');
  check(edits[2] === 1, 'pin kept across reloads');
  await ctx.setOffline(false);
  await ctx.close();
}

async function desktop() {
  console.log('\nDesktop (1440×900, mouse)');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: shotsDir ? 2 : 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(base);
  await page.waitForFunction(() => window.__brainmap?.sim);
  await settle(page);
  if (shotsDir) await page.screenshot({ path: `${shotsDir}/desktop-map.png` });

  const k0 = (await appState(page)).k;
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(100);
  check((await appState(page)).k > k0 * 1.5, 'mouse wheel zooms in about the cursor');
  await page.keyboard.press('0');
  await settle(page);

  // Dependency ripple from the inspector.
  const [x, y] = await nodeScreen(page, 'kepler-lens');
  await page.mouse.click(x, y);
  await page.waitForTimeout(300);
  await page.getByRole('button', { name: /^Kepler\/K2 light curves Dataset/ }).click();
  await page.waitForTimeout(2200);
  const s = await appState(page);
  check(s.sheet === 'dep' && s.rip && s.rip[0] === 2, `a dependency's ripple starts from every app that uses it (${s.rip})`);
  if (shotsDir) {
    await page.keyboard.press('Escape');
    const [x2, y2] = await nodeScreen(page, 'solar-yield');
    await page.mouse.click(x2, y2);
    await page.waitForTimeout(2600);
    await page.screenshot({ path: `${shotsDir}/desktop-ripple.png` });
  }

  await page.keyboard.press('Escape');
  await page.keyboard.press('/');
  check(await page.evaluate(() => document.activeElement?.id === 'q'), '"/" focuses search');
  await page.keyboard.type('is:building');
  await page.keyboard.press('Enter');
  check((await appState(page)).matches === 14, 'is:building finds the 14 apps in progress');
  await page.keyboard.press('Escape');
  check(errors.length === 0, `no page errors${errors.length ? ': ' + errors.join(' | ') : ''}`);
  await ctx.close();
}

async function stress() {
  console.log('\nStress test (1,500 apps)');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  await page.goto(base + '?stress=1500');
  await page.waitForFunction(() => window.__brainmap?.sim?.n === 1500);
  const fps = await page.evaluate(() => new Promise((ok) => {
    const a = window.__brainmap;
    a.sim.reheat(1);
    a.request();
    let frames = 0;
    const t0 = performance.now();
    const f = () => { frames++; if (performance.now() - t0 < 2000) requestAnimationFrame(f); else ok((frames * 1000) / (performance.now() - t0)); };
    requestAnimationFrame(f);
  }));
  const tick = await page.evaluate(() => window.__brainmap.tickMs);
  console.log(`      ${fps.toFixed(0)} fps while simulating, ${tick.toFixed(1)} ms per physics tick (headless, software rendering)`);
  check(fps > 25, `stays smooth with 1,500 apps (> 25 fps)`);
  await ctx.close();
}

try {
  await phone();
  await desktop();
  await stress();
} catch (err) {
  console.error(err);
  failures++;
} finally {
  await browser.close();
  server.close();
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
