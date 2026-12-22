// Android's share sheet, or the browser's: the owner picks the AI app there.
import { BRIEF_LIMIT } from '../core/brief.js';

/** @type {import('./index.js').Way} */
export const share = {
  id: 'share', icon: 'share', carries: { text: 'Share' },
  fits: ({ text }) => text.length <= BRIEF_LIMIT, // with a lot more than this, Android closes the app
  here: (device) => device.canShare(),
  send: (device, { title, text }) => device.share(title, text),
  said: () => 'Shared',
  did: (who) => (who ? `Shared with ${who}` : 'Shared'),
};
