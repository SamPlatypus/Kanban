// The ways a brief can leave this device. Each is one file that says what it is
// and does it; a new one, online or not, is another file and its place in WAYS.
import { copy } from './copy.js';
import { share } from './share.js';

/**
 * What the app around Relay can do on this device. Both resolve to false if
 * the owner backed out, and reject if it did not work.
 * @typedef {object} Device
 * @property {() => boolean} canShare  whether there is a share sheet
 * @property {(title: string, text: string) => Promise<boolean>} share
 * @property {(text: string) => Promise<boolean>} copy
 *
 * @typedef {object} Way
 * @property {string} id     kept with the brief that left (`via`)
 * @property {string} label  on its button
 * @property {string} icon
 * @property {number} [max]  the longest text it can carry, in characters
 * @property {(device: Device) => boolean} here  whether this device has it
 * @property {(device: Device, brief: { title: string, text: string }) => Promise<boolean>} send  false if the owner backed out
 * @property {(who: string) => string} said   what Relay says right after. Never "sent": nobody tells it whether that happened.
 * @property {(who: string) => string} did    the same, later, in the handoff
 */

/** @type {Way[]} the usual one first */
export const WAYS = [share, copy];
export const waysHere = (device) => WAYS.filter(w => w.here(device));
/** What to say of a brief that left, also by a way this version does not know. */
export const didBy = (via, who) => (WAYS.find(w => w.id === via)?.did || share.did)(who);
