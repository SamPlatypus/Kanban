// Import / export / share. Works in the browser, the installed PWA and the
// Android wrapper (which exposes window.SlipwayNative for files & sharing).
import { getState, setState, snapshot, update, migrate } from './store.js';
import { toast, confirmDialog } from './ui.js';
import { ymd, stageById, progress, PRIORITIES, totalMinutes, iceScore, fmtDate, daysInStage, dueInfo, assignees, filePaths, VERIFY } from './model.js';
import { mergeCatalogs, domainOf, depsOf } from './netdata.js';
import { relayBackup, relayReady, readRelayPart, restoreRelay } from './relay.js';

const native = () => window.SlipwayNative;

export function downloadFile(filename, mime, content) {
  if (native()?.saveFile) { native().saveFile(filename, mime, content); return; }
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.rel = 'noopener';
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function shareText(title, text) {
  try {
    if (native()?.share) { native().share(title, text); return; }
    if (navigator.share) { await navigator.share({ title, text }); return; }
  } catch (e) { if (e?.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(text); toast('Copied to clipboard'); } catch { toast('Sharing is not available here'); }
}

// ---------------- Backup ----------------
export async function exportBackup() {
  const relay = relayBackup() || (await relayReady() ? relayBackup() : undefined); // no wait once Relay is open
  const state = getState();
  const payload = { app: 'slipway', exportedAt: new Date().toISOString(), ...state, relay };
  downloadFile(`slipway-backup-${ymd()}.json`, 'application/json', JSON.stringify(payload, null, 1));
  update(s => { s.meta.lastBackupAt = Date.now(); });
  if (relay) toast('Backup saved — keep it somewhere safe (Drive, email, PC)');
  else toast("Backup saved, but without Relay: its notes can't be opened right now", { duration: 8000 });
}

/** The text of a file the owner picks, at most `max` bytes of it; null if none. */
export function pickFile(accept = '.json,application/json', max = Infinity) {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = accept;
    input.style.display = 'none';
    input.addEventListener('change', async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return resolve(null);
      try { resolve(await f.slice(0, Math.min(max, f.size)).text()); } catch (e) { reject(e); }
    });
    input.addEventListener('cancel', () => { input.remove(); resolve(null); });
    document.body.append(input);
    input.click();
  });
}

export async function importBackup() {
  const text = await pickFile();
  if (!text) return;
  let data;
  try { data = JSON.parse(text); } catch { toast('That file is not valid JSON'); return; }
  if (data?.format === 'slipway-relay') { toast('This is a packet for Relay. Import it there, under Packets.', { duration: 8000 }); return; }
  if (!data || !Array.isArray(data.apps)) { toast('Not a Slipway backup (no apps found)'); return; }
  // Relay keeps its own data: its part must not end up in the board's state.
  const { relay: relayData, ...boardData } = data;
  const incoming = migrate(boardData);
  const relay = await readRelayPart(relayData);
  const state = getState();
  const exported = Date.parse(data.exportedAt);
  const choice = await confirmDialog({
    title: 'Restore backup',
    message: `Backup has ${incoming.apps.length} apps (exported ${exported ? fmtDate(exported, { year: true }) : 'unknown date'}). You have ${state.apps.length} now. Merge keeps the newer version of each app; Replace swaps everything (a snapshot of your current data is kept).${relay.about}`,
    confirm: 'Replace all',
    alt: 'Merge',
  });
  if (!choice) return;
  await snapshot('pre-import-' + Date.now()).catch(() => {});
  const { text: relayText, failed } = await restoreRelay(relay, choice === 'alt' ? 'merge' : 'replace');
  const slow = failed ? { duration: 8000 } : {};
  if (choice === 'alt') {
    const merged = mergeStates(state, incoming);
    setState(merged, 'import');
    toast(`Merged — ${merged.apps.length} apps total${relayText}`, slow);
  } else {
    setState(incoming, 'import');
    toast(`Restored ${incoming.apps.length} apps${relayText}`, slow);
  }
}

export function mergeStates(current, incoming) {
  const out = JSON.parse(JSON.stringify(current));
  const byId = new Map(out.apps.map(a => [a.id, a]));
  for (const a of incoming.apps) {
    const mine = byId.get(a.id);
    if (!mine) { out.apps.push(a); byId.set(a.id, a); }
    else if ((a.updatedAt || 0) > (mine.updatedAt || 0)) Object.assign(mine, a);
  }
  const stageIds = new Set(out.stages.map(s => s.id));
  for (const st of incoming.stages) if (!stageIds.has(st.id)) out.stages.push(st);
  // Schedule's own data (schedata.js) comes along when this board has none yet.
  if (!out.schedule && incoming.schedule) out.schedule = incoming.schedule;
  return mergeCatalogs(out, incoming);
}

// ---------------- CSV ----------------
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export function exportCsv() {
  const state = getState();
  const head = ['Name', 'Stage', 'Status', 'Priority', 'Pitch', 'Platforms', 'Category', 'Monetization', 'Effort', 'Tags', 'ICE', 'Target date', 'Version', 'Package ID', 'Stage checklist', 'Days in stage', 'Hours logged', 'Created', 'Launched', 'Installs', 'Rating', 'Revenue/mo',
    'Due status', 'Assigned to', 'GitHub', 'File paths', 'PM verification', 'Verified at', 'Verification notes', 'Domain', 'Shared assets'];
  const rows = state.apps.map(a => {
    const p = progress(a);
    const status = a.archived ? 'Archived' : a.blocked ? 'Blocked' : a.paused ? 'Paused' : 'Active';
    return [a.name, stageById(state, a.stage).name, status, PRIORITIES[a.priority - 1]?.name, a.tagline, a.platforms.join('; '), a.category, a.monetization, a.effort, a.tags.join('; '),
      iceScore(a), a.targetDate, a.version, a.packageId, p.total ? `${p.done}/${p.total}` : '', daysInStage(a), (totalMinutes(a) / 60).toFixed(1),
      ymd(a.createdAt), a.launchedAt ? ymd(a.launchedAt) : '', a.metrics.installs, a.metrics.rating, a.metrics.revenue,
      dueInfo(state, a)?.statusLabel || '', assignees(a).join('; '), a.github || '', filePaths(a).join('; '),
      VERIFY[a.verification?.status]?.label || '', a.verification?.at ? ymd(a.verification.at) : '', a.verification?.notes || '',
      domainOf(state, a)?.name || '', depsOf(state, a).map(d => d.name).join('; ')];
  });
  const csv = [head, ...rows].map(r => r.map(csvCell).join(',')).join('\n');
  downloadFile(`slipway-apps-${ymd()}.csv`, 'text/csv', '﻿' + csv);
}

// ---------------- Markdown ----------------
export function appToMarkdown(state, app) {
  const st = stageById(state, app.stage);
  const lines = [`# ${app.emoji} ${app.name}`];
  if (app.tagline) lines.push(`> ${app.tagline}`);
  lines.push('', `**Stage:** ${st.name} (${daysInStage(app)}d) · **Priority:** ${PRIORITIES[app.priority - 1]?.name}${app.platforms.length ? ` · **Platforms:** ${app.platforms.join(', ')}` : ''}`);
  const facts = [app.packageId && `**Package:** \`${app.packageId}\``, app.version && `**Version:** ${app.version}`, app.targetDate && `**Target:** ${fmtDate(app.targetDate, { year: true })}`, app.category && `**Category:** ${app.category}`, app.monetization && `**Model:** ${app.monetization}`].filter(Boolean);
  if (facts.length) lines.push(facts.join(' · '));
  const net = [domainOf(state, app) && `**Domain:** ${domainOf(state, app).name}`, depsOf(state, app).length && `**Shared assets:** ${depsOf(state, app).map(d => d.name).join(', ')}`].filter(Boolean);
  if (net.length) lines.push(net.join(' · '));
  const due = dueInfo(state, app);
  const team = [assignees(app).length && `**Assigned to:** ${assignees(app).join(', ')}`, due && `**Due:** ${due.statusLabel} (${due.label})`].filter(Boolean);
  if (team.length) lines.push(team.join(' · '));
  if (app.blocked) lines.push('', `⛔ **Blocked:** ${app.blocked}`);
  const v = app.verification;
  if (v?.status) lines.push('', `**PM verification:** ${VERIFY[v.status].label}${v.at ? ` · ${fmtDate(v.at, { year: true })}` : ''}${v.stage ? ` · ${stageById(state, v.stage).name}` : ''}`);
  if (v?.notes?.trim()) lines.push(...v.notes.trim().split('\n').map(l => `> ${l}`));
  const list = app.checklists[app.stage] || [];
  if (list.length) {
    const p = progress(app);
    lines.push('', `## ${st.name} exit criteria (${p.done}/${p.total})`, ...list.map(x => `- [${x.done ? 'x' : ' '}] ${x.text}`));
  }
  if (app.github || filePaths(app).length) {
    lines.push('', '## Repository & files');
    if (app.github) lines.push(`- GitHub: \`${app.github}\``);
    for (const f of filePaths(app)) lines.push(`- \`${f}\``);
  }
  if (app.links.length) lines.push('', '## Links', ...app.links.map(l => `- ${l.label}: ${l.url}`));
  if (app.notes.trim()) lines.push('', '## Notes', app.notes.trim());
  const notes = app.history.filter(e => e.type === 'note').slice(-5).reverse();
  if (notes.length) lines.push('', '## Recent devlog', ...notes.map(n => `- ${fmtDate(n.t)}: ${n.text}`));
  return lines.join('\n');
}

export function boardToMarkdown(state) {
  const lines = [`# ${state.settings.studioName} — pipeline (${fmtDate(Date.now(), { year: true })})`];
  for (const st of state.stages) {
    const apps = state.apps.filter(a => !a.archived && a.stage === st.id);
    lines.push('', `## ${st.name} (${apps.length})`);
    for (const a of apps) {
      const p = progress(a);
      lines.push(`- ${a.emoji} **${a.name}**${a.tagline ? ` — ${a.tagline}` : ''}${p.total && !st.done ? ` (${p.done}/${p.total})` : ''}${a.blocked ? ' ⛔' : ''}${a.paused ? ' ⏸' : ''}${assignees(a).length ? ` · @${assignees(a).join(', @')}` : ''}${a.verification?.status ? ` · PM ${VERIFY[a.verification.status].label.toLowerCase()}` : ''}`);
    }
  }
  return lines.join('\n');
}
