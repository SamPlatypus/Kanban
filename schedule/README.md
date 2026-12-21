# Schedule: Team Scheduler inside Slipway

This folder is Team Scheduler (a Kotlin and Jetpack Compose Android app) built for the browser, as Slipway's **Schedule** view. Its screens, logic and styling are Team Scheduler's own sources; its data layer was rewired to read and write Slipway's store instead of its own file and sample data, and its skills fields became a dropdown of shared skill tags (below). The build goes to `www/schedule/`, which the board frames like the network map (`www/js/schedule.js`).

How the board's apps and AI team become Team Scheduler's tasks and agents, and what is written back, is in the main [README](../README.md#schedule-view) and in [`www/js/schedata.js`](../www/js/schedata.js).

## What is Team Scheduler's

| Here | From Team Scheduler | |
|---|---|---|
| `engine/` | `engine/` | the whole engine (model, scheduling, conflicts, recurrence, reshuffle, dispatch, palettes, persistence) and its JUnit tests, byte for byte, except the skill tags below |
| `app/src/main/java/com/teamscheduler/app/ui/` | the same path | every screen, sheet, component and theme, byte for byte, except the data-layer lines in `SchedulerViewModel.kt` and the skills fields below |
| `gradle/wrapper/`, `gradlew` | the same | Gradle 8.14.3 |

`engine/` still builds and tests on the JVM on its own (`./gradlew :engine:test`), as in the Android project.

## What changed: the data layer

- **`app/src/main/java/com/teamscheduler/app/data/BoardStore.kt`** replaces Team Scheduler's file-based store. It keeps the class name, `LoadResult` and `load()` / `save()` the view model already used, but the board comes from Slipway (`window.parent.slipwaySchedule`) in the snapshot format Team Scheduler has always saved, and each save goes back there. It adds `importBoard`, `startOver` and `onExternalChange`.
- **`SchedulerViewModel.kt`**: the lines that used the sample studio and the Android application object now use the store (`git diff --no-index` against Team Scheduler shows them all):
  - *Explore the sample studio* / *Load sample studio* start Schedule over from Slipway's apps and AI team; *Start an empty studio* / *Start empty* also take the apps off the grid until they change stage. The snackbar says "Loaded the studio from Slipway" instead of "Loaded the sample studio".
  - *Import* keeps the backup's calendar and members but not its copies of Slipway's apps (`BoardStore.importBoard`).
  - A change made in Slipway replaces the board shown and ends the undo history there (`reload()`).
  - `Factory` builds the view model with `BoardStore()` instead of reading it from `TeamSchedulerApp`.
- The onboarding screen only shows if the board cannot be read: Slipway always has a board.

## What changed: skills

Skills are tags from one shared list, picked from a dropdown, and the scheduler matches tasks to people and agents by them.

- **`engine/.../model/Skills.kt`** (new): the preset skills (coding, design, creative, images, research, audio, prompt engineering, project management, beta testing, other), the stored form of a tag (`normalize`: trimmed, lower case, single spaces), labels (`Prompt engineering`), what a picker offers (`options`: the presets, then every custom skill the board uses on members, tasks and recurring work) and tag matching (`coverage`, `missing`). `Member.hasSkills`, `Dispatcher.skillCoverage`, the skill-gap conflict and `BoardReducer` (which stores skills as tags) use it. Dispatch reasons name the missing skills (`lacks Research`). The default owner's skills are `project management` (were `planning`, `review`). Tests: `engine/src/test/.../SkillsTest.kt`, on the JVM and on WebAssembly.
- **`ui/components/SkillPicker.kt`** (new): a multi-select dropdown with a checkbox per skill, which stays open while you tick, and *Custom skill…*, which opens a field to type a new one (commas separate several).
- **`ui/settings/MemberEditorSheet.kt`**: *Skills* is a `SkillPicker` in place of a comma-separated text field. An AI agent needs at least one skill before it can be saved.
- **`ui/task/TaskEditorSheet.kt`**: *Required skills* is a `SkillPicker`. The *Assignee* list puts the best skill match first, and says *has the skills* or *lacks …*.
- **`ui/settings/SettingsScreen.kt`**: the team list shows skill labels, and *No skills yet* for an agent without any.

## What was added so the same sources run in a browser

Compose Multiplatform 1.10.3 is Jetpack Compose 1.10 with Material 3 1.4.0 (published as 1.9.0), the versions Team Scheduler's Compose BOM (2025.12.01) uses, so the screens are drawn by the same Compose code, on a canvas. Kotlin (2.2.21), kotlinx.serialization and coroutines are the same versions. The sources use a few JVM and Android APIs that Kotlin/Wasm does not have; these folders supply them, with the same names, so the sources compile unedited:

- **`web-engine/src/main/kotlin/`**: the JVM APIs the engine uses. `java.time` (`LocalDate`, `LocalTime`, `LocalDateTime`, `DayOfWeek`, `Month`, `ChronoUnit`, `TemporalAdjusters`, `IsoFields`, `DateTimeFormatter`, with the JDK's algorithms; local time and day and month names come from the browser), `java.util` (`UUID`, `Locale`, `PriorityQueue`, `AtomicLong`) and, per package, `Math`, `String.format`, `@JvmInline`, `toSortedSet` and `toSortedMap`. The engine's whole test suite runs against them on Node.js (`./gradlew :web-engine:wasmJsNodeTest`, 115 tests; the one parameterized test runs on the JVM only).
- **`app/src/android/kotlin/`**: the Android APIs the screens use. `LocalContext` and `Context.startActivity` for the share sheet (Slipway's share: the Android app's share sheet, the browser's, or the clipboard), `rememberLauncherForActivityResult` with `CreateDocument` / `OpenDocument` and `ContentResolver` streams (a download and the file picker), `Uri`, `Intent`, and `BackHandler` (Compose's back handler, which Esc and Slipway's back button reach, see `web/WebBack.kt`). `Dispatchers.IO`, `Charsets.UTF_8` and `String.toByteArray` for the view model's file code.
- **`app/src/web/`**: what `MainActivity` did: the entry point (`kotlin/Main.kt`) and the page (`resources/index.html`). Opened on its own, the page moves into Slipway (`../?view=schedule`).

Not taken from Team Scheduler: `MainActivity`, `TeamSchedulerApp`, the file-based `BoardStore`, Android resources and manifest, the Android Gradle build and the Robolectric UI tests.

## Build and test

Needs JDK 17 or later. Gradle downloads Kotlin, Compose, Node.js and Binaryen itself.

```bash
npm run build:schedule      # from the repository root: build, copy to www/schedule/, list the files in www/sw.js
npm run test:schedule       # the engine's tests on the JVM and on WebAssembly

./gradlew :app:wasmJsBrowserDistribution   # the build alone → app/build/dist/wasmJs/productionExecutable/
./gradlew :app:wasmJsBrowserDevelopmentRun # a dev server for the page (it moves into Slipway when not framed: run `npm start` too)
```

`www/` has no build step of its own (GitHub Pages and the APK ship it as it is), so the build output is committed. Rebuild after changing anything here. The WebAssembly files are named by content hash, so `build:schedule` also rewrites their entries in the service worker's precache list.

## Updating from Team Scheduler

1. Copy Team Scheduler's `engine/` and `app/src/main/java/com/teamscheduler/app/ui/` over these.
2. Put back the data-layer lines in `ui/SchedulerViewModel.kt` and the skills changes (both listed above).
3. If the sources start using another JVM or Android API, add it to `web-engine/src/main/kotlin/` or `app/src/android/kotlin/`; the compiler names what is missing.
4. `npm run test:schedule`, `npm run build:schedule`, `npm test`.
