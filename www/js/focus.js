// Focus view: what to work on now, and what needs attention.
import { getState, update } from './store.js';
import { h, icon, haptic } from './ui.js';
import {
  stageById, stageIndex, progress, iceScore, dueInfo, testInfo, isStale, wipCount, isLaunched, fmtClock, fmtDate, touch, DAY, ago, totalMinutes, fmtMinutes,
} from './model.js';
import { openDetail, toggleFocus, toggleTimer, moveApp } from './actions.js';
import { exportBackup } from './io.js';

let tick = 0;

export function attentionItems(state) {
  const out = [];
  const active = state.apps.filter(a => !a.archived && !isLaunched(state, a));
  for (const a of active) {
    const due = dueInfo(state, a);
    const t = testInfo(state, a);
    if (a.blocked) out.push({ a, sev: 3, why: `Blocked: ${a.blocked}`, ic: 'block' });
    if (due?.overdue) out.push({ a, sev: 3, why: `Target date passed (${fmtDate(a.targetDate)})`, ic: 'calendar' });
    else if (due?.soon) out.push({ a, sev: 2, why: `Due ${due.label.replace('due ', '')} · ${progress(a).done}/${progress(a).total} done`, ic: 'calendar' });
    if (t?.ready && stageById(state, a.stage).id === 'test') out.push({ a, sev: 2, why: 'Closed test requirements met — promote to production', ic: 'rocket' });
    else if (t && t.daysOk && !t.testersOk) out.push({ a, sev: 2, why: `Test days done but only ${t.testers}/${t.reqTesters} testers`, ic: 'users' });
    if (isStale(state, a)) out.push({ a, sev: 1, why: `No updates ${ago(a.updatedAt)}`, ic: 'clock' });
  }
  return out.sort((x, y) => y.sev - x.sev);
}

export function renderFocus(view) {
  const state = getState();
  const old = view.querySelector('.scroll');
  const scrollTop = old?.scrollTop || 0;
  const s = state.settings;
  const live = state.apps.filter(a => !a.archived);
  const launched = live.filter(a => isLaunched(state, a));
  const firstStage = state.stages[0];
  const inProgress = live.filter(a => !isLaunched(state, a) && a.stage !== firstStage.id && !a.paused);
  const blocked = live.filter(a => a.blocked && !isLaunched(state, a));
  const dueSoon = live.filter(a => { const d = dueInfo(state, a); return d && (d.overdue || d.soon); });
  const focusApps = live.filter(a => a.focus);
  const running = live.find(a => a.time?.running);
  const hr = new Date().getHours();
  const greet = hr < 5 ? 'Burning the midnight oil' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';

  const content = [
    h('div', { class: 'hello' }, h('h1', null, greet), h('p', null, `${fmtDate(Date.now(), { year: true })} · ${s.studioName}`)),
  ];

  const backupDue = state.apps.length && s.backupReminderDays > 0 && Date.now() - (state.meta.lastBackupAt || state.meta.createdAt) > s.backupReminderDays * DAY;
  if (backupDue) {
    content.push(h('div', { class: 'banner' }, h('span', { class: 'ic' }, icon('database')),
      h('div', { class: 'txt' }, h('b', null, 'Back up your pipeline. '), state.meta.lastBackupAt ? `Last backup ${ago(state.meta.lastBackupAt)}.` : 'Your data lives only on this device.'),
      h('button', { class: 'btn small', onclick: exportBackup }, 'Back up')));
  }

  content.push(h('div', { class: 'kpis' },
    kpi(inProgress.length, 'In progress'),
    kpi(`${launched.length}${s.goal.count ? '/' + s.goal.count : ''}`, 'Launched'),
    kpi(blocked.length, 'Blocked', blocked.length ? 'var(--danger)' : null),
    kpi(dueSoon.length, `Due ≤ ${state.settings.dueSoonDays ?? 7}d`, dueSoon.some(a => dueInfo(state, a).overdue) ? 'var(--warn)' : null)));

  if (running) {
    content.push(h('div', { class: 'timer-box running', style: 'background:var(--ok-soft)' },
      h('span', { style: 'font-size:24px' }, running.emoji),
      h('div', { style: 'flex:1;min-width:0' },
        h('div', { style: 'font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis' }, running.name),
        h('div', { class: 'clock focus-clock', style: 'font-size:20px', dataset: { start: running.time.running } }, fmtClock(Date.now() - running.time.running))),
      h('button', { class: 'btn danger filled', onclick: () => toggleTimer(running.id) }, icon('stop', 'sm'), 'Stop')));
  }

  // Focus
  content.push(h('div', { class: 'sec-h' }, icon('star', 'sm'), h('h3', null, 'Focus'), h('span', { class: 'n' }, `${focusApps.length}/${s.focusLimit || '∞'}`)));
  if (!focusApps.length) {
    const suggestions = live.filter(a => !isLaunched(state, a) && !a.paused && a.stage !== firstStage.id)
      .sort((a, b) => a.priority - b.priority || stageIndex(state, b.stage) - stageIndex(state, a.stage)).slice(0, 3);
    content.push(h('div', { class: 'focus-card', style: { '--ac': 'var(--border-strong)' } },
      h('p', { class: 'muted', style: 'margin:0 0 8px' }, `Pin up to ${s.focusLimit || 'a few'} apps you're actively shipping. Their next exit criteria show up here so you can tick them off fast.`),
      suggestions.length ? h('div', { class: 'chips' }, suggestions.map(a => h('button', { class: 'chip', onclick: () => toggleFocus(a.id) }, icon('plus', 'xs'), `${a.emoji} ${a.name}`))) : null));
  }
  for (const a of focusApps) content.push(focusCard(state, a));

  // Attention
  const attention = attentionItems(state);
  const wipOver = state.stages.filter(st => st.wip && wipCount(state, st.id) > st.wip);
  if (attention.length || wipOver.length) {
    content.push(h('div', { class: 'sec-h' }, icon('alert', 'sm'), h('h3', null, 'Needs attention'), h('span', { class: 'n' }, attention.length + wipOver.length)));
    content.push(h('div', { class: 'list-rows' },
      wipOver.map(st => h('div', { class: 'alert-row' }, h('span', { class: 'em', style: { color: st.color } }, '●'), h('div', { class: 'main' }, h('div', { class: 'nm' }, `${st.name} is over its WIP limit`), h('div', { class: 'why' }, `${wipCount(state, st.id)} active, limit ${st.wip}. Finish or pause something.`)))),
      attention.slice(0, 12).map(({ a, why, sev, ic }) => h('button', { class: 'alert-row', onclick: () => openDetail(a.id) },
        h('span', { class: 'em' }, a.emoji),
        h('div', { class: 'main' }, h('div', { class: 'nm' }, a.name), h('div', { class: 'why', style: sev === 3 ? 'color:var(--danger)' : '' }, why)),
        icon(ic, 'sm')))));
  }

  // Next idea to start
  const ideas = live.filter(a => a.stage === firstStage.id && !a.paused).sort((a, b) => iceScore(b) - iceScore(a)).slice(0, 3);
  const second = state.stages[1];
  if (ideas.length && second) {
    content.push(h('div', { class: 'sec-h' }, icon('bolt', 'sm'), h('h3', null, 'Best ideas to start next'), h('span', { class: 'n' }, 'by ICE')));
    content.push(h('div', { class: 'list-rows' }, ideas.map(a => h('div', { class: 'alert-row' },
      h('span', { class: 'em' }, a.emoji),
      h('button', { class: 'main', style: 'background:none;border:0;text-align:left;padding:0', onclick: () => openDetail(a.id, { panel: 'ice' }) },
        h('div', { class: 'nm' }, a.name), h('div', { class: 'why' }, `ICE ${iceScore(a).toFixed(1)} · I${a.ice.i} C${a.ice.c} E${a.ice.e}${a.tagline ? ' · ' + a.tagline : ''}`)),
      h('button', { class: 'btn small tonal', onclick: () => moveApp(a.id, second.id) }, `Start ${second.name.toLowerCase()}`)))));
  }

  // Recently shipped
  const shipped = launched.filter(a => a.launchedAt).sort((a, b) => b.launchedAt - a.launchedAt).slice(0, 4);
  if (shipped.length) {
    content.push(h('div', { class: 'sec-h' }, icon('rocket', 'sm'), h('h3', null, 'Recently launched')));
    content.push(h('div', { class: 'list-rows' }, shipped.map(a => h('button', { class: 'alert-row', onclick: () => openDetail(a.id, { panel: 'launch' }) },
      h('span', { class: 'em' }, a.emoji),
      h('div', { class: 'main' }, h('div', { class: 'nm' }, a.name), h('div', { class: 'why' }, `${fmtDate(a.launchedAt)}${a.metrics.installs ? ` · ${a.metrics.installs} installs` : ''}${a.metrics.rating ? ` · ★ ${a.metrics.rating}` : ''} · ${fmtMinutes(totalMinutes(a))} logged`))))));
  }

  if (!state.apps.length) {
    content.push(h('div', { class: 'empty-state' }, h('div', { class: 'big' }, '🛠️'), h('h3', null, 'Your studio is empty'), h('p', null, 'Add app ideas with the + button and they will flow through here.')));
  }

  const scroll = h('div', { class: 'scroll narrow-wrap' }, ...content);
  view.replaceChildren(scroll);
  scroll.scrollTop = scrollTop;

  clearInterval(tick);
  if (running) {
    tick = setInterval(() => {
      const el = document.querySelector('.focus-clock');
      if (!el) { clearInterval(tick); return; }
      el.textContent = fmtClock(Date.now() - Number(el.dataset.start));
    }, 1000);
  }
}

function kpi(value, label, color) {
  return h('div', { class: 'kpi' }, h('div', { class: 'k', style: color ? { color } : null }, value), h('div', { class: 'l' }, label));
}

function focusCard(state, a) {
  const st = stageById(state, a.stage);
  const list = a.checklists[a.stage] || [];
  const open = list.filter(x => !x.done);
  const p = progress(a);
  const t = testInfo(state, a);
  const toggle = (itemId) => {
    haptic(8);
    update(s => { const app = s.apps.find(x => x.id === a.id); const it = app.checklists[app.stage].find(x => x.id === itemId); it.done = !it.done; touch(app); });
  };
  const idx = stageIndex(state, a.stage);
  const next = state.stages[idx + 1];
  return h('div', { class: 'focus-card', style: { '--ac': a.color } },
    h('div', { class: 'fc-top' },
      h('span', { class: 'em' }, a.emoji),
      h('button', { class: 'nm', style: 'background:none;border:0;text-align:left;padding:0', onclick: () => openDetail(a.id) }, a.name, h('small', null, `${st.name} · ${p.done}/${p.total} criteria${t && !t.ready ? ` · test day ${Math.min(t.elapsed, t.days)}/${t.days}` : ''}`)),
      h('button', { class: 'icon-btn', 'aria-label': a.time.running ? 'Stop timer' : 'Start timer', style: a.time.running ? 'color:var(--ok)' : '', onclick: () => toggleTimer(a.id) }, icon(a.time.running ? 'stop' : 'timer')),
      h('button', { class: 'icon-btn', 'aria-label': 'Unpin from focus', style: 'color:var(--warn)', onclick: () => toggleFocus(a.id) }, icon('star'))),
    a.blocked ? h('div', { class: 'banner', style: 'background:var(--danger-soft);margin:8px 0 0;padding:8px 10px' }, icon('block', 'sm'), h('span', { class: 'txt' }, a.blocked)) : null,
    open.length ? h('div', { class: 'checklist' }, open.slice(0, 3).map(item => h('div', { class: 'check' },
      h('button', { class: 'box', role: 'checkbox', 'aria-checked': 'false', 'aria-label': item.text, onclick: () => toggle(item.id) }, icon('check', 'xs')),
      h('span', { class: 'ctext' }, item.text))))
      : h('div', { class: 'row', style: 'margin-top:10px' },
        h('span', { class: 'muted small-text grow' }, p.total ? `All ${st.name} criteria done 🎉` : 'No checklist for this stage'),
        next ? h('button', { class: 'btn small primary', onclick: () => moveApp(a.id, next.id) }, next.done ? 'Launch 🚀' : `To ${next.name}`) : null),
    open.length > 3 ? h('div', { class: 'more' }, `+${open.length - 3} more`) : null);
}
