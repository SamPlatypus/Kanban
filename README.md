# Slipway

**An offline, Android-first kanban for a one-person app studio.** Track every app from idea to launch on your phone (30 of them, or 100), with no account, no server and no network.

<p>
  <img src="docs/board.png" width="19%" alt="Board: Build column with priority, PM verification, due date, platform and assignee badges">
  <img src="docs/detail.png" width="19%" alt="App page: stage rail, focus/timer/pause/block, exit-criteria checklist">
  <img src="docs/focus.png" width="19%" alt="Focus: KPIs, pinned apps with their next criteria">
  <img src="docs/insights.png" width="19%" alt="Insights: launch goal and pace, pipeline, launches per month">
  <img src="docs/apps.png" width="19%" alt="Apps list grouped by stage with progress rings">
</p>

Most kanban tools assume a team with one project. A solo studio has the opposite problem: many small apps, one person, and a long road between "nice idea" and "live on the Play Store". Slipway treats each **app** as a card. It moves through **Idea → Build → Test → Market-Ready → Launched**, and each stage has a real checklist for getting out of it.

---

## Contents

- [Install](#install)
- [How it works](#how-it-works)
- [Features](#features)
- [Make it yours](#make-it-yours)
- [Your data](#your-data)
- [Gestures and shortcuts](#gestures-and-shortcuts)
- [Development](#development)
- [Project layout](#project-layout)

---

## Install

Pick one. Each install keeps its own data, so choose one and stay with it, or move between them with a backup file.

### Android app (APK)

1. Get `app-debug.apk`:
   - **From CI:** open the repo's **Actions** tab, then the latest *Build & test* run, then download the **slipway-apk** artifact (it is zipped).
   - **Or build it** yourself (see [Development](#development)).
2. Open it on your phone and allow "Install unknown apps" for your browser or file manager when Android asks.

The APK is about 200 KB. It needs Android 8.0 or newer with an up-to-date **Android System WebView** (Chrome 111+ engine; Play Store updates it automatically). It asks for no permissions except vibration for haptics, and makes no network requests.

Every build is signed with the same key, which is committed on purpose (see [Signing](#signing)). A newer APK therefore installs over the old one and **keeps your data**.

### Web app (PWA)

The `www/` folder is a complete installable web app. Host it on any static host over HTTPS. The included workflow publishes it to **GitHub Pages** on every push to `main`; enable Pages first under *Settings → Pages → Source: GitHub Actions*. Then open the site in Chrome on Android and choose **⋮ → Install app**. After the first load it works fully offline.

---

## How it works

### Stages and exit criteria

The default pipeline:

| Stage | WIP limit | Exit criteria (editable) |
|---|---|---|
| **Idea** | none | Problem & user in one sentence · 3+ competitors checked · MVP ≤ 5 features · monetization picked · name free on the store · ICE scored |
| **Build** | 3 | Repo + package ID · core loop end-to-end · data persists · adaptive icon & splash · empty/error/offline states · crash reporting · signed release build (upload key backed up) |
| **Test** | 3 | Internal testing track · closed test running · low-end device · tablet/foldable/landscape · accessibility (TalkBack, font scale) · crash-free ≥ 99%, no ANRs · feedback triaged |
| **Market-Ready** | none | Store listing · phone + tablet screenshots · feature graphic · privacy policy · Data safety form · content rating · target API level · pricing & countries · launch post |
| **Launched** | none | 100% rollout · 7 days of vitals · first reviews answered · retro written |

When an app enters a stage it gets that stage's checklist. If you move it on with items still open, Slipway asks first. You can then **Move anyway**, **Check all & move**, or cancel. You can turn the gate off.

### The pieces that keep 30+ apps moving

- **WIP limits.** Each column shows its count against its limit and turns red when over. You are warned before moving another app into a full column. Build and Test default to 3, because three half-built apps ship faster than ten.
- **ICE score.** Rate each idea for Impact, Confidence and Ease (1–10). The average shows on Idea cards, and **Focus → Best ideas** offers a *Start build* button for the top ones.
- **Focus.** Pin the few apps you are shipping right now; the default cap is 3. The Focus tab lists their next open criteria, which you can tick off without opening the app.
- **Closed-test tracker.** Google Play requires new personal developer accounts to run a closed test before production (12 testers for 14 days at the time of writing; both numbers are configurable). Set a start date and a tester count and you get a day counter on the card. The app is flagged when it is ready to apply for production, or when it is short of testers.
- **Needs attention.** Blocked apps (with a reason), overdue or due-soon target dates, apps ready to leave testing, apps short of testers, stale apps (untouched for 14 days by default), and columns over their WIP limit.
- **Timer.** One running timer at a time; the elapsed time shows in the top bar. You can also log time by hand (`1h30`, `45m`, `2:15`). Totals appear per app and in Insights.
- **Devlog.** Every move, block, pause and launch is recorded on the app's timeline, with how long it spent in each stage.

### Team, due dates and PM sign-off

Each app also carries:

- **Assigned to:** a free-text field for AI role names (e.g. *Claude*, *Grok*, *Lovable*, *v0*), with several names separated by commas. Tap names from your roster to add or remove them, or type any other name. Edit the roster under *Settings → Custom lists → AI team*. Renaming someone there renames them on every app.
- **Due date:** set it in *Details*, or from a card's quick menu with one-tap offsets (+3 days, +1 week, End of month…). Cards show a colour badge: **red = overdue**, **amber = due soon** (within 7 days by default; adjustable), **green = on track**.
- **PM verification:** a *Pass / Fail* toggle with notes. The project manager marks a build pass as approved or failed; tapping the active button again clears it. The time, stage and version are recorded, the devlog gets an entry, and the card shows a *PM pass* or *PM fail* badge. If the app has moved on since the review, the panel says so. Duplicated apps start unreviewed.
- **GitHub repository** and **file paths** (local file references, one per line): plain text, shown exactly as typed and never turned into links, with a *Copy* button. Slipway never opens or uploads the files.

### Launch goal

Set a target, for example "30 apps by Dec 31, 2027". **Insights** then shows the launches still needed, the monthly pace that requires, your actual recent pace, a projected finish date, and how many apps are already past Idea.

---

## Features

**Board**
- Swipeable columns that snap into place, plus stage chips to jump between them. On tablets and desktop all columns sit side by side.
- **Drag & drop by touch:** long-press to lift a card, drag across columns, and the board pages sideways at the edge. Cards keep a manual order, or you can sort by priority, ICE, due date, last update, age or name.
- **Long-press without moving** opens quick actions: move to stage, due date, assign, PM verification, focus, timer, pause, block, duplicate, archive.
- **Badges:** priority (P1 / P2 / P3, plus *Low* for P4), one per platform (Android, iOS, Web…), one per assignee, the due-date status, and PM pass/fail.
- Cards show only what you choose: pitch, priority, platforms, assignees, PM verification, due date, checklist progress, next criterion, days in stage, ICE, tags, version, GitHub repo (plain text), file paths (plain text; off by default).
- Quick add from the FAB or a column's **+**. **Bulk add** creates one app per line from a list of ideas (`Name — pitch`).

**App page**
- Emoji and color, name, one-line pitch, a tappable stage rail, and an **Advance** button.
- Focus / Timer / Pause / Block toggles.
- Panels:
  - exit criteria for every stage
  - PM verification: pass/fail toggle and notes
  - details: priority, platforms, assigned to, category, monetization, effort, due date with status badge, version, package ID with suggestion and validation, tags
  - repository & files: GitHub URL and local file paths, as plain text
  - ICE sliders and the closed-test countdown
  - launch info and metrics: installs, rating, revenue
  - links: repo, store listing, privacy policy…
  - notes, time log, and the devlog timeline
- **Share as Markdown**, duplicate, archive with a reason (not worth building, merged into another app, market too crowded, lost interest, technical blocker, or your own), delete.

**Apps list**
- Every app on one screen with a pipeline progress ring each.
- Group by stage, priority, category, platform, monetization or assignee. Sort by pipeline order, progress, priority, ICE, due date, last update, age or name.
- **Bulk select** (long-press or *Select*): move, set priority, assign, add a tag, archive or delete many apps at once.
- An archive view that lets you restore apps.

**Search & filters:** search across names, pitches, notes, tags, categories, platforms, package IDs, assignees, GitHub URLs, file paths and verification notes (all words must match). Filter by priority, platform, assignee (or unassigned), category, tag and flags (focus, blocked, paused, overdue, due soon, stale, in closed test, timer running, PM pass, PM fail). Filters apply to both the board and the list.

**Insights:** goal and pace, a pipeline breakdown, launches per month (each chart has a "show as table" option), median idea→launch and build→launch cycle time, average days per stage with the bottleneck named, time logged per app, a portfolio mix, and outcomes (total installs and revenue, average rating, kill rate, archive reasons).

**Android integration (APK)**
- The back button closes sheets and pages first, then returns to the board.
- Launcher shortcuts: *New idea*, *Focus*, *Board*.
- **Share to Slipway** from any app (a Play Store link, a note, a tweet) opens a pre-filled new idea.
- Backups are saved through the system file picker, so you can save them to Drive. Restores read from it too.
- The status and navigation bars follow the app's theme, and text follows the system font size. The app goes edge-to-edge on Android 15.

---

## Make it yours

Everything under **Settings**:

- **Studio:** name, launch goal (count and deadline), package-ID prefix (e.g. `com.yourstudio.`) used for suggestions.
- **Stages:** rename, recolor, reorder, add or delete stages (existing apps are moved somewhere you choose), hide a stage, set WIP limits, mark which stages count as "launched", and edit each stage's exit-criteria template. **Add to N apps** copies the template into apps already in that stage.
- **Board:** in-column sort, which fields cards show, compact cards, show or hide paused apps.
- **Workflow rules:** criteria gate on/off, WIP warnings, auto-apply checklists, stale-after days, due-soon window, focus limit, closed-test testers and days.
- **Custom lists:** platforms, categories, monetization models, effort sizes and your AI team. Renaming a value updates every app that uses it.
- **Appearance:** light, dark or system theme; accent color; haptics.

---

## Your data

- **Stored only on the device**, in IndexedDB (with a localStorage fallback). There is no account, no sync and no analytics. The app asks the browser to make storage *persistent* so Android will not evict it; Settings shows whether that was granted.
- **Automatic snapshots:** one per day you use the app, plus one before every import, restore, sample load and erase. The last 10 of each kind are kept and can be restored from *Settings → Automatic snapshots*.
- **Undo:** most changes show an *Undo* toast.
- **Backups:** *Settings → Back up now* saves a complete `slipway-backup-YYYY-MM-DD.json`. Restoring offers **Merge** (keeps the newer copy of each app) or **Replace**. A reminder appears on the Focus tab when your last backup is older than the number of days you set (default 7).
- **CSV export** for spreadsheets, and a **Markdown** summary of the whole board for notes or a devlog. The CSV keeps its original columns in the same order; due status, assignees, GitHub, file paths and PM verification are added at the end.
- **Older backups still restore:** apps saved before a field existed get empty defaults for it.

Back up before you uninstall the app or clear its data; both delete everything. The APK allows Android's Auto Backup, which may restore app data on a new phone. Treat the JSON backup as the copy you rely on.

---

## Gestures and shortcuts

| Do this | Get this |
|---|---|
| Long-press a card, then drag | Move it within or between columns |
| Long-press a card, then let go | Quick actions menu |
| Swipe down on a sheet, or press Back | Close it |
| Long-press a row in Apps | Start bulk selection |
| <kbd>N</kbd> | New app |
| <kbd>/</kbd> | Search |
| <kbd>1</kbd>–<kbd>5</kbd> | Board, Apps, Focus, Insights, Settings |
| <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> on a card | Move it to the previous or next stage |
| <kbd>Esc</kbd> | Close the top sheet or page |

---

## Development

No framework and no build step: plain ES modules, one stylesheet, and a service worker. Node is only used for the dev server and the tests.

```bash
npm install          # Playwright, for the tests
npm start            # http://localhost:8080
npm test             # end-to-end tests on an emulated Pixel 7 (touch input)
SHOTS=1 npm test     # ...and save screenshots to tests/screenshots/
```

The e2e suite (`tests/e2e.cjs`) runs 27 tests against the real app in headless Chromium, using CDP touch events for the drag tests. It covers:
- onboarding, quick add, persistence across reloads
- the criteria gate and undo
- touch drag between columns, the long-press menu, and the back button
- search and filters, the Focus, Insights and Apps tabs, settings and the stage editor
- backup and restore, offline loading through the service worker
- GitHub/file-path fields staying plain text, assignee badges and roster chips, overdue/soon/on-track due badges, P1–P3 and per-platform badges, PM pass/fail with notes, the new filters, bulk assign, CSV columns, and restoring a backup made before these fields existed
- the native bridge contract with a fake `SlipwayNative` (the same calls the APK makes)
- no console errors

### Building the APK

Requires JDK 17+ and the Android SDK (platform 35). Point `ANDROID_HOME` at the SDK, or create `android/local.properties` with `sdk.dir=...`.

```bash
cd android
./gradlew assembleDebug
# → android/app/build/outputs/apk/debug/app-debug.apk
```

The `www/` folder **is** the app. Gradle packages it directly as the APK's assets (`assets.srcDirs = ['../../www']`), so there is nothing to copy or sync.

The wrapper (`MainActivity.java`, with no dependencies) does the following:
- serves those assets from `https://appassets.androidplatform.net/` so IndexedDB and ES modules behave as they do on the web
- opens external links in the browser
- exposes a small `SlipwayNative` bridge: save a file, share text, vibrate, theme the system bars
- forwards share intents and launcher shortcuts to the web app
- flushes pending writes when the app goes to the background

### Signing

- **Debug / sideload builds** use `android/app/debug.keystore`. It is committed deliberately and uses the standard public debug credentials (`android` / `androiddebugkey`). Local and CI builds therefore share one signature, and updates install over each other without wiping data. It is not a secret and must not be used for Play Store uploads.
- **Release builds:** create an upload key, copy `android/keystore.properties.example` to `android/keystore.properties` (git-ignored), fill it in, then run `./gradlew assembleRelease` or `bundleRelease`. Android will not update an app signed with a different key. To switch from the debug APK to a release build: back up, uninstall, install the release build, then restore.

### CI

`.github/workflows/android.yml` runs the e2e suite and builds the APK on every push, and uploads the APK as an artifact. `.github/workflows/pages.yml` deploys `www/` to GitHub Pages from `main`.

### Releasing a new version

1. Bump `APP_VERSION` in `www/js/settings.js` and `VERSION` in `www/sw.js`. Changing the service-worker version is what makes installed PWAs show "A new version is ready".
2. Bump `versionCode` and `versionName` in `android/app/build.gradle`.

---

## Project layout

```
www/                    the app (also the APK's assets)
  index.html            shell: top bar, view, bottom nav / side rail
  css/app.css           design system: light & dark tokens, layout, components
  js/main.js            boot, routing, theme, onboarding, launch intents
  js/model.js           domain: stages, apps, checklists, scoring, dates
  js/store.js           IndexedDB persistence, undo, snapshots, migrations
  js/board.js           kanban board + touch drag & drop
  js/detail.js          full-screen app page
  js/list.js            Apps list, grouping, bulk edit
  js/focus.js           Focus tab and attention rules
  js/stats.js           Insights
  js/settings.js        Settings, stage editor, list editors
  js/actions.js         shared operations (move, focus, archive…)
  js/filters.js         search & filters
  js/io.js              backup/restore, CSV, Markdown, sharing
  js/ui.js              DOM helpers, sheets, pages, toasts, back-button stack
  js/seed.js            the sample studio
  sw.js                 offline cache
  manifest.webmanifest  install metadata, shortcuts, share target
android/                native wrapper (Gradle project)
tests/e2e.cjs           end-to-end tests
scripts/serve.cjs       dev server
```
