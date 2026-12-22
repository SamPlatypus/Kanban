// Packets from other phones: picking the file, asking who sent it, saying what
// it would do, and only then taking it in. And making one of more than a note.
import { confirmDialog, menuSheet, promptDialog, toast } from '../../js/ui.js';
import { dataOf } from '../core/records.js';
import { countPlan, maybeMe, PACKET_LIMITS, planImport, readPacket } from '../core/packet.js';
import { changePerson, signature, verdictFor } from '../core/people.js';
import { sameName } from '../core/util.js';
import { attempt, byName, count, nameOf, pickApp } from './parts.js';

const slow = { duration: 8000 }; // for messages that say why something did not work

export async function packetsMenu(rl, space = null) {
  const some = rl.book.live('note', 'handoff', 'memory').length, spaces = rl.book.live('space').sort(byName);
  const what = await menuSheet({ title: 'Packets', items: [
    { label: 'Import a packet…', icon: 'download', value: 'import' },
    ...(some ? [{ sep: true }, { label: 'Make one with everything…', icon: 'archive', value: 'all' },
      spaces.length ? { label: 'Make one with a space…', icon: 'folder', value: 'space' } : null,
      { label: 'Make one about an app…', icon: 'phone', value: 'app' }] : []),
  ].filter(Boolean) });
  if (what === 'import') importPacket(rl);
  else if (what === 'all') rl.share({ all: true }, { title: 'Relay' });
  else if (what === 'app') { const x = await pickApp(rl, null, { none: false }); if (x) rl.share({ app: x.app.id }, { title: x.app.name }); } else if (what === 'space') {
    const id = await menuSheet({ title: 'Which space?', items: [{ label: 'General', icon: 'inbox', value: '', current: space === '' }, ...spaces.map(r => ({ label: dataOf(r).name, icon: rl.book.isPrivate(r) ? 'lock' : 'folder', value: r.id, current: r.id === space }))] });
    if (id !== null) rl.share({ space: id }, { title: rl.book.spaceName(id) });
  }
}

/** Who a packet is from: what planImport needs to know, or null. The owner says so once; after that the id in it is known. */
async function askSender(rl, name, guess) {
  await rl.host.syncPeople();
  const unsigned = sameName(name, 'You'), people = rl.book.people.filter(p => p.kind === 'human' && !p.gone && p.id !== rl.book.me).sort((a, b) => (b.id === guess) - (a.id === guess) || a.name.localeCompare(b.name));
  const who = await menuSheet({ title: unsigned ? 'Who sent this?' : `Who is “${name}”?`, items: [
    ...people.map(p => ({ label: p.name, icon: 'users', value: p.id, current: p.id === guess })),
    { label: people.length ? 'Someone else' : 'Someone new', icon: 'plus', value: 'new' }, { sep: true },
    { label: 'Me, on my other device', icon: 'phone', value: rl.book.me },
  ] });
  if (who !== 'new') return who && { sender: who };
  const newcomer = (await promptDialog({ title: 'Who sent it?', label: 'Their name', value: unsigned ? '' : name, confirm: 'Next', hint: 'Until they are on your board with a role, changes they make to your notes come as suggestions.' }))?.trim().slice(0, 80);
  return newcomer ? { newcomer } : null;
}

/** Which of the people it is for is the owner: { id, name }, with id '' for none of them, or null to stop. */
async function askMe(list) {
  const one = list.length === 1;
  const id = await menuSheet({ title: one ? `It is for ${list[0].name}. Is that you?` : 'Which of them is you?', items: [
    ...list.map(q => ({ label: one ? "Yes, that's me" : q.name, icon: 'users', value: q.id })), { label: one ? 'No, someone else' : 'None of them', icon: 'close', value: '' },
  ] });
  return id === null ? null : list.find(q => q.id === id) || { id: '' };
}

export async function importPacket(rl) {
  let text;
  try { text = await rl.host.device.pickFile('.json,application/json', PACKET_LIMITS.chars * 4); } catch (e) { console.warn('Relay:', e); toast('That file could not be read', slow); return; }
  if (text === null) return;
  const r = readPacket(text);
  if (!r.ok) { toast(r.error, slow); return; }
  let from = {};
  const plan = () => attempt(() => planImport(rl.book, r.packet, from));
  let p = plan();
  if (p?.needsSender) { from = await askSender(rl, p.name, p.guess); p = from && plan(); }
  if (!p) return;
  const asked = rl.book.isMe(p.sender) ? [] : maybeMe(rl.book, r.packet), me = asked.length ? await askMe(asked) : { id: '' };
  if (!me) return;
  if (me.id) { from = { ...from, same: { [me.id]: rl.book.me } }; p = plan(); }
  if (!p) return;
  /** The list of people to save: who is who, and the name the owner is known by there. */
  const people = () => (me.id && !signature(rl.book) ? changePerson(p.people, rl.book.me, { signs: me.name }) : p.people);
  const mine = rl.book.isMe(p.sender), sender = mine ? 'your other device' : from.newcomer || nameOf(rl, p.sender);
  const lines = says(p, sender, mine ? 'owner' : rl.book.person(p.sender)?.role || 'reviewer');
  if (!p.records.length) {
    if (p.people.length) rl.save([], { people: people() });
    toast(p.refused ? lines.at(-1) : 'Nothing new in it. You have all of it already.', slow);
    return;
  }
  if (!await confirmDialog({
    title: `Import from ${sender}?`, confirm: 'Import', list: lines,
    message: mine ? 'It says that you made it yourself, so it may change everything here. Go on only if you did.' : `Made ${rl.host.date(r.packet.at)}.`,
  })) return;
  p = plan(); // something may have changed while the question was open
  if (!p) return;
  const safe = await rl.save(p.records, { people: p.people.length ? people() : undefined, unread: p.touched });
  if (safe) toast(p.conflicts.length ? 'Imported. Both versions of what you both changed are kept: choose one.' : p.suggested.length ? 'Imported. Look over what they suggest.' : 'Imported');
}

const KINDS = [['note', 'note', 'notes'], ['comment', 'comment', 'comments'], ['memory', 'memory entry', 'memory entries'], ['space', 'space', 'spaces']];
/** What importing does, in a few lines. */
function says(p, sender, role) {
  const by = countPlan(p), out = [], all = (what, how) => {
    const list = KINDS.filter(([k]) => by[k]?.[what]).map(([k, one, many]) => count(by[k][what], one, many));
    if (list.length) out.push(how(list.join(', ')));
  };
  all('added', s => `New: ${s}`);
  all('updated', s => `Changed: ${s}`);
  all('deleted', s => `Deleted: ${s}`);
  const n = p.conflicts.length, m = p.suggested.length;
  if (n) out.push(`${n === 1 ? 'One of them you' : `${n} of them you`} changed too. Both versions are kept, and you choose.`);
  if (m) out.push(`${count(m, 'change')} will wait for your OK${verdictFor(role) === 'suggest' ? `, because ${sender} is ${/^[aeiou]/.test(role) ? 'an' : 'a'} ${role}` : ''}.`);
  if (p.refused) out.push(`${count(p.refused, 'change')} ${p.refused === 1 ? 'is' : 'are'} left out${verdictFor(role) === 'refuse' ? `, because ${sender} is an observer` : ''}.`);
  return out;
}
