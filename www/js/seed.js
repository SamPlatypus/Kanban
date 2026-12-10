// A realistic demo studio so every view has something to show.
import { emptyState, ensureChecklist, uid, DAY, ymd, emptyVerification } from './model.js';

export function sampleState(keepSettings) {
  const s = emptyState();
  if (keepSettings) s.settings = { ...keepSettings };
  s.meta.onboarded = true;
  s.meta.lastBackupAt = 0;
  s.settings.studioName = keepSettings?.studioName && keepSettings.studioName !== 'My App Studio' ? keepSettings.studioName : 'Platypus Apps';
  const now = Date.now();
  const ago = (d) => now - d * DAY;
  let rank = now;

  const mk = (o) => {
    const path = o.path; // [[stageId, daysAgo], ...]
    const createdAt = ago(path[0][1]);
    const a = {
      id: uid(), name: o.name, emoji: o.emoji, color: o.color, tagline: o.tagline || '', stage: path[path.length - 1][0], rank: rank += 1000,
      priority: o.priority || 3, platforms: o.platforms || ['Android'], category: o.category || '', monetization: o.monetization || '',
      effort: o.effort || 'M', tags: o.tags || [], ice: o.ice || { i: 5, c: 5, e: 5 }, targetDate: o.target != null ? ymd(now + o.target * DAY) : '',
      launchedAt: null, version: o.version || '0.1.0', packageId: 'com.platypusapps.' + o.name.toLowerCase().replace(/[^a-z0-9]/g, ''),
      links: o.links || [], notes: o.notes || '', checklists: {}, test: { startedAt: o.testStarted != null ? ymd(ago(o.testStarted)) : '', testers: o.testers || 0 },
      metrics: { installs: '', rating: '', revenue: '', ...(o.metrics || {}) }, time: { entries: [], running: null }, paused: !!o.paused,
      blocked: o.blocked || '', focus: !!o.focus, archived: !!o.archived, archivedReason: o.archivedReason || '', archivedAt: o.archived ? ago(3) : null,
      history: [], createdAt, updatedAt: ago(o.updated ?? 1), stageAt: ago(path[path.length - 1][1]),
      github: '', assignedTo: '', filePath: '', verification: emptyVerification(),
    };
    a.history.push({ t: createdAt, type: 'created', stage: path[0][0] });
    for (let i = 1; i < path.length; i++) a.history.push({ t: ago(path[i][1]), type: 'stage', from: path[i - 1][0], to: path[i][0] });
    for (const n of o.log || []) a.history.push({ t: ago(n[0]), type: 'note', text: n[1] });
    if (o.blocked) a.history.push({ t: ago(2), type: 'blocked', reason: o.blocked });
    if (o.archived) a.history.push({ t: ago(3), type: 'archived', reason: o.archivedReason });
    for (const [stageId] of path) {
      const st = s.stages.find(x => x.id === stageId);
      ensureChecklist(a, st);
    }
    // everything before the current stage is done; current stage: first `done` items
    path.slice(0, -1).forEach(([id]) => a.checklists[id].forEach(x => { x.done = true; }));
    const cur = a.checklists[a.stage];
    cur.forEach((x, i) => { x.done = i < (o.done ?? 0); });
    if (s.stages.find(x => x.id === a.stage)?.done) a.launchedAt = a.stageAt;
    for (const [d, m, note] of o.time || []) a.time.entries.push({ id: uid(), start: ago(d), minutes: m, note });
    a.time.entries.sort((x, y) => y.start - x.start);
    return a;
  };

  s.apps = [
    // Ideas
    mk({ name: 'Sprout Log', emoji: '🌱', color: '#34c88a', tagline: 'Watering reminders that learn from your plants', category: 'Lifestyle', monetization: 'Freemium', ice: { i: 7, c: 6, e: 8 }, path: [['idea', 12]], done: 3, tags: ['widget'] }),
    mk({ name: 'Tab Splitter', emoji: '🧾', color: '#ffb547', tagline: 'Split a bill from a photo of the receipt', category: 'Finance', monetization: 'Ads', ice: { i: 8, c: 5, e: 4 }, path: [['idea', 30]], done: 2, platforms: ['Android', 'iOS'] }),
    mk({ name: 'Lo-fi Timer', emoji: '🎧', color: '#c084fc', tagline: 'Pomodoro timer with ambient soundscapes', category: 'Productivity', monetization: 'In-app purchases', ice: { i: 5, c: 7, e: 9 }, path: [['idea', 5]], done: 1, effort: 'S' }),
    mk({ name: 'Trail Notes', emoji: '🗺️', color: '#4ea1ff', tagline: 'Offline hiking notes pinned to GPS points', category: 'Tools', ice: { i: 6, c: 4, e: 4 }, path: [['idea', 60]], updated: 40, effort: 'L' }),
    mk({ name: 'Pet Meds', emoji: '🐾', color: '#ff8a4c', tagline: 'Medication schedules for pets, shared with family', category: 'Health & Fitness', monetization: 'Subscription', ice: { i: 6, c: 6, e: 6 }, path: [['idea', 20]], paused: true }),
    // Build
    mk({
      name: 'Hydra', emoji: '💧', color: '#2ad4d4', tagline: 'Minimal water tracker with a home-screen widget', category: 'Health & Fitness', monetization: 'Freemium', priority: 2, focus: true,
      path: [['idea', 48], ['build', 21]], done: 4, version: '0.4.0', target: 24, tags: ['widget', 'compose'],
      links: [{ id: uid(), label: 'Repo', url: 'https://github.com/example/hydra' }],
      log: [[18, 'Switched to Glance for the widget — way less code.'], [6, 'Reminder scheduling works with exact alarms off. Doze-safe.']],
      time: [[1, 95, 'Widget sizes'], [2, 140, 'Reminder engine'], [4, 60, 'Settings screen'], [8, 180, 'Room schema + migrations'], [12, 75, 'Onboarding']],
    }),
    mk({
      name: 'Flashdeck', emoji: '🧠', color: '#8b7bff', tagline: 'Spaced-repetition flashcards from your own notes', category: 'Education', monetization: 'Subscription', priority: 1,
      path: [['idea', 90], ['build', 34]], done: 5, version: '0.7.2', target: 9, blocked: 'Waiting on final app icon from designer', tags: ['ai'],
      time: [[3, 120, 'Import from Markdown'], [5, 90, 'SM-2 scheduler tests'], [9, 200, 'Deck editor']],
      notes: 'Pricing idea: 7-day trial → $2.99/mo or $19.99/yr.\nKeep the free tier generous: 3 decks.',
    }),
    mk({ name: 'Receipt Vault', emoji: '📸', color: '#94a3b8', tagline: 'Scan and tag receipts for tax time', category: 'Finance', monetization: 'Paid', path: [['idea', 120], ['build', 70]], done: 2, paused: true, updated: 55 }),
    // Test
    mk({
      name: 'Shift Clock', emoji: '⏱️', color: '#4ea1ff', tagline: 'Shift-work timesheet with overtime math', category: 'Productivity', monetization: 'Ads', priority: 2, focus: true,
      path: [['idea', 150], ['build', 80], ['test', 11]], done: 3, testStarted: 9, testers: 10, version: '1.0.0-rc2', target: 16,
      log: [[9, 'Closed test live with 10 testers from the r/shiftwork thread.'], [2, 'Fixed night-shift date rollover bug (3 reports).']],
      time: [[2, 45, 'Rollover bug'], [6, 80, 'Tester feedback pass'], [15, 160, 'Export to CSV']],
    }),
    mk({
      name: 'Dice Night', emoji: '🎲', color: '#ff5f6d', tagline: 'Party dice games for game night, no ads mid-round', category: 'Game', monetization: 'In-app purchases', priority: 3,
      path: [['idea', 140], ['build', 95], ['test', 18]], done: 5, testStarted: 16, testers: 14, version: '1.0.0',
    }),
    // Market-ready
    mk({
      name: 'Sleep Score', emoji: '🌙', color: '#a585ff', tagline: 'Bedtime routine coach that scores your wind-down', category: 'Health & Fitness', monetization: 'Subscription', priority: 1,
      path: [['idea', 200], ['build', 140], ['test', 60], ['ready', 6]], done: 6, version: '1.0.1', target: 5, testStarted: 58, testers: 16,
      links: [{ id: uid(), label: 'Privacy policy', url: 'https://example.com/sleepscore/privacy' }],
    }),
    // Launched
    mk({
      name: 'Habit Streaks', emoji: '✅', color: '#34c88a', tagline: 'Tiny daily habits, big streaks', category: 'Productivity', monetization: 'Freemium',
      path: [['idea', 320], ['build', 280], ['test', 200], ['ready', 170], ['launched', 150]], done: 4, version: '1.6.0', metrics: { installs: '3400', rating: '4.6', revenue: '120' },
      time: [[150, 600, 'Launch week'], [170, 300, 'Store listing']],
    }),
    mk({ name: 'Battery Buddy', emoji: '🔋', color: '#a3d955', tagline: 'Charge-limit alarms to save your battery', category: 'Tools', monetization: 'Ads', path: [['idea', 160], ['build', 140], ['test', 100], ['ready', 75], ['launched', 62]], done: 2, version: '1.1.3', metrics: { installs: '860', rating: '4.3', revenue: '18' } }),
    mk({ name: 'Quick Note Widget', emoji: '📝', color: '#f2d04b', tagline: 'Jot a note straight from your home screen', category: 'Productivity', monetization: 'Free', path: [['idea', 400], ['build', 360], ['test', 320], ['ready', 290], ['launched', 270]], done: 4, version: '2.2.0', metrics: { installs: '12500', rating: '4.7', revenue: '40' } }),
    mk({ name: 'Cast Counter', emoji: '🎬', color: '#ff7ac6', tagline: 'Track which actors you have seen in what', category: 'Lifestyle', monetization: 'Ads', path: [['idea', 130], ['build', 110], ['test', 70], ['ready', 40], ['launched', 25]], done: 1, version: '1.0.2', metrics: { installs: '240', rating: '4.1' } }),
    // Archived
    mk({ name: 'Grocery Genie', emoji: '🛒', color: '#ffb547', tagline: 'Shared shopping lists with aisle sorting', category: 'Lifestyle', path: [['idea', 100]], archived: true, archivedReason: 'Market too crowded' }),
  ];

  // Team, repo, files and PM review for the demo (all plain text).
  const extra = {
    'Sprout Log': { team: 'Claude' },
    'Tab Splitter': { team: 'v0' },
    'Hydra': { team: 'Claude, v0', github: 'https://github.com/platypus-apps/hydra', files: '~/AndroidStudioProjects/Hydra\n~/Design/hydra-icons.fig', verify: ['pass', 3, 'Core loop and offline states checked on a Pixel 6a. Good to continue.'] },
    'Flashdeck': { team: 'Claude', github: 'https://github.com/platypus-apps/flashdeck', verify: ['fail', 2, 'Sync conflicts lose cards when two devices edit the same deck. Fix before the next pass.'] },
    'Receipt Vault': { team: 'Lovable', github: 'https://github.com/platypus-apps/receipt-vault' },
    'Shift Clock': { team: 'Claude, Grok', github: 'https://github.com/platypus-apps/shift-clock', files: '~/AndroidStudioProjects/ShiftClock\n~/Keys/shiftclock-upload.jks', verify: ['pass', 6, 'Build pass approved: overtime maths verified against 3 real payslips.'] },
    'Dice Night': { team: 'Grok', github: 'https://github.com/platypus-apps/dice-night' },
    'Sleep Score': { team: 'Claude', github: 'https://github.com/platypus-apps/sleep-score', files: '~/Store/sleep-score/screenshots', verify: ['pass', 4, 'Store listing, screenshots and Data safety form reviewed.'] },
    'Habit Streaks': { github: 'https://github.com/platypus-apps/habit-streaks' },
  };
  for (const a of s.apps) {
    const x = extra[a.name];
    if (!x) continue;
    a.assignedTo = x.team || '';
    a.github = x.github || '';
    a.filePath = x.files || '';
    if (x.verify) {
      const [status, days, notes] = x.verify;
      a.verification = { status, notes, at: ago(days), stage: a.stage, version: a.version };
      a.history.push({ t: ago(days), type: 'verify', status, stage: a.stage, version: a.version });
    }
  }
  return s;
}
