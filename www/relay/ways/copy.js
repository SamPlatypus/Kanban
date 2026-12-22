// The clipboard, to paste into an app or a web page.
/** @type {import('./index.js').Way} */
export const copy = {
  id: 'copy', label: 'Copy', icon: 'copy',
  here: () => true,
  send: (device, { text }) => device.copy(text),
  said: (who) => (who ? `Copied. Paste it to ${who}.` : 'Copied'),
  did: (who) => (who ? `Copied for ${who}` : 'Copied'),
};
