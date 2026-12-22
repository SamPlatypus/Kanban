// Schedule view: Team Scheduler (www/schedule) inside Slipway.
//
// Team Scheduler is a Kotlin + Compose app, compiled to WebAssembly from its
// own sources (schedule/ in this repository). It runs in a same-origin iframe,
// so its canvas, shortcuts and styles stay its own, and keeps its data in the
// board's store through window.slipwaySchedule: its data layer
// (schedule/app/src/main/java/com/teamscheduler/app/data/BoardStore.kt) reads
// the board as a Team Scheduler board and writes each change back, mapped by
// schedata.js. Apps are its tasks and the AI team its agents, so a date, a
// priority or an assignee changed in one view shows in the other.
//
// The frame is created the first time the view opens and then kept (hidden
// while another view shows), so Schedule keeps its week, tab and undo history.
import { getState, update, onChange } from './store.js';
import { h, registerOverlay } from './ui.js';
import { downloadFile, shareText, pickFile } from './io.js';
import { toScheduleBoard, applyScheduleBoard, importSchedule, resetSchedule } from './schedata.js';
import { renameInRelay } from './relay.js';

let el = null;
let frame = null;
let shown = false;
let writing = false;
/** The board Schedule last read: its saves change only what differs from it. */
let base = null;
/** The board changed since Schedule last read it (another view, another tab, an import). */
let stale = false;
let queued = false;
const listeners = new Set();
const shownListeners = new Set();

// Back: while Schedule has a sheet, dialog or tab open, it holds one entry in the board's
// history (like the board's own sheets), so the back button closes those first. The entry is
// put away while another view shows and comes back with Schedule.
let frameBack = () => {};
let backEntry = null; // { close, silent }
let wantsBack = false;

function openBack() {
  if (backEntry) return;
  const rec = { silent: false, close: null };
  backEntry = rec;
  rec.close = registerOverlay(() => {
    if (backEntry === rec) backEntry = null;
    if (rec.silent) return;
    // Back used the entry up: Schedule asks again (pushBack) if something is still open after its handler runs.
    wantsBack = false;
    frameBack();
  });
}
function closeBack() {
  const rec = backEntry;
  if (!rec) return;
  rec.silent = true;
  rec.close();
}

/** Tell Schedule to read the board again: once per burst of changes, and only while it is on screen. */
function notify() {
  if (!stale || queued || !shown || !listeners.size) return;
  queued = true;
  queueMicrotask(() => {
    queued = false;
    if (!stale) return;
    for (const fn of [...listeners]) {
      try { fn(); } catch (e) { console.error('Schedule view:', e); }
    }
  });
}

function read() {
  base = toScheduleBoard(getState());
  stale = false;
  return JSON.stringify(base);
}

/** Change the board from Schedule, without Slipway's own undo (Schedule has its own). */
function change(mutator) {
  writing = true;
  try { update(mutator, { reason: 'schedule' }); } finally { writing = false; }
}

/** window.slipwaySchedule: Team Scheduler's storage and the device features it uses. */
const host = {
  /** The board as a Team Scheduler board (its JSON backup format). */
  read,
  /** Save the board Schedule holds now. */
  write(json) {
    const board = JSON.parse(json);
    const from = base;
    change(s => { applyScheduleBoard(s, board, from, { onRename: renameInRelay }); });
    base = board;
    notify(); // only if something else changed the board since Schedule read it
  },
  /** A Team Scheduler backup, already checked by Schedule: it replaces what only Schedule keeps. */
  importBoard(json) {
    const board = JSON.parse(json);
    change(s => { importSchedule(s, board); });
    return read();
  },
  /** Start Schedule over from the board ("Load sample studio" and "Start empty" in its Settings). */
  reset(ownerName, empty) {
    change(s => { resetSchedule(s, { ownerName: ownerName || undefined, empty: !!empty }); });
    return read();
  },
  subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  },
  /** Called each time the view comes on screen: Schedule catches up on work that came due. */
  onShown(fn) {
    shownListeners.add(fn);
    return () => shownListeners.delete(fn);
  },
  saveFile(name, mime, text) {
    downloadFile(name, mime, text);
  },
  shareText(subject, text) {
    shareText(subject, text);
  },
  /** Resolves to the chosen file's text, or null. */
  pickFile(accept) {
    return pickFile(accept || '.json,application/json,text/plain');
  },
  /** Schedule's back: runs its top back handler (closes a sheet, a dialog, a tab). */
  connectBack(fn) { frameBack = fn; },
  /** Schedule has something open that Back should close (or no longer has). */
  pushBack() {
    wantsBack = true;
    if (shown) openBack();
  },
  popBack() {
    wantsBack = false;
    closeBack();
  },
};

export function initSchedule(elements) {
  el = elements;
  window.slipwaySchedule = host;
  onChange(() => {
    if (writing) return;
    stale = true;
    notify();
  });
}

function ensureFrame() {
  if (frame) return frame;
  frame = h('iframe', {
    class: 'netframe schedframe',
    src: 'schedule/index.html',
    title: 'Schedule: the week for your apps, people and AI agents',
  });
  el.schedview.append(frame);
  return frame;
}

/** Render the Schedule view into the board's view area (or show the kept frame). */
export function renderSchedule(view) {
  view.replaceChildren();
  view.hidden = true;
  ensureFrame();
  el.schedview.hidden = false;
  if (!shown) {
    shown = true;
    if (wantsBack) openBack();
    notify();
    for (const fn of [...shownListeners]) {
      try { fn(); } catch (e) { console.error('Schedule view:', e); }
    }
  }
}

/** Leaving Schedule: put its history entry away first, so the board's history stays in order. */
export function leaveSchedule() {
  if (shown) closeBack();
}

/** Another view is showing: keep Schedule, out of sight. */
export function hideSchedule() {
  leaveSchedule();
  shown = false;
  if (el) {
    el.schedview.hidden = true;
    el.view.hidden = false;
  }
  if (frame && document.activeElement === frame) frame.blur();
}
