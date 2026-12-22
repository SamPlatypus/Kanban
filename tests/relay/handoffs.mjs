// Browser checks of handoffs, briefs and the shared memory, on phones with a
// share sheet that only remembers what it was given. Run: node tests/relay/handoffs.mjs [part of a name]
import { addNotes, assert, board, inRelay, noErrors, phone, run, same, until, waitToast } from './browser.mjs';

/** Android's bridge, as far as handoffs need it. */
const native = () => { window.shared = []; window.SlipwayNative = { share: (title, text) => { window.shared.push({ title, text }); }, vibrate() {}, setTheme() {}, version: () => '1.3.0' }; };
const top = (page) => page.locator('.page.in').last();
const sheet = (page) => page.locator('.sheet.in').last();
const press = (page, name) => sheet(page).locator(`.btn:text-is("${name}"), .menu button:has-text("${name}"), .chip:text-is("${name}")`).first().click();
const settled = (page) => page.waitForTimeout(330); // a page or a sheet has slid in or out
const back = async (page) => { await page.goBack(); await settled(page); };
const openApp = async (page, name = 'Hydra') => {
  await page.evaluate(async (n) => { const { openDetail } = await import('/js/actions.js'); openDetail(window.slipway.getState().apps.find(a => a.name === n).id, { panel: 'relay' }); }, name);
  await page.waitForSelector('.page.in details[data-key=relay] >> text=Hand off');
};
const openRelay = async (page) => { await page.click('#viewToggle [data-view="relay"]'); await page.waitForSelector('.rl-quick'); };
/** From an app's page to a brief for `who`, asking for `need`. */
async function toBrief(page, who, need) {
  await sheet(page).locator(`.chip:text-is("${who}")`).click();
  await page.waitForSelector('.rl-form.in');
  await page.fill('.rl-form [aria-label="What is needed"]', need);
  await page.click('.rl-form >> text=See the brief');
  await page.waitForSelector('.rl-brief.in');
  await settled(page);
}
const handOff = async (page, who, need) => { await page.click('details[data-key=relay] >> text=Hand off'); await toBrief(page, who, need); };
const exact = (page) => page.locator('.rl-brief textarea.rl-exact');
const share = async (page, way = 'Share') => { await page.click(`.rl-ways .btn:has-text("${way}")`); await settled(page); };
const answer = async (page, text) => { await top(page).locator('[aria-label="Answer"]').fill(text); await top(page).locator('text=Attach answer').click(); };
const app = async (page, name = 'Hydra') => (await board(page)).apps.find(a => a.name === name);
const devlog = async (page, name) => (await app(page, name)).history.filter(e => e.type === 'note').map(e => e.text);
/** The handoffs with their threads, oldest first. */
const handoffs = (page) => inRelay(page, ({ relay, dataOf }) => relay.book.live('handoff').sort((a, b) => a.created.at - b.created.at).map(r => ({ id: r.id, ...dataOf(r), thread: relay.book.thread(r.id).map(c => dataOf(c)) })));
const statuses = async (page) => (await handoffs(page)).map(x => x.status);
/** A handoff that is there already, made as the screens make it. */
const given = (page, more = {}, sent = true) => inRelay(page, async ({ relay, newHandoff, markSent, me }, { more, sent }) => {
  const a = window.slipway.getState().apps.find(x => x.name === 'Hydra'), grok = relay.book.people.find(p => p.name === 'Grok').id;
  const h = newHandoff(relay.book, { need: 'A store text', app: { id: a.id, name: a.name }, recipient: grok, ...more }, me);
  await relay.save({ records: [h] });
  if (sent) await relay.save({ records: markSent(relay.book, h.id, { text: `the brief of ${h.id}`, via: 'share' }, me) });
  return { id: h.id, code: h.versions[0].data.code };
}, { more, sent });
const show = async (page, id) => { await page.click(`.rl-row[data-id="${id}"]`); await page.waitForSelector('.page.in .rl-status, .page.in .rl-banner'); await settled(page); };

run('Handoffs and memory', {
  'the whole way: hand off to Grok, attach the answer, accept it, keep a decision, hand on to Claude': async () => {
    const p = await phone({ init: native }), { page } = p;
    const before = JSON.stringify(await app(page));
    await openApp(page);
    await handOff(page, 'Grok', 'Write the **short description**');
    const seen = await exact(page).inputValue(), { code } = (await handoffs(page))[0];
    for (const s of ['For: Grok', 'App: Hydra', '## Goal\n\nGet Hydra from Build to Test.', '- Core loop works end-to-end', 'Write the **short description**', '- Stage: Build', '## Still open in Build', '- [ ] Crash reporting', code]) assert(seen.includes(s), `the brief says ${s}`);
    same(JSON.stringify(await app(page)), before, 'writing a brief changes nothing on the board');
    await exact(page).fill(seen.replace('**short description**', 'short description, please'));
    const mine = await exact(page).inputValue();
    await share(page);
    same(await page.evaluate(() => window.shared.map(x => x.text)), [mine], 'exactly the text that was shown');
    await waitToast(page, 'Shared');
    let [h] = await handoffs(page);
    same([h.status, h.thread.map(c => c.kind), h.thread[0].body === mine], ['waiting', ['sent'], true]);
    assert((await top(page).innerText()).includes('Waiting for Grok'), 'it says who it waits for');
    assert(!/\b(sent|delivered)\b/i.test(await page.locator('body').innerText()), 'never "sent" or "delivered"');
    same((await devlog(page)).at(-1), 'Handed off to Grok: Write the short description');

    const long = `Sure!\n\n**${code}**\n\n## The text\n\nHydra: water, on time.\n\n${'Sip by sip, all day long. '.repeat(2000)}\n\nThe end.`;
    await answer(page, long);
    await waitToast(page, 'Answer attached');
    [h] = await handoffs(page);
    same([h.status, h.thread.at(-1).kind, h.thread.at(-1).body === long.trim()], ['review', 'reply', true], 'all of it, to review and not accepted');
    const card = await top(page).locator('.rl-comment.answer').innerText();
    assert(card.includes('Grok, pasted by you') && card.includes('The end.') && !card.includes(code), 'who wrote it, without the code');
    await top(page).locator('text=Save to memory').click();
    same(await sheet(page).locator('textarea').inputValue(), '', 'a long answer is not an entry');
    await sheet(page).locator('textarea').fill('The store line is “Hydra: water, on time.”');
    same(await sheet(page).locator('.chip.on').allInnerTexts(), ['Decision', 'Hydra'], 'offered for the app');
    await press(page, 'Save'); await settled(page);
    await top(page).locator('.rl-status .btn:has-text("Accept")').click();
    await waitToast(page, 'Accepted');
    same((await devlog(page)).at(-1), "Accepted Grok's answer: Write the short description");

    await top(page).locator('text=Hand off the next step').click();
    await toBrief(page, 'Claude', 'Build the store page');
    const next = await exact(page).inputValue();
    for (const s of ['For: Claude', "--- Grok's answer starts here ---", 'Hydra: water, on time.', '## Decisions\n\n- The store line is', 'Build the store page']) assert(next.includes(s), `Claude's brief says ${s}`);
    assert(!next.includes(code), 'the code of the earlier one would send the answer to the wrong place');
    await share(page);
    same(await statuses(page), ['accepted', 'waiting']);
    const now = await app(page), was = JSON.parse(before);
    same({ ...now, history: 0, updatedAt: 0 }, { ...was, history: 0, updatedAt: 0 }, 'on the board there is only the devlog');
    same(now.history.slice(was.history.length).map(e => e.type), ['note', 'note', 'note']);
    noErrors(p);
  },
  'backing out: Undo, "It didn\'t go out", a closed share sheet, one that fails, and Copy': async () => {
    const p = await phone({ init: () => {
      window.mode = 'close'; window.copied = [];
      Object.defineProperty(navigator, 'share', { configurable: true, value: async () => { if (window.mode === 'close') throw new DOMException('closed', 'AbortError'); if (window.mode === 'fail') throw new Error('no'); } });
      Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.copied.push(t); } } });
    } }), { page } = p, lines = async () => (await devlog(page)).filter(t => /Handed|Accepted/.test(t));
    await openApp(page); await handOff(page, 'Grok', 'One');
    await share(page);
    same([await statuses(page), await lines(), await page.locator('.rl-brief.in').count()], [['draft'], [], 1], 'closed: nothing happened, the brief is still there');
    await page.evaluate(() => { window.mode = 'fail'; });
    await share(page); await waitToast(page, 'Share did not work here');
    same([await statuses(page), await lines()], [['draft'], []]);
    await share(page, 'Copy'); await waitToast(page, 'Copied. Paste it to Grok.');
    same([await statuses(page), (await lines()).length, await page.evaluate(() => window.copied.length)], [['waiting'], 1, 1]);
    assert((await top(page).innerText()).includes('Copied for Grok'), 'it says how it left');
    await page.click('#toasts >> text=Undo');
    same([await statuses(page), await lines(), (await handoffs(page))[0].thread], [['draft'], [], []], 'undone, with its devlog line');
    await page.evaluate(() => { window.mode = 'ok'; });
    await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in'); await share(page);
    same([await statuses(page), (await lines()).length], [['waiting'], 1]);
    await page.reload(); await page.waitForSelector('body[data-ready]'); await openRelay(page);
    await show(page, (await handoffs(page))[0].id);
    await top(page).locator("text=It didn't go out").click();
    same([await statuses(page), await lines()], [['draft'], []], 'also after a restart');
    noErrors(p);
  },
  'a brief changed by hand is kept, says when it is out of date, and can be started again': async () => {
    const p = await phone({ init: native }), { page } = p, says = () => page.locator('.rl-brief.in .rl-banner').allInnerTexts();
    await openApp(page); await handOff(page, 'Grok', 'One');
    const made = await exact(page).inputValue(), { code, id } = (await handoffs(page))[0];
    same(await says(), []);
    await exact(page).fill('My own words');
    const now = await says();
    assert(now.length === 2 && now[0].includes('You changed this text.') && now[1].includes(code), `changed, and the code is missing: ${now}`);
    await page.click('text=Put it back');
    assert((await exact(page).inputValue()).startsWith('My own words\n') && (await exact(page).inputValue()).includes(code), 'the code is back');
    same((await says()).length, 1);
    await back(page); await waitToast(page, 'Kept as a draft');
    await inRelay(page, ({ relay, create, me }) => relay.save({ records: [create('memory', { kind: 'fact', text: 'Water is wet' }, me)] }));
    await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in');
    assert((await exact(page).inputValue()).startsWith('My own words'), 'still there');
    assert((await says())[0].includes('has changed too'), 'and out of date');
    await page.click('text=Start again');
    const again = await exact(page).inputValue();
    assert(again.includes('- Water is wet') && again.replace(/## Facts\n\n- Water is wet\n\n/, '') === made, 'the text as Relay writes it now');
    await exact(page).fill(`${again}${'x'.repeat(100001)}`);
    assert((await says()).some(t => t.includes('more than one share can carry')), 'too long');
    await share(page); await waitToast(page, 'too long for that');
    same([await statuses(page), await page.evaluate(() => window.shared.length)], [['draft'], 0], 'Android would close the app');
    await page.click('text=Start again'); await share(page);
    same(await inRelay(page, ({ relay }) => relay.drafts.size), 0);
    // A text for sharing it again that was not finished is not the follow-up.
    await top(page).locator('text=Share again').click(); await page.waitForSelector('.rl-brief.in'); await exact(page).fill('Unfinished'); await back(page);
    // A follow-up: with everything, or only the question for the same chat.
    await answer(page, `${code}\nMy answer`); await settled(page);
    await top(page).locator('.rl-status >> text=Follow up').click(); await page.waitForSelector('.rl-ask');
    await share(page); await waitToast(page, 'Write what you want to ask first');
    await page.fill('.rl-ask textarea', 'Can it be shorter?');
    const full = await exact(page).inputValue();
    assert(full.includes('My answer') && full.includes('## Follow-up\n\nCan it be shorter?') && full.includes('## Goal'), 'everything for a new chat');
    await page.click('.rl-ask >> text=Same chat');
    const short = await exact(page).inputValue();
    assert(short.includes('Can it be shorter?') && short.includes(code) && !short.includes('My answer'), 'only the question for the same one');
    await share(page);
    const h = (await handoffs(page)).find(x => x.id === id);
    same([h.status, h.thread.map(c => c.kind), h.thread.at(-1).ask, (await devlog(page)).at(-1)], ['waiting', ['sent', 'reply', 'sent'], 'Can it be shorter?', 'Followed up with Grok: One']);
    same(await page.evaluate(() => window.shared.at(-1).text), short);
    noErrors(p);
  },
  'private: no way out, also when a space becomes private later, and nothing in the devlog': async () => {
    const p = await phone({ init: native }), { page } = p;
    const space = await inRelay(page, async ({ relay, create, me }) => { const s = create('space', { name: 'Secret' }, me); await relay.save({ records: [s] }); return s.id; });
    const setPrivate = (on) => inRelay(page, ({ relay, edit, me }, [id, on]) => relay.save({ records: [edit(relay.book.get(id), { private: on }, me)] }), [space, on]);
    const a = await given(page, { space, need: 'Hidden plan' }, false);
    await openRelay(page); await show(page, a.id);
    await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in');
    await exact(page).fill('My own words about the hidden plan');
    await setPrivate(true);
    assert((await page.locator('.rl-brief.in').innerText()).includes('stays on this device'), 'the open brief closes its ways out');
    same([await page.locator('.rl-ways:visible').count(), await exact(page).count()], [0, 0]);
    await back(page);
    assert((await top(page).innerText()).includes('private space') && !(await top(page).locator('text=See the brief').count()), 'nor on its page');
    await setPrivate(false); await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in'); await share(page);
    const lines = (await devlog(page)).length;
    await setPrivate(true);
    same(await top(page).locator('text=Share again').count(), 0);
    await answer(page, 'A hidden answer'); await settled(page);
    await top(page).locator('.rl-status .btn:has-text("Accept")').click();
    same([await statuses(page), (await devlog(page)).length], [['accepted'], lines], 'accepted, and the board does not hear of it');
    // What is saved from it stays in its space, unless the owner says otherwise and is told what that means.
    await top(page).locator('.rl-use >> text=Save to memory').click();
    assert((await sheet(page).innerText()).includes('in no brief'), 'kept in its space');
    await press(page, 'Whole studio');
    assert((await sheet(page).innerText()).includes('goes into briefs and leaves this device'), 'and a warning');
    await press(page, 'A space…'); await press(page, 'Secret'); await settled(page); await press(page, 'Save'); await settled(page);
    const b = await given(page, { need: 'Open plan' }, false);
    await back(page); await show(page, b.id); await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in');
    assert(!/hidden|secret/i.test(await exact(page).inputValue()), 'nothing of it in another brief');
    noErrors(p);
  },
  'an answer for another handoff, the same one twice, and our own brief coming back': async () => {
    const p = await phone({ init: native }), { page } = p, a = await given(page, { title: 'First' }), b = await given(page, { title: 'Second' });
    const replies = async () => (await handoffs(page)).map(h => [h.title, h.status, h.thread.filter(c => c.kind === 'reply').length]);
    await openRelay(page); await show(page, a.id);
    await answer(page, `the brief of ${a.id}`); await waitToast(page, 'That is your own brief');
    same(await replies(), [['First', 'waiting', 0], ['Second', 'waiting', 0]]);
    await answer(page, `${b.code}\nFor the second`); await page.waitForSelector('.sheet.in');
    assert((await sheet(page).innerText()).includes('“Second”'), 'it says which one');
    await press(page, 'Cancel'); await settled(page);
    same([await replies(), await top(page).locator('[aria-label="Answer"]').inputValue()], [[['First', 'waiting', 0], ['Second', 'waiting', 0]], `${b.code}\nFor the second`], 'nothing happened, and the text is still there');
    await top(page).locator('text=Attach answer').click(); await press(page, 'Attach it there'); await waitToast(page, 'Answer attached');
    same(await replies(), [['First', 'waiting', 0], ['Second', 'review', 1]]);
    await answer(page, 'No code in it'); await settled(page); await answer(page, 'No code in it \n'); await waitToast(page, 'already here');
    same(await replies(), [['First', 'review', 1], ['Second', 'review', 1]], 'attached once');
    same(await page.locator('#viewToggle [data-view="relay"] .badge').innerText(), '2', 'both need the owner');
    // Whose answer it is follows the handoff, and deleting the only one makes it wait again.
    same(await top(page).locator('.rl-answer .chip').innerText(), 'By Grok');
    await inRelay(page, ({ relay, edit, me }, id) => relay.save({ records: [edit(relay.book.get(id), { recipient: relay.book.people.find(x => x.name === 'Claude').id }, me)] }), a.id);
    same(await top(page).locator('.rl-answer .chip').innerText(), 'By Claude');
    await top(page).locator('.answer [aria-label="Comment options"]').click(); await press(page, 'Delete'); await settled(page);
    same((await replies())[0], ['First', 'waiting', 0]);
    await page.locator('#toasts').getByText('Undo').last().click();
    same((await replies())[0], ['First', 'review', 1]);
    noErrors(p);
  },
  'an answer changes the app only where the owner taps: criteria, next step, devlog, assignment': async () => {
    const p = await phone({ init: native }), { page } = p, h = await given(page);
    await openRelay(page); await show(page, h.id); await answer(page, 'The core loop works. Next: **ship the beta**'); await settled(page);
    const before = await app(page);
    const update = async (what) => { await top(page).locator('text=Update Hydra…').click(); await press(page, what); await settled(page); };
    await update('Tick criteria…'); await sheet(page).locator('.check').first().click(); await press(page, 'Done');
    let now = await app(page);
    const done = (a) => a.checklists[a.stage].filter(x => x.done).length;
    same(done(now), done(before) + 1); await settled(page);
    await page.locator('#toasts').getByText('Undo').last().click();
    same(done(await app(page)), done(before), 'and undone'); await settled(page);
    await top(page).locator('.answer .md strong').selectText();
    await update('Set the next step…');
    same(await sheet(page).locator('input').inputValue(), 'ship the beta', 'what was selected');
    await press(page, 'Set'); await settled(page);
    await update('Add to the devlog…'); await sheet(page).locator('textarea').fill('Beta planned'); await press(page, 'Add entry'); await settled(page);
    await update('Assign to…'); await sheet(page).locator('input').fill('Grok'); await press(page, 'Save');
    now = await app(page);
    same([now.next, now.history.at(-1).type, now.history.at(-1).text, now.assignedTo, now.stage], ['ship the beta', 'note', 'Beta planned', 'Grok', before.stage]);
    same(await statuses(page), ['review'], 'and the answer still waits for a decision');
    noErrors(p);
  },
  'memory: write, replace, look back, delete, and find it; a replaced entry is in no brief': async () => {
    const p = await phone({ init: native }), { page } = p;
    await openRelay(page); await page.click('.rl-quick >> text=Memory'); await page.waitForSelector('text=Nothing saved yet'); await settled(page);
    const write = async (text, ...taps) => { await page.click('.page.in >> text=New entry'); await sheet(page).locator('textarea').fill(text); for (const t of taps) await press(page, t); await press(page, 'Save'); await settled(page); };
    await write('Pro costs 2.99');
    await write('Hydra uses Glance', 'Fact', 'An app…', 'Hydra');
    same(await top(page).locator('.sec-h h3').allInnerTexts(), ['Decisions', 'Facts']);
    await top(page).locator('text=Pro costs 2.99').click(); await settled(page);
    await top(page).locator('text=Replace with a newer one').click(); await sheet(page).locator('textarea').fill('Pro costs 3.99'); await press(page, 'Save'); await settled(page);
    assert((await top(page).innerText()).includes('A newer entry took its place'), 'the old one says so');
    await top(page).locator('text=Open it').click(); await settled(page);
    same(await top(page).locator('.rl-entry .says').allInnerTexts(), ['Pro costs 2.99'], 'and the new one has it in its history');
    await back(page); await back(page);
    same(await top(page).locator('.sec-h h3').allInnerTexts(), ['Decisions', 'Facts', 'Replaced']);
    await top(page).locator('.rl-spaces >> text=Hydra').click();
    same(await top(page).locator('.says').allInnerTexts(), ['Hydra uses Glance'], 'only of one app');
    await back(page);
    const h = await given(page, {}, false);
    const brief = async () => { await show(page, h.id); await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in'); const s = await exact(page).inputValue(); await back(page); await back(page); return ['2.99', '3.99', 'Glance'].map(x => s.includes(x)); };
    same(await brief(), [false, true, true]);
    await page.click('#searchBtn'); await page.fill('#searchInput', 'glance'); await page.waitForSelector('.relay mark');
    same(await page.locator('.relay .rl-entry').count(), 1);
    await page.click('.relay .rl-entry'); await settled(page);
    await top(page).locator('[aria-label="More"]').click(); await press(page, 'Delete'); await waitToast(page, 'Entry deleted');
    same(await inRelay(page, ({ relay }) => relay.book.live('memory').length), 2);
    await page.click('#toasts >> text=Undo');
    same(await inRelay(page, ({ relay }) => relay.book.live('memory').length), 3);
    noErrors(p);
  },
  'two entries for the same thing, or two versions of one: the owner chooses, and the brief says so until then': async () => {
    const p = await phone({ init: native }), { page } = p;
    await inRelay(page, async ({ relay, create, edit, mergeRecord, replaceEntry, me }) => {
      const old = create('memory', { text: 'Old price' }, me), m = create('memory', { text: 'Blue' }, me);
      const a = edit(m, { text: 'Red' }, me), b = edit(m, { text: 'Green' }, me);
      await relay.save({ records: [old, replaceEntry(old, { text: 'Price A' }, me), replaceEntry(old, { text: 'Price B' }, me), mergeRecord(a, b)] });
    });
    const h = await given(page, {}, false);
    await openRelay(page);
    same(await page.locator('.relay .rl-entry .tag').allInnerTexts().then(x => x.sort()), ['Choose one', 'Two versions']);
    await show(page, h.id); await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in'); await settled(page);
    const says = await page.locator('.rl-brief.in .rl-banner').allInnerTexts();
    assert(says.length === 2 && says.some(t => t.includes('replaced the same one')) && says.some(t => t.includes('changed in two places')), says.join(' | '));
    await page.locator('.rl-brief.in .rl-banner', { hasText: 'replaced the same one' }).locator('text=Choose').click(); await settled(page);
    await top(page).locator('.rl-side', { hasText: 'Price B' }).locator('text=Keep this one').click(); await settled(page);
    await page.locator('.rl-brief.in .rl-banner >> text=Choose').click(); await settled(page);
    assert((await top(page).innerText()).includes('Red') && (await top(page).innerText()).includes('Green'), 'both texts');
    await top(page).locator('text=Keep this one').first().click(); await settled(page);
    const s = await exact(page).inputValue();
    assert(s.includes('Price B') && !s.includes('Price A') && s.includes('Red') !== s.includes('Green'), 'one of each');
    same(await page.locator('.rl-brief.in .rl-banner').count(), 0);
    noErrors(p);
  },
  'writing one: from a card, about another app, closed half-way, and saved after it moved on': async () => {
    const p = await phone({ init: native }), { page } = p;
    await page.evaluate(async () => { const { cardMenu } = await import('/js/actions.js'); cardMenu(window.slipway.getState().apps.find(a => a.name === 'Hydra').id); });
    await press(page, 'Hand off…'); await settled(page);
    await sheet(page).locator('.chip:text-is("Grok")').click(); await page.waitForSelector('.rl-form.in'); await settled(page);
    const val = (name) => page.locator(`.rl-form.in [aria-label="${name}"]`).inputValue();
    same(await val('Goal'), 'Get Hydra from Build to Test.');
    const to = page.locator('.rl-form [aria-label^="For:"]');
    await to.click(); await press(page, 'Decide later'); await settled(page); same(await to.innerText(), 'To…');
    for (const _ of [1, 2]) { await to.click(); await press(page, 'Grok'); await settled(page); same(await to.innerText(), 'To Grok', 'tapping the same one again keeps it'); }
    await page.fill('.rl-form [aria-label="What is needed"]', 'My own request');
    await page.click('.rl-form [aria-label^="App:"]'); await sheet(page).locator('.menu button:has-text("Sprout Log")').click(); await settled(page);
    same([await val('Goal'), await val('What is needed')], ['Get Sprout Log from Idea to Build.', 'My own request'], 'what was typed stays, the rest follows the app');
    await until(page, ({ relay }) => relay.drafts.size === 1); await page.waitForTimeout(400);
    await page.reload(); await page.waitForSelector('body[data-ready]'); await openRelay(page);
    const row = page.locator('.rl-row[data-draft]');
    assert((await row.innerText()).includes('My own request') && (await row.innerText()).includes('Handoff, not saved yet'), 'in the list of drafts');
    await row.click(); await page.waitForSelector('.rl-form.in'); await settled(page);
    same([await val('Goal'), await val('What is needed'), await page.locator('.rl-form [aria-label^="For:"]').innerText()], ['Get Sprout Log from Idea to Build.', 'My own request', 'To Grok']);
    await page.click('.rl-form .page-head .btn'); await settled(page);
    same(await statuses(page), ['draft']);
    // An edit that was left open does not clash with the brief going out meanwhile.
    await top(page).locator('[aria-label="Edit"]').click(); await page.waitForSelector('.rl-form.in'); await settled(page);
    await page.fill('.rl-form [aria-label="Goal"]', 'A better goal'); await back(page);
    assert((await top(page).innerText()).includes('changes here that are not saved'), 'the page says so');
    await top(page).locator('text=See the brief').click(); await page.waitForSelector('.rl-brief.in'); await share(page);
    await top(page).locator('text=Continue').click(); await page.waitForSelector('.rl-form.in'); await settled(page);
    await page.click('.rl-form .page-head .btn'); await settled(page);
    const [h] = await handoffs(page);
    same([h.status, h.goal, await top(page).locator('text=changed in two places').count()], ['waiting', 'A better goal', 0]);
    noErrors(p);
  },
  'cancel, reopen, delete and undo, earlier versions, and what comes before and after': async () => {
    const p = await phone({ init: native }), { page } = p, a = await given(page, { title: 'First' });
    const menu = async (what) => { await top(page).locator('.page-head [aria-label="More"]').click(); await press(page, what); await settled(page); };
    await openRelay(page); await show(page, a.id);
    await menu('Cancel this handoff'); same(await statuses(page), ['cancelled']);
    await top(page).locator('text=Reopen').click(); same(await statuses(page), ['waiting']);
    await menu('Accept without an answer'); same([await statuses(page), (await devlog(page)).at(-1)], [['accepted'], 'Accepted a handoff: First']);
    await menu('Reopen'); same([await statuses(page), (await devlog(page)).includes('Accepted a handoff: First')], [['waiting'], false]);
    await inRelay(page, ({ relay, edit, me }, id) => relay.save({ records: [edit(relay.book.get(id), { need: 'Another text' }, me)] }), a.id);
    await menu('Earlier versions'); await top(page).locator('.rl-row').nth(1).click(); await settled(page);
    assert((await top(page).innerText()).includes('A store text'), 'the earlier text');
    await top(page).locator('text=Bring back this text').click(); await settled(page); await back(page);
    same([(await handoffs(page))[0].need, await statuses(page)], ['A store text', ['waiting']], 'the text is back, and it still waits');
    await menu('Delete'); same(await handoffs(page), []);
    await page.click('#toasts >> text=Undo'); await settled(page);
    same((await handoffs(page)).map(h => [h.title, h.status, h.thread.length]), [['First', 'waiting', 1]]);
    await inRelay(page, ({ relay, nextHandoff, me }, id) => relay.save({ records: [nextHandoff(relay.book, relay.book.get(id), { title: 'Second' }, me)] }), a.id);
    await show(page, a.id); await top(page).locator('text=Next: “Second”').click(); await settled(page);
    await top(page).locator('text=After “First”').click(); await settled(page);
    same(await top(page).locator('h1').innerText(), 'First');
    noErrors(p);
  },
  'a space with memory in it is deleted, and a handoff that changed in two places': async () => {
    const p = await phone({ init: native }), { page } = p;
    const ids = await inRelay(page, async ({ relay, create, newHandoff, edit, mergeRecord, me }) => {
      const s = create('space', { name: 'Launch', private: true }, me), t = create('space', { name: 'Ideas' }, me);
      const h = newHandoff(relay.book, { title: 'Plan', need: 'Same\nOne', space: s.id }, me);
      const both = mergeRecord(edit(h, { need: 'Same\nTwo' }, me), edit(h, { need: 'Same\nThree', title: 'New plan' }, me));
      await relay.save({ records: [s, t, both, create('memory', { text: 'Ours', scope: 'space', space: s.id }, me), create('memory', { text: 'Only this', scope: 'space', space: t.id }, me)] });
      return { h: h.id };
    });
    await openRelay(page);
    const memory = () => inRelay(page, ({ relay, dataOf }) => relay.book.live('memory').map(r => `${dataOf(r).text}: ${dataOf(r).scope}`).sort());
    const drop = async (name, button) => { await sheet(page).locator(`[aria-label="Delete ${name}"]`).click(); await settled(page); const said = await sheet(page).locator('.msg').innerText(); await press(page, button); await settled(page); return said; };
    await page.click('.rl-spaces >> text=Spaces'); await settled(page);
    same(await drop('Ideas', 'Keep it for the whole studio'), 'There is 1 memory entry in it.');
    same(await memory(), ['Only this: studio', 'Ours: space']);
    same(await drop('Launch', 'Move them to General'), 'There is 1 note and 1 memory entry in it. If the notes move, the memory applies to the whole studio. In General they are not private any more.');
    same(await memory(), ['Only this: studio', 'Ours: studio']);
    await back(page); await show(page, ids.h);
    await top(page).locator('.rl-banner >> text=Choose').click(); await settled(page);
    const said = await top(page).innerText();
    for (const s of ['Title: Plan', 'Title: New plan', 'Two', 'Three']) assert(said.includes(s), `it shows ${s}`);
    same(await top(page).locator('.own').allInnerTexts().then(x => x.sort()), ['Three', 'Two'], 'only what differs is marked');
    await top(page).locator('text=Keep both texts').click(); await settled(page);
    const [h] = await handoffs(page);
    assert(h.need.includes('Two') && h.need.includes('Three') && h.need.includes('---') && h.status === 'draft', h.need);
    noErrors(p);
  },
  'without a team: a handoff for no one yet, and a note handed off as it is': async () => {
    const p = await phone({ init: native, sample: false }), { page } = p;
    await page.evaluate(async () => { const { update } = await import('/js/store.js'); update(s => { s.settings.team = []; s.meta.onboarded = true; }); });
    await addNotes(page, [['The plan', '- [ ] first\n- [ ] second']]);
    await openRelay(page); await page.click('.rl-row'); await settled(page);
    await top(page).locator('.page-head [aria-label="More"]').click(); await press(page, 'Hand off…'); await settled(page);
    await press(page, 'Decide later'); await page.waitForSelector('.rl-form.in'); await settled(page);
    await page.click('.rl-form >> text=See the brief'); await page.waitForSelector('.rl-brief.in');
    const s = await exact(page).inputValue();
    assert(s.startsWith('# The plan\n') && s.includes('- [ ] first\n- [ ] second') && !s.includes('For:') && !/undefined|null/.test(s), s);
    await share(page);
    assert((await top(page).innerText()).includes('Waiting for a reply'), 'no name to wait for');
    same((await inRelay(page, ({ texts }) => texts())).length, 2, 'the note is still there');
    noErrors(p);
  },
  '2,000 notes, 400 entries and 300 handoffs: the memory, a brief and an answer are quick': async () => {
    const p = await phone({ init: native }), { page } = p;
    const h = await inRelay(page, async ({ relay, create, newHandoff, me }) => {
      const a = window.slipway.getState().apps.find(x => x.name === 'Hydra'), app = { id: a.id, name: a.name }, records = [];
      for (let i = 0; i < 2000; i++) records.push(create('note', { title: `Note ${i}`, body: 'Some words here. '.repeat(20) }, me));
      for (let i = 0; i < 400; i++) records.push(create('memory', { text: `Entry ${i} about something`, ...(i % 4 ? {} : { scope: 'app', app }) }, me));
      for (let i = 0; i < 300; i++) records.push(newHandoff({ all: () => [] }, { title: `Handoff ${i}`, need: 'Work', app }, me));
      await relay.save({ records });
      return records.at(-1).id;
    });
    await openRelay(page);
    const time = async (what, max, act, done) => { const t = await page.evaluate(() => performance.now()); await act(); await page.waitForSelector(done); const ms = Math.round(await page.evaluate(() => performance.now()) - t); times.push(`${what} ${ms}`); assert(ms < max, `${what} took ${ms} ms`); await settled(page); }, times = [];
    await time('memory', 700, () => page.click('.rl-quick >> text=Memory'), '.page.in .rl-entry'); await back(page);
    await inRelay(page, ({ relay }, id) => relay.save({ unread: [id] }), h); // to the top of the list
    await time('a handoff', 700, () => page.click(`.rl-row[data-id="${h}"]`), '.page.in .rl-status');
    await time('its brief', 700, () => page.click('.page.in >> text=See the brief'), '.rl-brief.in');
    await time('sharing', 700, () => page.click('.rl-ways >> text=Share'), '.rl-status >> text=Waiting');
    await top(page).locator('[aria-label="Answer"]').fill('A long answer. '.repeat(3500));
    await time('a 50 KB answer', 900, () => page.click('text=Attach answer'), '.rl-comment.answer');
    console.log(`      ${times.join(', ')} ms`);
    noErrors(p);
  },
});
