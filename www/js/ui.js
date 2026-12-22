// UI toolkit: tiny DOM builder, icons, overlay stack (wired to history so the
// Android back button/gesture closes sheets), toasts and dialogs.

export function h(tag, props, ...kids) {
  const el = typeof tag === 'string' ? document.createElement(tag) : tag;
  if (props) {
    for (const k in props) {
      const v = props[k];
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'style') {
        if (typeof v === 'string') el.setAttribute('style', v);
        else for (const s in v) { if (v[s] != null) el.style.setProperty(s, v[s]); }
      } else if (k === 'dataset') Object.assign(el.dataset, v);
      else if (k === 'html') el.innerHTML = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (PROPS.has(k)) el[k] = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, kids);
  return el;
}
const PROPS = new Set(['value', 'checked', 'disabled', 'hidden', 'selected', 'open', 'indeterminate', 'multiple', 'readOnly', 'tabIndex', 'textContent']);
function append(el, kids) {
  for (const kid of kids) {
    if (kid == null || kid === false || kid === true) continue;
    if (Array.isArray(kid)) append(el, kid);
    else el.append(kid instanceof Node ? kid : String(kid));
  }
}
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export function clear(el) { while (el.firstChild) el.firstChild.remove(); return el; }
export function esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

// ---------------- Icons (hand-drawn 24px stroke set) ----------------
const P = {
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  board: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>',
  focus: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/><circle cx="12" cy="12" r=".8" fill="currentColor"/>',
  insights: '<path d="M5 20v-6M11 20V8M17 20V4M3 20.5h18"/>',
  settings: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  back: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
  more: '<circle cx="12" cy="5.5" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="18.5" r="1.3" fill="currentColor"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  play: '<path d="M7 4.5l12 7.5-12 7.5z"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2.5"/>',
  block: '<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>',
  star: '<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  archive: '<rect x="3" y="4" width="18" height="4.5" rx="1"/><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4"/>',
  restore: '<path d="M4 10h11a5 5 0 0 1 0 10h-4M8 6l-4 4 4 4"/>',
  share: '<circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  mail: '<rect x="3" y="5.5" width="18" height="13.5" rx="2.5"/><path d="M4 7.5l8 6 8-6"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  rocket: '<path d="M9.5 14.5l-2-2c2-5 5.5-8 11.5-8.5-.5 6-3.5 9.5-8.5 11.5z"/><path d="M7.5 12.5l-3-.5 2.5-3.5h4M11.5 16.5l.5 3 3.5-2.5v-4"/><path d="M5 19c.2-1.8 1-3 2.5-3.5"/><circle cx="15" cy="9" r="1.2"/>',
  flag: '<path d="M5 21V4M5 4h11l-2 4 2 4H5"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2.5"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  chevDown: '<path d="M6 9l6 6 6-6"/>',
  chevRight: '<path d="M9 6l6 6-6 6"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  arrowUp: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  arrowDown: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  bolt: '<path d="M13 3L5 14h6l-1 7 8-11h-6z"/>',
  alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17h.01"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  note: '<path d="M6 3.5h9l4 4V20a.5.5 0 0 1-.5.5h-12A.5.5 0 0 1 6 20z"/><path d="M9 11h7M9 15h7M9 7.5h3"/>',
  flask: '<path d="M9 3h6M10 3v6l-5.2 9.2A2 2 0 0 0 6.5 21h11a2 2 0 0 0 1.7-2.8L14 9V3M7.5 15h9"/>',
  tag: '<path d="M3.5 12V4.5a1 1 0 0 1 1-1H12l9 9-8.5 8.5z"/><circle cx="8" cy="8" r="1.4"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  info: '<circle cx="12" cy="12" r="8.5"/><path d="M12 11v6M12 7.5h.01"/>',
  sparkle: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6.3 6.3l2.5 2.5M15.2 15.2l2.5 2.5M6.3 17.7l2.5-2.5M15.2 8.8l2.5-2.5"/>',
  sort: '<path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/>',
  select: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8 12l3 3 5-6"/>',
  timer: '<circle cx="12" cy="13.5" r="7.5"/><path d="M12 10v4l2 2M9.5 2.5h5M12 2.5V6"/>',
  branch: '<circle cx="6" cy="5.5" r="2"/><circle cx="6" cy="18.5" r="2"/><circle cx="18" cy="7.5" r="2"/><path d="M6 7.5v9M18 9.5c0 4-5 3.5-10.5 7.5"/>',
  store: '<path d="M5 8h14l-1.2 12H6.2z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>',
  globe: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.4 2.7-6 6-6s6 2.6 6 6M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.3c1.9.7 3 2.8 3 5.7"/>',
  bot: '<rect x="4.5" y="8" width="15" height="11" rx="3"/><path d="M12 8V5M12 4.5h.01M2.5 13v2M21.5 13v2"/><circle cx="9.5" cy="13" r="1" fill="currentColor"/><circle cx="14.5" cy="13" r="1" fill="currentColor"/><path d="M10 16.2h4"/>',
  folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.2h8.5A1.5 1.5 0 0 1 21 9.7v8.8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5z"/>',
  shield: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z"/><path d="M8.8 12.2l2.2 2.2 4.3-4.5"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 6.1A9 9 0 0 1 12 6c5 0 9 6 9 6a15.6 15.6 0 0 1-2.6 3.3M6.6 6.6C4.3 8.1 3 12 3 12s4 6 9 6c1.6 0 3-.4 4.3-1.1M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  grip: '<circle cx="9" cy="6" r="1.2" fill="currentColor"/><circle cx="9" cy="12" r="1.2" fill="currentColor"/><circle cx="9" cy="18" r="1.2" fill="currentColor"/><circle cx="15" cy="6" r="1.2" fill="currentColor"/><circle cx="15" cy="12" r="1.2" fill="currentColor"/><circle cx="15" cy="18" r="1.2" fill="currentColor"/>',
  dollar: '<path d="M12 3v18M16.5 7.5c0-1.7-2-3-4.5-3s-4.5 1.3-4.5 3S9.5 10.5 12 11s4.5 1.3 4.5 3.5-2 3-4.5 3-4.5-1.3-4.5-3"/>',
  palette: '<path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.8-.8 1.8-1.7 0-1.3-1-1.5-1-2.6 0-.9.7-1.6 1.6-1.6h2.1a4 4 0 0 0 4-4c0-4-3.8-7.1-8.5-7.1z"/><circle cx="8" cy="11" r="1" fill="currentColor"/><circle cx="11" cy="7.5" r="1" fill="currentColor"/><circle cx="15.5" cy="8.5" r="1" fill="currentColor"/>',
  database: '<ellipse cx="12" cy="6" rx="7.5" ry="2.8"/><path d="M4.5 6v12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8V6M4.5 12c0 1.5 3.4 2.8 7.5 2.8s7.5-1.3 7.5-2.8"/>',
  studio: '<path d="M4 20V9l8-5 8 5v11z"/><path d="M9.5 20v-6h5v6"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M4.6 4.6l1.4 1.4M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4"/>',
  target: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5V7M12 17v3.5M3.5 12H7M17 12h3.5"/>',
  checklist: '<path d="M4 6.5l1.5 1.5 3-3M4 12.5l1.5 1.5 3-3M4 18.5l1.5 1.5 3-3M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5"/>',
  history: '<path d="M3.5 12a8.5 8.5 0 1 0 2.5-6M3.5 4.5V9H8"/><path d="M12 8v4.5l3 1.5"/>',
  csv: '<rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9h16M4 14.5h16M10 3.5v17"/>',
  bulk: '<path d="M4 8h12M4 12h8M4 16h12M18 13v6M15 16h6"/>',
  wip: '<path d="M4 12h3l2-5 4 10 2-5h5"/>',
  inbox: '<path d="M3.5 13.5L6.5 5h11l3 8.5V19a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/><path d="M3.5 13.5H9l1.2 2.5h3.6l1.2-2.5h5.5"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
  comment: '<path d="M5.5 4.5h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H12L7.5 20v-3.5h-2a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2z"/>',
  pin: '<path d="M9 4h6l-.8 6 3.3 3.5h-11L9.8 10zM12 13.5V20.5"/>',
  heading: '<path d="M6 5v14M18 5v14M6 12h12"/>',
  bold: '<path d="M7.5 5h5.5a3.4 3.4 0 0 1 0 6.9H7.5zM7.5 11.9h6.3a3.5 3.5 0 0 1 0 7.1H7.5z"/>',
  fold: '<rect x="3.5" y="5" width="17" height="14" rx="2.5"/><path d="M7 9.5l2 2 2-2M13.5 10.5H17M7 15.5h10"/>',
  network: '<circle cx="6" cy="6.5" r="2.5"/><circle cx="18" cy="9" r="2.5"/><circle cx="9" cy="18" r="2.5"/><path d="M8.45 7l7.1 1.5M6.6 8.9l1.8 6.7M16.2 10.8l-5.4 5.4"/>',
};
export function icon(name, cls = '') {
  const span = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  span.setAttribute('viewBox', '0 0 24 24');
  span.setAttribute('class', 'i ' + cls);
  span.setAttribute('aria-hidden', 'true');
  span.innerHTML = P[name] || P.info;
  return span;
}

// ---------------- Haptics ----------------
let hapticsOn = true;
export function setHaptics(v) { hapticsOn = !!v; }
export function haptic(ms = 10) {
  if (!hapticsOn) return;
  try {
    if (window.SlipwayNative?.vibrate) window.SlipwayNative.vibrate(ms);
    else navigator.vibrate?.(ms);
  } catch { /* ignore */ }
}

/** Swallow the synthetic click that follows a touch long-press (ghost click),
 *  so it can't land on a sheet that just opened under the finger. */
export function swallowNextClick(ms = 450) {
  const until = performance.now() + ms;
  const h2 = (e) => { if (performance.now() < until) { e.preventDefault(); e.stopPropagation(); } document.removeEventListener('click', h2, true); };
  document.addEventListener('click', h2, true);
  setTimeout(() => document.removeEventListener('click', h2, true), ms);
}

// ---------------- Overlay stack + history ----------------
// Every overlay pushes one history entry. Back (hardware/gesture/browser)
// pops the top overlay. Closing from the UI removes the overlay immediately
// and then rewinds history, ignoring the resulting popstate.
const stack = [];
let expectedPops = 0;
let afterSettle = [];
let routeHandler = () => {};
export function onRoutePop(fn) { routeHandler = fn; }
export function overlayCount() { return stack.length; }
function whenSettled(fn) { if (expectedPops === 0) fn(); else afterSettle.push(fn); }
export const afterHistory = (fn) => whenSettled(fn);
/** Register a lightweight overlay (e.g. search) so Back closes it. Returns a close fn. */
export function registerOverlay(teardown) {
  const entry = { teardown, requestClose: () => closeOverlay(entry) };
  pushOverlay(entry);
  return () => closeOverlay(entry);
}
export function historyPush(state) { whenSettled(() => history.pushState(state, '')); }
export function historyReplace(state) { whenSettled(() => history.replaceState(state, '')); }
export function historyBack() { expectedPops++; history.back(); }

window.addEventListener('popstate', (e) => {
  if (expectedPops > 0) {
    expectedPops--;
    if (expectedPops === 0) { const q = afterSettle; afterSettle = []; q.forEach(f => f()); }
    return;
  }
  if (stack.length) {
    const top = stack.pop();
    top.pushed = false;
    top.teardown();
    return;
  }
  routeHandler(e.state);
});

function pushOverlay(entry) {
  stack.push(entry);
  entry.prevFocus = document.activeElement;
  whenSettled(() => {
    if (!stack.includes(entry)) return;
    history.pushState({ ov: true }, '');
    entry.pushed = true;
  });
}
function closeOverlay(entry) {
  const i = stack.indexOf(entry);
  if (i === -1) return;
  stack.splice(i, 1);
  entry.teardown();
  if (entry.pushed) { entry.pushed = false; historyBack(); }
}
export function closeAllOverlays() { while (stack.length) closeOverlay(stack[stack.length - 1]); }
export function topOverlay() { return stack[stack.length - 1]; }

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && stack.length) { e.preventDefault(); stack[stack.length - 1].requestClose(); }
});

const root = () => document.getElementById('overlays');

function trapFocusInit(container) {
  setTimeout(() => {
    if (container.contains(document.activeElement)) return; // a field in it was tapped already
    const target = container.querySelector('[autofocus]') || container;
    if (target === container) container.setAttribute('tabindex', '-1');
    target.focus({ preventScroll: true });
  }, 60);
}

/** Bottom sheet (dialog on wide screens). */
export function openSheet({ title, body, footer, onClose, className = '', headActions = [], label }) {
  const scrim = h('div', { class: 'scrim' });
  const bodyEl = h('div', { class: 'sheet-body' });
  const footEl = h('div', { class: 'sheet-foot' });
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => api.close() }, icon('close'));
  const head = title != null ? h('div', { class: 'sheet-head' }, h('h2', null, title), ...headActions, closeBtn) : null;
  const sheet = h('div', { class: 'sheet ' + className, role: 'dialog', 'aria-modal': 'true', 'aria-label': label || title || 'Dialog' },
    h('div', { class: 'grab' }), head, bodyEl, footEl);
  const setBody = (c) => { clear(bodyEl); append(bodyEl, [c]); };
  const setFooter = (c) => { clear(footEl); if (c && (!Array.isArray(c) || c.length)) { append(footEl, [c]); footEl.hidden = false; } else footEl.hidden = true; };
  if (body) setBody(body);
  setFooter(footer);
  root().append(scrim, sheet);
  requestAnimationFrame(() => requestAnimationFrame(() => { scrim.classList.add('in'); sheet.classList.add('in'); }));
  let closed = false;
  const entry = {
    teardown() {
      if (closed) return; closed = true;
      scrim.classList.remove('in'); sheet.classList.remove('in');
      setTimeout(() => { scrim.remove(); sheet.remove(); }, 260);
      try { entry.prevFocus?.focus?.({ preventScroll: true }); } catch { /* ignore */ }
      onClose?.();
    },
    requestClose: () => api.close(),
  };
  const openedAt = performance.now();
  scrim.addEventListener('click', () => { if (performance.now() - openedAt > 350) api.close(); });
  enableSwipeDown(sheet, () => api.close());
  const api = { el: sheet, body: bodyEl, setBody, setFooter, close: () => closeOverlay(entry), get closed() { return closed; } };
  pushOverlay(entry);
  trapFocusInit(sheet);
  return api;
}

function enableSwipeDown(sheet, onDismiss) {
  let startY = null, dy = 0, startT = 0;
  const handle = (e) => e.target.closest('.grab, .sheet-head h2') && window.innerWidth < 760;
  sheet.addEventListener('pointerdown', (e) => {
    if (!handle(e)) return;
    startY = e.clientY; dy = 0; startT = Date.now();
    sheet.style.transition = 'none';
    sheet.setPointerCapture(e.pointerId);
  });
  sheet.addEventListener('pointermove', (e) => {
    if (startY == null) return;
    dy = Math.max(0, e.clientY - startY);
    sheet.style.transform = `translateY(${dy}px)`;
  });
  const end = () => {
    if (startY == null) return;
    startY = null;
    sheet.style.transition = ''; sheet.style.transform = '';
    const fast = dy > 40 && Date.now() - startT < 250;
    if (dy > 110 || fast) onDismiss();
  };
  sheet.addEventListener('pointerup', end);
  sheet.addEventListener('pointercancel', end);
}

/** Full-screen page (slides in from the right). */
export function openPage({ title = '', actions = [], onClose, className = '' }) {
  const titleEl = h('div', { class: 'title' }, title);
  const body = h('div', { class: 'page-body' });
  const backBtn = h('button', { class: 'icon-btn', 'aria-label': 'Back', onclick: () => api.close() }, icon('back'));
  const head = h('div', { class: 'page-head' }, backBtn, titleEl, ...actions);
  const page = h('div', { class: 'page ' + className, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Details' }, head, body);
  root().append(page);
  requestAnimationFrame(() => requestAnimationFrame(() => page.classList.add('in')));
  let closed = false;
  const entry = {
    teardown() {
      if (closed) return; closed = true;
      page.classList.remove('in');
      setTimeout(() => page.remove(), 280);
      try { entry.prevFocus?.focus?.({ preventScroll: true }); } catch { /* ignore */ }
      onClose?.();
    },
    requestClose: () => api.close(),
  };
  const api = {
    el: page, body, head, titleEl,
    setTitle: (t) => { titleEl.textContent = t; },
    close: () => closeOverlay(entry),
    get closed() { return closed; },
  };
  pushOverlay(entry);
  trapFocusInit(page);
  return api;
}

// ---------------- Toasts ----------------
export function toast(message, { action, onAction, duration = 3800 } = {}) {
  const host = document.getElementById('toasts');
  while (host.children.length > 1) host.firstChild.remove();
  let timer;
  const el = h('div', { class: 'toast', role: 'status' },
    h('div', { class: 'tmsg' }, message),
    action ? h('button', { onclick: () => { dismiss(); onAction?.(); } }, action) : null);
  function dismiss() {
    clearTimeout(timer);
    el.classList.add('out');
    setTimeout(() => el.remove(), 220);
  }
  host.append(el);
  timer = setTimeout(dismiss, action ? Math.max(duration, 5000) : duration);
  return dismiss;
}

// ---------------- Dialogs ----------------
export function confirmDialog({ title, message, list, confirm = 'OK', cancel = 'Cancel', danger = false, alt }) {
  return new Promise((resolve) => {
    let result = false;
    const body = h('div', null,
      message ? h('p', { class: 'msg' }, message) : null,
      list?.length ? h('ul', { class: 'msg-list' }, list.map(x => h('li', null, x))) : null);
    const sheet = openSheet({
      title, body,
      onClose: () => resolve(result),
      footer: [
        h('button', { class: 'btn ghost', onclick: () => { result = false; sheet.close(); } }, cancel),
        alt ? h('button', { class: 'btn', onclick: () => { result = 'alt'; sheet.close(); } }, alt) : null,
        h('button', { class: 'btn ' + (danger ? 'danger filled' : 'primary'), autofocus: true, onclick: () => { result = true; sheet.close(); } }, confirm),
      ],
    });
  });
}

export function promptDialog({ title, label, value = '', placeholder = '', multiline = false, confirm = 'Save', hint, type = 'text' }) {
  return new Promise((resolve) => {
    let result = null;
    const input = multiline
      ? h('textarea', { class: 'textarea', placeholder, autofocus: true, rows: 4 })
      : h('input', { class: 'input', type, placeholder, autofocus: true, enterkeyhint: 'done' });
    input.value = value;
    const submit = () => { result = input.value; sheet.close(); };
    if (!multiline) input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
    const sheet = openSheet({
      title,
      body: h('div', { class: 'field' }, label ? h('label', null, label) : null, input, hint ? h('div', { class: 'hint' }, hint) : null),
      onClose: () => resolve(result),
      footer: [
        h('button', { class: 'btn ghost', onclick: () => sheet.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: submit }, confirm),
      ],
    });
  });
}

/** Choice menu sheet. items: [{label, icon, value, danger, color, current, sep}] */
export function menuSheet({ title, items }) {
  return new Promise((resolve) => {
    let result = null;
    const menu = h('div', { class: 'menu' }, items.map((it) => it.sep ? h('hr') : h('button', {
      class: (it.danger ? 'danger ' : '') + (it.current ? 'current' : ''),
      disabled: it.disabled,
      onclick: () => { result = it.value; sheet.close(); },
    },
    it.color ? h('span', { class: 'sdot', style: { '--c': it.color } }) : it.icon ? h('span', { class: 'ic' }, icon(it.icon)) : null,
    h('span', { style: 'flex:1' }, it.label),
    it.hint ? h('span', { class: 'muted small-text' }, it.hint) : null,
    it.current ? icon('check', 'sm') : null)));
    const sheet = openSheet({ title, body: menu, onClose: () => resolve(result) });
  });
}

// ---------------- Small widgets ----------------
export function switchEl(checked, onchange, label) {
  const input = h('input', { type: 'checkbox', checked: !!checked, 'aria-label': label || 'Toggle', onchange: (e) => onchange(e.target.checked) });
  return h('label', { class: 'switch' }, input, h('span'));
}
export function stepper(value, { min = 0, max = 999, step = 1, onchange, format }) {
  let v = value;
  const val = h('span', { class: 'val' }, format ? format(v) : v);
  const set = (nv) => { nv = Math.min(max, Math.max(min, nv)); if (nv === v) return; v = nv; val.textContent = format ? format(v) : v; onchange(v); };
  return h('div', { class: 'stepper' },
    h('button', { type: 'button', 'aria-label': 'Decrease', onclick: () => set(v - step) }, '−'),
    val,
    h('button', { type: 'button', 'aria-label': 'Increase', onclick: () => set(v + step) }, '+'));
}
export function segmented(options, value, onchange) {
  const wrap = h('div', { class: 'seg', role: 'radiogroup' });
  const render = () => {
    clear(wrap);
    for (const o of options) {
      wrap.append(h('button', {
        type: 'button', role: 'radio', 'aria-checked': String(o.value === value), class: o.value === value ? 'on' : '',
        onclick: () => { value = o.value; render(); onchange(o.value); },
      }, o.label));
    }
  };
  render();
  return wrap;
}
export function chipToggles(options, selected, onchange, { single = false, color } = {}) {
  const sel = new Set(selected);
  const wrap = h('div', { class: 'chips' });
  const render = () => {
    clear(wrap);
    for (const o of options) {
      const val = typeof o === 'string' ? o : o.value;
      const lbl = typeof o === 'string' ? o : o.label;
      const c = typeof o === 'object' && o.color ? o.color : color;
      const on = sel.has(val);
      wrap.append(h('button', {
        type: 'button', class: 'chip' + (on ? ' on' : '') + (on && c ? ' colored' : ''), style: c ? { '--c': c } : null,
        'aria-pressed': String(on),
        onclick: () => {
          if (single) { const had = sel.has(val); sel.clear(); if (!had) sel.add(val); } else if (on) sel.delete(val); else sel.add(val);
          render(); onchange([...sel]);
        },
      }, on && !single ? icon('check', 'xs') : null, lbl));
    }
  };
  render();
  return wrap;
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); fn(...a); };
  d.cancel = () => clearTimeout(t);
  return d;
}

export function autosize(ta) {
  const fit = () => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  ta.addEventListener('input', fit);
  requestAnimationFrame(fit);
  return ta;
}
