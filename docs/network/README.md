# Studio Brain Map

A map of a solo app studio. Each app is a node. Two apps are linked when they share data or tech: the Kepler light curves, the Yale solar data, a plotting library, Metal. Tap any app to see its **ripple**, the other apps a change to it would reach, hop by hop.

It is built for phones first and runs fully offline: plain ES modules, no runtime dependencies, no network calls, and a service worker that caches every file. You can install it to the home screen.

<p>
  <img src="docs/phone-map.png" width="200" alt="The whole studio on a phone: 31 apps as coloured shapes, linked by thin lines">
  <img src="docs/phone-ripple.png" width="200" alt="Sunspot Diary tapped: its ripple lights up 19 apps, with a summary sheet below">
  <img src="docs/phone-inspector.png" width="200" alt="Inspector sheet listing the apps in the ripple with impact bars">
  <img src="docs/phone-search.png" width="200" alt="Searching yale rings the five apps that use Yale data">
</p>

![Desktop: Solar Yield's ripple of 24 apps, with the inspector panel on the right](docs/desktop-ripple.png)

## What the map shows

| Channel | Meaning |
|---|---|
| **Colour + shape** | Science or maths domain: Astronomy ● blue circle, Earth & climate ■ green square, Life sciences ⬢ magenta hexagon, Physics ▲ yellow triangle, Mathematics ◆ aqua diamond |
| **Glow + progress ring** | In progress. The body is translucent, the rim is coloured, and a soft pulsing glow and a ring show percent complete. |
| **Solid fill** | Done |
| **Dashed outline** | Planned |
| **Size** | How many apps it links to |
| **Line weight and opacity** | How strongly two apps are coupled (see below) |

Every domain has its own shape as well as its own colour. No five hues stay distinct for every kind of colour blindness, so shape is the channel you can always rely on. The five colours were checked against the dark surface for lightness, chroma, colour-blind separation and contrast. Three more slots (orange, violet, red, with pentagon, star and cross shapes) are reserved for imported data with up to 8 domains.

### How links are weighted

Each dependency two apps share adds `1 / (users − 1)` to their link weight. A dataset only those two apps use adds 1.0; a charting library six apps use adds 0.2. Rare shared dependencies pull apps together hardest, so the layout follows real lineage instead of clumping around common tools. The weight becomes a coupling between 0 and 1: `1 − e^(−1.4·w)`.

### How the ripple works

Tapping an app runs a breadth-first walk outward from it:

- **Strength.** Each hop multiplies the impact by the coupling of the link it crosses. An app reached only through a common library shows up faint; one that shares a rare dataset shows up strong.
- **Strongest path.** When several paths reach an app at the same hop, the strongest one counts. The inspector names it: *"via Solar Yield · Yale solar data"*.
- **Reach and cut-off.** Reach is 1–4 hops (default 3). Impact below a threshold (default 20%) stops spreading, so a ripple doesn't flood the whole studio.
- **Animation.** Lit paths travel outward one hop at a time, with a ping on each app as it is reached.
- **Dependencies.** Tapping a dependency in the inspector starts a ripple from every app that uses it. *"If the Kepler pipeline changes, what's affected?"*
- **Filters.** Hidden domains and stages neither receive impact nor pass it on.

## Using it

**Phone**

- **Tap** an app to open its ripple and a summary sheet. Drag the grip up for full details; tap empty space to clear.
- **Drag** to move an app, **long-press** to pin it, **pinch** to zoom, **drag empty space** to pan, **double-tap** to zoom in.

**Desktop**

- **Click** an app to inspect it, **drag** to move it, **wheel or trackpad pinch** to zoom, **drag the background** to pan.

**Controls along the bottom**

- **Ripple:** tapping an app shows its ripple (on) or only its direct links (off).
- **Reheat:** shake the layout and let it settle again.
- **Freeze:** stop the physics so nothing moves. Dragging still works.
- **Fit:** frame everything.
- **Apps:** a sortable table of every app (stage, links, reach). It is also the accessible, non-visual view of the graph.
- **Layers:** settings (see below).

**Filter chips** under the search box show or hide a domain or a stage. Long-press a chip, Alt-click it, or press Shift+Enter on it to show only that one.

**Search** matches app names, the data and tech they use, domains, stages, platforms and summaries. Every word must match. Matching apps get a ring and a name, and everything else dims. Press Enter (the Search key on a phone) to frame all matches. Filters:

```
yale                 apps that use any Yale dataset
is:building          stage:planned | building | done
in:physics           domain:<id or name>
uses:kepler          dep:<id or name>
uses:metal is:done   words and filters combine
```

**Keyboard**

| Keys | Action |
|---|---|
| `/` or Ctrl/⌘ K | Search |
| Esc | Close list, clear search, close panel, clear selection (in that order) |
| `R` | Reheat |
| Space | Freeze / resume |
| `0` | Fit |
| `+` / `-` | Zoom |
| Arrow keys | Pan |
| `P` | Toggle ripple mode |
| `L` | Apps table |
| `,` | Settings |

**Layers (settings):** ripple reach and cut-off, which kinds of dependency create links (datasets, APIs, libraries, frameworks), group-by-domain layout, physics sliders (repulsion, link length, gravity), unpin all, new layout, names (auto / all / off), glow pulse on/off, a performance meter, data import/export, and offline/install status.

**Editing and memory:** change an app's stage and progress in its inspector. Stage edits, pins, the settled layout and settings are saved on the device and restored next time. A link to `#app-id` (for example `#kepler-lens`) opens that app directly.

## Your own data

**Layers → Your data** lets you download the current dataset as JSON, import a file, or paste JSON. The format:

```jsonc
{
  "title": "My studio",
  "domains": [{ "id": "astro", "name": "Astronomy" }],          // 1–8; order sets colour and shape
  "deps": [
    { "id": "kepler", "name": "Kepler/K2 light curves",
      "kind": "dataset",                                         // dataset | api | library | framework
      "note": "Long-cadence photometry from MAST." }
  ],
  "apps": [
    { "id": "kepler-lens", "name": "Kepler Lens",
      "domain": "astro",
      "stage": "building",                                       // planned | building | done
      "progress": 60,                                            // 0–100
      "platforms": ["iOS", "macOS"],
      "started": "2025-03", "updated": "2026-11",
      "summary": "What it is.", "next": "The next step.",
      "deps": ["kepler"] }
  ]
}
```

Imports are validated:

- **Errors stop the import:** a missing domain, a duplicate id, or more than 8 domains or 5,000 apps.
- **Soft problems are fixed with a warning:** an unknown stage or kind, out-of-range progress, or a dep that isn't listed.

Your data stays on the device. **Restore sample** brings back the built-in studio.

The sample studio has 31 apps in 5 domains (7 astronomy, 6 of each other domain): 5 planned, 14 in progress and 12 done. They share 35 dependencies, including Kepler/K2, Yale solar data, the Yale Bright Star Catalog, Gaia, NOAA, ERA5, NSIDC, SRTM, NIST, GWOSC, JPL Horizons, GenBank, PDB, iNaturalist, OEIS, Metal, WebGPU, ARKit and Core ML. Together they form 104 links.

## Run it

No build step and nothing to install:

```sh
npm start            # or: node scripts/serve.mjs [port]   → http://localhost:5173
```

Any static file server works. The service worker needs `https://` or `localhost`.

**Deploy to GitHub Pages:** Settings → Pages → *Deploy from a branch* → pick the branch and `/ (root)`. Paths are relative and `.nojekyll` is included, so it works from a project sub-path.

**Offline:** on first load the service worker caches every file (`sw.js` lists them; a test makes sure that list matches the shipped files). After that the app opens and works with no connection. When a new version is deployed, a toast offers **Reload**. If you change any shipped file, bump `VERSION` in `sw.js`.

**Stress test:** open `?stress=1500` (10–5,000) to load a generated studio of that size, or use **Layers → Your data → Stress test**.

## Performance

**Simulation.** The layout is a force simulation written for this app, in the spirit of d3-force:

- Barnes–Hut repulsion on a quadtree built in flat typed arrays, plus link, collision and centring forces.
- Cooling, so it settles and stops; while settled, no CPU is spent.
- It is deterministic, so a layout reproduces.

**Rendering.** One full-bleed canvas, with:

- **Batched drawing.** Links are drawn in a handful of stroke batches by weight and opacity. Nodes are batched by domain × stage × emphasis. Glows are pre-rendered sprites, not `shadowBlur`.
- **Viewport culling and level of detail.** Past about 1,200 visible links or 300 small nodes, outlines become one-device-pixel hairlines with opacity adjusted to keep the same ink. That alone made a 1,500-app frame about 5× cheaper to rasterise. Glows and progress rings drop out when a node is too small on screen to show them. Past 7,000 links, the weakest are left out.
- **Fewer frames.** A frame is only drawn when something changed. When only the glow pulse is moving, it drops to about 30 fps.
- **Resolution.** Device pixel ratio is capped at 2 (1.5 for very large graphs).
- **Labels.** A greedy occupancy grid places names, so they never overlap each other or a node.

**Measured** in headless Chromium with software rendering, 1,500 apps and about 5,900 links: **about 50 fps while the layout is moving**, with a physics tick of about 3 ms. Real devices draw on the GPU and are faster.

Turn on **Layers → Display → Performance meter** for live fps, tick time and what is being drawn.

## Accessibility

- Every domain is encoded twice, by colour and by shape. Stage is encoded by fill style, not colour.
- The **Apps** table gives the whole graph as sortable rows.
- The inspector reads the ripple as text: *"shares Yale solar data"*, *"via Terrain Lab"*.
- Selections and search counts are announced through a live region.
- Full keyboard control: chips, dock, sheet, results list and the canvas itself.
- Touch targets clear WCAG's 24 px minimum with room to spare: most are 44–48 px, and none is under 34 px.
- With **reduced motion** set, the pulse, fly-to and ripple animations stop. The app also supports **forced colours** and keeps safe-area insets clear on notched phones.

## Project layout

```
index.html               app shell
styles/app.css           mobile-first styles (sheet on phones, side panel ≥ 900 px)
sw.js                    offline cache
manifest.webmanifest     install metadata · icons/
src/main.js              app controller: state, gestures → actions, panels, persistence
src/core/graph.js        links from shared deps, coupling, ripple BFS
src/core/simulation.js   force layout (Barnes–Hut, link, collide, gravity, clusters)
src/core/quadtree.js     flat-array quadtree for repulsion and collision
src/core/search.js       ranked search with is:/in:/uses: filters
src/core/schema.js       dataset validation for import
src/core/store.js        local persistence (settings, edits, layouts)
src/view/renderer.js     canvas renderer (batching, LOD, glow, ripple, labels)
src/view/camera.js       zoom/pan, fly-to, inertia
src/view/input.js        pointer events: tap, drag, long-press, pinch, wheel
src/view/encoding.js     domain colours and shapes
src/ui/                  DOM helpers and inspector / table / settings panels
src/data/sample.js       the 31-app sample studio
src/data/stress.js       generated large studios for testing
```

## Tests

```sh
npm test       # unit tests (node:test): graph, ripple, simulation, quadtree, search, schema, store, offline guarantees
npm run e2e    # end-to-end in Chromium via Playwright: phone + desktop flows, offline reload, 1,500-app frame rate
npm run shots  # same, and rewrites the screenshots in docs/
```

The end-to-end script looks for Playwright through `require('playwright')` and needs a matching Chromium. The app itself needs neither.
