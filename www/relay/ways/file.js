// A file the owner saves and passes on: a text as Markdown, or a packet that
// another Slipway imports.
/** A name every system takes, from a title. */
export const fileName = (title, end) => `${[...title.replace(/[\p{C}\\/:*?"<>|#%]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[ .]+/, '')].slice(0, 60).join('').replace(/[ .]+$/, '') || 'Relay'}${end}`;

/** @type {import('./index.js').Way} */
export const file = {
  id: 'file', icon: 'download', carries: { text: 'File', packet: 'Save the packet' },
  here: () => true,
  send: (device, { kind, title, text }) => (kind === 'packet'
    ? device.saveFile(fileName(title, '.relay.json'), 'application/json', text)
    : device.saveFile(fileName(title, '.md'), 'text/markdown', text)),
  said: (who) => `Made a file. Pass it on${who ? ` to ${who}` : ''} from where you save it.`,
  did: (who) => (who ? `Made a file for ${who}` : 'Made a file'),
};
