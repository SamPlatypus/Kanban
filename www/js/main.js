// Slipway — boot, navigation, top bar, theme, service worker.
import { load, getState, setState, update, onChange, onSaveError, flush } from './store.js';
import {
  h, icon, toast, setHaptics, onRoutePop, historyPush, historyReplace, historyBack, afterHistory, overlayCount, registerOverlay,
  closeAllOverlays, debounce, stepper,
} from './ui.js';
import { emptyState, fmtClock, isLaunched } from './model.js';
import { renderBoard, isDragging, flashCard } from './board.js';
import { renderList, exitSelection } from './list.js';
import { renderFocus, attentionItems } from './focus.js';
import { renderStats } from './stats.js';
import { renderSettings } from './settings.js';
import { openDetail, closeDetail } from './detail.js';
import { configure, quickAdd } from './actions.js';
import { filter, isFiltering, matches, openFilterSheet, renderFilterBar, filterCount } from './filters.js';
import { sampleState } from './seed.js';
import { importBackup } from './io.js';
import { startRelay, flushRelay, renderRelay, searchRelay, newRelayNote, handOffApp, relayCount, onRelayCount, answerInRelay, keepInRelay } from './relay.js';
import { initNetwork, renderNetwork, hideNetwork, focusMapSearch } from './network.js';
import { initSchedule, renderSchedule, hideSchedule, leaveSchedule } from './schedule.js';

// nav: false keeps a view out of the bottom nav and the 1–5 keys (Network, Schedule and Relay open from the top-bar toggle).
// search: what the search button looks through (SEARCH). add: what the add button makes, if not an app.
const VIEWS = {
  board: { title: 'Board', icon: 'board', render: (v) => renderBoard(v), search: 'apps', fab: true },
  list: { title: 'Apps', icon: 'list', render: (v) => renderList(v, renderNow), search: 'apps', fab: true },
  focus: { title: 'Focus', icon: 'focus', render: (v) => renderFocus(v), fab: true },
  insights: { title: 'Insights', icon: 'insights', render: (v) => renderStats(v), fab: false },
  settings: { title: 'Settings', icon: 'settings', render: (v) => renderSettings(v, renderNow), fab: false },
  network: { title: 'Network', icon: 'network', render: (v) => renderNetwork(v), fab: false, nav: false },
  schedule: { title: 'Schedule', icon: 'calendar', render: (v) => renderSchedule(v), fab: false, nav: false },
  relay: { title: 'Relay', icon: 'inbox', render: (v) => renderRelay(v), search: 'relay', fab: true, add: { label: 'New note', make: newRelayNote }, nav: false },
};
const SEARCH = {
  apps: { hint: 'Search apps, tags, notes…', text: () => filter.q, set: (q) => { filter.q = q; renderNow(); } },
  relay: { hint: 'Search notes and memory…', text: () => '', set: searchRelay },
};
const navKeys = () => Object.keys(VIEWS).filter(k => VIEWS[k].nav !== false);
/** The views of the pipeline, switched from the top bar. */
const TOGGLE = [['board', 'Board'], ['network', 'Network'], ['schedule', 'Schedule'], ['relay', 'Relay']];
/** Views that open from the top bar: the bottom nav keeps Board lit for them. */
const BOARD_VIEWS = new Set(['network', 'schedule', 'relay']);

let current = 'board';
let searchClose = null;
const el = {};

configure({
  openDetail: (id, opts) => openDetail(id, opts),
  closeDetail: (id) => closeDetail(id),
  refresh: () => renderNow(),
  handOff: (id) => handOffApp(id),
  addToRelay: (shared, ready) => keepInRelay(shared, ready),
});

// ---------------- Theme ----------------
const darkQuery = matchMedia('(prefers-color-scheme: dark)');
function applyTheme() {
  const s = getState().settings;
  const theme = s.theme === 'system' ? (darkQuery.matches ? 'dark' : 'light') : s.theme;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.setProperty('--accent', s.accent);
  root.style.setProperty('--accent-soft', `color-mix(in srgb, ${s.accent} ${theme === 'dark' ? 18 : 13}%, transparent)`);
  const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]').setAttribute('content', bg);
  try { window.SlipwayNative?.setTheme?.(bg, theme === 'light'); } catch { /* ignore */ }
  setHaptics(s.haptics);
}
darkQuery.addEventListener?.('change', () => getState() && applyTheme());

// ---------------- Navigation ----------------
function buildNav() {
  el.nav.replaceChildren(...Object.entries(VIEWS).filter(([, v]) => v.nav !== false).map(([key, v]) => h('button', {
    class: 'nav-item', dataset: { view: key }, 'aria-label': v.title,
    onclick: () => navigate(key),
  }, h('span', { class: 'pill' }, icon(v.icon)), h('span', null, v.title), h('span', { class: 'badge', hidden: true }))));
}

export function navigate(to, { fromPop = false } = {}) {
  if (!VIEWS[to]) to = 'board';
  if (to === current) {
    if (!fromPop) el.view.querySelector('.scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  if (searchClose && VIEWS[to].search !== VIEWS[current].search) searchClose();
  if (current === 'list') exitSelection();
  if (current === 'schedule') leaveSchedule();
  current = to;
  if (!fromPop) {
    afterHistory(() => {
      const st = history.state;
      if (to === 'board') { if (st?.tab) historyBack(); }
      else if (st?.tab) historyReplace({ tab: to });
      else historyPush({ tab: to });
    });
  }
  renderNow();
  el.view.focus({ preventScroll: true });
}
onRoutePop((state) => {
  if (current === 'list' && exitSelection()) { /* fallthrough to navigate */ }
  navigate(state?.tab || 'board', { fromPop: true });
});

// ---------------- Render ----------------
let raf = 0;
function scheduleRender() {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; renderNow(); });
}
let deferred = false;
function renderNow() {
  const state = getState();
  if (!state) return;
  // Don't rebuild a view while the user is typing in one of its fields.
  const ae = document.activeElement;
  if (ae && el.view.contains(ae) && ae.matches('input:not([type=checkbox]):not([type=range]):not([type=date]), textarea')) {
    if (!deferred) { deferred = true; ae.addEventListener('blur', () => { deferred = false; scheduleRender(); }, { once: true }); }
    return;
  }
  if (!state.meta.onboarded) { renderOnboarding(); return; }
  const v = VIEWS[current];
  el.app.classList.toggle('no-fab', !v.fab);
  el.app.classList.toggle('network-mode', current === 'network');
  el.app.classList.toggle('schedule-mode', current === 'schedule');
  el.toggle.hidden = false;
  for (const b of el.toggle.children) b.setAttribute('aria-pressed', String(b.dataset.view === current));
  if (current !== 'network') hideNetwork();
  if (current !== 'schedule') hideSchedule();
  el.title.textContent = v.title;
  el.studio.textContent = state.settings.studioName;
  el.searchBtn.hidden = !v.search;
  el.filterBtn.hidden = v.search !== 'apps';
  el.fab.setAttribute('aria-label', v.add?.label || 'Add app');
  el.filterBtn.classList.toggle('active', filterCount() > 0);
  el.filterBtn.querySelector('.dot')?.remove();
  if (filterCount()) el.filterBtn.append(h('span', { class: 'dot' }));
  for (const b of el.nav.children) {
    const active = b.dataset.view === (BOARD_VIEWS.has(current) ? 'board' : current); // the map and the schedule are the board's other views
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  // Focus badge: urgent items
  const urgent = attentionItems(state).filter(x => x.sev >= 3).length;
  const badge = el.nav.querySelector('[data-view="focus"] .badge');
  badge.hidden = !urgent; badge.textContent = urgent;

  if (v.search === 'apps') {
    const all = state.apps.filter(a => !a.archived);
    renderFilterBar(el.filterbar, state, all.filter(a => matches(state, a)).length, all.length, renderNow, () => openFilterSheet(getState(), renderNow));
  } else {
    el.filterbar.hidden = true;
  }
  v.render(el.view);
  updateTimerPill();
}

// ---------------- Search ----------------
function openSearch() {
  if (searchClose) { el.searchInput.focus(); return; }
  const search = SEARCH[VIEWS[current].search];
  el.app.classList.add('searching');
  el.searchWrap.hidden = false;
  el.searchBtn.replaceChildren(icon('close'));
  el.searchBtn.setAttribute('aria-label', 'Close search');
  el.searchInput.value = search.text();
  el.searchInput.placeholder = search.hint;
  el.searchInput.focus();
  searchClose = registerOverlay(() => {
    searchClose = null;
    typed.cancel();
    el.app.classList.remove('searching');
    el.searchWrap.hidden = true;
    el.searchBtn.replaceChildren(icon('search'));
    el.searchBtn.setAttribute('aria-label', 'Search');
    search.set('');
  });
}
const typed = debounce(() => { if (searchClose) SEARCH[VIEWS[current].search].set(el.searchInput.value); }, 120);

// ---------------- What needs you in Relay ----------------
function paintRelayCount() {
  const n = relayCount(), button = el.toggle.querySelector('[data-view="relay"]'), badge = button.querySelector('.badge');
  badge.hidden = !n; badge.textContent = n > 99 ? '99+' : n;
  button.setAttribute('aria-label', n ? `Relay, ${n} need${n === 1 ? 's' : ''} you` : 'Relay');
}

// ---------------- Timer pill ----------------
let pillTick = 0;
function updateTimerPill() {
  const state = getState();
  const running = state.apps.find(a => a.time?.running && !a.archived);
  clearInterval(pillTick);
  el.timerPill.hidden = !running || current === 'focus';
  el.app.classList.toggle('tight', !el.timerPill.hidden); // on a phone something has to go
  el.app.classList.toggle('tighter', !el.timerPill.hidden && !!VIEWS[current].search);
  if (!running) return;
  el.timerPill.dataset.id = running.id;
  const paint = () => { el.timerPill.lastChild.textContent = `${running.emoji} ${fmtClock(Date.now() - running.time.running).replace(/^00:/, '')}`; };
  paint();
  pillTick = setInterval(paint, 1000);
}

// ---------------- Onboarding ----------------
function renderOnboarding() {
  el.app.classList.add('no-fab');
  el.app.classList.remove('network-mode', 'schedule-mode');
  el.toggle.hidden = true;
  hideNetwork();
  hideSchedule();
  el.title.textContent = 'Welcome';
  el.studio.textContent = '';
  el.searchBtn.hidden = el.filterBtn.hidden = true;
  el.filterbar.hidden = true;
  const s = getState();
  const name = h('input', { class: 'input', placeholder: 'Studio name', value: s.settings.studioName === 'My App Studio' ? '' : s.settings.studioName, 'aria-label': 'Studio name', autocapitalize: 'words' });
  let goal = s.settings.goal.count;
  const finish = (next) => {
    update(st => { st.settings.studioName = name.value.trim() || 'My App Studio'; st.settings.goal.count = goal; st.meta.onboarded = true; });
    next?.();
  };
  const choice = (emoji, t, sub, fn) => h('button', { class: 'choice', onclick: fn }, h('span', { class: 'ce' }, emoji), h('div', null, h('div', { class: 'ct' }, t), h('div', { class: 'cs' }, sub)));
  el.view.replaceChildren(h('div', { class: 'scroll' }, h('div', { class: 'onboard' },
    h('div', { class: 'logo' }),
    h('h1', null, 'Slipway'),
    h('p', null, 'Your studio pipeline — every app from idea to launch, on your phone, fully offline.'),
    h('div', { class: 'field', style: 'text-align:left' }, h('label', null, 'Studio name'), name),
    h('div', { class: 'field', style: 'text-align:left' }, h('label', null, 'How many apps do you want to launch?'),
      h('div', { class: 'row' }, stepper(goal, { min: 1, max: 500, onchange: (v) => { goal = v; } }), h('span', { class: 'muted small-text' }, 'You can change this and the deadline in Settings.'))),
    h('div', { class: 'choices' },
      choice('✨', 'Start my pipeline', 'Empty board with Idea → Build → Test → Market-Ready → Launched', () => finish(() => {
        renderNow();
        if (!replayShare()) setTimeout(() => quickAdd(), 250);
      })),
      choice('🧪', 'Explore a sample studio', '47 demo apps in every stage, linked on the network map — wipe it later in Settings', () => {
        const studio = name.value.trim();
        const sample = sampleState(getState().settings);
        if (studio) sample.settings.studioName = studio;
        sample.settings.goal.count = goal;
        setState(sample, 'replace');
        replayShare();
      }),
      choice('📦', 'Restore a backup', 'Import a Slipway .json backup file', () => finish(async () => { await importBackup(); replayShare(); }))),
  )));
}

// ---------------- Keyboard ----------------
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t.closest?.('input, textarea, select, [contenteditable]')) return;
  if (overlayCount() > (searchClose ? 1 : 0)) return;
  if (!getState()?.meta.onboarded) return;
  if (e.key === 'n' || e.key === 'N') { e.preventDefault(); (VIEWS[current].add?.make || quickAdd)(); }
  else if (e.key === '/') {
    e.preventDefault();
    if (current === 'network' && focusMapSearch()) return;
    if (!VIEWS[current].search) navigate('board');
    openSearch();
  } else if (/^[1-5]$/.test(e.key)) navigate(navKeys()[Number(e.key) - 1]);
});

// ---------------- Service worker ----------------
let reloadRequested = false;
function registerSW() {
  if (!('serviceWorker' in navigator) || window.SlipwayNative || !location.protocol.startsWith('http')) return;
  navigator.serviceWorker.register('sw.js').then((reg) => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          toast('A new version of Slipway is ready', { action: 'Reload', onAction: () => { reloadRequested = true; nw.postMessage('skipWaiting'); }, duration: 15000 });
        }
      });
    });
  }).catch((e) => console.warn('SW registration failed', e));
  // Only reload when the user accepted an update (the first install also fires controllerchange).
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!reloadRequested) return;
    reloadRequested = false;
    flushAll().then(() => location.reload());
  });
}

// ---------------- Incoming shares / shortcuts ----------------
function handleLaunchParams() {
  const p = new URLSearchParams(location.search);
  const view = p.get('view');
  const action = p.get('action');
  const sharedTitle = p.get('title') || '';
  const sharedText = [p.get('text'), p.get('url')].filter(Boolean).join(' ');
  if (p.toString()) history.replaceState(history.state, '', location.pathname);
  if (view && VIEWS[view]) navigate(view);
  if (action === 'new') setTimeout(() => quickAdd(), 300);
  if (sharedTitle || sharedText) receiveShare(sharedTitle, sharedText); // `share` itself may be missing: a browser can put its own query in place of ours
}
let pendingShare = null; // what was shared before the board was set up
function replayShare() {
  if (!pendingShare) return false;
  const [title, text] = pendingShare;
  pendingShare = null;
  receiveShare(title, text);
  return true;
}
/** Text shared into the app: the answer to a handoff goes to Relay, anything else is a new app idea. */
function receiveShare(title, text) {
  if (!getState()?.meta.onboarded) { pendingShare = [title, text]; return; }
  const shared = { title, text };
  const name = (title || text.split('\n')[0] || '').slice(0, 80);
  const pitch = title ? text : text.split('\n').slice(1).join(' ');
  const asIdea = () => { closeAllOverlays(); quickAdd({ name, tagline: pitch.slice(0, 140), shared }); };
  setTimeout(async () => { if (!await answerInRelay(shared, { ready: () => { closeAllOverlays(); navigate('relay'); }, asIdea })) asIdea(); }, 300);
}
/** Called by the Android wrapper when text is shared while the app is open. */
window.slipwayReceiveShare = (title, text) => receiveShare(title || '', text || '');

// ---------------- Boot ----------------
async function boot() {
  Object.assign(el, {
    app: document.getElementById('app'),
    view: document.getElementById('view'),
    nav: document.getElementById('nav'),
    title: document.getElementById('viewTitle'),
    studio: document.getElementById('studioName'),
    searchBtn: document.getElementById('searchBtn'),
    filterBtn: document.getElementById('filterBtn'),
    searchWrap: document.getElementById('searchWrap'),
    searchInput: document.getElementById('searchInput'),
    filterbar: document.getElementById('filterbar'),
    fab: document.getElementById('fab'),
    toggle: document.getElementById('viewToggle'),
    netview: document.getElementById('netview'),
    schedview: document.getElementById('schedview'),
  });
  el.toggle.append(...TOGGLE.map(([key, label]) => h('button', {
    type: 'button', dataset: { view: key }, 'aria-pressed': 'false', 'aria-label': label, title: `${label} view`,
    onclick: () => navigate(key),
  }, icon(VIEWS[key].icon), h('span', { class: 'lbl' }, label), key === 'relay' ? h('span', { class: 'badge', hidden: true }) : null)));
  onRelayCount(paintRelayCount);
  initNetwork(el, { navigate, navKeys });
  initSchedule(el);
  el.searchBtn.append(icon('search'));
  el.filterBtn.append(icon('filter'));
  el.fab.append(icon('plus'));
  el.timerPill = h('button', { class: 'chip on timer-pill', hidden: true, style: 'height:34px;font-variant-numeric:tabular-nums;font-weight:650', 'aria-label': 'Running timer', onclick: () => openDetail(el.timerPill.dataset.id, { panel: 'time' }) }, icon('timer', 'xs'), h('span'));
  el.searchBtn.before(el.timerPill);

  el.searchBtn.addEventListener('click', () => (searchClose ? searchClose() : openSearch()));
  el.filterBtn.addEventListener('click', () => openFilterSheet(getState(), renderNow));
  el.searchInput.addEventListener('input', typed);
  el.searchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.searchInput.blur(); });
  el.fab.addEventListener('click', () => {
    if (current === 'board') {
      const st = getState().stages.filter(x => !x.hidden);
      const boardEl = el.view.querySelector('.board');
      const cols = boardEl ? [...boardEl.querySelectorAll('.column')] : [];
      const wide = boardEl && boardEl.clientWidth > (cols[0]?.offsetWidth || 1) * 1.8;
      let idx = 0;
      if (boardEl && !wide) { const mid = boardEl.scrollLeft + boardEl.clientWidth / 2; cols.forEach((c, i) => { if (c.offsetLeft <= mid) idx = i; }); }
      quickAdd({ stage: st[idx]?.id });
    } else (VIEWS[current].add?.make || quickAdd)();
  });
  buildNav();
  history.replaceState({ base: true }, '');

  onSaveError(debounce((e) => toast(`Couldn't save (${e?.name || 'error'}). Free some space or back up now.`, { duration: 8000 }), 2000));

  let state = await load();
  if (!state) { state = emptyState(); setState(state, 'init'); }
  applyTheme();
  onChange((reason) => {
    if (reason === 'replace' || reason === 'import' || reason === 'restore' || reason === 'undo' || reason === 'external' || reason === 'update') applyTheme();
    if (reason === 'replace' || reason === 'import' || reason === 'restore') { closeAllOverlays(); }
    if (isDragging()) return;
    scheduleRender();
  });
  renderNow();
  handleLaunchParams();
  registerSW();
  document.body.dataset.ready = '1';
  startRelay(); // after the board is up, which does not depend on it
}

window.addEventListener('error', (e) => console.error('Slipway error:', e.error || e.message));
window.addEventListener('unhandledrejection', (e) => console.error('Slipway rejection:', e.reason));
// expose a couple of helpers for the native wrapper / debugging
window.slipway = {
  navigate, flashCard, getState, isLaunched,
  launch(kind) {
    if (!getState()?.meta.onboarded) return;
    closeAllOverlays();
    if (kind === 'new') setTimeout(() => quickAdd(), 250);
    else navigate(['focus', 'network', 'schedule', 'relay'].includes(kind) ? kind : 'board');
  },
};
const flushAll = () => Promise.all([flush(), flushRelay()]);
window.slipwayFlush = flushAll;
boot();
