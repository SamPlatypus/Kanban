// Tiny DOM builder. Strings always become text nodes (never markup), so app
// names and notes from imported JSON can't inject HTML.

export function h(tag, props = null, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'text') el.textContent = v;
      else if (k === 'style') Object.assign(el.style, v);
      else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k in el && typeof v !== 'string') el[k] = v;
      else el.setAttribute(k, v === true ? '' : String(v));
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

// Stroke icons on a 24-unit grid. Constant path data only.
const ICONS = {
  ripple: '<circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="9.8" opacity=".55"/>',
  heat: '<path d="M12 3c.8 3.2 4.8 5.2 4.8 9.8a4.8 4.8 0 0 1-9.6 0c0-2.1 1.1-3.6 2.3-4.6.2 1.5.9 2.5 2 3C10.9 9 11.2 5.8 12 3z"/>',
  freeze: '<path d="M12 2.5v19M3.8 7.25l16.4 9.5M20.2 7.25 3.8 16.75"/><path d="m9.6 4.2 2.4 2 2.4-2M9.6 19.8l2.4-2 2.4 2M4.4 10.5l3.1-.6-1-3M19.6 13.5l-3.1.6 1 3M4.4 13.5l3.1.6-1 3M19.6 10.5l-3.1-.6 1-3"/>',
  play: '<path d="M8 5.5v13l10.5-6.5z"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2.4"/>',
  list: '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.6" cy="6.5" r="1.1" fill="currentColor"/><circle cx="4.6" cy="12" r="1.1" fill="currentColor"/><circle cx="4.6" cy="17.5" r="1.1" fill="currentColor"/>',
  layers: '<path d="M4 7h9M18 7h2M4 17h3M12 17h8"/><circle cx="15.5" cy="7" r="2.4"/><circle cx="9.5" cy="17" r="2.4"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  pin: '<path d="M12 16.5V22M8.5 3h7l-1 6 3.5 4.5H6L9.5 9z"/>',
  target: '<circle cx="12" cy="12" r="7.5"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  dataset: '<ellipse cx="12" cy="5.5" rx="7.5" ry="2.8"/><path d="M4.5 5.5v13c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8v-13M4.5 12c0 1.6 3.4 2.8 7.5 2.8s7.5-1.2 7.5-2.8"/>',
  api: '<path d="m7.5 7.5-4.5 4.5 4.5 4.5M16.5 7.5l4.5 4.5-4.5 4.5M13.6 4.5l-3.2 15"/>',
  library: '<path d="M3.5 7.5 12 3.2l8.5 4.3v9L12 20.8l-8.5-4.3z"/><path d="M3.5 7.5 12 11.8l8.5-4.3M12 11.8v9"/>',
  framework: '<rect x="6" y="6" width="12" height="12" rx="2"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><path d="M9.5 2.5V6M14.5 2.5V6M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5"/>',
  download: '<path d="M12 4v11M7.5 10.5 12 15l4.5-4.5M5 19.5h14"/>',
  upload: '<path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 19.5h14"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.2"/><path d="M15.5 8.5V6.2A1.7 1.7 0 0 0 13.8 4.5H6.2a1.7 1.7 0 0 0-1.7 1.7v7.6c0 .9.8 1.7 1.7 1.7h2.3"/>',
  reset: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4.5v4h4"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  sort: '<path d="M8 9l4-4 4 4M8 15l4 4 4-4"/>',
  install: '<rect x="6.5" y="2.5" width="11" height="19" rx="2.5"/><path d="M12 7v7M9.2 11.4 12 14.2l2.8-2.8M10.5 18.5h3"/>',
};

export function icon(name, cls = '') {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  if (cls) svg.setAttribute('class', cls);
  svg.innerHTML = ICONS[name] ?? '';
  return svg;
}

export function clear(el) {
  while (el.firstChild) el.removeChild(el.firstChild);
  return el;
}

/** A segmented control. options: [{value, label}] */
export function segmented(options, value, onChange, { label, full = false } = {}) {
  const seg = h('div', { class: 'seg' + (full ? ' full' : ''), role: 'group', 'aria-label': label });
  for (const o of options) {
    const b = h('button', { type: 'button', 'aria-pressed': String(o.value === value), text: o.label });
    b.addEventListener('click', () => {
      for (const x of seg.children) x.setAttribute('aria-pressed', String(x === b));
      onChange(o.value);
    });
    seg.append(b);
  }
  return seg;
}

/** A labelled switch row. */
export function switchRow(id, labelText, checked, onChange, hint) {
  const input = h('input', { type: 'checkbox', class: 'switch', id, role: 'switch', checked: !!checked });
  input.addEventListener('change', () => onChange(input.checked));
  return h('div', null,
    h('div', { class: 'field-row' }, h('label', { for: id, text: labelText }), input),
    hint ? h('p', { class: 'hint', text: hint }) : null,
  );
}

/** A labelled range slider with live value text. */
export function rangeField(id, labelText, { min, max, step, value, format = (v) => String(v), onInput, onChange }) {
  const val = h('span', { class: 'val', text: format(value) });
  const input = h('input', { type: 'range', id, min: String(min), max: String(max), step: String(step), value: String(value) });
  input.addEventListener('input', () => {
    const v = Number(input.value);
    val.textContent = format(v);
    onInput?.(v);
  });
  input.addEventListener('change', () => onChange?.(Number(input.value)));
  return h('div', { class: 'field' }, h('div', { class: 'field-head' }, h('label', { for: id, text: labelText }), val), input);
}
