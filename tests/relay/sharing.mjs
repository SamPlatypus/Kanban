// Browser checks of what leaves the phone and what comes back: text shared into
// Slipway, email, files, and packets between two phones, each a browser profile
// of its own. Run: node tests/relay/sharing.mjs [part of a name]
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { addNotes, assert, back, backUp, board, inRelay, native, noErrors, openRelay, phone, press, run, same, settings, settled, sheet, show, tmp, toasts, top, until, waitToast } from './browser.mjs';

const click = async (page, name) => { await clear(page); await top(page).locator(`.btn:text-is("${name}")`).first().click(); await settled(page); };
const way = async (page, name) => { await page.locator(`.rl-ways .btn:text-is("${name}")`).last().click(); await settled(page); };
/** Text shared into the app while it is open, as the Android wrapper passes it on. */
const shareIn = (page, title, text) => page.evaluate(([a, b]) => window.slipwayReceiveShare(a, b), [title, text]);
/** Put people on the board, as Schedule keeps them. */
const team = (page, ...people) => inRelay(page, async ({ host }, people) => {
  const s = await import('/js/store.js');
  s.update((x) => { x.schedule = { board: { members: [{ id: 'own', name: 'You', role: 'OWNER', kind: 'HUMAN', skills: [] }, ...people.map(([name, role = 'COLLABORATOR'], i) => ({ id: `m${i}`, name, role, kind: 'HUMAN', skills: [] }))] }, sync: {}, hidden: [] }; });
  await host.syncPeople();
}, people);
/** Hand something to someone, and give the brief to an app. */
const given = (page, name = 'Grok', more = {}) => inRelay(page, async ({ relay, newHandoff, markSent, me }, { name, more }) => {
  const h = newHandoff(relay.book, { title: 'Store text', need: 'A store text', recipient: relay.book.people.find(p => p.name === name).id, ...more }, me);
  await relay.save({ records: [h] }); await relay.save({ records: markSent(relay.book, h.id, { text: `Brief with ${h.versions[0].data.code} in it, and some more words`, via: 'share' }, me) });
  return { id: h.id, code: h.versions[0].data.code };
}, { name, more });
const thread = (page, id) => inRelay(page, ({ relay, dataOf }, id) => relay.book.thread(id).map(c => ({ ...dataOf(c), by: relay.book.person(c.created.by).name, entered: relay.book.isMe(c.created.entered), how: c.created.how })), id);
const data = (page, id) => inRelay(page, ({ relay, dataOf }, id) => dataOf(relay.book.get(id)), id);
const records = (page) => inRelay(page, ({ relay }) => relay.book.records.size);
const everything = (page) => inRelay(page, ({ everything }) => everything());
const LONG = 'Sip by sip, all day long – “ü” 💧 & 100 % #water. '.repeat(1050).trim(); // more than 50 KB
const long = (code) => `Sure! Here's the text:\n\n\`\`\`\n**${code}**\n\nHydra: water, on time.\n\n${LONG}\n\nThe end.\n\`\`\``;

/** Make a packet on the open "Share" page, signed with `name`; returns the file. */
async function pack(page, name, file) {
  await page.waitForSelector('.rl-share.in');
  const field = page.locator('.rl-share [aria-label="Your name"]');
  if (name) await field.fill(name);
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('text=Save the packet')]);
  const path = join(tmp, file);
  await dl.saveAs(path); await settled(page);
  return Object.assign(new String(path), { called: dl.suggestedFilename(), text: await readFile(path, 'utf8') });
}
/** Messages stay for seconds, and would cover what is tapped next. */
const clear = (page) => page.evaluate(() => document.getElementById('toasts').replaceChildren());
const menu = async (page, item) => { await top(page).locator('[aria-label="More"]').click(); await press(page, item); await settled(page); };
/** Pick a file under Packets. answers: what to tap in the questions before the summary. Resolves to the summary, or null when there is none. */
async function pick(page, file, answers = []) {
  await clear(page);
  await page.click('.rl-quick >> text=Packets');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press(page, 'Import a packet…')]);
  await chooser.setFiles(String(file)); await settled(page);
  for (const a of answers) { await press(page, a); await settled(page); }
  const box = sheet(page);
  return await box.count() ? box.innerText() : null;
}
async function take(page, file, answers) {
  const said = await pick(page, file, answers);
  assert(said?.includes('Import from'), `no summary: ${said} / ${await toasts(page)}`);
  await press(page, 'Import'); await waitToast(page, 'Imported'); await settled(page);
  return said;
}
/** Two phones that know each other: Dana has Sam as `role`. Dana's packet of everything is on Sam's phone already. */
async function two(role, make, answers = ['Dana']) {
  const [dana, sam] = await Promise.all([phone(), phone()]);
  await Promise.all([team(dana.page, ['Sam', role]), team(sam.page, ['Dana'])]);
  const ids = await inRelay(dana.page, make);
  await Promise.all([openRelay(dana.page), openRelay(sam.page)]);
  const send = async (from, name, file) => { await from.page.click('.rl-quick >> text=Packets'); await press(from.page, 'Make one with everything'); await settled(from.page); return pack(from.page, name, file); };
  await take(sam.page, await send(dana, 'Dana', `first-${role}.json`), answers);
  return { dana, sam, ids, send };
}

run('Sharing', {
  "an answer shared back, 50 KB of it: with the app open, and on a cold start": async () => {
    const p = await phone({ init: native }), { page } = p;
    const a = await given(page), before = JSON.stringify(await board(page));
    await page.click('.card >> nth=0'); await page.waitForSelector('.page.in, .sheet.in'); // in the middle of something else
    await shareIn(page, '', long(a.code));
    await waitToast(page, 'Answer attached');
    await page.waitForSelector('.rl-comment.answer');
    assert((await top(page).innerText()).includes('Store text'), 'the handoff is open');
    const [, reply] = await thread(page, a.id);
    same([reply.kind, reply.by, reply.entered, reply.how, (await data(page, a.id)).status], ['reply', 'Grok', true, 'shared', 'review']);
    assert(reply.body.includes(LONG) && reply.body.includes('The end.'), 'all of it');
    assert((await top(page).locator('.rl-comment.answer').innerText()).includes('Grok, shared in by you'));
    same(await page.locator('.sheet.in').count(), 0, 'no New app sheet');

    same(JSON.stringify(await board(page)), before, 'nothing on the board changed by itself');
    noErrors(p);

    // On a cold start it is in the address. The service worker serves the page, so no server has to take one this long.
    const web = await phone(), b = await given(web.page, 'Claude'), was = await board(web.page);
    await web.page.evaluate(() => navigator.serviceWorker.ready); await web.page.close();
    const cold = await web.open(`?share=1&title=&text=${encodeURIComponent(long(b.code))}`);
    await waitToast(cold, 'Answer attached');
    const got = (await thread(cold, b.id)).at(-1);
    same([got.kind, got.by, got.how, got.body.includes(LONG) && got.body.includes('The end.')], ['reply', 'Claude', 'shared', true]);
    same(new URL(cold.url()).search, '', 'a reload does not share it again');
    await cold.reload(); await cold.waitForSelector('body[data-ready]'); await cold.waitForTimeout(500);
    same((await thread(cold, b.id)).length, 2);
    const is = await board(cold); for (const k of ['apps', 'stages', 'settings', 'deps']) same(is[k], was[k], `the board's ${k}`);
    // Accepted by the owner, and nobody else.
    await openRelay(cold); await show(cold, b.id); await click(cold, 'Accept');
    same((await data(cold, b.id)).status, 'accepted');
    noErrors(web);
  },

  'a browser that puts its own query in place of ours, and a phone without a service worker': async () => {
    const p = await phone({ init: native, route: [/text=/, async (r) => r.fulfill({ contentType: 'text/html', body: await readFile(new URL('../../www/index.html', import.meta.url), 'utf8') })] });
    const a = await given(p.page);
    const page = await p.open(`?title=Grok&text=${encodeURIComponent(long(a.code))}&url=${encodeURIComponent('https://x.test/chat')}`);
    await waitToast(page, 'Answer attached');
    const body = (await thread(page, a.id)).at(-1).body;
    assert(body.includes(LONG) && body.includes('https://x.test/chat'), body.slice(-90));
    noErrors(p);
  },

  'the same answer twice, our own brief, and a code no handoff has': async () => {
    const p = await phone({ init: native }), { page } = p, a = await given(page);
    await shareIn(page, '', `${a.code}\nHere it is.`); await waitToast(page, 'Answer attached');
    await shareIn(page, '', `${a.code}\r\n\r\nHere  it is.`); await waitToast(page, 'That answer is already here');
    await shareIn(page, '', (await thread(page, a.id))[0].body); await waitToast(page, 'That is your own brief');
    same((await thread(page, a.id)).length, 2);
    const n = await records(page), apps = (await board(page)).apps.length, strange = 'RLY-ZZ9ZZ\nAn answer to something else';
    await shareIn(page, '', strange); await page.waitForSelector('text=Which handoff is this for?'); await settled(page);
    await press(page, 'Discard'); await settled(page);
    same([await records(page), await page.locator('.sheet.in, .page.in').count()], [n, 0]);
    await shareIn(page, '', strange); await page.waitForSelector('text=Which handoff is this for?'); await settled(page);
    await press(page, 'New app idea'); await page.waitForSelector('.sheet.in >> text=Add to Relay'); await settled(page); await back(page);
    await shareIn(page, 'Grok', strange); await page.waitForSelector('text=Which handoff is this for?'); await settled(page);
    await press(page, 'Keep it as a note'); await page.waitForSelector('.rl-editor.in'); await settled(page); await click(page, 'Save');
    const note = await inRelay(page, ({ relay, dataOf }) => { const r = relay.book.live('note')[0]; return { ...dataOf(r), how: r.created.how }; });
    same([note.title, note.body, note.how, (await board(page)).apps.length], ['Grok', strange, 'shared', apps]);
    noErrors(p);
  },

  'text without a code is a new app idea, as before, and all of it can be a note instead': async () => {
    const p = await phone({ init: native }), { page } = p, apps = (await board(page)).apps.length;
    const first = `${'Bees '.repeat(30)}`.trim(), text = `${first}\n${LONG}`;
    await shareIn(page, '', text); await page.waitForSelector('.sheet.in >> text=New app'); await settled(page);
    same(await sheet(page).locator('.input, input').evaluateAll(l => l.slice(0, 2).map(e => e.value)), [first.slice(0, 80), LONG.slice(0, 140)], 'the name and the pitch, cut as before');
    await press(page, 'Add'); await settled(page);
    same([(await board(page)).apps.length, await page.evaluate(() => document.querySelectorAll('.rl-editor').length)], [apps + 1, 0]);
    // The same text for Relay. Leaving without saving keeps it, and so does closing the app.
    await shareIn(page, 'A title', text); await page.waitForSelector('.sheet.in >> text=Add to Relay'); await settled(page); await press(page, 'Add to Relay');
    await page.waitForSelector('.rl-editor.in'); await settled(page);
    await until(page, async ({ disk }) => (await disk()).drafts.length === 1);
    await page.close();
    const again = await p.open(); await openRelay(again);
    await again.click('.rl-row >> text=A title'); await again.waitForSelector('.rl-editor.in'); await settled(again); await click(again, 'Save');
    const kept = await inRelay(again, ({ relay, dataOf }) => relay.book.live('note').map(r => [dataOf(r).title, dataOf(r).body, r.created.how]));
    same(kept, [['A title', text, 'shared']], 'every character');
    same((await board(again)).apps.length, apps + 1, 'and no app');
    // A title too long for one goes into the text.
    const heading = 'word '.repeat(60).trim();
    await shareIn(again, heading, 'the rest'); await again.waitForSelector('.sheet.in >> text=Add to Relay'); await settled(again); await press(again, 'Add to Relay');
    await again.waitForSelector('.rl-editor.in'); await settled(again); await click(again, 'Save');
    assert(await inRelay(again, ({ relay, dataOf }, t) => relay.book.live('note').some(r => dataOf(r).body === t), `${heading}\n\nthe rest`));
    noErrors(p);
  },

  'shared before the board is set up: kept until it is, whichever way that goes': async () => {
    const phones = await Promise.all([1, 2, 3].map(() => phone({ init: native, sample: false }))), text = 'An idea\nabout bees';
    const file = join(tmp, 'welcome.json');
    await writeFile(file, JSON.stringify(await board((await phone()).page)));
    await Promise.all(phones.map(async (p, i) => {
      await shareIn(p.page, '', text);
      if (i === 2) {
        const [chooser] = await Promise.all([p.page.waitForEvent('filechooser'), p.page.click('text=Restore a backup')]);
        await chooser.setFiles(file); await p.page.waitForSelector('.sheet.in .msg'); await settled(p.page); await press(p.page, 'Replace all');
      } else await p.page.click(i ? 'text=Explore a sample studio' : 'text=Start my pipeline');
      await p.page.waitForSelector('.sheet.in >> text=Add to Relay'); await settled(p.page);
      same(await sheet(p.page).locator('input').first().inputValue(), 'An idea');
      noErrors(p);
    }));
  },

  "when Relay can't open, an answer is not lost, and an idea works as before": async () => {
    const init = () => {
      const open = IDBFactory.prototype.open; window.copied = [];
      IDBFactory.prototype.open = function (name, ...a) { if (name === 'slipway-relay' && !window.__fixed) throw new DOMException('No access', 'SecurityError'); return open.call(this, name, ...a); };
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.copied.push(t); } } });
    };
    const p = await phone({ init }), { page } = p, text = 'RLY-ZZ9ZZ\nThe answer';
    await shareIn(page, '', 'An idea'); await page.waitForSelector('.sheet.in >> text=Add to Relay'); await settled(page);
    await press(page, 'Add to Relay'); await waitToast(page, "Relay can't open right now");
    same(await sheet(page).locator('input').first().inputValue(), 'An idea', 'the sheet stays, with the text');
    await back(page);
    await shareIn(page, '', text); await page.waitForSelector(`.sheet.in >> text=Relay can't open right now`); await settled(page);
    await press(page, 'Copy it'); await waitToast(page, 'Copied');
    same(await page.evaluate(() => window.copied), [text]);
    await settled(page); await shareIn(page, '', text); await page.waitForSelector(`.sheet.in >> text=Relay can't open right now`); await settled(page);
    await page.evaluate(() => { window.__fixed = true; }); await press(page, 'Try again');
    await page.waitForSelector('text=Which handoff is this for?');
  },

  'email: the address is asked for once, stays on the phone, and it never says "sent"': async () => {
    const p = await phone({ init: native }), { page } = p;
    await team(page, ['Sam'], ['Kim']);
    const id = await inRelay(page, async ({ relay, newHandoff, me }) => { const h = newHandoff(relay.book, { title: 'Try it', need: 'Tap & hold — 50%?', recipient: relay.book.people.find(x => x.name === 'Sam').id }, me); await relay.save({ records: [h] }); return h.id; });
    await openRelay(page); await show(page, id); await click(page, 'See the brief');
    const text = await page.locator('.rl-brief textarea.rl-exact').inputValue();
    await way(page, 'Email'); await press(page, 'Cancel'); await settled(page);
    same([(await data(page, id)).status, await page.evaluate(() => window.mailed.length)], ['draft', 0], 'backing out changes nothing');
    assert(!(await toasts(page)).includes('did not work'), 'and is no failure');
    await way(page, 'Email'); await sheet(page).locator('input').fill('sam at home'); await press(page, 'Open mail app'); await waitToast(page, 'That is not an email address');
    await sheet(page).locator('input').fill('sam@example.com'); await press(page, 'Open mail app'); await waitToast(page, 'Opened in your mail app');
    same(await page.evaluate(() => window.mailed), [{ to: 'sam@example.com', subject: 'Try it', body: text }], 'exactly what was shown');
    same((await data(page, id)).status, 'waiting');
    assert(!/\b(sent|delivered)\b/i.test(await page.locator('body').innerText()), 'it only knows that the mail app opened');
    await page.click('#toasts >> text=Undo'); await until(page, ({ relay, dataOf }) => dataOf(relay.book.live('handoff')[0]).status === 'draft');
    await settled(page); await click(page, 'See the brief'); await way(page, 'Email');
    same(await sheet(page).locator('input').inputValue(), 'sam@example.com', 'remembered');
    await back(page); await back(page);
    // In no packet and no text; in the full backup only.
    await inRelay(page, async ({ relay, create, me }) => relay.save({ records: [create('note', { title: 'For both', body: 'Hello', to: relay.book.people.filter(x => ['Sam', 'Kim'].includes(x.name)).map(x => x.id) }, me)] }));
    assert(!(await inRelay(page, ({ relay, buildPacket, pick }) => buildPacket(relay.book, pick(relay.book, { all: true })).text)).includes('example.com'));
    await back(page); await page.click('.rl-row >> text=For both'); await settled(page); await menu(page, 'Share…'); await way(page, 'Email');
    same(await sheet(page).locator('input').count(), 2, 'one for each of them'); await press(page, 'Open mail app'); await settled(page);
    const mail = (await page.evaluate(() => window.mailed)).at(-1);
    assert(mail.to === 'sam@example.com' && mail.body.includes('For Sam, Kim') && !mail.body.includes('example.com'), JSON.stringify(mail));
    await back(page); await page.evaluate(() => { delete window.SlipwayNative; });
    assert((await backUp(page, 'mail.json')).data.relay.people.some(x => x.email === 'sam@example.com'), 'the backup has it');
    noErrors(p);
  },

  'email from a browser is a mail link; one too long for it is copied': async () => {
    const init = () => {
      window.links = []; window.copied = [];
      document.addEventListener('click', (e) => { const a = e.target.closest?.('a'); if (a?.href.startsWith('mailto:')) { e.preventDefault(); window.links.push(a.href); } }, true);
      const { click } = HTMLElement.prototype; HTMLElement.prototype.click = function () { if (this.href?.startsWith('mailto:')) window.links.push(this.href); else click.call(this); };
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t) => { window.copied.push(t); } } });
      Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (Windows NT 10.0) Chrome/140' });
    };
    const p = await phone({ init }), { page } = p;
    await addNotes(page, [['Short', 'One & two\nthree?'], ['Long', LONG]]); await openRelay(page);
    for (const t of ['Short', 'Long']) { await page.click(`.rl-row >> text=${t}`); await settled(page); await menu(page, 'Share…'); await way(page, 'Email'); await waitToast(page, t === 'Long' ? 'copied. Paste it' : 'Opened in your mail app'); await back(page); }
    const [short, longer] = await page.evaluate(() => window.links), body = decodeURIComponent(short.split('body=')[1]);
    assert(short.startsWith('mailto:?subject=Short&body=') && body.includes('One & two\r\nthree?'), short);
    same(longer, 'mailto:?subject=Long&body=');
    assert((await page.evaluate(() => window.copied))[0].includes(LONG), 'all of it');
  },

  'a note as text: Markdown or plain, with what was said or without, by every way': async () => {
    const p = await phone({ init: native }), { page } = p;
    await inRelay(page, async ({ relay, create, me }) => { const n = create('note', { title: 'Plan: A/B?', body: 'On **Friday**' }, me); await relay.save({ records: [n, create('comment', { note: n.id, body: 'Why _Friday_?' }, me)] }); });
    await openRelay(page); await page.click('.rl-row >> text=Plan'); await settled(page); await menu(page, 'Share…');
    const shown = () => page.locator('.rl-share pre').innerText();
    assert((await shown()).includes('On **Friday**') && !(await shown()).includes('Why'));
    await way(page, 'Share'); await menu(page, 'Share…');
    await page.click('.rl-share >> text=Plain text'); await page.click('.rl-with .switch');
    const text = await shown();
    assert(text.includes('On Friday') && text.includes('Why Friday?') && !/[*_]/.test(text), text);
    await way(page, 'File'); await menu(page, 'Share…'); await way(page, 'File');
    const { shared, saved } = await page.evaluate(() => ({ shared, saved }));
    same([shared.length, shared[0].title, saved.map(x => [x.name, x.type])], [1, 'Plan: A/B?', [['Plan A B.md', 'text/markdown'], ['Plan A B.md', 'text/markdown']]]);
    same(saved[0].text, text, 'exactly what was shown');
    noErrors(p);
  },

  'two phones: the same notes changed on both, exchanged both ways, and nothing lost': async () => {
    const { dana, sam, ids, send } = await two('COLLABORATOR', async ({ relay, create, me }) => {
      const n = create('note', { title: 'Plan', body: 'Friday' }, me), only = create('note', { title: 'Texts', body: 'v1' }, me), old = create('note', { title: 'Old', body: 'x' }, me), m = create('memory', { kind: 'decision', text: 'Free', scope: 'studio' }, me);
      const s = create('space', { name: 'Client work', private: true }, me), hidden = create('note', { title: 'SECRET', body: 'SECRET', space: s.id }, me);
      await relay.save({ records: [n, only, old, m, s, hidden, create('comment', { note: n.id, body: 'ok?' }, me)] });
      return { n: n.id, only: only.id, old: old.id, m: m.id };
    });
    assert(!(await everything(sam.page)).includes('SECRET'), 'what is private stayed');
    same((await inRelay(sam.page, ({ texts }) => texts())), ['Free', 'Friday', 'v1', 'x']);
    const change = (p, id, patch) => inRelay(p.page, ({ relay, edit, me }, [id, patch]) => relay.save({ records: [edit(relay.book.get(id), patch, me)] }), [id, patch]);
    const drop = (p, id) => inRelay(p.page, ({ relay, me }, id) => relay.save({ records: [relay.book.removal(relay.book.get(id), me)] }), id);
    // Both change the plan; only Sam the texts; Dana deletes one.
    await Promise.all([change(dana, ids.n, { body: 'Monday' }), change(sam, ids.n, { body: 'Tuesday' }), change(sam, ids.only, { body: 'v2' }), drop(dana, ids.old)]);
    await show(sam.page, ids.n); await sam.page.fill('.page.in [aria-label="Comment"]', 'Tuesday is better'); await click(sam.page, 'Add comment'); await back(sam.page);
    const file = await send(sam, 'Sam', 'back.json');
    const said = await take(dana.page, file, ['Sam']);
    assert(/New: 1 comment/.test(said) && /Changed: 2 notes/.test(said) && /changed too\. Both versions are kept/.test(said), said);
    same([(await data(dana.page, ids.only)).body, await inRelay(dana.page, ({ relay, heads }, id) => heads(relay.book.get(id)).map(v => v.data.body).sort(), ids.n)], ['v2', ['Monday', 'Tuesday']]);
    assert(await inRelay(dana.page, ({ relay, isDeleted }, id) => isDeleted(relay.book.get(id)), ids.old), 'a deleted note stays deleted');
    same(await dana.page.locator('.rl-row >> text=Two versions').count(), 1);
    // The same file again changes nothing, and asks nothing.
    const before = await everything(dana.page);
    same(await pick(dana.page, file), null); await waitToast(dana.page, 'Nothing new in it');
    same(await everything(dana.page), before);
    // Dana chooses; Sam's phone follows, and both have the same.
    await show(dana.page, ids.n); await top(dana.page).locator('text=Choose').first().click(); await settled(dana.page);
    await top(dana.page).locator('.rl-side:has-text("Tuesday") .btn').first().click(); await settled(dana.page);
    await openRelayList(dana.page);
    await take(sam.page, await send(dana, '', 'last.json'), []);
    same([(await data(sam.page, ids.n)).body, await inRelay(sam.page, ({ texts }) => texts())], ['Tuesday', ['Free', 'Tuesday', 'v2']]);
    noErrors(dana); noErrors(sam);
  },

  'two phones that never met: a question for a teammate, the answer, and what the asker makes of it': async () => {
    const [dana, sam] = await Promise.all([phone(), phone()]);
    await team(dana.page, ['Sam']);
    const id = await inRelay(dana.page, async ({ relay, newHandoff, me }) => { const h = newHandoff(relay.book, { title: 'Icon', need: 'A blue icon', recipient: relay.book.people.find(x => x.name === 'Sam').id }, me); await relay.save({ records: [h] }); return h.id; });
    await Promise.all([openRelay(dana.page), openRelay(sam.page)]);
    await show(dana.page, id); await click(dana.page, 'See the brief'); await dana.page.click('text=Make a packet instead'); await settled(dana.page);
    await dana.page.click('text=Save the packet'); await waitToast(dana.page, 'Write your name');
    const file = await pack(dana.page, 'Dana', 'ask.json');
    same([file.called, (await data(dana.page, id)).status], ['Icon.relay.json', 'waiting']);
    assert((await top(dana.page).innerText()).includes('Waiting for Sam') && !/\b(sent|delivered)\b/i.test(await dana.page.locator('body').innerText()));

    await pick(sam.page, file); assert((await sheet(sam.page).innerText()).includes('Who is “Dana”?'));
    await press(sam.page, 'Someone new'); await settled(sam.page); same(await sheet(sam.page).locator('input').inputValue(), 'Dana'); await press(sam.page, 'Next'); await settled(sam.page);
    assert((await sheet(sam.page).innerText()).includes('It is for Sam. Is that you?')); await press(sam.page, "Yes, that's me"); await settled(sam.page);
    await press(sam.page, 'Import'); await waitToast(sam.page, 'Imported'); await settled(sam.page);
    same((await data(sam.page, id)).status, 'waiting', 'the packet says what the handoff says after it left');
    same(await sam.page.locator('#viewToggle [data-view="relay"] .badge, #viewToggle [data-view="relay"] .n').first().innerText(), '1', 'it asks for attention');
    await show(sam.page, id); assert((await top(sam.page).innerText()).includes('Dana asks you'));
    for (const no of ['Accept', 'Paste the answer', 'See the brief']) same(await top(sam.page).locator(`.btn:text-is("${no}")`).count(), 0, no);
    await sam.page.fill('.page.in [aria-label="Answer"]', 'Here it is: a drop.'); await click(sam.page, 'Add answer');
    assert((await top(sam.page).innerText()).includes('You answered')); await click(sam.page, 'Send it back');
    same(await sam.page.locator('.rl-share [aria-label="Your name"]').inputValue(), 'Sam', 'they called themselves that when they said who they are');
    const reply = await pack(sam.page, '', 'reply.json');

    await openRelayList(dana.page); await take(dana.page, reply, ['Sam']);
    await show(dana.page, id);
    const card = await top(dana.page).locator('.rl-comment.answer').innerText();
    assert(card.includes('Sam') && card.includes('a drop') && !card.includes('pasted'), card);
    await click(dana.page, 'Accept'); await menu(dana.page, 'Share…'); await dana.page.click('.rl-share >> text=For Slipway');
    await take(sam.page = await list(sam.page), await pack(dana.page, '', 'done.json'), []);
    await sam.page.click(`.rl-row[data-id="${id}"]`); await settled(sam.page);
    assert((await top(sam.page).innerText()).includes('Dana accepted your answer'), await top(sam.page).innerText());
    same((await thread(sam.page, id)).filter(c => c.kind === 'reply').length, 1);
    noErrors(dana); noErrors(sam);
  },

  "a reviewer's changes are suggestions, to take or to turn down; an observer's are left out": async () => {
    const make = async ({ relay, create, me }) => {
      const a = create('note', { title: 'Plan', body: 'Friday\nFree' }, me), b = create('note', { title: 'Text', body: 'Hello' }, me), c = create('note', { title: 'Gone', body: 'z' }, me), m = create('memory', { kind: 'decision', text: 'Blue', scope: 'studio' }, me);
      const s = create('space', { name: 'Launch' }, me), d = create('note', { title: 'In it', body: 'q', space: s.id }, me);
      await relay.save({ records: [a, b, c, m, s, d] }); return { a: a.id, b: b.id, c: c.id, m: m.id, s: s.id, d: d.id };
    };
    const edits = (p, ids) => inRelay(p.page, async ({ relay, create, edit, removeSpace, me }, ids) => {
      const m = create('memory', { kind: 'preference', text: 'No Fridays', scope: 'studio' }, me);
      await relay.save({ records: [edit(relay.book.get(ids.a), { body: 'Tuesday\nFree' }, me), edit(relay.book.get(ids.b), { body: 'Goodbye' }, me), relay.book.removal(relay.book.get(ids.c), me), ...removeSpace(relay.book, ids.s, me), m, create('note', { title: 'Mine', body: 'new' }, me)] });
      return m.id;
    }, ids);
    const [r, o] = await Promise.all([two('REVIEWER', make), two('OBSERVER', make)]);
    await Promise.all([(async () => {
      const { dana: { page }, sam, ids, send } = r, fresh = await edits(sam, ids);
      const said = await take(page, await send(sam, 'Sam', 'review.json'), ['Sam']);
      assert(/New: 1 note/.test(said) && /5 changes will wait for your OK, because Sam is a reviewer/.test(said), said);
      const now = async () => [(await data(page, ids.a)).body, (await data(page, ids.b)).body, !!(await data(page, ids.c)), await inRelay(page, ({ relay }) => relay.book.live('memory').length)];
      same(await now(), ['Friday\nFree', 'Hello', true, 1], 'nothing changed by itself');
      const open = async (id) => { await page.click(`.rl-row[data-id="${id}"]`); await settled(page); if (await top(page).locator('.btn:text-is("Look")').count()) await click(page, 'Look'); };
      await open(ids.a); assert((await top(page).innerText()).includes('Sam suggests a change') && (await top(page).locator('.own').allInnerTexts()).join() === 'Tuesday,Friday', 'what differs stands out');
      await click(page, 'Take it'); await waitToast(page, 'Changed'); await list(page);
      await open(ids.b); await click(page, 'Turn it down'); await waitToast(page, 'Turned down'); await list(page);
      await open(ids.c); await click(page, 'Delete it'); await until(page, ({ texts }) => !texts().includes('z'));
      await page.click('#toasts >> text=Undo'); await until(page, ({ texts }) => texts().includes('z')); await list(page);
      // The space became private meanwhile: deleting it asks first, so that what is in it does not become public unnoticed.
      await inRelay(page, async ({ relay, edit, me }, ids) => { await relay.save({ records: [edit(relay.book.get(ids.s), { private: true }, me)] }); }, ids);
      await open(ids.d); assert((await top(page).innerText()).includes('If you take this, it is not private any more'), await top(page).innerText()); await click(page, 'Turn it down'); await waitToast(page, 'Turned down'); await list(page);
      // No packet made here holds a deleted space, but one made by hand could.
      await inRelay(page, async ({ relay, mergeAs }, ids) => {
        const r = relay.book.get(ids.s), theirs = relay.book.removal(r, { by: relay.book.people.find(x => x.name === 'Sam').id });
        await relay.save({ records: [mergeAs(r, theirs, () => 'suggest').record] });
      }, ids);
      await page.locator('.rl-row .nm:text-is("Launch")').click(); await settled(page); await click(page, 'Delete it');
      assert((await sheet(page).innerText()).includes('not private any more'), await sheet(page).innerText()); await press(page, 'Cancel'); await settled(page);
      await click(page, 'Turn it down'); await waitToast(page, 'Turned down'); await list(page);
      await page.locator('.rl-row >> text=No Fridays').click(); await settled(page); await click(page, 'Take it'); await waitToast(page, 'Added'); await list(page);
      same(await now(), ['Tuesday\nFree', 'Hello', true, 2]);
      assert(await inRelay(page, ({ relay }, id) => !!relay.book.get(id).versions.length, fresh));
      same(await page.locator('.rl-row >> text=/Suggested/').count(), 0, 'nothing left to decide');
      noErrors(r.dana); noErrors(sam);
    })(), (async () => {
      const { dana: { page }, sam, ids, send } = o; await edits(sam, ids);
      const before = await records(page);
      same(await pick(page, await send(sam, 'Sam', 'watch.json'), ['Sam']), null, 'nothing to import'); await waitToast(page, '6 changes are left out, because Sam is an observer');
      same([(await data(page, ids.a)).body, (await data(page, ids.b)).body, !!(await data(page, ids.c)), await page.locator('.rl-row >> text=/Suggested/').count(), await records(page)], ['Friday\nFree', 'Hello', true, 0, before]);
      noErrors(o.dana);
    })()]);
  },

  "a packet from the owner's other phone, and one that only says so: it is asked, and said plainly": async () => {
    const [a, b] = await Promise.all([phone(), phone()]);
    await inRelay(a.page, async ({ relay, create, me }) => { const s = create('space', { name: 'Trips' }, me); await relay.save({ records: [s, create('note', { title: 'Rome', body: 'v1', space: s.id }, me), create('memory', { kind: 'fact', text: 'Fact', scope: 'studio' }, me)] }); });
    await Promise.all([openRelay(a.page), openRelay(b.page)]);
    const all = async (name) => { await a.page.click('.rl-quick >> text=Packets'); await press(a.page, 'Make one with everything…'); await settled(a.page); return pack(a.page, 'Dana', name); };
    const said = await pick(b.page, await all('own.json'), ['Me, on my other device']);
    assert(said.includes('Import from your other device?') && said.includes('Go on only if you did'), said);
    await press(b.page, 'Import'); await waitToast(b.page, 'Imported');
    // From then on it is known, and may change everything: that is why it says so each time.
    await inRelay(a.page, ({ relay, edit, me, dataOf }) => relay.save({ records: relay.book.live('note', 'space').map(r => edit(r, dataOf(r).name ? { name: 'Journeys' } : { body: 'v2' }, me)) }));
    assert((await pick(b.page, await all('own2.json'))).includes('Go on only if you did')); await press(b.page, 'Import'); await waitToast(b.page, 'Imported');
    same(await inRelay(b.page, ({ relay, texts, dataOf }) => [texts(), relay.book.live('space').map(r => dataOf(r).name), relay.book.live('note').map(r => relay.book.isMe(r.created.by))]), [['Fact', 'v2'], ['Journeys'], [true]]);
    noErrors(a); noErrors(b);
  },

  'a private space is in no text, packet or email, and it says so': async () => {
    const p = await phone({ init: native }), { page } = p;
    const ids = await inRelay(page, async ({ relay, create, me }) => {
      const s = create('space', { name: 'Client work', private: true }, me), a = create('note', { title: 'Contract', body: 'SECRET' , space: s.id }, me), b = create('note', { title: 'Open', body: 'fine' }, me);
      await relay.save({ records: [s, a, b, create('memory', { kind: 'fact', text: 'SECRET too', scope: 'space', space: s.id }, me)] }); return { s: s.id, a: a.id, b: b.id };
    });
    await openRelay(page); await show(page, ids.a); await menu(page, 'Share…');
    const none = async () => { const t = await top(page).innerText(); assert(t.includes('stays on this device') && !t.includes('SECRET'), t); same(await page.locator('.rl-ways').count(), 0); };
    await none(); await page.click('.rl-share >> text=For Slipway'); await none(); await list(page);
    await page.click('.rl-quick >> text=Packets'); await press(page, 'Make one with a space…'); await settled(page); await press(page, 'Client work'); await settled(page); await none(); await list(page);
    await page.click('.rl-quick >> text=Packets'); await press(page, 'Make one with everything…'); await settled(page);
    assert(/2 things in a private space stay on this device|3 things in a private space stay on this device/.test(await top(page).innerText()), await top(page).innerText());
    await page.fill('.rl-share [aria-label="Your name"]', 'Dana'); await page.click('text=Save the packet'); await settled(page);
    const [file] = await page.evaluate(() => window.saved);
    assert(file.text.includes('fine') && !/SECRET|Contract|Client work/.test(file.text));
    // The note is open for sharing, and its space becomes private meanwhile.
    await show(page, ids.b); await menu(page, 'Share…'); same(await page.locator('.rl-ways').count(), 1);
    await inRelay(page, ({ relay, edit, me }, ids) => relay.save({ records: [edit(relay.book.get(ids.b), { space: ids.s }, me)] }), ids);
    await page.waitForSelector('.rl-share >> text=stays on this device'); same(await page.locator('.rl-ways').count(), 0);
    noErrors(p);
  },

  'damaged, foreign and oversized files change nothing, and say why': async () => {
    const p = await phone(), { page } = p;
    await addNotes(page, [['Mine', '1']]); await openRelay(page);
    const good = JSON.parse(await inRelay(page, ({ relay, buildPacket, pick }) => buildPacket(relay.book, pick(relay.book, { all: true })).text));
    const before = await everything(page), bad = (patch) => { const x = structuredClone(good); patch(x); return JSON.stringify(x); };
    const files = {
      'This is not a Relay packet': 'hello', 'This is a Slipway backup': JSON.stringify({ app: 'slipway', ...await board(page) }), 'newer Slipway': bad(x => { x.version = 99; }),
      'is damaged': bad(x => { x.records[0].versions[0].v = null; }), 'too big': ' '.repeat(await inRelay(page, ({ PACKET_LIMITS }) => PACKET_LIMITS.chars + 9)),
      'holds too much': bad(x => { x.people = Array.from({ length: 5000 }, (_, i) => ({ ...x.people[0], id: `p${i}` })); }),
    };
    for (const [why, text] of Object.entries(files)) {
      const file = join(tmp, `bad-${why.length}.json`); await writeFile(file, text);
      same(await pick(page, file), null, why); await waitToast(page, why);
    }
    // A cancelled question and a cancelled summary change nothing either.
    const file = join(tmp, 'good.json'); await writeFile(file, bad((x) => { x.from = x.people[0].id = 'p-else'; x.people[0].name = 'Sam'; x.records[0].id = 'n-else'; for (const v of [x.records[0].created, ...x.records[0].versions]) v.by = v.entered = 'p-else'; }));
    await pick(page, file); await back(page);
    const said = await pick(page, file, ['Someone new', 'Next']); assert(said.includes('Import from Sam?'), said); await press(page, 'Cancel'); await settled(page);
    same(await everything(page), before);
    // A packet picked as a backup.
    await settings(page); const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('text=Restore from backup')]); await chooser.setFiles(file);
    await waitToast(page, 'Import it there, under Packets');
    noErrors(p);
  },

  'a note to several people: unread there, answered, and unread here again': async () => {
    const { dana, sam, ids, send } = await two('REVIEWER', async ({ relay, create, me }) => {
      const to = relay.book.people.filter(x => ['Sam', 'Grok'].includes(x.name)).map(x => x.id), n = create('note', { title: 'Meet on Monday?', body: 'At ten', to }, me);
      await relay.save({ records: [n] }); return { n: n.id };
    }, ['Dana', "Yes, that's me"]);
    const dot = (p) => p.page.locator(`.rl-row[data-id="${ids.n}"] .rl-dot, .rl-row[data-id="${ids.n}"] [aria-label="Unread"], .rl-row.unread[data-id="${ids.n}"]`).count();
    assert(await dot(sam) && !(await dot(dana)), 'unread for Sam only');
    await show(sam.page, ids.n); assert(/To (you, Grok|Grok, you)/.test(await top(sam.page).innerText()), await top(sam.page).innerText());
    await sam.page.fill('.page.in [aria-label="Comment"]', 'Ten is fine'); await click(sam.page, 'Add comment'); await back(sam.page);
    same(await dot(sam), 0, 'read');
    await take(dana.page, await send(sam, 'Sam', 'reply-note.json'), ['Sam']);
    assert(await dot(dana), 'the reply is new here'); await show(dana.page, ids.n);
    assert((await top(dana.page).innerText()).includes('Ten is fine'));
    noErrors(dana); noErrors(sam);
  },

  'offline after a reload: an answer comes in, and a packet goes out and in': async () => {
    const p = await phone(), { page } = p, a = await given(page);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await p.ctx.setOffline(true); await page.reload(); await page.waitForSelector('body[data-ready]');
    await shareIn(page, '', `${a.code}\nFrom the plane`); await waitToast(page, 'Answer attached');
    await menu(page, 'Share…'); await page.click('.rl-share >> text=For Slipway'); const file = await pack(page, 'Dana', 'offline.json');
    await list(page); same(await pick(page, file), null); await waitToast(page, 'Nothing new in it');
    noErrors(p);
  },

  '2,000 notes: sharing all of them and taking them in is quick': async () => {
    const [a, b] = await Promise.all([phone({ init: native }), phone()]);
    await inRelay(a.page, ({ relay, create, me }) => relay.save({ records: Array.from({ length: 2000 }, (_, i) => create('note', { title: `Note ${i}`, body: `Text ${i} `.repeat(40) }, me)) }));
    await Promise.all([openRelay(a.page), openRelay(b.page)]);
    const time = (page, act, sel) => page.evaluate(async ([act, sel]) => { const from = performance.now(); document.querySelectorAll(act)[document.querySelectorAll(act).length - 1].click(); while (!document.querySelector(sel)) await new Promise(r => requestAnimationFrame(r)); return Math.round(performance.now() - from); }, [act, sel]);
    await a.page.click('.rl-quick >> text=Packets'); await settled(a.page);
    const open = await time(a.page, '.sheet.in .menu button:nth-of-type(2)', '.rl-share .rl-ways');
    await a.page.fill('.rl-share [aria-label="Your name"]', 'Dana');
    const make = await a.page.evaluate(async () => { const from = performance.now(); document.querySelector('.rl-share .rl-ways .btn').click(); while (!window.saved.length) await new Promise(r => requestAnimationFrame(r)); return Math.round(performance.now() - from); });
    const file = join(tmp, 'big.json'); await writeFile(file, (await a.page.evaluate(() => window.saved))[0].text);
    assert((await pick(b.page, file, ['Someone new', 'Next'])).includes('New: 2,000 notes'));
    const from = Date.now(); await press(b.page, 'Import'); await waitToast(b.page, 'Imported'); const took = Date.now() - from;
    console.log(`      the page ${open}, making the file ${make}, taking it in ${took} ms`);
    same(await records(b.page), 2000);
    assert(open < 1500 && make < 1500 && took < 4000, 'too slow');
    noErrors(a); noErrors(b);
  },
});

/** Back to Relay's list, from whatever is open. */
async function list(page) { while (await page.locator('.page.in, .sheet.in').count()) await back(page); return page; }
async function openRelayList(page) { await list(page); await page.waitForSelector('.rl-quick'); }
