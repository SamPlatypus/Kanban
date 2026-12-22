// Relay inside Slipway: the only file that knows both the board and Relay
// (www/relay). It loads Relay and opens its database once the board is up, so
// that the board starts as fast as without it. It keeps Relay's people in line
// with the board's, and gives the board's backup, erase and save-on-exit what
// they need. If Relay does not open, the board works as usual and says so
// where it matters.
import { getState, onChange } from './store.js';
import { debounce, toast } from './ui.js';
import { toScheduleBoard } from './schedata.js';

/** Relay's store, null until its code is loaded. */
export let relay = null;
let core = null; // the parts of its core used here
let loading = null;
function load() {
  loading ||= Promise.all([import('../relay/store.js'), import('../relay/core/backup.js'), import('../relay/core/people.js')]).then(([store, backup, people]) => {
    core = { ...backup, ...people };
    relay = store.relayStore();
    relay.onError(debounce((e) => { console.warn('Relay:', e); toast(`Couldn't save your notes (${e?.name || 'error'}). Free some space or back up now.`, { duration: 8000 }); }, 2000));
  });
  return loading;
}

/** Whether Relay is open, waiting for it if it is just starting. It gets another try if it failed. */
export async function relayReady() {
  try { await load(); } catch (e) { console.warn('Relay could not be loaded', e); loading = null; return false; }
  return relay.open();
}
export async function startRelay() {
  onChange((reason) => { if (['replace', 'import', 'restore'].includes(reason)) syncPeople(); }); // another board, other people
  if (await relayReady()) await syncPeople();
}
export const flushRelay = () => relay?.flush();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushRelay(); });
window.addEventListener('pagehide', () => flushRelay());

// ---------------- people ----------------
/** Everyone the board knows: the AI team, names on apps and Schedule's members. */
const roster = () => toScheduleBoard(getState()).members.map(m => ({
  name: m.name, kind: m.kind === 'AI_AGENT' ? 'agent' : 'human', role: String(m.role || '').toLowerCase(), skills: m.skills,
}));
const quietly = (job) => job.catch(e => console.warn('Relay: people not updated', e));
/** Bring Relay's people in line with the board. Someone who left the board stays, with their notes. */
export async function syncPeople() {
  if (relay?.status === 'ready') await quietly(relay.changePeople((people, me) => core.syncRoster(people, roster(), me)));
}
/** A name changed in the AI team list or in Schedule: the same person in Relay follows. */
export async function renameInRelay(from, to) {
  if (await relayReady()) await quietly(relay.changePeople((people, me) => core.renamePerson(people, from, to, me)));
}

// ---------------- backup, restore, erase ----------------
const count = (n, one, many) => (n ? [`${n} ${n === 1 ? one : many}`] : []);
/** "12 notes and 3 memory entries", or '' when there is nothing. */
const holds = ({ notes, memory }) => [...count(notes, 'note', 'notes'), ...count(memory, 'memory entry', 'memory entries')].join(' and ');

/** Relay's part of a backup, or undefined while it is not open. */
export const relayBackup = () => (relay?.book ? relay.backup() : undefined);
/** What Relay holds, in words; '' when empty or not open. */
export async function relayHolds() {
  await relayReady();
  return relay?.book ? holds(core.contents(relay.book.records.values())) : '';
}

/** Check the `relay` key of a backup. `about` is what the restore dialog says about it. */
export async function readRelayPart(raw) {
  const [open, here] = [await relayReady(), await relayHolds()];
  if (raw === undefined) return { about: here ? ' It has nothing from Relay, so your notes there stay as they are.' : '' };
  if (!relay) return { about: " Relay can't be opened right now, so its part is left out." };
  const r = core.readBackup(raw);
  if (!r.ok) return { about: ` Relay stays as it is, because its part of this file can't be used: ${r.error}.` };
  const there = holds(core.contents(r.backup.records));
  if (!open) return { about: there ? ` It also has ${there} from Relay, but Relay can't be opened right now, so those are left out.` : '' };
  if (!there && !here) return { backup: r.backup, about: '' };
  return { backup: r.backup, about: ` From Relay it has ${there || 'nothing'}${here ? `; you have ${here}` : ''}. Merge keeps both texts of a note that changed on both sides.` };
}

/** Merge or replace. Resolves to { text, failed }: text is '' or goes after the board's own message. Relay changes completely or not at all. */
export async function restoreRelay({ backup }, how) {
  if (!backup) return { text: '' };
  try {
    if (how === 'replace') {
      await relay.replaceWith(backup);
      const there = holds(core.contents(backup.records));
      return { text: there && (there.includes(' and ') ? `, ${there}` : ` and ${there}`) };
    }
    const { added, updated, conflicts } = await relay.mergeWith(backup);
    const news = [...count(added, 'added', 'added'), ...count(updated, 'updated', 'updated')].join(', ');
    return { text: news && `. Relay: ${news}${conflicts ? ` (${conflicts} with two versions, both kept)` : ''}` };
  } catch (e) {
    console.warn('Relay restore failed', e);
    return { text: `. Relay couldn't be restored (${e?.name || 'error'}) and is as it was.`, failed: true };
  }
}

/** Erase Relay after keeping a snapshot. False if it is not open; throws, with nothing erased, if the snapshot can't be kept. */
export async function eraseRelay() {
  if (!(await relayReady())) return false;
  await relay.erase();
  return true;
}
/** Relay's snapshots for the list in Settings, latest first. */
export async function relaySnapshots() {
  if (!(await relayReady())) return [];
  try { return (await relay.snapshots()).map(s => ({ ...s, holds: holds(s) || 'drafts only' })); } catch (e) { console.warn('Relay:', e); return []; }
}
export async function restoreRelaySnapshot(key) {
  await relay.restoreSnapshot(key);
  await syncPeople();
}
