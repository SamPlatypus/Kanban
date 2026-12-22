// Small helpers shared by Relay's core. Pure: no DOM, no storage, no imports
// from the board. That holds for every file in this folder (a unit test checks).

/** An expected refusal, with a message that can be shown to the owner as it is. */
export class RelayError extends Error {
  constructor(message, code = 'invalid') {
    super(message);
    this.name = 'RelayError';
    this.code = code;
  }
}

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  return (Date.now().toString(36) + Math.random().toString(36).slice(2, 10)).slice(0, 16);
}

/** A random whole number below n. */
export function randomBelow(n) {
  if (globalThis.crypto?.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0] % n;
  return Math.floor(Math.random() * n);
}

export const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
/** Names are compared the way the board and Schedule compare them. */
export const sameName = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
/** Compares data made by the same cleaner, so the keys are always in the same order. */
export const sameData = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const ID = /^[A-Za-z0-9][\w.-]{0,63}$/;
export const isId = (x) => typeof x === 'string' && ID.test(x);

// Control characters, and the ones that reverse or hide text: a name or title
// from someone else's file must not be able to pose as another.
const HIDDEN = /[\u0000-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]+/g;

/** One line of text. Too long is an error, never a silent cut. */
export function line(x, max, what = 'text') {
  const s = String(x ?? '').replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim();
  if (s.length > max) throw new RelayError(`The ${what} is too long (${s.length} characters, the most is ${max}).`, 'too-long');
  return s;
}

/** Text of any number of lines, kept as written except for line endings. */
export function text(x, max, what = 'text') {
  const s = String(x ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '');
  if (s.length > max) throw new RelayError(`The ${what} is too long (${s.length} characters, the most is ${max}).`, 'too-long');
  return s;
}
