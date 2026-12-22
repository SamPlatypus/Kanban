# Slipway

**An offline, Android-first kanban for a one-person app studio.** Track every app from idea to launch on your phone (30 of them, or 100), with no account, no server and no network.

<p>
  <img src="docs/board.png" width="24%" alt="Board: Build column with priority, PM verification, due date, platform and assignee badges, and the Board / Network / Schedule / Relay toggle in the top bar">
  <img src="docs/network.png" width="24%" alt="Network view: the same apps as a map, coloured and shaped by domain and linked by the data and tech they share">
  <img src="docs/schedule.png" width="24%" alt="Schedule view: the week grid with apps placed as tasks for you and the AI team, and the backlog of unscheduled apps">
  <img src="docs/relay.png" width="24%" alt="Relay view: Grok's answer to a handoff to review, a handoff waiting for Claude, and notes">
  <img src="docs/detail.png" width="24%" alt="App page: stage rail, focus/timer/pause/block, exit-criteria checklist">
  <img src="docs/focus.png" width="24%" alt="Focus: KPIs, pinned apps with their next criteria">
  <img src="docs/insights.png" width="24%" alt="Insights: launch goal and pace, pipeline, launches per month">
  <img src="docs/apps.png" width="24%" alt="Apps list grouped by stage with progress rings">
</p>

Most kanban tools assume a team with one project. A solo studio has the opposite problem: many small apps, one person, and a long road between "nice idea" and "live on the Play Store". Slipway treats each **app** as a card. It moves through **Idea → Build → Test → Market-Ready → Launched**, and each stage has a real checklist for getting out of it.

A **Board / Network / Schedule / Relay** toggle in the top bar switches the board for a **network map** of the same apps, linked by the data and tech they share, or for a **week schedule** that plans them across you and your AI team. These three views read and write one dataset (see [Network view](#network-view) and [Schedule view](#schedule-view)). The fourth, **Relay**, holds your notes, the work you hand to people and AI agents, and what they should all remember (see [Relay view](#relay-view)).

On a phone the toggle shows icons; on a wider screen it shows names.

---

## Contents

- [Install](#install)
- [How it works](#how-it-works)
- [Features](#features)
- [Network view](#network-view)
- [Schedule view](#schedule-view)
- [Relay view](#relay-view)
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

The APK is about 6 MB, almost all of it the Schedule view (the board and network map together are under half a megabyte). It needs Android 8.0 or newer with an up-to-date **Android System WebView** (Chrome 111+ engine, or 119+ for the Schedule view; Play Store updates it automatically). It asks for no permissions except vibration for haptics, and makes no network requests.

Every build is signed with the same key, which is committed on purpose (see [Signing](#signing)). A newer APK therefore installs over the old one and **keeps your data**.

### Web app (PWA)

The `www/` folder is a complete installable web app. Host it on any static host over HTTPS. The included workflow (`.github/workflows/pages.yml`) publishes `www/` as the site, never the repository root, to **GitHub Pages** on every push to the default branch. Set *Settings → Pages → Source* to *GitHub Actions* first. To publish another branch, open *Actions → Deploy to GitHub Pages → Run workflow* and pick it; *Settings → Environments → github-pages* must allow that branch. Then open the site in Chrome on Android and choose **⋮ → Install app**. After the first load it works fully offline.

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
- **Long-press without moving** opens quick actions: move to stage, due date, assign, PM verification, focus, timer, pause, block, hand off, duplicate, archive.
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
  - network map: domain, shared data and tech, the apps it is linked to, next step, its stage and progress on the map, and *Show on network map*
  - ICE sliders and the closed-test countdown
  - launch info and metrics: installs, rating, revenue
  - links: repo, store listing, privacy policy…
  - Relay: the app's notes, handoffs and memory, and a *Hand off…* button
  - notes, time log, and the devlog timeline
- **Share as Markdown**, duplicate, archive with a reason (not worth building, merged into another app, market too crowded, lost interest, technical blocker, or your own), delete.

**Apps list**
- Every app on one screen with a pipeline progress ring each.
- Group by stage, priority, category, platform, monetization or assignee. Sort by pipeline order, progress, priority, ICE, due date, last update, age or name.
- **Bulk select** (long-press or *Select*): move, set priority, assign, add a tag, archive or delete many apps at once.
- An archive view that lets you restore apps.

**Search & filters:** search across names, pitches, notes, tags, categories, platforms, package IDs, assignees, GitHub URLs, file paths, verification notes, next steps, domains and shared data and tech (all words must match). Filter by priority, platform, assignee (or unassigned), category, tag and flags (focus, blocked, paused, overdue, due soon, stale, in closed test, timer running, PM pass, PM fail). Filters apply to both the board and the list.

**Insights:** goal and pace, a pipeline breakdown, launches per month (each chart has a "show as table" option), median idea→launch and build→launch cycle time, average days per stage with the bottleneck named, time logged per app, a portfolio mix, and outcomes (total installs and revenue, average rating, kill rate, archive reasons).

**Android integration (APK)**
- The back button closes sheets and pages first, then returns to the board.
- Launcher shortcuts: *New idea*, *Focus*, *Board*.
- **Share to Slipway** from any app (a Play Store link, a note, a tweet) opens a pre-filled new idea, or keeps the whole text as a note in Relay. An AI app's answer to a handoff goes straight to that handoff.
- Backups are saved through the system file picker, so you can save them to Drive. Restores read from it too.
- The status and navigation bars follow the app's theme, and text follows the system font size. The app goes edge-to-edge on Android 15.

---

## Network view

The **Board / Network** toggle in the top bar switches between the kanban and a map of the same apps. Each app is a node, and two apps are linked when they share data or tech: a dataset, an API, a library or a framework. Tap an app to see its **ripple**, the other apps a change to it would reach. The map was a separate app (Studio Brain Map). It now lives in `www/network/` with its looks and features unchanged, including its own dark theme, which it keeps in light mode too. Its full guide (encoding, how the ripple works, search filters, keyboard, performance) is in [docs/network/README.md](docs/network/README.md).

**One dataset, two views.** There is no second copy of your apps. The map is drawn from the board, redrawn whenever the board changes, and its edits are written back to the board:

| The map shows | Taken from the board |
|---|---|
| Domain (colour and shape) | the app's **domain**, set on its page under *Network map* |
| Links | the **shared data and tech** each app uses, set in the same panel |
| Planned | an app in the first stage (Idea) |
| In progress, with % | an app in any stage between (Build, Test, Market-Ready). The % is its pipeline progress: stage plus checklist. |
| Done | an app in a launched stage |
| Summary, next step, platforms, started, updated | pitch, next step (or the next open criterion), platforms, created, last updated |

- **Changing the stage on the map moves the card**, through the same exit-criteria gate and WIP warning as a drag on the board, and with *Undo*. Planned goes to Idea and Done to Launched. In progress goes to Build, unless the app is already in Build, Test or Market-Ready, where it stays.
- **Progress set by hand on the map** is kept until the card changes stage. *Use checklist progress* on the app's page drops it, and *Layers → Your data → Clear manual progress* drops every one.
- **Details** in the map's inspector opens the app's page. **Show on network map** on the app page selects it on the map.
- **Importing on the map** (*Layers → Your data*) adds the dataset's apps to the board, and updates the ones already there with the same id. *Download JSON* saves the board as a map dataset.
- Archived apps stay off the map. Every domain in the studio is in the map's filter and key, with or without apps. Apps without a domain are grouped as *No domain*. The map has room for 22 domains; past that, it shows only the domains in use, and any that still don't fit are grouped as *Other*.
- The layout, pins and the map's own settings are saved on the device, as before. Apps, stages and progress are saved with the board.

`?view=network` opens the map directly, and the installed web app has a *Network map* shortcut. The map also still runs on its own at `/network/`, with its sample studio and its own import.

---

## Schedule view

**Schedule** in the top-bar toggle plans the week: each app is a task you place on a time grid for yourself or one of your AI agents, with conflict checks, workload, recurring work, smart reshuffle and auto-dispatch. It is Team Scheduler, a Kotlin and Jetpack Compose app, moved into Slipway with its screens, logic and styling unchanged: its Compose sources are compiled to WebAssembly (Compose Multiplatform) and live in `www/schedule/`, built from [`schedule/`](schedule/README.md). Only its data layer was rewired: it has no sample data and no file of its own any more, and reads and writes Slipway's store.

**One dataset.** Every app that is not archived is a task, and the AI team (*Settings → AI team*) are its agents:

| Schedule shows | Taken from the board | Changed in Schedule |
|---|---|---|
| Task title, notes | the app's name and notes | written to the app |
| Priority P0 Critical … P3 Low | P1 Urgent … P4 Low | written to the app |
| Due | the app's due date, at 17:00 (a time set in Schedule is kept while the date stays the same) | the date is written to the app |
| Assignee | the first name in *Assigned to* | becomes the first name in *Assigned to*, in place of the old assignee |
| Status | Done in a launched stage, Blocked while the app is blocked (with its reason), otherwise To do | kept in Schedule until the app changes stage or is blocked or unblocked |
| Members | you, every name on the AI team and every name in *Assigned to* (agents working 06:00–23:00 every day, two tasks at a time) | a new agent joins the AI team; renaming or removing a member renames or removes it on the team and on every app |

- **Skills.** Each person and agent picks skills from a dropdown (*Studio → Team* in Schedule): Coding, Design, Creative, Images, Research, Audio, Prompt engineering, Project management, Beta testing and Other. Tick as many as apply. *Custom skill…* types a new one, and every skills dropdown offers it from then on. An agent needs at least one skill to be saved; agents that join from the AI team start with none, and the team list says *No skills yet*. A task's *Required skills* uses the same dropdown, and the scheduler matches tasks to agents by these tags: auto-dispatch gives each task to the person or agent who has the most of its skills (never to one who has none of them), the *Assignee* list puts the best matches first and names any missing skill, and *Conflicts* flags an assignee without them. Tags are stored in lower case (`prompt engineering`). Skills typed before the dropdown existed are kept as custom skills.
- **What only Schedule knows** is kept in the board's data too, as one optional field (`schedule`): people's working hours, skills and roles, when and for how long each app is scheduled, its status there, tasks made in Schedule, recurring work, palettes, the grid and the lens. Backups, snapshots and restores include it.
- **Both ways, live.** A change on the board (or in another tab) shows in Schedule at once, and a change in Schedule shows on the board. Schedule writes only the fields you changed in it, so an edit made on the board while Schedule was open is never undone. Schedule's own *Undo* goes back to the last change made on the board.
- **Deleting an app's task** in Schedule leaves the app on the board; it stays off Schedule until it moves to another stage.
- **Schedule's Settings:** *Export* and *Import* save and restore a Team Scheduler backup (an import replaces what only Schedule keeps; the board's apps stay as they are). *Load sample studio* starts Schedule over from the board, and *Start empty* also takes the apps off the grid until they change stage. Neither changes the board.
- **Back** closes Schedule's open sheet, dialog or tab first, then returns to the board, like the board's own sheets. <kbd>Esc</kbd> does the same.
- Schedule keeps its own look (palettes, light and dark) and needs WebAssembly garbage collection: Chrome or Android System WebView 119 or later, Firefox 120+, Safari 18.2+. It adds about 15 MB to the app, cached for offline use with the rest.

`?view=schedule` opens Schedule directly, and the installed web app has a *Schedule* shortcut. Opened on its own, `/schedule/` moves into Slipway.

---

## Relay view

**Relay** in the top-bar toggle is for working with others: notes, handoffs to teammates and AI agents, and a shared memory. It works offline like the rest. Slipway has no server and cannot reach Claude or Grok itself, so Relay writes the text, you send it with the share sheet, copy, email or a file, and the answer comes back by sharing or pasting it.

What needs you comes first (answers to review, unread notes, suggested changes), then what is waiting for others, then the rest. The toggle shows how many things need you.

**Hand something off**
1. Tap **Hand off…** in Relay, on an app's page, or in a card's long-press menu. Pick who it is for and say what is needed. The goal, what was done lately and the next step are filled in from the app.
2. Relay shows the **brief** before it leaves: what is needed, the app's facts and open exit criteria, and the memory that applies. Change it if you like. Exactly that text goes out.
3. Send it with **Share**, **Copy**, **Email** or **File**. The handoff now waits for its answer. Android does not say whether something was really sent, so Relay only says *Shared* or *Opened in your mail app*, and *Undo* or *It didn't go out* takes it back.
4. **Share the answer to Slipway**, or paste it in the handoff. Each brief carries a short code and asks for it at the top of the answer; that is how Relay finds the right handoff. The full text is attached for you to review. Nothing is accepted by itself.
5. **Accept** it, ask again, or hand the next step on. From the answer you can tick exit criteria, set the app's next step, add to its devlog, reassign it or save something to memory. Each is a button; Relay never changes the board by itself.

**Notes** are written in Markdown, about an app or about nothing in particular, for yourself or for one or more people, with comments. Someone else's words say so: *Grok, pasted by you*. Drafts are saved as you type, and earlier versions are kept.

**Memory** is a list of short entries (decisions, plans, facts, preferences, research) for the whole studio, a space or an app. Every brief includes the ones that apply. Two entries that contradict each other are both shown until you choose.

**Spaces** group notes. Nothing in a **private** space ever goes into a brief, a share, an email or a packet. It is only in your own full backup.

**Share with a teammate:** a note goes out as Markdown or plain text, or as a **packet**, a file for someone who has Slipway too. **Packets** in Relay makes one from an app, a space or everything, and imports the ones you get. Before importing it says what would change. What a packet may change depends on the sender's role, which is set in Schedule under *Studio → Team*:

| The sender is | Their new notes and comments | Their changes to what you have |
|---|---|---|
| Owner (you, from your other device) or collaborator | added | made |
| Reviewer, AI agent, or not on your team | added | wait as suggestions: *Take it* or *Turn it down* |
| Observer | left out | left out |

- If a note changed on both sides, both versions are kept and you choose. Importing the same packet twice changes nothing, and what you deleted stays deleted.
- A new memory entry from a reviewer or an agent is a suggestion as well, because memory goes into every brief. A change to a space is always one, unless the packet is your own.
- Whoever made a handoff says whether it is waiting, accepted or cancelled, so that alone comes through from a reviewer or an agent too.
- A packet is not signed or encrypted. Import only packets from people you know, and send them the way you would send any other private file.

People come from the board: the AI team, the names in *Assigned to*, and Schedule's members. Renaming someone there renames them in Relay. Someone who is removed keeps their notes. Email addresses you type in Relay stay on the device and in your full backup.

`?view=relay` opens Relay directly, and the installed web app has a *Relay* shortcut.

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
- **Relay keeps its data apart** from the board, in a database of its own (`slipway-relay`), so undoing something on the board or restoring one of its snapshots never takes notes with it. Relay keeps its own copies before every erase, import and restore. The last 5 are in the same list in Settings.
- **Undo:** most changes show an *Undo* toast.
- **Backups:** *Settings → Back up now* saves a complete `slipway-backup-YYYY-MM-DD.json`. Restoring offers **Merge** (keeps the newer copy of each app) or **Replace**. The file includes Relay under the key `relay`; *Merge* keeps both texts of a note that changed on both sides, and a backup without that key leaves Relay as it is. A reminder appears on the Focus tab when your last backup is older than the number of days you set (default 7).
- **CSV export** for spreadsheets, and a **Markdown** summary of the whole board for notes or a devlog. The CSV keeps its original columns in the same order; due status, assignees, GitHub, file paths and PM verification are added at the end, then domain and shared data and tech.
- **Older backups still restore:** apps saved before a field existed get empty defaults for it.
- **One schema for every view.** The board's data format is the master. The map's extra fields were added to it as optional fields: the `domains` and `deps` catalogs at the top level, and `domain`, `deps`, `next` and `progress` on each app. A backup without them restores as before, and an app without them is still on the map, unlinked and under *No domain*. Schedule adds one optional top-level field, `schedule` (see [Schedule view](#schedule-view)); a board without it shows every app in Schedule, unscheduled. A *Merge* restore takes the backup's `schedule` when this board has none.
- **Reference data:** [`docs/combined-sample-data.json`](docs/combined-sample-data.json) is the whole sample studio in the backup format: Slipway's 16 sample apps and the map's 31, 47 in all, 21 domains (14 of them have no apps yet) and 46 shared datasets, APIs, libraries and frameworks. To hold the extra apps, the sample's Build and Test WIP limits are 10; a new studio still starts at 3. `npm run sample` writes it again. It is pinned to a fixed date, so the file changes only when the sample does, and a unit test fails if it is out of date.

Back up before you uninstall the app or clear its data; both delete everything. The APK allows Android's Auto Backup, which may restore app data on a new phone. Treat the JSON backup as the copy you rely on.

---

## Gestures and shortcuts

| Do this | Get this |
|---|---|
| Long-press a card, then drag | Move it within or between columns |
| Long-press a card, then let go | Quick actions menu |
| Swipe down on a sheet, or press Back | Close it |
| Long-press a row in Apps | Start bulk selection |
| <kbd>N</kbd> | New app (on the map too); in Relay, a new note |
| <kbd>/</kbd> | Search (on the map, the map's search; in Relay, notes and memory) |
| <kbd>1</kbd>–<kbd>5</kbd> | Board, Apps, Focus, Insights, Settings (on the map too) |
| <kbd>Alt</kbd>+<kbd>←</kbd>/<kbd>→</kbd> on a card | Move it to the previous or next stage |
| <kbd>Esc</kbd> | Close the top sheet or page (in Schedule, its top sheet or dialog) |

The map keeps its own keys as well (fit, zoom, pan, reheat, freeze, the apps table); they are listed in [docs/network/README.md](docs/network/README.md#using-it).

---

## Development

No framework and no build step for the board, the map and Relay: plain ES modules, a stylesheet per view, and one service worker. Node is only used for the dev server, the tests and writing the sample file. Schedule is the exception: it is built from Kotlin in `schedule/` with Gradle (JDK 17+), and the build is committed in `www/schedule/`, so `www/` stays the whole app. See [schedule/README.md](schedule/README.md).

```bash
npm install                # Playwright, for the tests
npm start                  # http://localhost:8080 (the map on its own: /network/)
npm test                   # all four suites below
npm run test:unit          # node:test: shared data mapping, sample file, offline cache, the map's graph, layout, search, schema and storage, Relay's core and the boundaries between its folders
npm run test:e2e           # end-to-end tests on an emulated Pixel 7 (touch input)
SHOTS=1 npm run test:e2e   # ...and save screenshots to tests/screenshots/
npm run test:relay         # Relay in the browser: storage and backup, its screens, handoffs and memory, sharing and packets between two phones
npm run test:network       # the map's own end-to-end checks: phone, desktop, offline reload, 1,500-app frame rate
npm run shots:network      # ...and rewrite the map's screenshots in docs/network/
npm run sample             # rewrite docs/combined-sample-data.json
npm run build:schedule     # build Schedule (schedule/, Gradle) into www/schedule/ and list it in sw.js
npm run test:schedule      # Team Scheduler's engine tests, on the JVM and on WebAssembly
```

The e2e suite (`tests/e2e.cjs`) runs 38 tests against the real app in headless Chromium, using CDP touch events for the drag tests. It covers:
- onboarding, quick add, persistence across reloads
- the criteria gate and undo
- touch drag between columns, the long-press menu, and the back button
- search and filters, the Focus, Insights and Apps tabs, settings and the stage editor
- backup and restore, offline loading through the service worker
- GitHub/file-path fields staying plain text, assignee badges and roster chips, overdue/soon/on-track due badges, P1–P3 and per-platform badges, PM pass/fail with notes, the new filters, bulk assign, CSV columns, and restoring a backup made before these fields existed
- the Board / Network toggle over one dataset: a stage changed on the map moving the card through the gate, manual progress, *Details* and *Show on network map*, edits on the app page redrawing the map, board shortcuts from the map, `?view=network`, and the map after restoring a backup with no network fields
- the Schedule view: every app a task and the AI team its agents, a task saved in Schedule changing its app, an agent's skills picked from the dropdown with a custom one, Back closing Schedule's sheet first, a board change reaching Schedule, `?view=schedule` and `/schedule/` on its own, and Schedule offline
- the native bridge contract with a fake `SlipwayNative` (the same calls the APK makes)
- no console errors

Relay's browser tests (`tests/relay/*.mjs`, 64 in four files) use a fake `SlipwayNative` too, and separate browser profiles as separate phones. Add part of a test's name to run only that one: `node tests/relay/sharing.mjs "never met"`.

### How Relay is built

Relay is a module with its own folders, so that it can be changed, or lifted out, without touching the board. A unit test checks who imports what.

- `relay/core/` holds the rules: records, merging, packets, briefs, matching answers, search. It knows no page, no storage and no board. A record is a graph of versions, so a conflict is found by which version an edit was based on, never by comparing clocks.
- `relay/ui/` holds the screens. From the board it uses only the UI kit, `js/ui.js`.
- `relay/ways/` holds one file for each way out of the phone. **To add one,** such as an online service, write a file like `copy.js` and add it to the list in `ways/index.js`.
- `js/relay.js` is the only file that knows both sides. It gives the screens the apps, the people and the device's features; the contract is the `RelayHost` typedef in `relay/ui/index.js`.

Text from outside is never put on the page as HTML. Markdown is built from DOM nodes, links are limited to `http`, `https` and `mailto`, and pictures from the web are shown as links, because loading one would be a network request.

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
- exposes a small `SlipwayNative` bridge: save a file, share text, open the mail app with a message filled in, vibrate, theme the system bars
- forwards share intents and launcher shortcuts to the web app
- flushes pending writes when the app goes to the background

### Signing

- **Debug / sideload builds** use `android/app/debug.keystore`. It is committed deliberately and uses the standard public debug credentials (`android` / `androiddebugkey`). Local and CI builds therefore share one signature, and updates install over each other without wiping data. It is not a secret and must not be used for Play Store uploads.
- **Release builds:** create an upload key, copy `android/keystore.properties.example` to `android/keystore.properties` (git-ignored), fill it in, then run `./gradlew assembleRelease` or `bundleRelease`. Android will not update an app signed with a different key. To switch from the debug APK to a release build: back up, uninstall, install the release build, then restore.

### CI

`.github/workflows/android.yml` runs all the tests (`npm test`: unit, board e2e, Relay e2e and map e2e) and builds the APK on every push, and uploads the APK as an artifact. Its `schedule` job runs Team Scheduler's engine tests on the JVM and on WebAssembly and builds Schedule from source. `.github/workflows/pages.yml` deploys `www/` to GitHub Pages from the default branch, board and map together. Pushes to other branches start it too, but skip the deploy.

### Releasing a new version

1. Bump `APP_VERSION` in `www/js/settings.js`, `version` in `package.json` and `VERSION` in `www/sw.js`. Changing the service-worker version is what makes installed PWAs show "A new version is ready". The one service worker caches every view, so this one `VERSION` covers them all. A new file must also be added to `SHELL` in `sw.js`; a unit test checks that list against `www/`.
2. Bump `versionCode` and `versionName` in `android/app/build.gradle`.
3. If anything under `schedule/` changed, run `npm run build:schedule` and commit `www/schedule/` and `sw.js` with it.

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
  js/seed.js            the sample studio (board apps + the map's sample apps)
  js/network.js         Network view: frames the map, connects it to the store
  js/netdata.js         shared data: board ⇄ map conversion, optional network fields
  js/schedule.js        Schedule view: frames Team Scheduler, its storage and back button
  js/schedata.js        shared data: board ⇄ Team Scheduler board, the optional schedule field
  js/relay.js           Relay view: gives Relay the board's apps, people and the device; backup, erase and restore
  relay/store.js        Relay's own database, drafts, snapshots, other tabs
  relay/core/           Relay's rules: records, merging, packets, briefs, answers, memory, Markdown, search
  relay/ui/             Relay's screens and stylesheet
  relay/ways/           the ways out of the phone: share sheet, copy, email, file
  network/              the network map (index.html, src/, styles/, icons/; see docs/network/)
  schedule/             Schedule: Team Scheduler compiled to WebAssembly (written by npm run build:schedule)
  sw.js                 offline cache for every view
  manifest.webmanifest  install metadata, shortcuts, share target
android/                native wrapper (Gradle project)
schedule/               Team Scheduler's Kotlin sources and the Gradle build for www/schedule/ (see schedule/README.md)
docs/combined-sample-data.json   the full sample studio, for reference
tests/e2e.cjs           end-to-end tests
tests/*.test.mjs        unit tests: shared data (map and schedule) and sample file, offline cache
tests/network/          the map's unit and end-to-end tests
tests/relay/            Relay's unit tests (*.test.mjs) and browser tests (*.mjs)
scripts/serve.cjs       dev server
scripts/export-sample.mjs   writes docs/combined-sample-data.json
scripts/network-icons.mjs   renders the map's icons
scripts/build-schedule.mjs  builds Schedule into www/schedule/
```
