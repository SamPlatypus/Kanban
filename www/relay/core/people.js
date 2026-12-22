// The people and agents Relay knows, and what their role lets a packet do.
//
// Names are the only thing the board, Schedule and Relay share, so Relay gives
// everyone an id of its own and follows names around it: renames, removals,
// and the ids other phones use for the same person (`aliases`).
//
//   { id, name, kind: 'human'|'agent', role, skills, aliases: [id…],
//     was: [name…],     // former names, so that undoing a rename finds the same person
//     email,            // where the owner writes to them; never leaves this phone
//     signs,            // the owner only: the name others see in a packet, when it is not `name`
//     gone: true,       // no longer on the board; kept because their notes are
//     guest: true }     // known from a packet, not from the board
import { isId, isObj, line, sameName, uid } from './util.js';
import { LIMITS } from './records.js';

export const ROLES = ['owner', 'collaborator', 'reviewer', 'agent', 'observer'];

/** What an edit by someone with this role does when it arrives in a packet. Schedule's observers are read-only. */
export function verdictFor(role) {
  if (role === 'owner' || role === 'collaborator') return 'apply';
  return role === 'observer' ? 'refuse' : 'suggest';
}
const STRICT = ['apply', 'suggest', 'refuse'];
/** The stricter of two verdicts: passing on someone's edit gives it no more rights than its author has, and no more than the sender has. */
export const stricter = (a, b) => (STRICT.indexOf(a) >= STRICT.indexOf(b) ? a : b);

/** A name as Relay keeps it. The board's names are free text of any length; only a packet's are capped. */
const tidy = (name) => line(name, Infinity);

export function person(raw) {
  const kind = raw.kind === 'agent' ? 'agent' : 'human';
  const p = {
    id: raw.id || uid(), name: tidy(raw.name) || 'Unnamed', kind,
    role: ROLES.includes(raw.role) ? raw.role : kind === 'agent' ? 'agent' : 'reviewer',
    skills: Array.isArray(raw.skills) ? raw.skills.map(tidy).filter(Boolean) : [],
    aliases: Array.isArray(raw.aliases) ? [...new Set(raw.aliases.filter(x => isId(x) && x !== raw.id))] : [],
  };
  if (Array.isArray(raw.was) && raw.was.length) p.was = raw.was.map(tidy);
  if (isEmail(raw.email)) p.email = raw.email;
  if (tidy(raw.signs)) p.signs = tidy(raw.signs).slice(0, LIMITS.name);
  if (raw.gone) p.gone = true;
  if (raw.guest) p.guest = true;
  return p;
}

/** Good enough to write to: one address, with nothing in it that would mean something else in a mailto link. */
export const isEmail = (x) => typeof x === 'string' && x.length <= 254 && /^[^\s@,;:<>()"?&]+@[^\s@,;:<>()"?&]+$/.test(x);
/** What the owner calls themselves to others, or ''. On the board they start as "You". */
export function signature(book) {
  const p = book.person(book.me);
  return p.signs || (sameName(p.name, 'You') ? '' : p.name);
}
/** The list with something about one person changed. */
export const changePerson = (people, id, patch) => people.map(p => (p.id === id ? person({ ...p, ...patch }) : p));

const without = (p, ...keys) => Object.fromEntries(Object.entries(p).filter(([k]) => !keys.includes(k)));
const samePerson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Bring the list in line with the board: `board` is everyone the board and
 * Schedule know, as { name, kind, role, skills }. New names are added, and
 * people no longer on it are marked as gone, never dropped. The owner is
 * matched by role, because their name in Schedule starts as "You". Returns the
 * same array when nothing changed.
 */
export function syncRoster(people, board, me) {
  const roster = board.map(r => ({ ...r, name: tidy(r.name) })).filter(r => r.name);
  const out = people.map(p => ({ ...p }));
  const placed = new Set();
  const onRoster = (name) => roster.some(r => sameName(r.name, name));
  const free = (test) => out.findIndex((p, i) => !placed.has(i) && p.id !== me && test(p));
  for (const r of roster) {
    let i = r.role === 'owner' ? out.findIndex(p => p.id === me) : free(p => sameName(p.name, r.name) && !p.gone);
    if (i < 0) i = free(p => sameName(p.name, r.name));
    // A rename that was undone on the board: the person who used to have this name.
    if (i < 0) i = free(p => !onRoster(p.name) && p.was?.some(n => sameName(n, r.name)));
    const known = i < 0 ? null : out[i];
    const next = person({ ...known, id: known?.id || (r.role === 'owner' ? me : undefined), name: r.name, kind: r.kind, role: r.role, skills: r.skills });
    delete next.gone; delete next.guest;
    if (known && !sameName(known.name, next.name)) next.was = formerNames(known, next.name);
    if (known) out[i] = next; else i = out.push(next) - 1;
    placed.add(i);
  }
  out.forEach((p, i) => { if (!placed.has(i) && p.id !== me && !p.guest) p.gone = true; });
  return out.length === people.length && out.every((p, i) => samePerson(person(people[i]), person(p))) ? people : out;
}
const formerNames = (p, now) => [...new Set([...(p.was || []), p.name])].filter(n => !sameName(n, now)).slice(-20);

/**
 * A rename on the board. If someone already has the new name, the board now
 * treats the two as one person, and so does Relay: the old id becomes an alias.
 */
export function renamePerson(people, before, after, me) {
  const from = tidy(before), name = tidy(after);
  const p = people.find(x => sameName(x.name, from) && !x.gone) || people.find(x => sameName(x.name, from));
  if (!p || !name || p.name === name) return people;
  const other = people.find(x => x !== p && sameName(x.name, name));
  if (!other) return people.map(x => (x === p ? { ...x, name, ...(sameName(p.name, name) ? {} : { was: formerNames(p, name) }) } : x));
  const [keep, drop] = p.id === me ? [p, other] : [other, p];
  const joined = { ...without(keep, 'gone'), name, aliases: [...new Set([...keep.aliases, drop.id, ...drop.aliases])], was: formerNames({ ...keep, was: [...(keep.was || []), ...(drop.was || []), drop.name] }, name) };
  if (!joined.was.length) delete joined.was;
  if (!joined.email && drop.email) joined.email = drop.email;
  return people.filter(x => x !== drop).map(x => (x === keep ? joined : x));
}

/** Someone removed on the board: they stay in Relay, with their notes, and are not offered any more. */
export function removePerson(people, removed, me) {
  const name = tidy(removed);
  return people.some(p => sameName(p.name, name) && p.id !== me && !p.gone)
    ? people.map(p => (sameName(p.name, name) && p.id !== me ? { ...p, gone: true } : p)) : people;
}

/** People from a packet: who they are, and none of what they claim to be allowed to do. */
export function cleanPacketPerson(raw) {
  if (!isObj(raw) || !isId(raw.id)) return null;
  const p = person({ id: raw.id, name: line(raw.name, LIMITS.name, 'name'), kind: raw.kind, aliases: Array.isArray(raw.aliases) ? raw.aliases.slice(0, 100) : [] });
  return { id: p.id, name: p.name, kind: p.kind, aliases: p.aliases };
}

/** "Grok, pasted by you": the stated author, and who put it into Relay when that was someone else. */
export function authorLine(version, find, me) {
  const by = find(version.by), entered = find(version.entered);
  const name = (p) => (p?.id === me ? 'you' : p?.name || 'someone');
  const author = by?.id === me ? 'You' : name(by);
  // Shared in from another app, and nobody said who wrote it.
  if (version.how === 'shared' && (version.by === version.entered || (by && by === entered))) return `Shared in by ${name(entered)}`;
  if (version.by === version.entered || (by && by === entered)) return author === 'someone' ? 'Someone' : author;
  return `${author === 'someone' ? 'Someone' : author}, ${version.how === 'pasted' ? 'pasted' : version.how === 'shared' ? 'shared in' : 'added'} by ${name(entered)}`;
}
