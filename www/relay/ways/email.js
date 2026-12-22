// The phone's mail app, with who it is for, the subject and the text filled in.
// The owner sends it from there.
/** A mailto link. Line breaks are the ones the standard asks for. */
export const mailto = ({ to = [], subject = '', body = '' }) => {
  const say = (s) => encodeURIComponent(s.replace(/\p{Cs}/gu, '\ufffd')); // half an emoji would throw
  return `mailto:${to.map(a => say(a).replace(/%40/g, '@')).join(',')}?subject=${say(subject)}&body=${say(body.replace(/\r?\n/g, '\r\n'))}`;
};

/** @type {import('./index.js').Way} */
export const email = {
  id: 'email', icon: 'mail', carries: { text: 'Email' }, addressed: true,
  here: () => true,
  async send(device, { title, text, to = [] }) {
    if (mailto({ to, subject: title, body: text }).length <= device.mailRoom()) return device.email({ to, subject: title, body: text });
    // More than a link can carry, and most systems would drop it without a word.
    await device.copy(text);
    return await device.email({ to, subject: title, body: '' }) && 'It is too long to fill in, so it is copied. Paste it in your mail app.';
  },
  said: () => 'Opened in your mail app',
  did: (who) => (who ? `Opened in your mail app for ${who}` : 'Opened in your mail app'),
};
