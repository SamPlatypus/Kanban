// End-to-end tests for Slipway, run in a phone-sized Chromium with touch input.
// Usage:  npm run test:e2e            (needs `npm i -D playwright && npx playwright install chromium`)
//         SHOTS=1 npm run test:e2e    (also writes screenshots to tests/screenshots/)
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('playwright');

const ROOT = path.join(__dirname, '..', 'www');
const SHOTS = process.env.SHOTS ? path.join(__dirname, 'screenshots') : null;
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm' };

function serve() {
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const file = path.join(ROOT, p);
    if (!file.startsWith(ROOT) || !fs.existsSync(file)) { res.writeHead(404); res.end('nope'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r(server)));
}

let passed = 0, failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓ ' + name); }
  catch (e) { failed++; console.log('  ✗ ' + name + '\n      ' + (e.stack || e).toString().split('\n').slice(0, 3).join('\n      ')); }
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}/`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  const cdp = await ctx.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const shot = async (name) => { if (SHOTS) { fs.mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: path.join(SHOTS, name + '.png') }); } };
  const cardsIn = (stage) => page.locator(`.col-body[data-stage="${stage}"] .card`);
  const wait = (ms) => page.waitForTimeout(ms);

  console.log('Slipway e2e @ ' + base);
  await page.goto(base);
  await page.waitForSelector('body[data-ready]');

  await test('onboarding shows and sample studio loads', async () => {
    await shot('01-onboarding');
    await page.click('text=Explore a sample studio');
    await page.waitForSelector('.card');
    assert(await page.locator('.card').count() === 46, 'expected 46 active cards');
    assert(await page.locator('.stage-tab').count() === 5, 'five stage tabs');
    await shot('02-board');
  });

  await test('quick add creates an idea and it survives reload', async () => {
    await page.click('#fab');
    await page.fill('input[placeholder="App name"]', 'Zebra Budget');
    await page.fill('input[placeholder="One-line pitch (optional)"]', 'Envelope budgeting for couples');
    await page.click('.sheet-foot .btn.primary');
    await wait(400);
    assert(await page.locator('.card', { hasText: 'Zebra Budget' }).count() === 1, 'card added');
    await wait(400); // debounce save
    await page.reload();
    await page.waitForSelector('.card');
    assert(await page.locator('.card', { hasText: 'Zebra Budget' }).count() === 1, 'card persisted');
  });

  await test('detail page: check criterion, back button closes it', async () => {
    await page.locator('.card', { hasText: 'Zebra Budget' }).click();
    await page.waitForSelector('.page.in');
    const before = await page.locator('.page .check.done').count();
    await page.locator('.page .check .box').first().click();
    await wait(200);
    assert(await page.locator('.page .check.done').count() === before + 1, 'criterion checked');
    await shot('03-detail');
    await page.goBack();
    await wait(400);
    assert(await page.locator('.page').count() === 0, 'page closed by back');
    assert(await page.locator('.card', { hasText: 'Zebra Budget' }).locator('.tag', { hasText: '1/6' }).count() === 1, 'card shows 1/6');
  });

  await test('advancing with open criteria asks first, then moves; undo reverts', async () => {
    await page.locator('.card', { hasText: 'Zebra Budget' }).click();
    await page.waitForSelector('.page.in');
    await page.click('.page .advance');
    await page.waitForSelector('.sheet.in');
    assert((await page.locator('.sheet.in h2').textContent()).includes("isn't done"), 'gate dialog');
    await shot('04-gate');
    await page.click('.sheet.in .btn.primary'); // Move anyway
    await wait(400);
    assert(await page.locator('.page .stage-step.current', { hasText: 'Build' }).count() === 1, 'now in Build');
    await page.click('.toast button'); // Undo
    await wait(300);
    assert(await page.locator('.page .stage-step.current', { hasText: 'Idea' }).count() === 1, 'undo back to Idea');
    await page.goBack();
    await wait(400);
  });

  await test('touch long-press + drag moves a card to the next column', async () => {
    await page.locator('.stage-tab').first().click();
    await wait(500);
    const card = page.locator('.card', { hasText: 'Lo-fi Timer' });
    await card.scrollIntoViewIfNeeded();
    const b = await card.boundingBox();
    const vw = page.viewportSize().width;
    const x0 = b.x + b.width / 2, y0 = b.y + 20;
    await touch('touchStart', x0, y0);
    await wait(420); // long-press
    for (let i = 1; i <= 8; i++) { await touch('touchMove', x0 + ((vw - 8) - x0) * i / 8, y0); await wait(16); }
    // holding at the edge flips one column (phones) — wait for it, then let go mid-column
    await page.waitForFunction(() => document.querySelector('.board').scrollLeft > 150, null, { timeout: 3000 });
    await touch('touchMove', vw * 0.5, y0 + 10);
    await wait(450);
    await wait(150);
    await touch('touchMove', vw * 0.5, y0 + 14);
    await wait(150);
    await touch('touchEnd');
    await wait(500);
    if (await page.locator('.sheet.in').count()) { await shot('05-drop-gate'); await page.click('.sheet.in .btn.primary'); await wait(500); }
    const where = await page.evaluate(() => window.slipway.getState().apps.find(a => a.name === 'Lo-fi Timer').stage);
    assert(where === 'build', 'card now in Build (is in ' + where + ')');
  });

  await test('long-press without moving opens the quick menu', async () => {
    const card = page.locator('.card', { hasText: 'Hydra' });
    await card.scrollIntoViewIfNeeded();
    const b = await card.boundingBox();
    await touch('touchStart', b.x + 40, b.y + 20);
    await wait(450);
    await touch('touchEnd');
    await page.waitForSelector('.sheet.in .menu');
    assert(await page.locator('.sheet.in .menu button', { hasText: 'Move to Test' }).count() === 1, 'menu has move options');
    await shot('06-quick-menu');
    await page.goBack(); // Android back closes the sheet
    await wait(350);
    assert(await page.locator('.sheet.in').count() === 0, 'menu closed by back');
  });

  await test('search and filters narrow the board', async () => {
    await page.click('#searchBtn');
    await page.fill('#searchInput', 'hydra');
    await wait(300);
    assert(await page.locator('.card').count() === 1, 'search finds one');
    await page.click('#searchBtn'); // close
    await wait(200);
    await page.click('#filterBtn');
    await page.click('.sheet.in .chip:has-text("Blocked")');
    await page.click('.sheet.in .btn.primary');
    await wait(300);
    assert(await page.locator('.card').count() === 1, 'one blocked app');
    assert(!(await page.locator('#filterbar').isHidden()), 'filter bar visible');
    await page.click('#filterbar .chip:has-text("Clear")');
    await wait(200);
    assert(await page.locator('.card').count() === 47, 'all back');
  });

  await test('focus view: tick a criterion on a pinned app', async () => {
    await page.click('.nav-item[data-view="focus"]');
    await page.waitForSelector('.focus-card');
    const fc = page.locator('.focus-card', { hasText: 'Hydra' });
    const label = await fc.locator('.check .ctext').first().textContent();
    await fc.locator('.check .box').first().click();
    await wait(300);
    assert(!(await page.locator('.focus-card', { hasText: 'Hydra' }).locator('.check .ctext').allTextContents()).includes(label), 'item ticked off');
    await shot('07-focus');
  });

  await test('insights render goal, pipeline and charts', async () => {
    await page.click('.nav-item[data-view="insights"]');
    await page.waitForSelector('.goal-ring');
    assert(await page.locator('.vchart .bar').count() >= 3, 'monthly launch columns');
    assert(await page.locator('.stat-card').count() >= 5, 'cards');
    await shot('08-insights');
  });

  await test('apps list: group, bulk select and tag', async () => {
    await page.click('.nav-item[data-view="list"]');
    await page.waitForSelector('.lrow');
    await page.click('.list-tools .chip:has-text("Select")');
    await page.locator('.lrow').nth(0).click();
    await page.locator('.lrow').nth(1).click();
    assert((await page.locator('.bulkbar .cnt').textContent()).startsWith('2'), '2 selected');
    await page.click('.bulkbar [aria-label="Add tag"]');
    await page.fill('.sheet.in input', 'q1');
    await page.click('.sheet.in .btn.primary');
    await wait(400);
    const state = await page.evaluate(() => window.slipway.getState());
    assert(state.apps.filter(a => a.tags.includes('q1')).length === 2, 'two apps tagged');
    await shot('09-list');
  });

  await test('back from a tab returns to the board', async () => {
    await page.goBack();
    await wait(300);
    assert(await page.locator('.nav-item.active[data-view="board"]').count() === 1, 'board active');
  });

  // ---- Network view: the dependency map, on the board's own data ----
  const mapFrame = () => page.frame({ url: /\/network\/index\.html/ });
  const boardApp = (name) => page.evaluate((n) => window.slipway.getState().apps.find(a => a.name === n), name);
  const mapApp = (id) => mapFrame().evaluate((x) => { const nd = window.__brainmap.graph.byId.get(x); return nd && { ...nd.app }; }, id);

  await test('top-bar toggle switches Board ⇄ Network on the same data', async () => {
    assert(await page.locator('#viewToggle button[aria-pressed="true"]').getAttribute('data-view') === 'board', 'Board pressed on the board');
    await page.click('#viewToggle button[data-view="network"]');
    await page.waitForFunction(() => document.querySelector('iframe.netframe')?.contentWindow?.__brainmap?.graph?.nodes?.length > 0);
    const map = await mapFrame().evaluate(() => ({ n: window.__brainmap.graph.nodes.length, source: window.__brainmap.source, domains: window.__brainmap.data.domains.map(d => d.name) }));
    const active = await page.evaluate(() => window.slipway.getState().apps.filter(a => !a.archived).length);
    assert(map.source === 'shared' && map.n === active, `map shows the board's ${active} active apps (got ${map.n})`);
    assert(map.domains.length === 22 && map.domains[21] === 'No domain', 'twenty-one domains, plus one for Zebra Budget, which has none: ' + map.domains);
    const chips = await mapFrame().locator('#filters .chip .c-name').allTextContents();
    assert(['Chemistry', 'Music & sound', 'Art & creative', 'Games', 'Biology', 'Utility', 'Health & Fitness', 'Finance', 'Education', 'Lifestyle', 'Social', 'Business', 'Trading Platforms', 'Websites'].every(d => chips.includes(d)), 'the domain filter lists the new domains: ' + chips);
    assert(await page.locator('#viewToggle button[aria-pressed="true"]').getAttribute('data-view') === 'network', 'Network pressed');
    assert(await page.locator('#view').isHidden() && await page.locator('#fab').isHidden() && await page.locator('#searchBtn').isHidden(), 'the map replaces the board, its FAB and search');
    await wait(1500);
    await shot('11-network');
    await page.goBack();
    await wait(300);
    assert(await page.locator('#netview').isHidden() && await page.locator('.card').count() > 40, 'Back returns to the board');
    await page.click('#viewToggle button[data-view="network"]');
    await wait(300);
    assert(await page.locator('#netview').isVisible() && await mapFrame().evaluate(() => window.__brainmap.graph.nodes.length) === active, 'the map is kept, not reloaded');
  });

  await test('a stage changed on the map moves the card, through the exit-criteria gate', async () => {
    const f = mapFrame();
    await f.fill('#q', 'Dice Night');
    await f.press('#q', 'Enter');
    await f.waitForSelector('#sheet:not([hidden]) .seg[aria-label="Stage"]');
    await f.click('#sheet .seg[aria-label="Stage"] button:has-text("Done")');
    await page.waitForSelector('.sheet.in:has-text("isn\'t done yet")'); // the board's own gate, over the map
    await page.click('.sheet.in button:has-text("Move anyway")');
    await wait(400);
    assert((await boardApp('Dice Night')).stage === 'launched', 'card is in Launched');
    assert((await mapApp('dice-night')).stage === 'done', 'map shows it done');
    assert((await page.locator('#toasts').innerText()).includes('Dice Night launched'), 'launch toast with undo');
    await f.click('#sheet .seg[aria-label="Stage"] button:has-text("In progress")');
    await wait(400);
    assert((await boardApp('Dice Night')).stage === 'build', 'back in progress = Build');
  });

  await test('progress set on the map is kept until the card changes stage', async () => {
    const f = mapFrame();
    await f.evaluate(() => { const m = window.__brainmap; m.setStage(m.graph.byId.get('orbit-garden').index, 'building', 55); });
    await wait(200);
    assert((await boardApp('Orbit Garden')).progress === 55 && (await mapApp('orbit-garden')).progress === 55, 'manual progress saved on the board');
    await page.evaluate(() => window.slipway.getState()); // no-op
    await f.evaluate(() => { const m = window.__brainmap; m.setStage(m.graph.byId.get('orbit-garden').index, 'planned', 0); });
    await wait(300);
    const a = await boardApp('Orbit Garden');
    assert(a.stage === 'idea' && !('progress' in a), 'moving the card clears it');
  });

  await test('Details on the map opens the board page; edits there redraw the map', async () => {
    const f = mapFrame();
    await f.fill('#q', 'Hydra');
    await f.press('#q', 'Enter');
    await f.click('#sheet button:has-text("Details")');
    await page.waitForSelector('.page.in details[data-key="network"][open]');
    assert((await page.locator('.page.in details[data-key="network"] .chip.on').allTextContents()).join('|').includes('Jetpack Glance'), 'shared assets listed');
    await page.click('.page.in details[data-key="network"] .chip.on:has-text("Health Connect")');
    await page.selectOption('.page.in select[aria-label="Domain"]', 'productivity');
    await wait(300);
    const hy = await mapApp('hydra');
    assert(!hy.deps.includes('health-connect') && hy.domain === 'productivity', 'map follows the board: ' + JSON.stringify(hy.deps));
    await shot('12-network-panel');
    await page.goBack();
    await wait(300);
    assert(await page.locator('.page.in').count() === 0 && await page.locator('#netview').isVisible(), 'Back closes the page over the map');
  });

  await test('Show on network map selects the app; board shortcuts work from the map', async () => {
    await page.click('#viewToggle button[data-view="board"]');
    await page.locator('.card', { hasText: 'Shift Clock' }).click();
    await page.waitForSelector('.page.in');
    await page.click('.page.in details[data-key="network"] summary');
    await page.click('.page.in button:has-text("Show on network map")');
    await page.waitForFunction(() => { const m = document.querySelector('iframe.netframe').contentWindow.__brainmap; return m.selected >= 0 && m.graph.nodes[m.selected].id === 'shift-clock'; });
    assert(await page.locator('.page.in').count() === 0, 'page closed');
    await mapFrame().focus('#graph');
    await mapFrame().press('#graph', '2');
    await wait(300);
    assert(await page.locator('.nav-item.active[data-view="list"]').count() === 1 && await page.locator('#netview').isHidden(), '2 from the map opens Apps');
    await page.goBack();
    await wait(300);
  });

  await test('?view=network opens the map directly', async () => {
    await page.goto(base + '?view=network');
    await page.waitForSelector('body[data-ready]');
    await page.waitForFunction(() => document.querySelector('iframe.netframe')?.contentWindow?.__brainmap?.graph?.nodes?.length > 0);
    assert(await page.locator('#viewToggle button[aria-pressed="true"]').getAttribute('data-view') === 'network', 'network view');
    await page.click('#viewToggle button[data-view="board"]');
    await page.waitForSelector('.card');
  });

  // ---- Schedule view: Team Scheduler (Compose, compiled to WebAssembly) on the board's own data ----
  const schedReady = () => page.waitForFunction(() => document.querySelector('iframe.schedframe')?.contentDocument?.documentElement?.classList.contains('ready'), null, { timeout: 60000 });
  const schedBoard = () => page.evaluate(() => JSON.parse(window.slipwaySchedule.read()));
  const priorities = () => page.evaluate(() => Object.fromEntries(window.slipway.getState().apps.map(a => [a.id, a.priority])));

  await test('top-bar toggle opens Schedule on the same data', async () => {
    await page.click('#viewToggle button[data-view="schedule"]');
    await schedReady();
    await wait(2500); // first frame of the week grid
    assert(await page.locator('#viewToggle button[aria-pressed="true"]').getAttribute('data-view') === 'schedule', 'Schedule pressed');
    assert(await page.locator('#schedview').isVisible() && await page.locator('#view').isHidden() && await page.locator('#fab').isHidden(), 'Schedule replaces the board and its FAB');
    const b = await schedBoard();
    const state = await page.evaluate(() => window.slipway.getState());
    const active = state.apps.filter(a => !a.archived);
    assert(b.tasks.length === active.length && active.every(a => b.tasks.some(t => t.id === 'app-' + a.id && t.title === a.name)), 'every active app is a task');
    assert(state.settings.team.every(n => b.members.some(m => m.name === n && m.kind === 'AI_AGENT')), 'the AI team are agents');
    assert(b.members[0].role === 'OWNER', 'with the owner');
    await shot('13-schedule');
  });

  await test('a task saved in Schedule changes its app; Back closes Schedule\'s sheet first', async () => {
    const before = await priorities();
    await page.mouse.click(99, 640); // the first card in the backlog: the most urgent app
    await wait(1200);
    assert((await page.evaluate(() => history.state))?.ov, 'the open sheet holds a history entry');
    await shot('14-schedule-task');
    await page.goBack();
    await wait(1000);
    assert(await page.locator('#schedview').isVisible() && (await page.evaluate(() => history.state))?.tab === 'schedule', 'Back closed the sheet, Schedule still showing');
    await page.mouse.click(99, 640);
    await wait(1200);
    await page.mouse.click(252, 497); // P2 Medium
    await wait(300);
    await page.mouse.click(360, 128); // Save
    await wait(1200);
    const after = await priorities();
    const changed = Object.keys(after).filter(id => after[id] !== before[id]);
    assert(changed.length === 1 && before[changed[0]] === 1 && after[changed[0]] === 3, 'P0 → P2 in Schedule is P1 → P3 on the board: ' + JSON.stringify(changed.map(id => [before[id], after[id]])));
    const stored = await page.evaluate(() => window.slipway.getState().schedule);
    assert(stored?.board?.members?.length && stored.sync[changed[0]]?.priority === 3, "Schedule's own data is kept in the board's store");
    await page.evaluate(async (id) => { const { update } = await import('./js/store.js'); update(s => { s.apps.find(a => a.id === id).priority = 1; }); }, changed[0]);
  });

  await test('an agent\'s skills come from a dropdown, several at once, plus a custom one', async () => {
    const claudeSkills = async () => (await schedBoard()).members.find(m => m.name === 'Claude').skills;
    assert((await claudeSkills()).length === 0, 'the AI team starts without skills');
    await page.mouse.click(362, 735); // Studio tab
    await wait(1200);
    await page.mouse.move(200, 400);
    await page.mouse.wheel(0, 900); // down to the team
    await wait(1200);
    await page.mouse.click(95, 600); // Claude
    await wait(1500);
    await page.mouse.click(206, 328); // the Skills dropdown
    await wait(1000);
    await page.mouse.click(86, 136); // Coding
    await wait(400);
    await page.mouse.click(86, 424); // Prompt engineering (the menu stays open)
    await wait(600);
    await shot('15-schedule-skills');
    await page.mouse.click(86, 617); // Custom skill…
    await wait(1000);
    await page.keyboard.type('Video  Editing');
    await page.keyboard.press('Enter');
    await wait(800);
    await page.mouse.click(357, 741); // Save
    await wait(1500);
    const skills = await claudeSkills();
    assert(JSON.stringify(skills) === JSON.stringify(['coding', 'prompt engineering', 'video editing']), 'saved as tags: ' + JSON.stringify(skills));
    const stored = await page.evaluate(() => window.slipway.getState().schedule.board.members.find(m => m.name === 'Claude').skills);
    assert(stored.includes('video editing'), "kept in the board's store");
    await page.goBack(); // closes the Studio tab, not Schedule
    await wait(1000);
    assert(await page.locator('#schedview').isVisible() && (await page.evaluate(() => history.state))?.tab === 'schedule', 'back on the week');
  });

  await test('a change on the board reaches Schedule; leaving and coming back keeps it', async () => {
    await page.evaluate(() => {
      const host = window.slipwaySchedule;
      window.__reads = 0;
      const read = host.read;
      host.read = () => { window.__reads++; return read(); };
    });
    await page.evaluate(async () => {
      const { update } = await import('./js/store.js');
      update(s => { s.apps.find(a => a.name === 'Hydra').name = 'Hydra Pro'; });
    });
    await wait(800);
    assert(await page.evaluate(() => window.__reads) >= 1, 'Schedule read the board again');
    assert((await schedBoard()).tasks.some(t => t.title === 'Hydra Pro'), 'renamed task');
    await page.evaluate(async () => { const { update } = await import('./js/store.js'); update(s => { s.apps.find(a => a.name === 'Hydra Pro').name = 'Hydra'; }); });
    await page.click('#viewToggle button[data-view="board"]');
    await wait(300);
    assert(await page.locator('#schedview').isHidden() && await page.locator('.card').count() > 40, 'board again');
    await page.click('#viewToggle button[data-view="schedule"]');
    await wait(500);
    assert(await page.locator('#schedview').isVisible() && await page.locator('iframe.schedframe').count() === 1, 'the same Schedule, not reloaded');
    await page.goBack();
    await wait(300);
    assert(await page.locator('#schedview').isHidden(), 'Back leaves Schedule');
  });

  await test('?view=schedule opens Schedule; schedule/ on its own moves into Slipway', async () => {
    await page.goto(base + 'schedule/index.html');
    await page.waitForSelector('body[data-ready]');
    await page.waitForFunction(() => document.querySelector('#viewToggle button[aria-pressed="true"]')?.dataset.view === 'schedule');
    await schedReady();
    await page.click('#viewToggle button[data-view="board"]');
    await page.waitForSelector('.card');
  });

  await test('settings: theme switch + stage editor', async () => {
    await page.click('.nav-item[data-view="settings"]');
    await page.waitForSelector('.group');
    await page.click('.seg button:has-text("Dark")');
    await wait(200);
    assert(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark theme');
    await page.click('text=Stages & exit criteria');
    await page.waitForSelector('.stage-edit');
    assert(await page.locator('.stage-edit').count() === 5, 'five stages editable');
    await shot('10-stage-editor');
    await page.goBack();
    await wait(300);
  });

  let backup;
  await test('backup export produces a full JSON file', async () => {
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Back up now')]);
    backup = path.join(require('os').tmpdir(), 'slipway-test-backup.json');
    await dl.saveAs(backup);
    const data = JSON.parse(fs.readFileSync(backup, 'utf8'));
    assert(data.app === 'slipway' && data.apps.length === 48, 'backup has 48 apps');
    assert(data.domains.length === 21 && data.deps.length === 46, 'backup keeps the domains and shared assets');
  });

  await test('restore (replace) from backup after erasing', async () => {
    await page.click('text=Erase all data');
    await page.click('.sheet.in .btn.danger');
    await wait(400);
    let state = await page.evaluate(() => window.slipway.getState());
    assert(state.apps.length === 0, 'erased');
    await page.click('.nav-item[data-view="settings"]');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('text=Restore from backup')]);
    await chooser.setFiles(backup);
    await page.waitForSelector('.sheet.in');
    await page.click('.sheet.in .btn.primary'); // Replace all
    await wait(500);
    state = await page.evaluate(() => window.slipway.getState());
    assert(state.apps.length === 48, 'restored 48 apps');
    assert(state.domains.length === 21 && state.apps.find(a => a.name === 'Hydra').deps.includes('glance'), 'network fields restored');
  });

  await test('works offline after first load (service worker)', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await page.waitForSelector('body[data-ready]');
    await ctx.setOffline(true);
    await page.reload();
    await page.waitForSelector('body[data-ready]', { timeout: 8000 });
    await page.click('.nav-item[data-view="board"]');
    assert(await page.locator('.card').count() > 10, 'board renders offline');
    await page.click('#viewToggle button[data-view="schedule"]');
    await schedReady();
    await page.click('#viewToggle button[data-view="board"]');
    await ctx.setOffline(false);
  });

  // ---- v1.1 additions: GitHub, assigned to, due badges, file paths, card badges, PM verification ----
  const appState = (name) => page.evaluate((n) => window.slipway.getState().apps.find(a => a.name === n), name);
  const card = (name) => page.locator('.card', { has: page.locator('.title', { hasText: name }) });
  const openApp = async (name) => { await card(name).click(); await page.waitForSelector('.page'); await wait(200); };
  const openPanel = async (key) => {
    const d = page.locator(`.page details[data-key="${key}"]`);
    if (!(await d.evaluate(el => el.open))) await d.locator('> summary').click();
    await d.scrollIntoViewIfNeeded();
  };
  const closePage = async () => { await page.goBack(); await page.waitForSelector('.page', { state: 'detached' }); await wait(150); };

  await test('GitHub URL and file paths are plain-text fields that persist (no links)', async () => {
    await page.click('.nav-item[data-view="board"]');
    await openApp('Sprout Log');
    await openPanel('repo');
    await page.fill('[aria-label="GitHub repository URL"]', 'https://github.com/platypus-apps/sprout-log');
    await page.fill('[aria-label="File paths"]', '~/AndroidStudioProjects/SproutLog\n~/Design/sprout.fig');
    await page.locator('[aria-label="File paths"]').blur();
    await page.waitForFunction(() => window.slipway.getState().apps.find(a => a.name === 'Sprout Log').filePath.includes('sprout.fig'));
    assert(await page.locator('.page details[data-key="repo"] a').count() === 0, 'no links in the repository panel');
    await shot('11-repo-files');
    await closePage();
    const line = card('Sprout Log').locator('.card-line').first();
    assert((await line.textContent()).includes('github.com/platypus-apps/sprout-log'), 'repo shown on the card');
    assert(await card('Sprout Log').locator('a').count() === 0, 'card has no links');
    await page.reload();
    await page.waitForSelector('body[data-ready]');
    const a = await appState('Sprout Log');
    assert(a.github === 'https://github.com/platypus-apps/sprout-log', 'github persisted: ' + a.github);
    assert(a.filePath === '~/AndroidStudioProjects/SproutLog\n~/Design/sprout.fig', 'file paths persisted');
  });

  await test('assigned to: free text + roster chips, shown as badges', async () => {
    await page.click('.nav-item[data-view="board"]');
    await openApp('Sprout Log');
    await openPanel('details');
    await page.fill('[aria-label="Assigned to"]', 'Claude, Codex');
    await page.click('.page .chip:has-text("Grok")');
    await page.waitForFunction(() => window.slipway.getState().apps.find(a => a.name === 'Sprout Log').assignedTo === 'Claude, Codex, Grok');
    await closePage();
    const who = await card('Sprout Log').locator('.tag.who').allTextContents();
    assert(JSON.stringify(who) === JSON.stringify(['Claude', 'Codex', 'Grok']), 'assignee badges: ' + who);
  });

  await test('due date picker: overdue / due soon / on track colour badges', async () => {
    const pick = async (fn) => {
      await card('Sprout Log').focus();
      await page.keyboard.press('Shift+F10');
      await page.click('.menu button:has-text("Due date…")');
      await page.waitForSelector('.sheet.in input[type="date"]');
      await fn();
      await page.click('.sheet.in .btn.primary:has-text("Save")');
      await wait(300);
      return card('Sprout Log').locator('.tag:has(svg)', { hasText: /due|overdue/ }).first();
    };
    let tag = await pick(() => page.fill('.sheet.in input[type="date"]', '2020-01-15'));
    assert(await tag.evaluate(el => el.classList.contains('bad')), 'overdue is red');
    assert((await tag.getAttribute('title')) === 'Overdue', 'overdue title');
    tag = await pick(() => page.click('.sheet.in .chip:has-text("+3 days")'));
    assert(await tag.evaluate(el => el.classList.contains('warn')), 'due soon is amber');
    tag = await pick(() => page.click('.sheet.in .chip:has-text("+1 month")'));
    assert(await tag.evaluate(el => el.classList.contains('good')), 'on track is green');
    assert((await tag.getAttribute('title')) === 'On track', 'on track title');
    await openApp('Sprout Log');
    await openPanel('details');
    assert(await page.locator('.page .due-line .tag.good:has-text("On track")').count() === 1, 'status badge next to the picker');
    await shot('12-due-assignee');
    await closePage();
  });

  await test('card badges: P1–P3 priority and one badge per platform', async () => {
    await openApp('Sprout Log');
    await openPanel('details');
    await page.click('.page .seg button:has-text("Normal")');
    await page.click('.page .chip:has-text("iOS")');
    await page.click('.page .chip:has-text("Web")');
    await wait(200);
    await closePage();
    const c = card('Sprout Log');
    assert(await c.locator('.tag.p3:has-text("P3")').count() === 1, 'P3 badge');
    const platforms = await c.locator('.tag.outline').allTextContents();
    assert(['Android', 'iOS', 'Web'].every(p => platforms.includes(p)), 'platform badges: ' + platforms);
    assert(await card('Flashdeck').locator('.tag.p1:has-text("P1")').count() === 1, 'P1 badge still shown');
  });

  await test('PM verification: pass/fail toggle with notes, badge and devlog', async () => {
    await openApp('Sprout Log');
    await openPanel('verify');
    await page.click('.page [data-verify="pass"]');
    await page.waitForFunction(() => window.slipway.getState().apps.find(a => a.name === 'Sprout Log').verification.status === 'pass');
    let v = (await appState('Sprout Log')).verification;
    assert(v.at > 0 && v.stage === 'idea', 'approval time + stage recorded');
    await page.fill('.page [aria-label="Verification notes"]', 'Build pass approved on Pixel 6a');
    await page.locator('.page [aria-label="Verification notes"]').blur();
    await page.waitForFunction(() => window.slipway.getState().apps.find(a => a.name === 'Sprout Log').verification.notes.includes('Pixel 6a'));
    await page.click('.page [data-verify="pass"]'); // tap again clears
    await page.waitForFunction(() => window.slipway.getState().apps.find(a => a.name === 'Sprout Log').verification.status === '');
    await page.click('.page [data-verify="fail"]');
    await page.waitForFunction(() => window.slipway.getState().apps.find(a => a.name === 'Sprout Log').verification.status === 'fail');
    v = (await appState('Sprout Log')).verification;
    assert(v.notes === 'Build pass approved on Pixel 6a', 'notes kept across toggles');
    await shot('13-verification');
    await openPanel('log');
    assert(await page.locator('.page .tl-item.bad:has-text("PM verification: Fail")').count() === 1, 'devlog entry');
    await closePage();
    assert(await card('Sprout Log').locator('.tag.bad:has-text("PM fail")').count() === 1, 'fail badge on card');
    assert(await card('Hydra').locator('.tag.good:has-text("PM pass")').count() === 1, 'sample pass badge on card');
  });

  await test('filters, search and bulk assign use the new fields', async () => {
    await page.click('#filterBtn');
    await page.click('.sheet.in .chip:has-text("Grok")');
    await page.click('.sheet.in .btn.primary');
    await wait(200);
    const names = await page.locator('.card .title').allTextContents();
    assert(names.length && names.every(n => ['Sprout Log', 'Shift Clock', 'Dice Night'].includes(n)), 'Grok filter: ' + names);
    await page.click('#filterbar .chip:has-text("Clear")');
    await page.click('#searchBtn');
    await page.fill('#searchInput', 'sprout.fig');
    await wait(300);
    assert(JSON.stringify(await page.locator('.card .title').allTextContents()) === '["Sprout Log"]', 'search finds file paths');
    await page.click('#searchBtn'); // close
    await wait(200);
    assert(await page.locator('.card').count() > 10, 'search cleared');
    await page.click('.nav-item[data-view="list"]');
    await page.waitForSelector('.lrow');
    await page.click('.list-tools .chip:has-text("Select")');
    await page.locator('.lrow', { hasText: 'Tab Splitter' }).click();
    await page.locator('.lrow', { hasText: 'Lo-fi Timer' }).click();
    await page.click('.bulkbar [aria-label="Assign to"]');
    await page.click('.sheet.in .chip:has-text("Lovable")');
    await page.click('.sheet.in .btn.primary');
    await wait(300);
    assert((await appState('Tab Splitter')).assignedTo === 'Lovable' && (await appState('Lo-fi Timer')).assignedTo === 'Lovable', 'bulk assigned');
    await page.selectOption('.list-tools select[aria-label="Group"]', 'assignee');
    const heads = await page.locator('.list-group-h').allTextContents();
    assert(heads.some(t => t.startsWith('Lovable')) && heads.some(t => t.startsWith('Unassigned')), 'grouped by assignee: ' + heads);
    await page.selectOption('.list-tools select[aria-label="Group"]', 'stage');
  });

  await test('CSV keeps its columns and appends the new ones', async () => {
    await page.click('.nav-item[data-view="settings"]');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Export spreadsheet (CSV)')]);
    const file = path.join(require('os').tmpdir(), 'slipway-test.csv');
    await dl.saveAs(file);
    const head = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').split('\n')[0].split(',');
    assert(head[0] === 'Name' && head[21] === 'Revenue/mo', 'original 22 columns unchanged');
    assert(JSON.stringify(head.slice(22)) === JSON.stringify(['Due status', 'Assigned to', 'GitHub', 'File paths', 'PM verification', 'Verified at', 'Verification notes', 'Domain', 'Shared assets']), 'new columns: ' + head.slice(22));
    const hydra = fs.readFileSync(file, 'utf8').split('\n').find(l => l.startsWith('Hydra,'));
    assert(hydra.endsWith(',Productivity & tools,Jetpack Glance; Room database; Reminder engine'), 'Hydra domain and assets, as edited on its page: ' + hydra.slice(-90));
  });

  await test('a backup from before these fields still restores', async () => {
    const old = JSON.parse(fs.readFileSync(backup, 'utf8'));
    for (const a of old.apps) { delete a.github; delete a.assignedTo; delete a.filePath; delete a.verification; delete a.domain; delete a.deps; delete a.next; delete a.progress; }
    delete old.settings.team; delete old.settings.dueSoonDays; delete old.domains; delete old.deps;
    for (const k of ['assignee', 'verification', 'github', 'files']) delete old.settings.cardFields[k];
    const file = path.join(require('os').tmpdir(), 'slipway-test-v100.json');
    fs.writeFileSync(file, JSON.stringify(old));
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('text=Restore from backup')]);
    await chooser.setFiles(file);
    await page.waitForSelector('.sheet.in');
    await page.click('.sheet.in .btn.primary'); // Replace all
    await wait(500);
    const state = await page.evaluate(() => window.slipway.getState());
    assert(state.apps.length === 48, '48 apps');
    assert(state.domains.length === 0 && state.deps.length === 0 && state.apps.every(a => !('domain' in a) && !('deps' in a)), 'network fields stay optional');
    assert(state.apps.every(a => a.github === '' && a.assignedTo === '' && a.filePath === '' && a.verification.status === ''), 'defaults filled');
    assert(state.settings.team.length === 4 && state.settings.dueSoonDays === 7, 'settings defaults filled');
    await page.click('.nav-item[data-view="board"]');
    assert(await page.locator('.card').count() > 10, 'board renders');
    await page.click('#viewToggle button[data-view="network"]');
    await wait(600);
    const map = await mapFrame().evaluate(() => ({ n: window.__brainmap.graph.nodes.length, domains: window.__brainmap.data.domains.map(d => d.name) }));
    assert(map.n === 47 && map.domains.join() === 'No domain', 'a board without domains still maps: ' + JSON.stringify(map));
    await page.click('#viewToggle button[data-view="board"]');
  });

  // ---- Contract with the Android wrapper (window.SlipwayNative bridge) ----
  const nctx = await browser.newContext({ ...devices['Pixel 7'], acceptDownloads: true });
  await nctx.addInitScript(() => {
    window.__calls = [];
    window.SlipwayNative = {
      saveFile: (n, m, c) => window.__calls.push(['saveFile', n, m, c.length, c.slice(0, 20)]),
      share: (t, x) => window.__calls.push(['share', t, x.slice(0, 40)]),
      vibrate: (ms) => window.__calls.push(['vibrate', ms]),
      setTheme: (bg, light) => window.__calls.push(['setTheme', bg, light]),
      version: () => '1.0.0',
    };
  });
  const np = await nctx.newPage();
  np.on('pageerror', e => errors.push('native ctx: ' + e.message));
  await np.goto(base + '?share=1&title=Plant%20Doctor&text=Diagnose%20sick%20houseplants%20from%20a%20photo');
  await np.waitForSelector('body[data-ready]');
  const calls = () => np.evaluate(() => window.__calls);

  await test('native: theme is pushed to the system bars, no service worker', async () => {
    assert((await calls()).some(c => c[0] === 'setTheme'), 'setTheme called');
    assert(!(await np.evaluate(() => navigator.serviceWorker.getRegistrations().then(r => r.length))), 'no SW in wrapper');
  });

  await test('native: shared text becomes a new-app sheet after onboarding', async () => {
    assert(await np.locator('.sheet.in').count() === 0, 'no sheet over onboarding');
    await np.click('text=Start my pipeline'); // the pending share opens once set up
    await np.waitForSelector('.sheet.in input[placeholder="App name"]');
    await np.waitForTimeout(350);
    assert(await np.inputValue('.sheet.in input[placeholder="App name"]') === 'Plant Doctor', 'name prefilled');
    await np.click('.sheet.in .sheet-foot .btn.primary');
    await np.waitForTimeout(300);
    assert(await np.locator('.card', { hasText: 'Plant Doctor' }).count() === 1, 'idea created');
  });

  await test('native: backup + share go through the bridge, launch shortcuts work', async () => {
    await np.click('.nav-item[data-view="settings"]');
    await np.click('text=Back up now');
    const save = (await calls()).find(c => c[0] === 'saveFile');
    assert(save && /^slipway-backup-.*\.json$/.test(save[1]) && save[2] === 'application/json', 'saveFile(json)');
    await np.click('text=Share pipeline as text');
    assert((await calls()).some(c => c[0] === 'share' && c[2].includes('pipeline')), 'share called');
    await np.evaluate(() => window.slipway.launch('focus'));
    await np.waitForTimeout(200);
    assert(await np.locator('.nav-item.active[data-view="focus"]').count() === 1, 'focus shortcut');
    await np.evaluate(() => window.slipway.launch('new'));
    await np.waitForSelector('.sheet.in input[placeholder="App name"]');
    assert(typeof (await np.evaluate(() => typeof window.slipwayFlush)) === 'string', 'flush hook');
  });
  await nctx.close();

  await test('no console errors', async () => {
    assert(errors.length === 0, errors.join(' | '));
  });

  await browser.close();
  server.close();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
