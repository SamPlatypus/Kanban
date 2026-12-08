// Insights view: goal pace, pipeline, throughput, cycle times, time, mix.
import { getState } from './store.js';
import { h, icon } from './ui.js';
import {
  isLaunched, stageDurations, totalMinutes, fmtMinutes, fmtDate, fmtMonth, DAY, parseYmd, stageById,
} from './model.js';
import { openDetail } from './actions.js';

const SVGNS = 'http://www.w3.org/2000/svg';
const median = (xs) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const round1 = (x) => Math.round(x * 10) / 10;
const fmtNum = (n) => n >= 10000 ? (n / 1000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'K' : Math.round(n).toLocaleString();

export function renderStats(view) {
  const state = getState();
  const old = view.querySelector('.scroll');
  const scrollTop = old?.scrollTop || 0;
  const apps = state.apps.filter(a => !a.archived);
  const launched = apps.filter(a => isLaunched(state, a) && a.launchedAt);

  const cards = [
    goalCard(state, launched),
    pipelineCard(state, apps),
    throughputCard(launched),
    cycleCard(state, state.apps),
    timeCard(state, apps),
    mixCard(state, apps),
    outcomesCard(state, launched),
  ].filter(Boolean);

  if (!state.apps.length) {
    cards.unshift(h('div', { class: 'empty-state full' }, h('div', { class: 'big' }, '📈'), h('h3', null, 'No data yet'), h('p', null, 'Insights fill in as apps move through your pipeline.')));
  }
  const scroll = h('div', { class: 'scroll narrow-wrap' }, h('div', { class: 'insights-grid' }, cards));
  view.replaceChildren(scroll);
  scroll.scrollTop = scrollTop;
}

function card(title, sub, ...content) {
  return h('section', { class: 'stat-card' }, h('h3', null, title), sub ? h('div', { class: 'sub' }, sub) : null, ...content);
}

// ---------------- Goal ----------------
function goalCard(state, launched) {
  const g = state.settings.goal;
  if (!g?.count) return null;
  const done = launched.length;
  const pct = Math.min(1, done / g.count);
  const remaining = Math.max(0, g.count - done);
  const by = g.by ? parseYmd(g.by) : null;
  const monthsLeft = by ? Math.max(0, (by.getTime() - Date.now()) / (30.44 * DAY)) : null;
  const needPace = monthsLeft ? remaining / monthsLeft : null;
  const window = 180 * DAY;
  const recent = launched.filter(a => Date.now() - a.launchedAt <= window).length;
  const firstLaunch = launched.length ? Math.min(...launched.map(a => a.launchedAt)) : null;
  const spanMonths = firstLaunch ? Math.max(1, Math.min(6, (Date.now() - firstLaunch) / (30.44 * DAY))) : 6;
  const pace = recent / spanMonths;
  const projected = remaining && pace > 0 ? new Date(Date.now() + (remaining / pace) * 30.44 * DAY) : null;
  const onTrack = !remaining || (needPace != null && pace >= needPace);
  const active = state.apps.filter(a => !a.archived && !isLaunched(state, a) && a.stage !== state.stages[0].id).length;

  const r = 46, c = 2 * Math.PI * r;
  const ring = document.createElementNS(SVGNS, 'svg');
  ring.setAttribute('viewBox', '0 0 108 108'); ring.setAttribute('class', 'goal-ring'); ring.setAttribute('role', 'img');
  ring.setAttribute('aria-label', `${done} of ${g.count} apps launched`);
  ring.innerHTML = `<circle class="bg" cx="54" cy="54" r="${r}" fill="none" stroke-width="9"/>
    <circle class="fg" cx="54" cy="54" r="${r}" fill="none" stroke-width="9" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - pct)}" transform="rotate(-90 54 54)"/>
    <text x="54" y="52" text-anchor="middle" font-size="24">${done}</text>
    <text x="54" y="70" text-anchor="middle" font-size="11" style="fill:var(--text-3);font-weight:500">of ${g.count}</text>`;
  const fact = (k, v) => h('div', { class: 'gf' }, h('span', null, k), h('b', null, v));
  return h('section', { class: 'stat-card full' },
    h('h3', null, `Launch goal: ${g.count} apps${by ? ` by ${fmtDate(g.by, { year: true })}` : ''}`),
    h('div', { class: 'sub' }, remaining ? (onTrack ? '✅ On track at your recent pace' : '⚠️ Behind the pace you need') : '🎉 Goal reached!'),
    h('div', { class: 'goal-wrap' }, ring,
      h('div', { class: 'goal-facts' },
        fact('Still to launch', remaining),
        needPace != null && remaining ? fact('Pace needed', `${round1(needPace)} / month`) : null,
        fact('Recent pace', `${round1(pace)} / month`),
        remaining ? fact('Projected', projected ? fmtDate(projected, { year: true }) : 'no recent launches') : null,
        fact('In the pipe', `${active} past ${state.stages[0].name}`))));
}

// ---------------- Pipeline ----------------
function pipelineCard(state, apps) {
  const rows = state.stages.map(st => {
    const list = apps.filter(a => a.stage === st.id);
    return { label: st.name, value: list.length, color: st.color, note: list.filter(a => a.blocked).length ? `${list.filter(a => a.blocked).length} blocked` : '' };
  });
  const paused = apps.filter(a => a.paused).length;
  const blocked = apps.filter(a => a.blocked).length;
  return card('Pipeline', `${apps.length} apps · ${paused} paused · ${blocked} blocked`, hbars(rows, { colorEach: true }));
}

// ---------------- Throughput ----------------
function throughputCard(launched) {
  const now = new Date();
  const months = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const end = new Date(d.getFullYear(), d.getMonth() + 1, 1);
    const list = launched.filter(a => a.launchedAt >= d.getTime() && a.launchedAt < end.getTime());
    months.push({ label: fmtMonth(d), value: list.length, names: list.map(a => a.name), current: i === 0 });
  }
  const total = months.reduce((a, m) => a + m.value, 0);
  const thisYear = launched.filter(a => new Date(a.launchedAt).getFullYear() === now.getFullYear()).length;
  return card('Launches per month', `${total} in the last 12 months · ${thisYear} this year`, columns(months), tableToggle(['Month', 'Launches'], months.map(m => [m.label + (m.current ? ' (so far)' : ''), m.value])));
}

// ---------------- Cycle time ----------------
function cycleCard(state, all) {
  const first = state.stages[0]?.id;
  const launched = all.filter(a => isLaunched(state, a) && a.launchedAt);
  const ideaToLaunch = launched.map(a => (a.launchedAt - a.createdAt) / DAY);
  const buildToLaunch = launched.map(a => {
    const leftIdea = a.history.find(e => e.type === 'stage' && e.from === first);
    return leftIdea ? (a.launchedAt - leftIdea.t) / DAY : null;
  }).filter(x => x != null);
  // average completed stint per stage
  const sums = {};
  for (const a of all) {
    const d = stageDurations(a);
    for (const [sid, ms] of Object.entries(d)) {
      if (sid === a.stage) continue; // still in it — not a completed stint
      (sums[sid] ||= []).push(ms / DAY);
    }
  }
  const rows = state.stages.filter(s => !s.done && sums[s.id]?.length).map(s => ({ label: s.name, value: round1(sums[s.id].reduce((x, y) => x + y, 0) / sums[s.id].length), suffix: 'd', title: `${sums[s.id].length} completed stints` }));
  const tile = (v, l) => h('div', { class: 'big-stat' }, h('div', { class: 'k' }, v), h('div', { class: 'l' }, l));
  const slowest = rows.length ? rows.reduce((a, b) => (b.value > a.value ? b : a)) : null;
  return card('Cycle time', slowest ? `Your bottleneck looks like ${slowest.label} (${slowest.value}d average)` : 'How long apps take to ship',
    h('div', { class: 'stat-grid', style: 'margin-bottom:14px' },
      tile(ideaToLaunch.length ? `${Math.round(median(ideaToLaunch))}d` : '—', 'Median idea → launch'),
      tile(buildToLaunch.length ? `${Math.round(median(buildToLaunch))}d` : '—', 'Median build → launch')),
    rows.length ? h('div', null, h('div', { class: 'field-label', style: 'margin-bottom:8px' }, 'Average days per stage'), hbars(rows)) : h('p', { class: 'muted small-text', style: 'margin:0' }, 'Move apps between stages to see where time goes.'));
}

// ---------------- Time ----------------
function timeCard(state, apps) {
  const totals = apps.map(a => ({ a, m: totalMinutes(a) })).filter(x => x.m > 0).sort((x, y) => y.m - x.m);
  const all = totals.reduce((s, x) => s + x.m, 0);
  if (!all) return card('Time logged', 'Start a timer on an app (card menu → Start timer) to see where your hours go.');
  const week = Date.now() - 7 * DAY;
  const lastWeek = apps.reduce((s, a) => s + a.time.entries.filter(e => e.start >= week).reduce((x, e) => x + e.minutes, 0), 0);
  const rows = totals.slice(0, 6).map(({ a, m }) => ({ label: `${a.emoji} ${a.name}`, value: Math.round(m / 6) / 10, suffix: 'h', onclick: () => openDetail(a.id, { panel: 'time' }) }));
  return card('Time logged', `${fmtMinutes(all)} total · ${fmtMinutes(lastWeek)} in the last 7 days`, hbars(rows));
}

// ---------------- Mix ----------------
function mixCard(state, apps) {
  if (!apps.length) return null;
  const count = (fn) => {
    const m = new Map();
    for (const a of apps) for (const k of [].concat(fn(a)).filter(Boolean)) m.set(k, (m.get(k) || 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value }));
  };
  const sections = [
    ['Platform', count(a => a.platforms)],
    ['Category', count(a => a.category)],
    ['Monetization', count(a => a.monetization)],
  ].filter(([, rows]) => rows.length);
  if (!sections.length) return null;
  return card('Portfolio mix', 'Active apps (an app can target several platforms)',
    sections.map(([t, rows], i) => h('div', { style: i ? 'margin-top:14px' : '' }, h('div', { class: 'field-label', style: 'margin-bottom:8px' }, t), hbars(rows))));
}

// ---------------- Outcomes ----------------
function outcomesCard(state, launched) {
  const archived = state.apps.filter(a => a.archived);
  const num = (v) => { const n = parseFloat(String(v).replace(/[^0-9.\-]/g, '')); return Number.isFinite(n) ? n : null; };
  const installs = launched.map(a => num(a.metrics.installs)).filter(x => x != null);
  const revenue = launched.map(a => num(a.metrics.revenue)).filter(x => x != null);
  const ratings = launched.map(a => num(a.metrics.rating)).filter(x => x != null && x > 0);
  const reasons = new Map();
  for (const a of archived) reasons.set(a.archivedReason || 'No reason', (reasons.get(a.archivedReason || 'No reason') || 0) + 1);
  const killRate = launched.length + archived.length ? Math.round((archived.length / (launched.length + archived.length)) * 100) : null;
  const tile = (v, l) => h('div', { class: 'big-stat' }, h('div', { class: 'k' }, v), h('div', { class: 'l' }, l));
  return card('Outcomes', 'From the metrics you enter on launched apps',
    h('div', { class: 'stat-grid' },
      tile(launched.length, 'Apps launched'),
      tile(installs.length ? fmtNum(installs.reduce((a, b) => a + b, 0)) : '—', 'Total installs'),
      tile(revenue.length ? fmtNum(revenue.reduce((a, b) => a + b, 0)) : '—', 'Revenue / month'),
      tile(ratings.length ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(2) : '—', 'Avg rating'),
      tile(archived.length, 'Archived ideas'),
      tile(killRate != null ? killRate + '%' : '—', 'Kill rate')),
    reasons.size ? h('div', { style: 'margin-top:14px' }, h('div', { class: 'field-label', style: 'margin-bottom:8px' }, 'Why apps were archived'),
      hbars([...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([label, value]) => ({ label, value })))) : null);
}

// ---------------- Chart primitives ----------------
/** Horizontal bars: label · bar · value (text in text tokens; color only on the mark). */
function hbars(rows, { colorEach = false } = {}) {
  const max = Math.max(1, ...rows.map(r => r.value));
  return h('div', { class: 'hbars', role: 'list' }, rows.map(r => {
    const el = h(r.onclick ? 'button' : 'div', {
      class: 'hbar', role: 'listitem', title: r.title || `${r.label}: ${r.value}${r.suffix || ''}`,
      style: r.onclick ? 'background:none;border:0;padding:0;text-align:left;width:100%' : null,
      onclick: r.onclick || null,
      'aria-label': `${r.label}: ${r.value}${r.suffix || ''}`,
    },
    h('span', { class: 'lbl' }, colorEach ? h('span', { style: { display: 'inline-block', width: '8px', height: '8px', 'border-radius': '4px', background: r.color, 'margin-right': '6px' } }) : null, r.label),
    h('span', { class: 'trk' }, h('i', { style: { width: `${(r.value / max) * 100}%`, '--c': colorEach ? r.color : null, 'max-height': '24px' } })),
    h('span', { class: 'val' }, `${r.value}${r.suffix || ''}`));
    return el;
  }));
}

/** Column chart, one series. Thin columns with rounded data-end, hairline grid, tooltips. */
function columns(data) {
  const W = 340, H = 150, padL = 22, padB = 22, padT = 14;
  const max = Math.max(2, ...data.map(d => d.value));
  const ticks = max <= 4 ? [...Array(max + 1).keys()] : [0, Math.ceil(max / 2), max];
  const slot = (W - padL) / data.length;
  const bw = Math.min(18, slot - 6);
  const y = (v) => padT + (H - padT - padB) * (1 - v / max);
  const svg = document.createElementNS(SVGNS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'vchart'); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Launches per month: ' + data.map(d => `${d.label} ${d.value}`).join(', '));
  let out = '';
  for (const t of ticks) out += `<line class="grid" x1="${padL}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/><text x="${padL - 6}" y="${y(t) + 3}" text-anchor="end">${t}</text>`;
  const maxIdx = data.reduce((bi, d, i) => (d.value > data[bi].value ? i : bi), 0);
  data.forEach((d, i) => {
    const x = padL + slot * i + (slot - bw) / 2;
    const top = y(d.value), base = y(0);
    const hgt = base - top;
    const rr = Math.min(4, hgt);
    const tip = `${d.label}${d.current ? ' (so far)' : ''}: ${d.value} launch${d.value === 1 ? '' : 'es'}${d.names.length ? ' — ' + d.names.join(', ') : ''}`;
    if (d.value > 0) {
      out += `<path class="bar${d.current ? ' cur' : ''}" d="M${x},${base} V${top + rr} Q${x},${top} ${x + rr},${top} H${x + bw - rr} Q${x + bw},${top} ${x + bw},${top + rr} V${base} Z"><title>${escapeXml(tip)}</title></path>`;
    }
    out += `<rect x="${padL + slot * i}" y="${padT}" width="${slot}" height="${H - padT - padB}" fill="transparent"><title>${escapeXml(tip)}</title></rect>`;
    if (i % 2 === (data.length - 1) % 2) out += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle">${escapeXml(d.label.split(' ')[0])}</text>`;
    if (i === maxIdx && d.value > 0 && data.filter(x => x.value === d.value).length === 1) out += `<text class="vlabel" x="${x + bw / 2}" y="${top - 4}" text-anchor="middle">${d.value}</text>`;
  });
  out += `<line class="axis" x1="${padL}" x2="${W}" y1="${y(0)}" y2="${y(0)}"/>`;
  svg.innerHTML = out;
  return svg;
}
function escapeXml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function tableToggle(head, rows) {
  const d = h('details', { style: 'margin-top:8px' },
    h('summary', { class: 'muted small-text', style: 'cursor:pointer' }, 'Show as table'),
    h('table', { style: 'width:100%;border-collapse:collapse;font-size:13px;margin-top:6px' },
      h('thead', null, h('tr', null, head.map(x => h('th', { style: 'text-align:left;color:var(--text-3);font-weight:600;padding:4px 0;border-bottom:1px solid var(--border)' }, x)))),
      h('tbody', null, rows.map(r => h('tr', null, r.map((c, i) => h('td', { style: `padding:4px 0;border-bottom:1px solid var(--border);${i ? 'text-align:left;font-variant-numeric:tabular-nums' : ''}` }, c)))))));
  return d;
}

