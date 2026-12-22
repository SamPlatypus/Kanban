// The ways out of this device. Each is one file that says what it is and does
// it; a new one, online or not, is another file and its place in WAYS.
import { copy } from './copy.js';
import { email } from './email.js';
import { file } from './file.js';
import { share } from './share.js';

/**
 * What the app around Relay can do on this device. Everything that returns a
 * promise resolves to false if the owner backed out, as far as the device
 * tells, and rejects if it did not work.
 * @typedef {object} Device
 * @property {() => boolean} canShare  whether there is a share sheet
 * @property {(title: string, text: string) => Promise<boolean>} share
 * @property {(text: string) => Promise<boolean>} copy
 * @property {(mail: { to: string[], subject: string, body: string }) => Promise<boolean>} email  open the mail app with this filled in
 * @property {() => number} mailRoom  how long a mailto link may be here, in characters
 * @property {(name: string, type: string, text: string) => Promise<boolean>} saveFile  let the owner save this text as a file
 * @property {(accept: string, max: number) => Promise<string|null>} pickFile  the text of a file the owner picks, at most `max` bytes of it; null if none
 *
 * What leaves: a text to read, or a packet for another Slipway.
 * @typedef {{ kind: 'text'|'packet', title: string, text: string, to?: string[] }} Load  to: email addresses
 *
 * @typedef {object} Way
 * @property {string} id     kept with the brief that left (`via`)
 * @property {string} icon
 * @property {{ text?: string, packet?: string }} carries  what it can take, each with the label of its button
 * @property {(load: Load) => boolean} [fits]  false for a text that is too long for it
 * @property {boolean} [addressed]  it needs to know the email addresses of the people it is for
 * @property {(device: Device) => boolean} here  whether this device has it
 * @property {(device: Device, load: Load) => Promise<boolean|string>} send  false if the owner backed out; a text to say instead of `said`
 * @property {(who: string) => string} said   what Relay says right after. Never "sent": nobody tells it whether that happened.
 * @property {(who: string) => string} did    the same, later, in the handoff
 */

/** @type {Way[]} the usual one first */
export const WAYS = [share, copy, email, file];
/** The ones there are on this device for a text or a packet. */
export const waysHere = (device, kind = 'text') => WAYS.filter(w => w.carries[kind] && w.here(device));
const wayOf = (via) => WAYS.find(w => w.id === via) || share; // a later version may have others
/** What to say of a brief that left. */
export const didBy = (via, who) => wayOf(via).did(who);
export const iconOf = (via) => wayOf(via).icon;
