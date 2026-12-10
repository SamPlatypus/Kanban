// Network view: the dependency map (www/network) inside Slipway.
//
// The map runs in a same-origin iframe, so its styles, element ids and
// shortcuts stay its own. It reads and writes the board's data through
// window.slipwayNetwork (the BoardHost typedef in network/src/core/host.js), so
// both views always show the same apps: a card moved on the board moves on
// the map, and a stage changed on the map moves the card, with the board's
// exit-criteria gate, WIP check and undo.
//
// The frame is created the first time the view opens and then kept (hidden
// while another view shows), so the map keeps its layout, camera and selection.
import { getState, update, onChange } from './store.js';
import { h, icon, overlayCount, closeAllOverlays } from './ui.js';
import { touch } from './model.js';
import { moveApp, openDetail, quickAdd } from './actions.js';
import { toNetworkDataset, appByNetId, netStage, boardStageFor, mergeDataset, netId } from './netdata.js';

let el = null;
let hooks = { navigate: () => {}, navKeys: () => [] };
let frame = null;
let shown = false;
let dirty = false;
let pendingReveal = null;
let queued = false;
const listeners = new Set();

const hasApps = (state) => state.apps.some(a => !a.archived);

/** Tell the map the board changed: once per burst of changes, and only while it is on screen. */
function notify() {
  if (queued || !listeners.size) return;
  if (!shown) { dirty = true; return; }
  queued = true;
  queueMicrotask(() => {
    queued = false;
    dirty = false;
    for (const fn of [...listeners]) {
      try { fn(); } catch (e) { console.error('Network view:', e); }
    }
  });
}

/** window.slipwayNetwork: what the map uses to read and change the board. */
const host = {
  dataset: () => toNetworkDataset(getState()),
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Move the app's card to the board stage for a map stage. False if the user cancelled. */
  async setStage(id, stage) {
    const state = getState();
    const app = appByNetId(state, id);
    if (!app) return false;
    const to = boardStageFor(state, app, stage);
    if (to === app.stage) return true;
    return !!(await moveApp(app.id, to));
  },
  /** A manual progress value for an app in progress (cleared when its card changes stage). */
  setProgress(id, pct) {
    const app = appByNetId(getState(), id);
    if (!app || netStage(getState(), app) !== 'building') return;
    const value = Math.max(0, Math.min(100, Math.round(pct)));
    if (app.progress === value) return;
    update(s => {
      const a = appByNetId(s, id);
      a.progress = value;
      touch(a);
    }, { undo: `progress of ${app.name}` });
  },
  clearProgress() {
    const n = getState().apps.filter(a => 'progress' in a).length;
    if (n) update(s => { for (const a of s.apps) if ('progress' in a) { delete a.progress; touch(a); } }, { undo: 'clear manual progress' });
    return n;
  },
  /** Add a validated map dataset to the board. */
  importDataset(data) {
    let result = { added: 0, updated: 0 };
    update(s => { result = mergeDataset(s, data); }, { undo: 'import into the board' });
    return result;
  },
  openDetails(id) {
    const app = appByNetId(getState(), id);
    if (app) openDetail(app.id, { panel: 'network' });
  },
  takeReveal() {
    const id = pendingReveal;
    pendingReveal = null;
    return id;
  },
  offlineState() {
    if (window.SlipwayNative) return 'ready'; // the Android app serves every file from its own assets
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) return 'unsupported';
    return navigator.serviceWorker.controller ? 'ready' : 'installing';
  },
  /** Board shortcuts typed while the map has focus: N adds an app, 1–5 switch views. */
  key(k) {
    if (overlayCount() || !getState()?.meta.onboarded) return false;
    if (k === 'n' || k === 'N') { quickAdd(); return true; }
    const to = hooks.navKeys()[Number(k) - 1];
    if (!to) return false;
    hooks.navigate(to);
    return true;
  },
};

export function initNetwork(elements, h2) {
  el = elements;
  hooks = { ...hooks, ...h2 };
  window.slipwayNetwork = host;
  onChange(() => notify());
}

function ensureFrame() {
  if (frame) return frame;
  frame = h('iframe', {
    class: 'netframe',
    src: 'network/index.html',
    title: 'Network map: apps linked by the assets they share',
  });
  el.netview.append(frame);
  return frame;
}

function emptyState() {
  return h('div', { class: 'scroll narrow-wrap' }, h('div', { class: 'empty-state' },
    h('div', { class: 'big' }, '🕸️'),
    h('h3', null, 'Nothing to map yet'),
    h('p', null, 'The network map links apps that share data, APIs, libraries or frameworks. Add an app, give it a domain and the assets it uses, and it appears here.'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => quickAdd() }, icon('plus'), 'Add an app')));
}

/** Render the Network view into the board's view area (or show the kept map). */
export function renderNetwork(view) {
  if (!hasApps(getState())) {
    hideNetwork();
    view.hidden = false;
    view.replaceChildren(emptyState());
    return;
  }
  view.replaceChildren();
  view.hidden = true;
  ensureFrame();
  el.netview.hidden = false;
  if (!shown) {
    shown = true;
    if (dirty) notify();
  }
}

/** Another view is showing: keep the map, out of sight. */
export function hideNetwork() {
  shown = false;
  if (el) {
    el.netview.hidden = true;
    el.view.hidden = false;
  }
  if (frame && document.activeElement === frame) frame.blur();
}

/** Show an app on the map ("Show on network map" on its page). */
export function revealOnMap(appId) {
  pendingReveal = netId(appId);
  closeAllOverlays();
  hooks.navigate('network');
  const win = frame?.contentWindow;
  if (win?.document.readyState === 'complete') {
    // Already open: ask it now. Otherwise the map takes the request when it starts.
    setTimeout(() => win.dispatchEvent(new win.CustomEvent('slipway:reveal')), 0);
  }
}

/** "/" while the map shows: focus the map's own search. */
export function focusMapSearch() {
  const q = frame?.contentDocument?.getElementById('q');
  if (!q) return false;
  frame.focus();
  q.focus();
  q.select();
  return true;
}
