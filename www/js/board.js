// Board view: swipeable stage columns with long-press drag & drop.
import { getState } from './store.js';
import { h, icon, haptic, swallowNextClick } from './ui.js';
import {
  SORTS, stageIndex, progress, nextTask, iceScore, daysInStage, isStale, dueInfo, testInfo, wipCount, PRIORITIES,
  assignees, VERIFY, filePaths,
} from './model.js';
import { matches } from './filters.js';
import { moveApp, cardMenu, openDetail, quickAdd } from './actions.js';

const memo = { left: null, cols: {}, current: 0 };
let dragActive = false;
let renderPending = false;
let lastView = null;

export function isDragging() { return dragActive; }

export function renderBoard(view) {
  if (dragActive) { renderPending = true; return; }
  const state = getState();
  const old = view.querySelector('.board');
  if (old) {
    memo.left = old.scrollLeft;
    old.querySelectorAll('.column').forEach(c => { memo.cols[c.dataset.stage] = c.querySelector('.col-body').scrollTop; });
  }
  const stages = state.stages.filter(s => !s.hidden);
  const sortKey = state.settings.sortWithinColumn || 'manual';
  const sorter = (SORTS[sortKey] || SORTS.manual).fn;
  const showPaused = state.settings.showPaused;
  const apps = state.apps.filter(a => !a.archived && (showPaused || !a.paused) && matches(state, a));

  const tabs = h('div', { class: 'stage-tabs', role: 'tablist', 'aria-label': 'Stages' });
  const board = h('div', { class: 'board' + (state.settings.density === 'compact' ? ' compact' : '') });
  stages.forEach((st, i) => {
    const list = apps.filter(a => a.stage === st.id).sort(sorter);
    const wip = wipCount(state, st.id);
    const wipState = st.wip ? (wip > st.wip ? 'over' : wip === st.wip ? 'at' : '') : '';
    tabs.append(h('button', {
      class: 'stage-tab' + (wipState === 'over' ? ' over' : ''), style: { '--c': st.color }, role: 'tab', dataset: { i },
      onclick: () => scrollToColumn(board, i),
    }, h('span', { class: 'sdot' }), st.name, h('span', { class: 'n' }, list.length)));

    const body = h('div', { class: 'col-body', dataset: { stage: st.id } });
    if (!list.length) body.append(h('div', { class: 'col-empty' }, i === 0 ? 'Capture app ideas here. Tap + to add one.' : `Drag apps here, or long-press a card → Move to ${st.name}.`));
    for (const app of list) body.append(cardEl(state, app, st, i));
    const total = state.apps.filter(a => !a.archived && a.stage === st.id).length;
    const col = h('section', { class: 'column', style: { '--c': st.color }, dataset: { stage: st.id }, 'aria-label': st.name },
      h('header', { class: 'col-head' },
        h('span', { class: 'name' }, st.name),
        h('span', { class: 'count ' + wipState, title: st.wip ? 'Active / WIP limit' : 'Apps' }, st.wip ? `${wip}/${st.wip}` : total),
        h('span', { class: 'spacer' }),
        h('button', { class: 'icon-btn', 'aria-label': `Add app to ${st.name}`, onclick: () => quickAdd({ stage: st.id }) }, icon('plus')),
      ),
      wipState === 'over' ? h('div', { class: 'col-sub', style: 'color:var(--danger)' }, 'Over WIP limit — finish before starting more') : null,
      body,
    );
    board.append(col);
  });

  const wrap = h('div', { class: 'board-wrap' }, tabs, board);
  view.replaceChildren(wrap);
  lastView = view;

  // restore scroll
  requestAnimationFrame(() => {
    if (memo.left != null) board.scrollLeft = memo.left;
    board.querySelectorAll('.column').forEach(c => { const t = memo.cols[c.dataset.stage]; if (t) c.querySelector('.col-body').scrollTop = t; });
    syncTabs(board, tabs);
  });
  board.addEventListener('scroll', () => syncTabs(board, tabs), { passive: true });
  setupDnD(board);
}

export function scrollToStage(stageId) {
  const board = lastView?.querySelector('.board');
  if (!board) return;
  const cols = [...board.querySelectorAll('.column')];
  const i = cols.findIndex(c => c.dataset.stage === stageId);
  if (i >= 0) scrollToColumn(board, i, false);
}
export function flashCard(id) {
  const el = lastView?.querySelector(`.card[data-id="${id}"]`);
  if (!el) return;
  el.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

function scrollToColumn(board, i, smooth = true) {
  const col = board.querySelectorAll('.column')[i];
  if (!col) return;
  board.scrollTo({ left: col.offsetLeft - 12, behavior: smooth ? 'smooth' : 'auto' });
}
function syncTabs(board, tabs) {
  const cols = [...board.querySelectorAll('.column')];
  if (!cols.length) return;
  const mid = board.scrollLeft + board.clientWidth / 2;
  let cur = 0;
  cols.forEach((c, i) => { if (c.offsetLeft <= mid) cur = i; });
  const wide = board.clientWidth > cols[0].offsetWidth * 1.8;
  [...tabs.children].forEach((t, i) => {
    const vis = wide ? (cols[i].offsetLeft + cols[i].offsetWidth > board.scrollLeft && cols[i].offsetLeft < board.scrollLeft + board.clientWidth) : i === cur;
    t.classList.toggle('current', vis);
    t.setAttribute('aria-selected', String(vis));
  });
  memo.current = cur;
  const active = tabs.children[cur];
  if (active && !wide) {
    const tl = active.offsetLeft - tabs.clientWidth / 2 + active.offsetWidth / 2;
    if (Math.abs(tabs.scrollLeft - tl) > 4) tabs.scrollTo({ left: tl, behavior: 'smooth' });
  }
}

// ---------------- Card ----------------
export function cardEl(state, app, stage, stageIdx = stageIndex(state, app.stage)) {
  const f = state.settings.cardFields;
  const prog = progress(app);
  const due = dueInfo(state, app);
  const test = !stage.done ? testInfo(state, app) : null;
  const stale = isStale(state, app);
  const meta = [];
  if (f.priority && app.priority <= 3) meta.push(h('span', { class: 'tag p' + app.priority, title: PRIORITIES[app.priority - 1].name }, PRIORITIES[app.priority - 1].label));
  if (f.priority && app.priority === 4) meta.push(h('span', { class: 'tag p4' }, 'Low'));
  const ver = app.verification?.status && VERIFY[app.verification.status];
  if (f.verification && ver) meta.push(h('span', { class: 'tag ' + ver.cls, title: 'Project manager verification' }, icon('shield', 'xs'), ver.badge));
  if (f.score && stageIdx === 0) meta.push(h('span', { class: 'tag acc', title: 'ICE score' }, `ICE ${iceScore(app).toFixed(1)}`));
  if (f.due && due) meta.push(h('span', { class: 'tag ' + due.cls, title: due.statusLabel, 'aria-label': `${due.statusLabel}: ${due.label}` }, icon('calendar', 'xs'), due.label));
  if (test) meta.push(h('span', { class: 'tag ' + (test.ready ? 'good' : 'info'), title: 'Closed test' }, icon('users', 'xs'), test.ready ? 'Test ready' : `D${Math.min(test.elapsed, test.days)}/${test.days} · ${test.testers}/${test.reqTesters}`));
  if (f.progress && prog.total) meta.push(h('span', { class: 'tag ' + (prog.done === prog.total ? 'good' : '') }, icon('check', 'xs'), `${prog.done}/${prog.total}`));
  if (f.platforms && app.platforms.length) {
    for (const p of app.platforms.slice(0, 3)) meta.push(h('span', { class: 'tag outline', title: 'Platform' }, p));
    if (app.platforms.length > 3) meta.push(h('span', { class: 'tag outline' }, `+${app.platforms.length - 3}`));
  }
  const who = f.assignee ? assignees(app) : [];
  for (const n of who.slice(0, 3)) meta.push(h('span', { class: 'tag who', title: 'Assigned to' }, icon('bot', 'xs'), n));
  if (who.length > 3) meta.push(h('span', { class: 'tag who', title: who.slice(3).join(', ') }, `+${who.length - 3}`));
  if (f.version && app.version) meta.push(h('span', { class: 'tag' }, 'v' + app.version));
  if (f.age && !stage.done) meta.push(h('span', { class: 'tag ' + (stale ? 'warn' : ''), title: stale ? 'No updates recently' : 'Time in stage' }, icon('clock', 'xs'), `${daysInStage(app)}d`));
  if (f.tags) for (const t of app.tags.slice(0, 3)) meta.push(h('span', { class: 'tag' }, '#' + t));
  const nt = f.next && !stage.done ? nextTask(app) : null;
  const card = h('article', {
    class: 'card' + (app.paused ? ' paused' : '') + (app.blocked ? ' blocked' : ''),
    style: { '--ac': app.color },
    tabindex: 0, role: 'button', dataset: { id: app.id },
    'aria-label': `${app.name}, ${stage.name}${app.blocked ? ', blocked' : ''}`,
  },
  h('div', { class: 'card-top' },
    h('span', { class: 'emoji', 'aria-hidden': 'true' }, app.emoji),
    h('div', { class: 'title-wrap' },
      h('div', { class: 'title' }, app.name),
      f.tagline && app.tagline ? h('div', { class: 'tagline' }, app.tagline) : null),
    h('span', { class: 'flags' },
      app.focus ? h('span', { class: 'star', title: 'In focus' }, icon('star', 'sm')) : null,
      app.time?.running ? h('span', { class: 'timer', title: 'Timer running' }, icon('timer', 'sm')) : null,
      app.paused ? h('span', { title: 'Paused' }, icon('pause', 'sm')) : null)),
  meta.length ? h('div', { class: 'meta' }, meta) : null,
  app.blocked ? h('div', { class: 'blocked-reason' }, icon('block', 'xs'), app.blocked) : null,
  f.github && app.github ? h('div', { class: 'card-line', title: app.github }, icon('branch', 'xs'), h('span', null, app.github.replace(/^https?:\/\/(www\.)?/i, ''))) : null,
  f.files && filePaths(app).length ? h('div', { class: 'card-line', title: filePaths(app).join('\n') }, icon('folder', 'xs'), h('span', null, filePaths(app)[0] + (filePaths(app).length > 1 ? `  +${filePaths(app).length - 1}` : ''))) : null,
  nt ? h('div', { class: 'next' }, icon('arrowRight', 'xs'), h('span', null, nt.text)) : null,
  f.progress && prog.total && !stage.done ? h('div', { class: 'bar' }, h('i', { style: { width: Math.round(prog.pct * 100) + '%' } })) : null,
  );
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDetail(app.id); }
    if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) { e.preventDefault(); cardMenu(app.id); }
    if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const order = state.stages.filter(x => !x.hidden);
      const i = order.findIndex(x => x.id === app.stage) + (e.key === 'ArrowRight' ? 1 : -1);
      if (order[i]) moveApp(app.id, order[i].id).then(() => requestAnimationFrame(() => lastView?.querySelector(`.card[data-id="${app.id}"]`)?.focus()));
    }
  });
  return card;
}

// ---------------- Drag & drop ----------------
// Touch: long-press (260ms) lifts the card; release without moving opens the
// quick menu. Mouse: drag after a few px. Auto-scrolls the board near the
// screen edges and the column near its top/bottom.
const LONG_PRESS = 260;

function setupDnD(board) {
  let pending = null;
  let drag = null;
  let suppressClick = false;

  board.addEventListener('contextmenu', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    e.preventDefault();
    if (e.pointerType === 'touch' || pending || drag) return; // touch handled by long-press
    if (!(navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches)) cardMenu(card.dataset.id);
  });

  board.addEventListener('click', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    if (suppressClick) { suppressClick = false; e.preventDefault(); e.stopPropagation(); return; }
    if (e.target.closest('button')) return;
    openDetail(card.dataset.id);
  }, true);

  // Block native scrolling once a drag has started (must be non-passive).
  board.addEventListener('touchmove', (e) => { if (drag) e.preventDefault(); }, { passive: false });

  board.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return;
    const card = e.target.closest('.card');
    if (!card || e.target.closest('button')) return;
    pending = { card, id: card.dataset.id, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pointerId: e.pointerId, type: e.pointerType, timer: null };
    if (e.pointerType !== 'mouse') pending.timer = setTimeout(() => { if (pending) begin(pending, true); }, LONG_PRESS);
    window.addEventListener('pointermove', onMove, { passive: true });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  });

  function onMove(e) {
    if (pending && !drag) {
      pending.x = e.clientX; pending.y = e.clientY;
      const dist = Math.hypot(e.clientX - pending.x0, e.clientY - pending.y0);
      if (pending.type === 'mouse') { if (dist > 6) begin(pending, false); }
      else if (dist > 10) cancelPending();
      return;
    }
    if (!drag) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) > 8) drag.moved = true;
    positionGhost();
    locate();
  }
  function onUp() {
    if (drag) { finish(); return; }
    cancelPending();
  }
  function onCancel() {
    if (drag) { finish(true); return; }
    cancelPending();
  }
  function cancelPending() {
    if (pending?.timer) clearTimeout(pending.timer);
    pending = null;
    if (!drag) unbind();
  }
  function unbind() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
  }

  function begin(p, viaLongPress) {
    if (p.timer) clearTimeout(p.timer);
    pending = null;
    const card = p.card;
    const rect = card.getBoundingClientRect();
    const ghost = card.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.style.width = rect.width + 'px';
    ghost.removeAttribute('tabindex');
    document.body.append(ghost);
    const origPrev = prevCard(card, card)?.dataset.id, origNext = nextCard(card, card)?.dataset.id;
    const ph = h('div', { class: 'drop-ph', style: { height: rect.height + 'px' } });
    card.after(ph);
    card.style.display = 'none';
    const fromBody = card.closest('.col-body');
    drag = {
      card, ghost, ph, id: p.id, fromStage: fromBody.dataset.stage, body: fromBody,
      offX: p.x0 - rect.left, offY: p.y0 - rect.top, x: p.x, y: p.y, x0: p.x0, y0: p.y0,
      moved: !viaLongPress, viaLongPress, raf: 0, origPrev, origNext,
    };
    dragActive = true;
    board.classList.add('dragging');
    document.body.classList.add('is-dragging');
    fromBody.classList.add('drop-target');
    ghost.style.transform = `translate(${rect.left}px, ${rect.top}px) rotate(1.5deg) scale(1.03)`;
    if (viaLongPress) haptic(18);
    positionGhost();
    drag.raf = requestAnimationFrame(autoScroll);
  }

  function positionGhost() {
    if (!drag) return;
    drag.ghost.style.transform = `translate(${drag.x - drag.offX}px, ${drag.y - drag.offY}px) rotate(1.5deg) scale(1.03)`;
  }

  function locate() {
    const el = document.elementFromPoint(drag.x, drag.y);
    let col = el?.closest('.column');
    if (!col || !board.contains(col)) {
      // pointer is over the gap or outside: pick the nearest column horizontally
      const cols = [...board.querySelectorAll('.column')];
      col = cols.reduce((best, c) => {
        const r = c.getBoundingClientRect();
        const d = drag.x < r.left ? r.left - drag.x : drag.x > r.right ? drag.x - r.right : 0;
        return !best || d < best.d ? { c, d } : best;
      }, null)?.c;
      if (!col) return;
    }
    const body = col.querySelector('.col-body');
    if (body !== drag.body) {
      drag.body?.classList.remove('drop-target');
      body.classList.add('drop-target');
      if (drag.body && drag.body.dataset.stage !== body.dataset.stage) haptic(6);
      drag.body = body;
    }
    const cards = [...body.querySelectorAll('.card')].filter(c => c !== drag.card);
    let before = null;
    for (const c of cards) {
      const r = c.getBoundingClientRect();
      if (drag.y < r.top + r.height / 2) { before = c; break; }
    }
    if (before) { if (drag.ph.nextElementSibling !== before || drag.ph.parentNode !== body) body.insertBefore(drag.ph, before); }
    else if (drag.ph.parentNode !== body || drag.ph.nextElementSibling?.classList.contains('card')) {
      const lastCard = cards[cards.length - 1];
      if (lastCard) lastCard.after(drag.ph); else body.prepend(drag.ph);
    }
  }

  function autoScroll() {
    if (!drag) return;
    const now = performance.now();
    const br = board.getBoundingClientRect();
    const edge = Math.max(36, Math.min(72, br.width * 0.14));
    const zone = drag.x < br.left + edge ? -1 : drag.x > br.right - edge ? 1 : 0;
    const cols = board.querySelectorAll('.column');
    const narrow = cols.length && cols[0].offsetWidth > board.clientWidth * 0.6;
    if (narrow) {
      // Phones: one column per screen, so flip a whole column after a short dwell.
      if (zone !== drag.zone) { drag.zone = zone; drag.nextFlip = now + 280; }
      if (zone && now >= drag.nextFlip) {
        drag.nextFlip = now + 900;
        const mid = board.scrollLeft + board.clientWidth / 2;
        let idx = 0;
        cols.forEach((c, i) => { if (c.offsetLeft <= mid) idx = i; });
        const target = cols[Math.max(0, Math.min(cols.length - 1, idx + zone))];
        if (target && target !== cols[idx]) { board.scrollTo({ left: target.offsetLeft - 12, behavior: 'smooth' }); haptic(6); }
      }
    } else if (zone < 0) board.scrollLeft -= speed(br.left + edge - drag.x, edge);
    else if (zone > 0) board.scrollLeft += speed(drag.x - (br.right - edge), edge);
    const b = drag.body;
    if (b) {
      const r = b.getBoundingClientRect();
      const ve = 56;
      if (drag.y < r.top + ve && b.scrollTop > 0) b.scrollTop -= speed(r.top + ve - drag.y, ve);
      else if (drag.y > r.bottom - ve && b.scrollTop + b.clientHeight < b.scrollHeight) b.scrollTop += speed(drag.y - (r.bottom - ve), ve);
    }
    if (drag.moved) locate();
    drag.raf = requestAnimationFrame(autoScroll);
  }
  const speed = (d, edge) => Math.max(2, Math.min(20, (d / edge) * 20));

  function finish(cancelled = false) {
    const d = drag;
    drag = null;
    unbind();
    cancelAnimationFrame(d.raf);
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 400);
    if (d.viaLongPress && !d.moved) swallowNextClick(); // a held-still touch is followed by a synthetic click
    const targetBody = d.ph.parentNode;
    const toStage = targetBody?.dataset.stage || d.fromStage;
    const prev = prevCard(d.ph, d.card), next = nextCard(d.ph, d.card);
    const samePlace = toStage === d.fromStage && prev?.dataset.id === d.origPrev && next?.dataset.id === d.origNext;
    const cleanup = () => {
      d.ghost.remove();
      d.ph.remove();
      d.card.style.display = '';
      board.querySelectorAll('.drop-target').forEach(x => x.classList.remove('drop-target'));
      board.classList.remove('dragging');
      document.body.classList.remove('is-dragging');
      dragActive = false;
    };
    if (cancelled || (!d.moved && d.viaLongPress)) {
      cleanup();
      if (renderPending) { renderPending = false; renderBoard(lastView); }
      if (!cancelled) cardMenu(d.id);
      return;
    }
    // animate ghost into its slot
    const r = d.ph.getBoundingClientRect();
    d.ghost.style.transition = 'transform .14s ease-out';
    d.ghost.style.transform = `translate(${r.left}px, ${r.top}px)`;
    setTimeout(async () => {
      cleanup();
      const state = getState();
      const manual = (state.settings.sortWithinColumn || 'manual') === 'manual';
      const byId = (el) => el && state.apps.find(a => a.id === el.dataset.id);
      let rank = null;
      if (manual) {
        const pa = byId(prev), na = byId(next);
        if (pa && na) rank = (pa.rank + na.rank) / 2;
        else if (pa) rank = pa.rank + 1000;
        else if (na) rank = na.rank - 1000;
        else rank = Date.now();
      }
      const app = state.apps.find(a => a.id === d.id);
      const changed = toStage !== app.stage || (manual && !samePlace);
      renderPending = false;
      if (changed) await moveApp(d.id, toStage, { rank });
      renderBoard(lastView);
      requestAnimationFrame(() => flashCard(d.id));
    }, 140);
  }
}
function prevCard(el, skip) { let p = el.previousElementSibling; while (p && (!p.classList.contains('card') || p === skip)) p = p.previousElementSibling; return p; }
function nextCard(el, skip) { let n = el.nextElementSibling; while (n && (!n.classList.contains('card') || n === skip)) n = n.nextElementSibling; return n; }
