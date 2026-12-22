// End-to-end checks of Relay's screens, in a real browser (Playwright's Chromium):
//   npm run test:relay
// The top bar on a narrow phone, writing and reading notes, comments, spaces,
// search, two versions of a note, text that must not be trusted, and the
// panel on an app's page. What is stored is checked in e2e.mjs.
import { addNotes, assert, backUp, base, board, inRelay, noErrors, phone, restore, run, same, settings, toasts, until, waitToast } from './browser.mjs';

const go = async (page, view = 'relay') => { await page.click(`#viewToggle [data-view="${view}"]`); if (view === 'relay') await page.waitForSelector('.relay'); };
const row = (page, text) => page.locator('.relay .rl-row', { hasText: text });
const titles = (page) => page.locator('.relay .rl-row .nm').allInnerTexts();
/** The page on top. */
const top = (page) => page.locator('.page.in').last();
const settled = (page) => page.waitForTimeout(320); // pages slide in and out
async function openRow(page, text) { await row(page, text).first().click(); await page.waitForSelector('.page.in .rl-text'); await settled(page); }
async function back(page) { await page.goBack(); await settled(page); }
async function menu(page, item) { await top(page).locator('[aria-label="More"]').click(); await page.click(`.sheet.in .menu button:has-text("${item}")`); await settled(page); }
const badge = (page) => page.locator('#viewToggle [data-view="relay"]').getAttribute('aria-label');
/** A note that was changed here and by Claude, from the same version. */
const splitNote = (page) => inRelay(page, ({ relay, create, edit, mergeRecord, me }) => {
  const claude = { ...me, by: relay.book.people.find(p => p.name === 'Claude').id, entered: me.by, how: 'pasted' };
  const n = create('note', { title: 'Pricing', body: 'Free\nPro 2.99\nFamily later' }, me);
  return relay.save({ records: [mergeRecord(edit(n, { body: 'Free, no ads\nPro 2.99\nFamily later' }, me), edit(n, { title: 'Prices', body: 'Free\nPro 4.99\nFamily later' }, claude))] });
});

const tests = {
  'the top bar fits on a phone, with the timer too, and every segment has a name': async () => {
    for (const width of [360, 412]) {
      const p = await phone({ size: { width, height: 760 } });
      await addNotes(p.page, [['One', 'x']]);
      await inRelay(p.page, ({ relay }) => relay.save({ unread: [relay.book.live('note')[0].id] }));
      // DejaVu Sans is about as wide as a phone's font gets.
      for (const [timer, font] of [[0, ''], [59 * 60e3, ''], [11 * 3600e3, ''], [0, 'DejaVu Sans'], [11 * 3600e3, 'DejaVu Sans']]) {
        await p.page.evaluate((f) => { document.body.style.fontFamily = f && `"${f}"`; }, font);
        await p.page.evaluate(async (ms) => { const s = await import('/js/store.js'); s.update((x) => { x.apps[0].time.running = ms ? Date.now() - ms : null; }); }, timer);
        for (const view of ['board', 'network', 'schedule', 'relay', 'list', 'insights', 'settings', 'focus']) {
          await p.page.evaluate((v) => window.slipway.navigate(v), view);
          await p.page.waitForTimeout(60);
          const seen = await p.page.evaluate(() => {
            const shown = (e) => e.getClientRects().length > 0;
            const parts = [document.querySelector('.topbar-title'), ...document.querySelectorAll('#viewToggle > button, .topbar-actions > *')].filter(shown).map((e) => { const r = e.getBoundingClientRect(); return { what: e.getAttribute('aria-label') || e.className, left: r.left, right: r.right }; });
            const title = document.getElementById('viewTitle');
            const level = [...document.querySelectorAll('#viewToggle, .topbar-actions > *')].filter(shown).map((e) => { const r = e.getBoundingClientRect(); return (r.top + r.bottom) / 2; });
            return { parts, level: Math.max(...level) - Math.min(...level), cut: shown(title) && title.scrollWidth > title.clientWidth + 1, wide: document.documentElement.scrollWidth, title: shown(title) && title.scrollWidth <= title.clientWidth + 1, named: [...document.querySelectorAll('#viewToggle > button')].map(b => b.getAttribute('aria-label')), pressed: document.querySelector('#viewToggle [aria-pressed="true"]')?.dataset.view };
          });
          const where = `${view} at ${width} px, timer ${timer / 60e3} min${font && `, in ${font}`}`;
          assert(seen.wide <= width && seen.parts.every(x => x.left >= 0 && x.right <= width + 0.5), `${where}: off the screen: ${JSON.stringify(seen.parts)}`);
          assert(seen.parts.every((x, i) => !i || x.left >= seen.parts[i - 1].right - 1.5), `${where}: on top of each other: ${JSON.stringify(seen.parts)}`);
          same(seen.named, ['Board', 'Network', 'Schedule', 'Relay, 1 needs you'], where);
          assert(seen.level < 1.5, `${where}: not on one line`);
          assert(!seen.cut, `${where}: the title is cut off`);
          // The title gives way only to a timer, and then the pressed segment or the bottom bar says where you are.
          if (!timer) assert(seen.title, `${where}: no title`);
          if (['board', 'network', 'schedule', 'relay'].includes(view)) same(seen.pressed, view, where);
        }
      }
      p.errors = p.errors.filter(e => !/wasm|WebAssembly|ArrayBuffer/.test(e)); // the test server's file type for Schedule
      noErrors(p);
    }
  },

  'write a note with help from the buttons, for someone, about an app, in a new private space': async () => {
    const p = await phone();
    await go(p.page);
    await p.page.waitForSelector('.relay :text("No notes yet")');
    same(await p.page.locator('#fab').getAttribute('aria-label'), 'New note');
    await p.page.click('#fab');
    await p.page.fill('.rl-editor .rl-title', 'Launch');
    await p.page.press('.rl-editor .rl-title', 'Enter');
    await p.page.click('.rl-tools [aria-label="Checklist"]');
    await p.page.keyboard.type('record');
    await p.page.keyboard.press('Enter');
    await p.page.keyboard.type('write');
    await p.page.keyboard.press('Enter');
    await p.page.keyboard.press('Enter');
    await p.page.keyboard.type('then rest');
    same(await p.page.inputValue('.rl-field'), '- [ ] record\n- [ ] write\nthen rest');
    await p.page.click('.rl-editor [aria-label^="For"]');
    for (const name of ['Grok', 'Claude']) await p.page.click(`.sheet.in .chip:text-is("${name}")`);
    await p.page.click('.sheet.in .btn:text-is("Done")'); await settled(p.page);
    await p.page.click('.rl-editor [aria-label^="App"]');
    await p.page.fill('.sheet.in input', 'hydr'); await p.page.click('.sheet.in .menu button:has-text("Hydra")'); await settled(p.page);
    await p.page.click('.rl-editor [aria-label^="Space"]'); await p.page.click('.sheet.in :text("New space…")'); await settled(p.page);
    await p.page.fill('.sheet.in input.input', 'Clients'); await p.page.click('.sheet.in .switch'); await p.page.click('.sheet.in .btn.primary'); await settled(p.page);
    same(await p.page.locator('.rl-editor .rl-about .chip').evaluateAll(l => l.map(x => x.getAttribute('aria-label'))), ['For: To Grok, Claude', 'App: Hydra', 'Space: Clients', 'Written by: By you']);
    await p.page.click('.rl-editor .btn:text-is("Save")'); await settled(p.page);
    await p.page.reload(); await p.page.waitForSelector('body[data-ready]'); await go(p.page);
    const said = await row(p.page, 'Launch').innerText();
    assert(said.includes('You · Hydra · to Grok, Claude') && said.includes('Clients'), said);
    const kept = await inRelay(p.page, ({ relay, dataOf }) => { const r = relay.book.live('note')[0]; return { d: dataOf(r), secret: relay.book.isPrivate(r), drafts: relay.drafts.size, n: relay.book.live('note').length }; });
    assert(kept.secret && kept.d.app.name === 'Hydra' && kept.d.to.length === 2 && kept.drafts === 0 && kept.n === 1, JSON.stringify(kept));
    noErrors(p);
  },

  'what is being typed survives closing the app, and can be continued or thrown away': async () => {
    const p = await phone();
    await go(p.page);
    await p.page.click('#fab');
    await p.page.fill('.rl-field', 'half a thought');
    await p.page.evaluate(() => window.slipwayFlush()); // what the Android app calls when it goes to the background
    await p.page.reload(); await p.page.waitForSelector('body[data-ready]'); await go(p.page);
    await p.page.click('.rl-row[data-draft]'); await settled(p.page);
    same(await p.page.inputValue('.rl-field'), 'half a thought');
    await p.page.fill('.rl-field', 'a whole thought');
    await back(p.page);
    await waitToast(p.page, 'Kept as a draft');
    await p.page.click('.rl-row[data-draft]'); await settled(p.page);
    await p.page.click('.rl-editor .btn:text-is("Save")'); await settled(p.page);
    same([await titles(p.page), await p.page.locator('[data-draft]').count()], [['a whole thought'], 0]);
    // An edit that was left: the note says so, and its boxes wait.
    await inRelay(p.page, ({ relay, edit, me }) => relay.save({ records: [edit(relay.book.live('note')[0], { body: '- [ ] box' }, me)] }));
    await openRow(p.page, 'box');
    await top(p.page).locator('[aria-label="Edit"]').click(); await settled(p.page);
    await p.page.fill('.rl-field', '- [ ] box\n- [ ] two');
    await back(p.page);
    assert(await top(p.page).locator('.md input').isDisabled(), 'no ticking under an unsaved edit');
    await top(p.page).locator('.btn:text-is("Discard")').click();
    assert(await top(p.page).locator('.md input').isEnabled());
    // Nothing changed, nothing kept.
    await top(p.page).locator('[aria-label="Edit"]').click(); await settled(p.page); await back(p.page);
    same(await inRelay(p.page, ({ relay }) => [relay.drafts.size, relay.book.live('note')[0].versions.length]), [0, 2]);
    noErrors(p);
  },

  'boxes are ticked while reading, in the note and in a comment, and open sections stay open': async () => {
    const p = await phone();
    await addNotes(p.page, [['List', 'Intro\n\n<details>\n<summary>More</summary>\n\n- [ ] inside\n- [ ] other\n\n</details>\n\n1. [ ] last']]);
    await go(p.page); await openRow(p.page, 'List');
    await p.page.click('.md summary');
    await p.page.click('.md input[aria-label="inside"]');
    await p.page.click('.md input[aria-label="last"]');
    assert(await p.page.locator('.md details').evaluate(d => d.open), 'still open');
    same(await p.page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'last', 'the focus stays');
    await p.page.fill('.rl-composer textarea', '- [ ] in a comment'); await p.page.click('text=Add comment');
    await p.page.click('.rl-comment input');
    await p.page.evaluate(() => window.slipwayFlush());
    await p.page.reload(); await p.page.waitForSelector('body[data-ready]');
    same(await inRelay(p.page, ({ relay, dataOf }) => relay.book.live('note', 'comment').map(r => dataOf(r).body)), ['Intro\n\n<details>\n<summary>More</summary>\n\n- [x] inside\n- [ ] other\n\n</details>\n\n1. [x] last', '- [x] in a comment']);
    noErrors(p);
  },

  "comments: someone else's words say who pasted them; edit, delete and undo": async () => {
    const p = await phone();
    await addNotes(p.page, [['Plan', 'x']]);
    await go(p.page); await openRow(p.page, 'Plan');
    await p.page.fill('.rl-composer textarea', 'Use Room');
    await p.page.click('.rl-composer .chip'); await p.page.click('.sheet.in .chip:text-is("Grok")'); await settled(p.page);
    // Left half way: it is still there.
    await back(p.page); await openRow(p.page, 'Plan');
    same([await p.page.inputValue('.rl-composer textarea'), await p.page.locator('.rl-composer .chip').innerText()], ['Use Room', 'By Grok']);
    await p.page.click('text=Add comment');
    assert((await p.page.locator('.rl-comment .rl-by').innerText()).startsWith('Grok, pasted by you ·'));
    same([await p.page.inputValue('.rl-composer textarea'), await p.page.locator('.rl-composer .chip').innerText()], ['', 'By you']);
    await p.page.click('[aria-label="Comment options"]'); await p.page.click('.sheet.in button:has-text("Edit")'); await settled(p.page);
    await p.page.fill('.sheet.in textarea', 'Use Room 3'); await p.page.click('.sheet.in .btn.primary'); await settled(p.page);
    const by = await p.page.locator('.rl-comment .rl-by').innerText();
    assert(by.startsWith('Grok, pasted by you ·') && by.includes('edited by you'), by);
    // What it said before is kept, and can come back.
    await p.page.click('[aria-label="Comment options"]'); await p.page.click('.sheet.in button:has-text("Earlier versions")'); await settled(p.page);
    await top(p.page).locator('.rl-row').nth(1).click(); await settled(p.page);
    same(await top(p.page).locator('.md').innerText(), 'Use Room');
    await top(p.page).locator('text=Bring back this text').click(); await settled(p.page); await back(p.page);
    same(await p.page.locator('.rl-comment .md').innerText(), 'Use Room');
    await p.page.click('[aria-label="Comment options"]'); await p.page.click('.sheet.in button:has-text("Delete")'); await settled(p.page);
    same(await p.page.locator('.rl-comment').count(), 0);
    await p.page.click('.toast button:has-text("Undo")');
    same(await p.page.locator('.rl-comment .md').innerText(), 'Use Room');
    noErrors(p);
  },

  'unread, pinned, deleted and undone, and an earlier version brought back': async () => {
    const p = await phone();
    await addNotes(p.page, [['Alpha', 'one'], ['Bravo', 'two'], ['Delta', 'three']]);
    await inRelay(p.page, ({ relay, edit, byTitle, me }) => relay.save({ records: [edit(byTitle('Alpha'), { body: 'one, changed' }, me)] }));
    await go(p.page); await openRow(p.page, 'Bravo'); await menu(p.page, 'Mark as unread');
    same(await badge(p.page), 'Relay, 1 needs you');
    assert((await p.page.locator('.relay .sec-h').first().innerText()).includes('Needs you') && (await titles(p.page))[0] === 'Bravo');
    await openRow(p.page, 'Bravo'); await back(p.page);
    same(await badge(p.page), 'Relay', 'opening it reads it');
    await openRow(p.page, 'Delta'); await menu(p.page, 'Pin'); await back(p.page);
    same((await titles(p.page))[0], 'Delta');
    await openRow(p.page, 'Alpha'); await menu(p.page, 'Earlier versions');
    await p.page.locator('.page.in .rl-row').nth(1).click(); await settled(p.page);
    same(await top(p.page).locator('.md').innerText(), 'one');
    await top(p.page).locator('text=Bring back this text').click(); await settled(p.page);
    same(await p.page.locator('.page.in .list-rows .rl-row').count(), 3);
    await back(p.page);
    same(await top(p.page).locator('.md').innerText(), 'one');
    await menu(p.page, 'Delete');
    same((await titles(p.page)).sort(), ['Bravo', 'Delta']);
    await p.page.click('.toast button:has-text("Undo")');
    same((await titles(p.page)).sort(), ['Alpha', 'Bravo', 'Delta']);
    noErrors(p);
  },

  'a note changed in two places: both texts are shown, and the owner chooses': async () => {
    for (const [button, title, body] of [['Keep this one', 'Prices', 'Free\nPro 4.99\nFamily later'], ['Keep both texts', 'Pricing', 'Free, no ads\nPro 2.99\nFamily later\n\n---\n\nFree\nPro 4.99\nFamily later']]) {
      const p = await phone();
      await splitNote(p.page);
      await go(p.page);
      same(await badge(p.page), 'Relay, 1 needs you');
      assert((await row(p.page, 'Pricing').innerText()).includes('Two versions'));
      await openRow(p.page, 'Pricing'); await p.page.click('text=Choose'); await settled(p.page);
      same(await p.page.locator('.rl-lines .own').allInnerTexts(), ['Free, no ads', 'Pro 2.99', 'Free', 'Pro 4.99']);
      assert((await p.page.locator('.rl-side').nth(1).innerText()).includes('Claude, pasted by you'));
      await p.page.locator(`.btn:text-is("${button}")`).last().click(); await settled(p.page);
      same(await inRelay(p.page, ({ relay, dataOf, conflict }) => { const r = relay.book.live('note')[0], d = dataOf(r); return [d.title, d.body, conflict(r), r.versions.filter(v => v.data).length]; }), [title, body, null, 4]);
      await back(p.page);
      same(await badge(p.page), 'Relay');
      noErrors(p);
    }
  },

  'text from outside stays text: no scripts, no pictures loaded, only safe links': async () => {
    const p = await phone();
    const asked = [];
    p.ctx.on('request', r => { if (!r.url().startsWith(base)) asked.push(r.url()); });
    const evil = '<img src=x onerror="window.__x=1"><script>window.__x=1</script>\n\n![pic](https://spy.example/a.png) [go](javascript:window.__x=1) [data](data:text/html,x) [ok](https://example.com/) <mail@example.com>\n\n<details open ontoggle="window.__x=1">\n<summary><img src=x onerror="window.__x=1">S</summary>\n\n| <svg onload=window.__x=1> | b |\n| --- | --- |\n| `<b>` | c |\n\n</details>\n\n- [ ] <iframe src="https://spy.example/"></iframe>';
    await inRelay(p.page, ({ relay, create, person, me }, evil) => {
      const bad = person({ name: '<img src=x onerror="window.__x=1">', kind: 'agent' });
      const space = create('space', { name: '<b onclick="window.__x=1">S</b>' }, me);
      const n = create('note', { title: evil.slice(0, 80), body: evil, space: space.id, to: [bad.id], app: { id: 'gone', name: '<i>app</i>' } }, { ...me, by: bad.id, entered: me.by });
      return relay.save({ people: [...relay.book.people, bad], records: [space, n, create('comment', { note: n.id, body: evil }, { ...me, by: bad.id })] });
    }, evil);
    await go(p.page);
    await p.page.click('#searchBtn'); await p.page.fill('#searchInput', 'onerror'); await p.page.waitForTimeout(300);
    await p.page.locator('.relay .rl-row').first().click(); await settled(p.page);
    await top(p.page).locator('[aria-label="Edit"]').click(); await settled(p.page); await back(p.page);
    const found = await p.page.evaluate(() => ({
      ran: window.__x, made: document.querySelectorAll('.relay :is(img, script, iframe, b[onclick]), .page :is(img, script, iframe, i, svg[onload])').length,
      links: [...document.querySelectorAll('.rl-text a')].map(a => a.getAttribute('href')), rel: [...document.querySelectorAll('.md a')].every(a => a.rel === 'noopener noreferrer'),
    }));
    same(found, { made: 0, links: ['https://spy.example/a.png', 'https://example.com/', 'mailto:mail@example.com', 'https://spy.example/'], rel: true });
    same(asked, [], 'nothing was asked of another host');
    noErrors(p);
  },

  'search looks at every note and comment, Back leaves it, and the board has its own': async () => {
    const p = await phone();
    await addNotes(p.page, [['Room database', 'local first'], ['Other', 'nothing here'], ['Third', 'Room for ideas']]);
    await inRelay(p.page, ({ relay, create, byTitle, me }) => relay.save({ records: [create('comment', { note: byTitle('Other').id, body: 'I would use **Room**' }, me)] }));
    await go(p.page);
    await p.page.evaluate(() => document.activeElement.blur()); await p.page.keyboard.press('/');
    same(await p.page.getAttribute('#searchInput', 'placeholder'), 'Search notes and comments…');
    await p.page.fill('#searchInput', 'room'); await p.page.waitForFunction(() => document.querySelectorAll('.relay .rl-row').length === 3 && document.querySelector('.relay mark'));
    same((await titles(p.page))[0], 'Room database', 'titles first');
    assert((await row(p.page, 'Other').innerText()).includes('You: I would use Room'), 'the comment that was found');
    await p.page.fill('#searchInput', 'room local'); await p.page.waitForFunction(() => document.querySelectorAll('.relay .rl-row').length === 1);
    await openRow(p.page, 'Room database'); await back(p.page);
    same(await p.page.inputValue('#searchInput'), 'room local', 'still searching after reading one');
    await p.page.fill('#searchInput', 'zzz'); await p.page.waitForSelector('.relay :text("Nothing found")');
    await back(p.page);
    same([await p.page.locator('.relay .rl-row').count(), await p.page.locator('#searchWrap').isHidden()], [3, true]);
    // The two searches do not mix.
    await p.page.click('#searchBtn'); await p.page.fill('#searchInput', 'room'); await p.page.waitForTimeout(200);
    await p.page.click('.nav-item[data-view="board"]'); await p.page.waitForSelector('.card');
    assert(await p.page.locator('#searchWrap').isHidden() && await p.page.locator('.card').count() === 46, 'the board is not filtered');
    await p.page.click('#searchBtn'); await p.page.fill('#searchInput', 'hydra'); await p.page.waitForFunction(() => document.querySelectorAll('.card').length < 5);
    await p.page.click('#searchBtn'); await go(p.page);
    same(await p.page.locator('.relay .rl-row').count(), 3);
    noErrors(p);
  },

  'spaces: only their notes, a new note goes there, and deleting one moves its notes or takes them along': async () => {
    const p = await phone();
    await addNotes(p.page, [['Loose', 'x']]);
    await go(p.page);
    await p.page.click('.rl-spaces :text("New space")'); await p.page.fill('.sheet.in input.input', 'Ideas'); await p.page.click('.sheet.in .btn.primary'); await settled(p.page);
    await p.page.click('.rl-spaces .chip:text-is("Ideas")');
    await p.page.click('#fab'); await p.page.fill('.rl-field', 'In ideas'); await p.page.click('.rl-editor .btn:text-is("Save")'); await settled(p.page);
    same(await titles(p.page), ['In ideas']);
    await p.page.click('.rl-spaces .chip:text-is("General")'); same(await titles(p.page), ['Loose']);
    const drop = async (button) => { await p.page.locator('.rl-spaces .chip').last().click(); await p.page.click('[aria-label^="Delete "]'); await settled(p.page); await p.page.click(`.sheet.in .btn:text-is("${button}")`); await settled(p.page); await back(p.page); };
    await drop('Move them to General');
    same([(await titles(p.page)).sort(), await p.page.locator('.rl-spaces .chip').count()], [['In ideas', 'Loose'], 1]);
    await inRelay(p.page, ({ relay, create, edit, byTitle, me }) => { const s = create('space', { name: 'Old' }, me); return relay.save({ records: [s, edit(byTitle('Loose'), { space: s.id }, me)] }); });
    await drop('Delete its notes too');
    same(await titles(p.page), ['In ideas']);
    await p.page.click('.toast button:has-text("Undo")');
    same([(await titles(p.page)).sort(), await p.page.locator('.rl-spaces .chip:text-is("Old")').count()], [['In ideas', 'Loose'], 1]);
    noErrors(p);
  },

  "an app's page lists its notes and starts one; the note follows the app, and stays when the app is gone": async () => {
    const p = await phone();
    const open = (name) => p.page.evaluate(async (n) => { const { openDetail } = await import('/js/actions.js'); openDetail(window.slipway.getState().apps.find(a => a.name === n).id, { panel: 'relay' }); }, name);
    await open('Hydra'); await settled(p.page);
    const panel = p.page.locator('details[data-key="relay"]');
    await panel.locator('.btn:has-text("New note")').click();
    await p.page.fill('.rl-field', 'About the widget'); await p.page.click('.rl-editor .btn:text-is("Save")'); await settled(p.page);
    same([await panel.locator('.nm').innerText(), await panel.locator('.sum').innerText()], ['About the widget', '1 note']);
    await panel.locator('.rl-row').click(); await settled(p.page);
    await top(p.page).locator('.rl-about .chip:has-text("Hydra")').click(); await settled(p.page);
    assert(await panel.isVisible() && await p.page.locator('.page.in').count() === 1, "back on the app's page, not on a second one");
    await back(p.page);
    await go(p.page); await openRow(p.page, 'About the widget');
    await p.page.evaluate(async () => { const s = await import('/js/store.js'); s.update(x => { x.apps.find(a => a.name === 'Hydra').name = 'Hydra 2'; }); });
    await back(p.page);
    assert((await row(p.page, 'About the widget').innerText()).includes('Hydra 2'), 'the name on the board now');
    await openRow(p.page, 'About the widget'); await top(p.page).locator('.rl-about .chip:has-text("Hydra 2")').click(); await settled(p.page);
    same(await top(p.page).locator('.title').innerText(), 'Hydra 2', "opens the app's page");
    await back(p.page); await back(p.page);
    await p.page.evaluate(async () => { const s = await import('/js/store.js'); s.update(x => { x.apps = x.apps.filter(a => a.name !== 'Hydra 2'); }); });
    await openRow(p.page, 'About the widget');
    assert((await top(p.page).locator('.rl-about').innerText()).includes('Hydra (not on this board)'), 'the name it had when the note was written');
    noErrors(p);
  },

  'someone just added to the AI team can be picked at once': async () => {
    const p = await phone();
    await go(p.page); await go(p.page, 'board');
    await p.page.evaluate(async () => { const s = await import('/js/store.js'); s.update(x => { x.settings.team.push('Muse'); }); });
    await inRelay(p.page, ({ host }) => host.newRelayNote());
    await p.page.click('.rl-editor [aria-label^="For"]');
    await p.page.click('.sheet.in .chip:text-is("Muse")');
    noErrors(p);
  },

  "when Relay can't open, its view says so, the board works, and it can be tried again": async () => {
    const init = () => { const open = IDBFactory.prototype.open; IDBFactory.prototype.open = function (name, ...a) { if (name === 'slipway-relay' && !window.__fixed) throw new DOMException('No access', 'SecurityError'); return open.call(this, name, ...a); }; };
    const p = await phone({ init });
    await p.page.click('#viewToggle [data-view="relay"]');
    await p.page.waitForSelector(':text("Relay can\'t open right now")');
    assert(await p.page.locator('.card').count() === 0);
    await p.page.click('#fab'); await waitToast(p.page, "Relay can't open right now");
    await go(p.page, 'board'); same(await p.page.locator('.card').count(), 46);
    await p.page.evaluate(async () => { const { openDetail } = await import('/js/actions.js'); openDetail(window.slipway.getState().apps[0].id, { panel: 'relay' }); });
    await p.page.waitForSelector('details[data-key="relay"] :text("can\'t open right now")'); await settled(p.page); await back(p.page);
    await p.page.click('#viewToggle [data-view="relay"]');
    await p.page.evaluate(() => { window.__fixed = true; });
    await p.page.click('text=Try again'); await p.page.waitForSelector('.relay :text("No notes yet")');
    noErrors(p);
  },

  'a restored backup shows at once, and ?view=relay works offline': async () => {
    const p = await phone();
    await addNotes(p.page, [['Kept', 'x']]);
    const { file } = await backUp(p.page, 'view.json');
    await inRelay(p.page, ({ relay, byTitle, me }) => relay.save({ records: [relay.book.removal(byTitle('Kept'), me)] }));
    await go(p.page); same(await titles(p.page), []);
    await settings(p.page); await restore(p.page, file, 'Replace all'); await go(p.page);
    same(await titles(p.page), ['Kept']);
    await p.page.evaluate(() => window.slipwayFlush());
    await p.page.evaluate(() => navigator.serviceWorker.ready);
    await p.page.reload(); await p.page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await p.ctx.setOffline(true);
    await p.page.goto(base + '?view=relay'); await p.page.waitForSelector('.relay .rl-row');
    await openRow(p.page, 'Kept');
    same(await p.page.evaluate(() => getComputedStyle(document.querySelector('.rl-by')).fontSize), '12.5px', 'its styles are there too');
    await back(p.page); await back(p.page);
    await p.page.waitForSelector('.card'); // Back leads to the board
    noErrors(p);
  },

  '2,000 notes: opening the view and searching feel instant': async () => {
    const p = await phone();
    await inRelay(p.page, ({ relay, create, me }) => {
      const records = [], body = '## Plan\n- [ ] Some words about it.\n\n' + 'More words about the plan. '.repeat(70);
      for (let i = 0; i < 2000; i++) { const n = create('note', { title: `Note ${i}`, body: `${body}${i}` }, me); records.push(n, create('comment', { note: n.id, body: `comment ${i}` }, me)); }
      return relay.save({ records });
    });
    /** Milliseconds until what a tap or a key set off is drawn. */
    const time = (fn, arg) => p.page.evaluate(async ([src, arg]) => { const t = performance.now(); (0, eval)(`(${src})`)(arg); await new Promise(r => requestAnimationFrame(() => setTimeout(r))); return Math.round(performance.now() - t); }, [fn.toString(), arg]);
    const open = await time(() => document.querySelector('#viewToggle [data-view="relay"]').click());
    assert(await p.page.locator('.relay .rl-row').count() < 100, 'only the first of them are drawn');
    // Keep scrolling down, as a finger does: more rows come each time.
    await p.page.waitForFunction(() => { const e = document.querySelector('.relay'); e.scrollTop = e.scrollHeight; return e.querySelectorAll('.rl-row').length > 140; });
    // All of them unread, as after a big import: still only the first ones are drawn.
    await inRelay(p.page, ({ relay }) => relay.save({ unread: relay.book.live('note').map(r => r.id) }));
    same(await badge(p.page), 'Relay, 2000 need you');
    assert(await p.page.locator('.relay .rl-row').count() < 200, 'a long list of what needs you is drawn in parts too');
    const host = "import('/js/relay.js')";
    await p.page.evaluate(`${host}.then(m => { window.__search = m.searchRelay; })`);
    const find = [];
    for (const q of ['words', 'words plan', 'comment 19', 'zzz']) find.push(await time((x) => window.__search(x), q));
    console.log(`      opening ${open} ms, searching ${find.join(', ')} ms`);
    assert(open < 400 && find.every(t => t < 400), 'fast enough');
    noErrors(p);
  },
};

await run("Relay's screens", tests);
