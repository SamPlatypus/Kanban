// Studio Brain Map: controller. Owns the data, the simulation, the camera and
// the frame loop, and wires the DOM (search, filters, dock, sheet) to them.
// Inside Slipway it shows the board's apps (source 'shared', see core/host.js);
// opened on its own it shows its sample studio or imported data.

import { SAMPLE } from './data/sample.js';
import { stressDataset } from './data/stress.js';
import { buildGraph, ripple, reach, graphStats, STAGES, STAGE_LABEL } from './core/graph.js';
import { Simulation } from './core/simulation.js';
import { buildIndex, search } from './core/search.js';
import { validateDataset } from './core/schema.js';
import { Store, datasetKey, DEFAULT_SETTINGS } from './core/store.js';
import { boardHost, shapeKey } from './core/host.js';
import { Camera } from './view/camera.js';
import { Renderer, HOP_MS } from './view/renderer.js';
import { Input } from './view/input.js';
import { nodeRadius, glyph } from './view/encoding.js';
import { h, icon, clear } from './ui/dom.js';
import { appPanel, depPanel, listPanel, settingsPanel } from './ui/panels.js';

const $ = (id) => document.getElementById(id);
const clone = (o) => JSON.parse(JSON.stringify(o));
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const ORDINAL = ['source', 'direct', 'second-order', 'third-order', 'fourth-order', 'fifth-order'];

class App {
  constructor() {
    this.el = {
      app: $('app'), canvas: $('graph'), topbar: $('topbar'), q: $('q'), qCount: $('q-count'), qClear: $('q-clear'),
      results: $('results'), filters: $('filters'), banner: $('banner'), dock: $('dock'), sheet: $('sheet'),
      sheetBody: $('sheet-body'), grip: $('grip'), tip: $('tip'), toast: $('toast'), hud: $('hud'), announce: $('announce'),
    };
    this.store = new Store();
    this.settings = this.store.settings;
    this.host = boardHost();
    this.camera = new Camera();
    this.renderer = new Renderer(this.el.canvas);
    this.frozen = false;
    this.selected = -1;
    this.hovered = -1;
    this.dragging = -1;
    this.rip = null;
    this.matches = null;
    this.query = '';
    this.results = [];
    this.activeResult = -1;
    this.sheetMode = null;
    this.sheetArg = null;
    this.autoFit = true;
    this.raf = 0;
    this.timer = 0;
    this.last = 0;
    this.tickMs = 0;
    this.frameMs = 16;
    this.hudAt = 0;
    this.installPrompt = null;
    this.swState = 'pending';
    this.listSort = 'reach';

    const mq = (q) => window.matchMedia(q);
    this.mqMotion = mq('(prefers-reduced-motion: reduce)');
    this.mqWide = mq('(min-width: 900px)');
    this.reducedMotion = this.mqMotion.matches;
    this.coarsePointer = mq('(pointer: coarse)').matches;
    this.mqMotion.addEventListener?.('change', () => { this.reducedMotion = this.mqMotion.matches; this.request(); });

    this.frame = this.frame.bind(this);
    this.input = new Input(this.el.canvas, this.camera, {
      hitTest: (x, y, type) => this.hitTest(x, y, type),
      nodePos: (i) => [this.sim.x[i], this.sim.y[i]],
      onTap: (i) => (i >= 0 ? this.select(i) : this.backgroundTap()),
      onDoubleTap: (i, x, y) => (i >= 0 ? this.focusNode(i, 1.8) : this.zoomBy(1.8, x, y)),
      onLongPress: (i) => this.togglePin(i, true),
      onDragStart: (i) => this.dragStart(i),
      onDrag: (i, wx, wy) => this.dragMove(i, wx, wy),
      onDragEnd: (i) => this.dragEnd(i),
      onHover: (i, x, y) => this.hover(i, x, y),
      onCamera: () => { this.autoFit = false; this.request(); },
    });

    this.buildDock();
    this.bindSearch();
    this.bindSheet();
    this.bindKeys();
    this.bindSystem();
    this.resize();
    this.loadInitialData();
    this.registerServiceWorker();
    this.el.hud.hidden = !this.settings.hud;
  }

  // ── Data ──────────────────────────────────────────────────────

  loadInitialData() {
    const params = new URLSearchParams(location.search);
    const stressN = parseInt(params.get('stress') ?? '', 10);
    if (stressN > 0) return this.loadDataset(stressDataset(clamp(stressN, 10, 5000)), 'stress');
    if (this.host) return this.connectBoard();
    if (this.store.customData) {
      const v = validateDataset(this.store.customData);
      if (v.ok) return this.loadDataset(v.data, 'custom');
    }
    this.loadDataset(clone(SAMPLE), 'sample');
  }

  loadDataset(data, source) {
    this.source = source;
    this.data = data;
    this.dkey = datasetKey(data);
    if (source !== 'stress' && source !== 'shared') {
      for (const a of data.apps) {
        const e = this.store.edits[this.dkey + ':' + a.id];
        if (e && STAGES.includes(e.stage)) {
          a.stage = e.stage;
          a.progress = clamp(Number(e.progress) || 0, 0, 100);
        }
      }
    }
    this.edgeKinds = new Set(this.settings.edgeKinds);
    const full = buildGraph(data);
    this.graph = this.edgeKinds.size >= 4 ? full : buildGraph(data, { edgeKinds: this.edgeKinds });
    const n = data.apps.length;

    // Size comes from links under every dep kind, so toggling kinds never resizes nodes.
    const radius = Float32Array.from(full.nodes, (nd) => nodeRadius(nd.degree));
    // Layout anchors go to the domains that have apps, so an empty domain leaves no gap.
    const inUse = [...new Set(full.nodes.map((nd) => nd.domain))].sort((a, b) => a - b);
    const anchorOf = new Map(inUse.map((d, k) => [d, k]));
    const group = Int32Array.from(full.nodes, (nd) => anchorOf.get(nd.domain));
    this.sim = new Simulation().setNodes(n, { radius, group, groups: inUse.length });
    this.applyPhysics();
    this.sim.setLinks(this.graph.edges);
    this.pinned = new Uint8Array(n);
    this.active = new Uint8Array(n);
    this.computeActive();
    this.sim.setActive(this.active);
    this.index = buildIndex(this.graph);
    this.renderer.emph = new Float32Array(0);
    this.selected = this.hovered = this.dragging = -1;
    this.rip = null;
    this.reachCache = null;
    this.frozen = false;
    this.autoFit = true;
    this.updateDock();

    const saved = source === 'stress' ? null : this.store.layoutFor(this.dkey);
    let restored = 0;
    if (saved?.positions) {
      for (const nd of this.graph.nodes) {
        const p = saved.positions[nd.id];
        if (Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1])) {
          this.sim.x[nd.index] = p[0];
          this.sim.y[nd.index] = p[1];
          restored++;
        }
      }
      for (const id of saved.pinned ?? []) {
        const nd = this.graph.byId.get(id);
        if (!nd) continue;
        this.pinned[nd.index] = 1;
        this.sim.fx[nd.index] = this.sim.x[nd.index];
        this.sim.fy[nd.index] = this.sim.y[nd.index];
      }
    }
    if (restored === n) {
      this.sim.alpha = 0.04; // already laid out: just settle in place
    } else {
      // Warm up off-screen so the first frame is already a readable shape.
      const warm = n <= 300 ? 90 : n <= 1500 ? 40 : 20;
      for (let k = 0; k < warm; k++) this.sim.tick();
    }
    this.fitView(false);
    this.buildFilters();
    if (this.query) this.setQuery(this.query);
    this.updateBanner();
    if (this.sheetMode === 'app' || this.sheetMode === 'dep') this.closeSheet();
    else this.refreshSheet();
    this.resize();
    this.request();
    if (!this.hashApplied) {
      this.hashApplied = true;
      requestAnimationFrame(() => this.applyHash());
    }
  }

  computeActive() {
    const hd = new Set(this.settings.hiddenDomains);
    const hs = new Set(this.settings.hiddenStages);
    for (const nd of this.graph.nodes) {
      const dom = this.data.domains[nd.domain]?.id;
      this.active[nd.index] = hd.has(dom) || hs.has(nd.app.stage) ? 0 : 1;
    }
  }

  hiddenCount() {
    let c = 0;
    for (let i = 0; i < this.active.length; i++) if (!this.active[i]) c++;
    return c;
  }

  stats() {
    return graphStats(this.graph);
  }

  reachOf(i) {
    if (!this.reachCache) this.reachCache = new Int32Array(this.graph.nodes.length).fill(-1);
    if (this.reachCache[i] < 0) this.reachCache[i] = reach(this.graph, i, this.settings.rippleDepth, this.active, this.settings.rippleMin);
    return this.reachCache[i];
  }

  applyPhysics() {
    const s = this.settings;
    this.sim.setParams({ charge: s.charge, linkDistance: s.linkDistance, gravity: s.gravity, cluster: s.cluster ? 1 : 0, aspect: this.visibleAspect() });
  }

  /** Width / height of the canvas area not covered by the bars. */
  visibleAspect() {
    const ins = this.insets();
    const w = Math.max(100, this.camera.w - ins.left - ins.right);
    const h = Math.max(100, this.camera.h - ins.top - ins.bottom);
    return Math.round((w / h) * 20) / 20;
  }

  rebuildEdges() {
    this.edgeKinds = new Set(this.settings.edgeKinds);
    this.graph = buildGraph(this.data, { edgeKinds: this.edgeKinds });
    this.sim.setLinks(this.graph.edges);
    this.index = buildIndex(this.graph);
    this.reachCache = null;
    if (this.rip) this.startRipple(this.rip.source);
    this.heat(0.6);
    this.refreshSheet();
  }

  applyFilters() {
    this.computeActive();
    this.sim.setActive(this.active);
    this.reachCache = null;
    if (this.selected >= 0 && !this.active[this.selected]) this.clearSelection();
    if (this.rip) this.startRipple(this.rip.source);
    this.heat(0.5);
    this.buildFilters();
    if (this.query) this.setQuery(this.query);
    this.refreshSheet();
    this.autoFit = true;
  }

  setStage(i, stage, progress, { quiet = false } = {}) {
    const a = this.graph.nodes[i].app;
    if (this.source === 'shared') return this.setSharedStage(a, stage, progress, quiet);
    a.stage = stage;
    a.progress = clamp(Math.round(progress), 0, 100);
    if (this.source !== 'stress') {
      this.store.edits[this.dkey + ':' + a.id] = { stage: a.stage, progress: a.progress };
      this.store.save();
    }
    if (this.settings.hiddenStages.includes(stage) && !quiet) {
      this.toast(`${a.name} is now ${STAGE_LABEL[stage].toLowerCase()}, which is hidden by a filter`);
    }
    if (!quiet) {
      this.computeActive();
      this.sim.setActive(this.active);
      this.buildFilters();
      this.refreshSheet();
      if (this.query) this.setQuery(this.query);
    }
    this.request();
  }

  clearEdits() {
    if (this.source === 'shared') {
      const n = this.host.clearProgress();
      this.toast(n ? `Cleared ${plural(n, 'manual progress value')}` : 'No manual progress to clear');
      return;
    }
    const prefix = this.dkey + ':';
    let n = 0;
    for (const k of Object.keys(this.store.edits)) if (k.startsWith(prefix)) { delete this.store.edits[k]; n++; }
    this.store.save(true);
    this.reloadSource();
    this.toast(n ? `Undid ${plural(n, 'stage edit')}` : 'No stage edits to undo');
  }

  reloadSource() {
    if (this.source === 'shared') this.loadShared();
    else if (this.source === 'custom' && this.store.customData) this.loadDataset(clone(this.store.customData), 'custom');
    else if (this.source === 'stress') this.loadDataset(stressDataset(this.data.apps.length), 'stress');
    else this.loadDataset(clone(SAMPLE), 'sample');
  }

  datasetJSON() {
    const { title, domains, deps, apps } = this.data;
    return JSON.stringify({ version: 1, title, domains, deps, apps }, null, 2);
  }

  importJSON(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      return { ok: false, errors: [`Not valid JSON: ${err.message}`], warnings: [] };
    }
    const v = validateDataset(parsed);
    if (v.ok && this.host) {
      // Inside the board an import adds its apps to the board, so both views get them.
      const r = this.host.importDataset(v.data);
      v.note = `Added ${plural(r.added, 'app')} to the board${r.updated ? `, updated ${plural(r.updated, 'app')} already there` : ''}.`;
      if (this.source !== 'shared') this.loadShared();
      this.toast(v.note);
    } else if (v.ok) {
      this.store.customData = v.data;
      this.store.save(true);
      this.loadDataset(clone(v.data), 'custom');
      this.toast(`Loaded ${plural(v.data.apps.length, 'app')}`);
    }
    return v;
  }

  downloadJSON() {
    try {
      const blob = new Blob([this.datasetJSON()], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = h('a', { href: url, download: 'studio-brain-map.json' });
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      this.toast('Download started. If nothing arrives, use Copy JSON.');
    } catch {
      this.toast('Downloads are blocked here. Use Copy JSON instead.');
    }
  }

  async copyJSON() {
    try {
      await navigator.clipboard.writeText(this.datasetJSON());
      this.toast('Dataset copied as JSON');
    } catch {
      this.toast('Copying is blocked here. Try Download JSON.');
    }
  }

  restoreSample() {
    if (this.host) return this.loadShared();
    this.store.customData = null;
    this.store.save(true);
    this.loadDataset(clone(SAMPLE), 'sample');
    this.toast('Back to the sample studio');
  }

  loadStress(n) {
    const prev = this.source;
    this.loadDataset(stressDataset(n), 'stress');
    this.toast(`Stress test: ${n} apps (not saved)`, {
      action: { label: 'Back', fn: () => (this.host ? this.loadShared() : prev === 'custom' && this.store.customData ? this.loadDataset(clone(this.store.customData), 'custom') : this.loadDataset(clone(SAMPLE), 'sample')) },
      ms: 6000,
    });
  }

  dataSourceLabel() {
    if (this.source === 'shared') return 'From the board';
    return this.source === 'custom' ? 'Imported' : this.source === 'stress' ? 'Stress test' : 'Sample studio';
  }

  // ── Shared data (inside Slipway) ─────────────────────────────

  /** Show the board's apps and follow every change made to them, in either view. */
  connectBoard() {
    this.loadShared();
    this.unsubscribe = this.host.subscribe(() => this.syncShared());
    window.addEventListener('pagehide', () => this.unsubscribe?.(), { once: true });
    // "Show on network map" on the board: once now, and whenever the board asks again.
    const reveal = () => {
      const id = this.host.takeReveal?.();
      if (id) requestAnimationFrame(() => this.revealApp(id));
    };
    window.addEventListener('slipway:reveal', reveal);
    reveal();
  }

  sharedData() {
    const v = validateDataset(this.host.dataset());
    if (!v.ok) console.warn('Board data could not be mapped:', v.errors.join(' '));
    return v;
  }

  loadShared() {
    const v = this.sharedData();
    if (v.ok) this.loadDataset(v.data, 'shared');
    else if (!this.graph) this.loadDataset({ version: 1, title: '', domains: [], deps: [], apps: [] }, 'shared');
  }

  /** The board changed: update in place, or rebuild when apps, domains or deps changed. */
  syncShared() {
    if (this.source !== 'shared') return; // a stress test is showing; Back picks the board up again
    const v = this.sharedData();
    if (!v.ok) return;
    if (shapeKey(v.data) === shapeKey(this.data)) this.patchShared(v.data);
    else this.reshapeShared(v.data);
  }

  /** Same graph, new names, stages or progress: no relayout, no camera move. */
  patchShared(next) {
    const d = this.data;
    d.title = next.title;
    next.domains.forEach((x, k) => Object.assign(d.domains[k], x));
    next.deps.forEach((x, k) => Object.assign(d.deps[k], x));
    next.apps.forEach((a, k) => Object.assign(d.apps[k], a));
    const before = this.active.slice();
    this.computeActive();
    if (this.active.some((v, i) => v !== before[i])) {
      this.sim.setActive(this.active);
      this.heat(0.5);
    }
    this.index = buildIndex(this.graph);
    this.reachCache = null;
    if (this.selected >= 0 && !this.active[this.selected]) this.clearSelection();
    if (this.rip) this.startRipple(this.rip.source, { quiet: true });
    this.buildFilters();
    if (this.query) this.setQuery(this.query);
    this.updateBanner();
    this.refreshSheet();
    this.request();
  }

  /** Apps, domains or deps changed: rebuild, keeping every app that stays where it was. */
  reshapeShared(next) {
    const old = this.graph;
    const positions = {};
    const pinned = [];
    if (old && this.sim) {
      for (const nd of old.nodes) {
        positions[nd.id] = [this.sim.x[nd.index], this.sim.y[nd.index]];
        if (this.pinned[nd.index]) pinned.push(nd.id);
      }
      // A new app starts beside the apps it shares deps with (or its domain), so nothing jumps.
      const centre = (ids) => {
        const pts = ids.map((id) => positions[id]).filter(Boolean);
        if (!pts.length) return null;
        return [pts.reduce((s, p) => s + p[0], 0) / pts.length, pts.reduce((s, p) => s + p[1], 0) / pts.length];
      };
      const all = centre(Object.keys(positions)) ?? [0, 0];
      for (const a of next.apps) {
        if (positions[a.id]) continue;
        const peers = a.deps.flatMap((dep) => (old.depUsers.get(dep) ?? []).map((i) => old.nodes[i].id));
        const kin = old.nodes.filter((nd) => nd.app.domain === a.domain).map((nd) => nd.id);
        const [x, y] = centre(peers) ?? centre(kin) ?? all;
        positions[a.id] = [x + (Math.random() - 0.5) * 30, y + (Math.random() - 0.5) * 30];
      }
      this.store.saveLayout(datasetKey(next), { positions, pinned, at: Date.now() });
    }
    const keepCamera = !this.autoFit && this.camera ? { x: this.camera.x, y: this.camera.y, k: this.camera.k } : null;
    const selectedId = this.selected >= 0 ? old.nodes[this.selected].id : null;
    const withRipple = !!this.rip && this.rip.source.type === 'app';
    this.loadDataset(next, 'shared');
    if (old && this.sim.n) this.sim.alpha = Math.max(this.sim.alpha, 0.3); // let the new links settle
    if (keepCamera) {
      this.camera.animateTo(keepCamera, 0);
      this.autoFit = false;
    }
    const nd = selectedId ? this.graph.byId.get(selectedId) : null;
    if (nd && this.active[nd.index]) this.select(nd.index, { ripple: withRipple });
  }

  /** Select an app the board asked to see ("Show on network map"). */
  revealApp(id) {
    const nd = this.graph?.byId.get(id);
    if (!nd) return false;
    if (!this.active[nd.index]) {
      this.toast(`${nd.app.name} is hidden by a filter`);
      return false;
    }
    this.select(nd.index, { focus: true });
    return true;
  }

  /** Stage and progress live on the board: preview here, write through, and let the sync redraw. */
  setSharedStage(a, stage, progress, quiet) {
    const pct = clamp(Math.round(progress), 0, 100);
    if (quiet) {
      a.progress = pct; // live slider preview
      this.request();
      return;
    }
    if (stage === a.stage) {
      if (stage === 'building') this.host.setProgress(a.id, pct);
      return;
    }
    Promise.resolve(this.host.setStage(a.id, stage)).then((moved) => {
      if (!moved) this.refreshSheet(); // cancelled on the board: show the stage it still has
      else if (this.settings.hiddenStages.includes(stage)) this.toast(`${a.name} is now ${STAGE_LABEL[stage].toLowerCase()}, which is hidden by a filter`);
    });
  }

  // ── Layout persistence ───────────────────────────────────────

  saveLayout() {
    if (this.source === 'stress' || !this.sim) return;
    const positions = {};
    for (const nd of this.graph.nodes) positions[nd.id] = [Math.round(this.sim.x[nd.index] * 10) / 10, Math.round(this.sim.y[nd.index] * 10) / 10];
    const pinned = this.graph.nodes.filter((nd) => this.pinned[nd.index]).map((nd) => nd.id);
    this.store.saveLayout(this.dkey, { positions, pinned, at: Date.now() });
  }

  onSettled() {
    this.saveLayout();
    if (this.autoFit && !this.input.busy && this.selected < 0) {
      this.autoFit = false;
      this.fitView(true);
    }
  }

  resetLayout() {
    this.store.clearLayout(this.dkey);
    this.pinned.fill(0);
    this.sim.fx.fill(NaN);
    this.sim.fy.fill(NaN);
    this.sim.seedPositions();
    for (let k = 0; k < 60; k++) this.sim.tick();
    this.frozen = false;
    this.sim.alpha = Math.max(this.sim.alpha, 0.6);
    this.autoFit = true;
    this.fitView(true);
    this.updateDock();
    this.toast('Fresh layout');
    this.request();
  }

  resetPhysics() {
    for (const k of ['charge', 'linkDistance', 'gravity', 'cluster']) this.settings[k] = DEFAULT_SETTINGS[k];
    this.store.save();
    this.applyPhysics();
    this.heat(0.7);
    this.refreshSheet();
  }

  unpinAll() {
    let n = 0;
    for (let i = 0; i < this.pinned.length; i++) {
      if (!this.pinned[i]) continue;
      n++;
      this.pinned[i] = 0;
      if (i !== this.dragging) this.sim.fx[i] = this.sim.fy[i] = NaN;
    }
    this.heat(0.3);
    this.saveLayout();
    this.refreshSheet();
    this.toast(n ? `Unpinned ${plural(n, 'app')}` : 'Nothing was pinned');
  }

  // ── Simulation controls ──────────────────────────────────────

  /** Warm the layout without un-freezing it. */
  heat(alpha) {
    if (this.frozen) return this.request();
    this.sim.reheat(alpha);
    this.request();
  }

  reheat() {
    this.frozen = false;
    // A settled layout sits in a local minimum: a small kick lets it find a better one.
    for (let i = 0; i < this.sim.n; i++) {
      this.sim.vx[i] += (Math.random() - 0.5) * 6;
      this.sim.vy[i] += (Math.random() - 0.5) * 6;
    }
    this.sim.alpha = 1;
    this.updateDock();
    this.toast('Reheated: the layout is re-settling');
    this.request();
  }

  toggleFreeze() {
    this.frozen = !this.frozen;
    if (this.frozen) {
      this.sim.stop();
      this.saveLayout();
    } else this.sim.reheat(0.3);
    this.updateDock();
    this.toast(this.frozen ? 'Layout frozen. Drag still moves single apps.' : 'Layout resumed');
    this.request();
  }

  // ── Selection, ripple, focus ─────────────────────────────────

  select(i, { focus = false, ripple: withRipple = this.settings.rippleMode } = {}) {
    if (i < 0 || !this.active[i]) return;
    this.selected = i;
    this.hideResults();
    if (withRipple) this.startRipple({ type: 'app', index: i }, { quiet: true });
    else this.rip = null;
    this.openSheet('app', i);
    this.updateBanner();
    if (withRipple && this.rip.result.affected) this.frameRipple(focus);
    else if (focus) this.focusNode(i);
    else this.ensureVisible(i);
    this.setHash(this.graph.nodes[i].id);
    const a = this.graph.nodes[i].app;
    this.say(withRipple ? `${a.name}. A change here reaches ${plural(this.rip.result.affected, 'app')}.` : `${a.name}. ${plural(this.graph.adj[i].length, 'linked app')}.`);
    this.updateBanner();
    this.request();
  }

  selectDep(id) {
    if (!this.graph.depById.has(id)) return;
    this.startRipple({ type: 'dep', id }, { quiet: true });
    this.openSheet('dep', id);
    this.updateBanner();
    const seeds = this.rip.result.layers[0];
    if (seeds.length) this.frameRipple(false);
    this.say(`${this.graph.depById.get(id).name}: used by ${plural(seeds.length, 'app')}.`);
    this.request();
  }

  startRipple(source, { quiet = false } = {}) {
    const g = this.graph;
    const seeds = source.type === 'app' ? [source.index] : (g.depUsers.get(source.id) ?? []).filter((i) => this.active[i]);
    const result = ripple(g, seeds, { maxDepth: this.settings.rippleDepth, active: this.active, minStrength: this.settings.rippleMin });
    this.rip = { source, result, t0: performance.now(), hopMs: this.reducedMotion ? 0 : HOP_MS };
    this.updateBanner();
    if (!quiet) this.refreshSheet();
    this.request();
  }

  clearRipple() {
    this.rip = null;
    this.updateBanner();
    this.refreshSheet();
    this.request();
  }

  clearSelection() {
    this.selected = -1;
    this.rip = null;
    if (this.sheetMode === 'app' || this.sheetMode === 'dep') this.hideSheet();
    this.updateBanner();
    this.setHash(null);
    this.request();
  }

  backgroundTap() {
    if (!this.el.results.hidden) return this.hideResults();
    if (this.rip || this.selected >= 0) return this.clearSelection();
    if (this.sheetMode) this.closeSheet();
  }

  togglePin(i, haptic = false) {
    const on = !this.pinned[i];
    this.pinned[i] = on ? 1 : 0;
    if (on) {
      this.sim.fx[i] = this.sim.x[i];
      this.sim.fy[i] = this.sim.y[i];
    } else if (i !== this.dragging) {
      this.sim.fx[i] = this.sim.fy[i] = NaN;
      this.heat(0.15);
    }
    if (haptic) navigator.vibrate?.(12);
    this.toast(`${on ? 'Pinned' : 'Unpinned'} ${this.graph.nodes[i].app.name}`);
    this.saveLayout();
    if (this.sheetMode === 'app' && this.sheetArg === i) this.refreshSheet();
    this.request();
  }

  insets() {
    const r = this.el.app.getBoundingClientRect();
    const top = this.el.topbar.getBoundingClientRect().bottom - r.top + 6;
    let bottom = r.bottom - this.el.dock.getBoundingClientRect().top + 8;
    let right = 0;
    if (!this.el.sheet.hidden) {
      const s = this.el.sheet.getBoundingClientRect();
      if (this.mqWide.matches) right = r.right - s.left + 8;
      else bottom = Math.max(bottom, r.bottom - s.top + 8);
    }
    return { top: Math.max(0, top), right: Math.max(0, right), bottom: Math.max(0, bottom), left: 0 };
  }

  fitView(animate = true) {
    const t = this.camera.fitTarget(this.sim.bounds(), this.insets(), 24, 1.6);
    this.camera.animateTo(t, animate && !this.reducedMotion ? 560 : 0);
    this.request();
  }

  /** Bring the whole ripple into the visible area (only moving if part of it is hidden, unless forced). */
  frameRipple(force) {
    const r = this.rip.result;
    const list = [];
    for (const layer of r.layers) for (const i of layer) list.push(i);
    this.fitToNodes(list, { onlyIfHidden: !force, maxK: Math.max(this.camera.k, 1.2) });
  }

  fitToNodes(list, { onlyIfHidden = false, maxK = null } = {}) {
    if (!list.length) return;
    const { x, y, radius } = this.sim;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const i of list) {
      x0 = Math.min(x0, x[i] - radius[i]); y0 = Math.min(y0, y[i] - radius[i]);
      x1 = Math.max(x1, x[i] + radius[i]); y1 = Math.max(y1, y[i] + radius[i]);
    }
    const ins = this.insets();
    if (onlyIfHidden) {
      const [sx0, sy0] = this.camera.toScreen(x0, y0);
      const [sx1, sy1] = this.camera.toScreen(x1, y1);
      if (sx0 >= ins.left && sy0 >= ins.top && sx1 <= this.camera.w - ins.right && sy1 <= this.camera.h - ins.bottom) return;
    }
    // Too little room left (tiny landscape phone with the sheet up): don't zoom to a speck.
    if (this.camera.h - ins.top - ins.bottom < 140) return;
    const t = this.camera.fitTarget({ x0, y0, x1, y1 }, ins, 28, maxK ?? Math.max(this.camera.k, 1.4));
    this.autoFit = false;
    this.camera.animateTo(t, this.reducedMotion ? 0 : 520);
    this.request();
  }

  focusNode(i, minK = 1.25) {
    const t = this.camera.centerTarget(this.sim.x[i], this.sim.y[i], Math.max(this.camera.k, minK), this.insets());
    this.autoFit = false;
    this.camera.animateTo(t, this.reducedMotion ? 0 : 520);
    this.request();
  }

  ensureVisible(i) {
    const [sx, sy] = this.camera.toScreen(this.sim.x[i], this.sim.y[i]);
    const ins = this.insets();
    const m = 44;
    if (sx < ins.left + m || sx > this.camera.w - ins.right - m || sy < ins.top + m || sy > this.camera.h - ins.bottom - m) {
      const t = this.camera.centerTarget(this.sim.x[i], this.sim.y[i], this.camera.k, ins);
      this.autoFit = false;
      this.camera.animateTo(t, this.reducedMotion ? 0 : 420);
    }
  }

  zoomBy(f, sx = this.camera.w / 2, sy = this.camera.h / 2) {
    const k = clamp(this.camera.k * f, this.camera.minK, this.camera.maxK);
    const [wx, wy] = this.camera.toWorld(sx, sy);
    const t = { k, x: sx - wx * k, y: sy - wy * k };
    this.autoFit = false;
    this.camera.animateTo(t, this.reducedMotion ? 0 : 260);
    this.request();
  }

  // ── Pointer callbacks ────────────────────────────────────────

  hitTest(sx, sy, type) {
    const [wx, wy] = this.camera.toWorld(sx, sy);
    const k = this.camera.k;
    const slop = (type === 'mouse' ? 3 : 12) / k;
    const minR = (type === 'mouse' ? 12 : 22) / k; // ≥24px targets on touch
    const { x, y, radius } = this.sim;
    let best = -1, bestD = Infinity;
    for (let i = 0; i < this.sim.n; i++) {
      if (!this.active[i]) continue;
      const dx = x[i] - wx, dy = y[i] - wy;
      const lim = Math.max(radius[i] * 1.2 + slop, minR);
      const d2 = dx * dx + dy * dy;
      if (d2 > lim * lim) continue;
      const d = Math.sqrt(d2) / lim;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  dragStart(i) {
    this.dragging = i;
    this.autoFit = false;
    this.sim.fx[i] = this.sim.x[i];
    this.sim.fy[i] = this.sim.y[i];
    if (!this.frozen) {
      this.sim.alphaTarget = 0.3;
      this.sim.reheat(0.3);
    }
    this.hover(-1);
    this.request();
  }

  dragMove(i, wx, wy) {
    this.sim.fx[i] = wx;
    this.sim.fy[i] = wy;
    if (this.frozen) {
      this.sim.x[i] = wx;
      this.sim.y[i] = wy;
    }
    this.request();
  }

  dragEnd(i) {
    this.dragging = -1;
    this.sim.alphaTarget = 0;
    if (!this.pinned[i]) this.sim.fx[i] = this.sim.fy[i] = NaN;
    else {
      this.sim.fx[i] = this.sim.x[i];
      this.sim.fy[i] = this.sim.y[i];
    }
    this.saveLayout();
    this.request();
  }

  hover(i, x = 0, y = 0) {
    const tip = this.el.tip;
    if (i !== this.hovered) {
      this.hovered = i;
      this.el.canvas.classList.toggle('over-node', i >= 0);
      this.request();
    }
    if (i < 0) {
      tip.hidden = true;
      return;
    }
    const nd = this.graph.nodes[i];
    const a = nd.app;
    clear(tip).append(
      h('b', { text: a.name }),
      h('span', { text: `${this.data.domains[nd.domain]?.name} · ${a.stage === 'building' ? `In progress, ${a.progress}%` : STAGE_LABEL[a.stage]} · ${plural(this.graph.adj[i].length, 'link')}` }),
    );
    tip.hidden = false;
    const w = tip.offsetWidth, hgt = tip.offsetHeight;
    const left = x + 16 + w > this.camera.w ? x - 16 - w : x + 16;
    const top = y + 16 + hgt > this.camera.h ? y - 16 - hgt : y + 16;
    tip.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
    tip.style.left = '0';
    tip.style.top = '0';
  }

  // ── Frame loop ───────────────────────────────────────────────

  request() {
    if (this.raf) return;
    clearTimeout(this.timer);
    this.timer = 0;
    this.raf = requestAnimationFrame(this.frame);
  }

  frame(now) {
    this.raf = 0;
    const dt = this.last ? Math.min(100, now - this.last) : 16;
    this.last = now;
    let busy = false;
    const simOn = !this.frozen && this.sim.running;
    if (simOn) {
      const t0 = performance.now();
      this.sim.tick();
      this.tickMs = this.tickMs * 0.9 + (performance.now() - t0) * 0.1;
      busy = true;
      if (!this.sim.running) this.onSettled();
    }
    if (this.camera.update(now, dt)) busy = true;
    if (this.input.busy) busy = true;
    const animating = this.renderer.render(this.frameState(now, dt));
    this.frameMs = this.frameMs * 0.9 + dt * 0.1;
    if (this.settings.hud && now - this.hudAt > 250) this.updateHud(now);
    if (busy || animating) {
      if (!busy && this.renderer.ambientOnly) this.timer = setTimeout(() => this.request(), 33);
      else this.request();
    } else this.last = 0;
  }

  frameState(now, dt) {
    const s = this._fs || (this._fs = {});
    s.graph = this.graph;
    s.sim = this.sim;
    s.camera = this.camera;
    s.now = now;
    s.dt = dt;
    s.active = this.active;
    s.selected = this.selected;
    s.hovered = this.hovered;
    s.dragging = this.dragging;
    s.pinned = this.pinned;
    s.matches = this.matches;
    s.rip = this.rip;
    s.labels = this.settings.labels;
    s.animateGlow = this.settings.animateGlow;
    s.reducedMotion = this.reducedMotion;
    return s;
  }

  updateHud() {
    this.hudAt = performance.now();
    const st = this.renderer.stats;
    const fps = 1000 / Math.max(1, this.frameMs);
    this.el.hud.textContent =
      `${fps.toFixed(0)} fps  ·  tick ${this.tickMs.toFixed(2)} ms\n` +
      `${st.nodes}/${this.sim.n} apps  ·  ${st.edges}/${this.graph.edges.length} links\n` +
      `${st.labels} names  ·  alpha ${this.frozen ? 'frozen' : this.sim.alpha.toFixed(3)}  ·  zoom ${this.camera.k.toFixed(2)}`;
  }

  resize() {
    const r = this.el.app.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) return; // hidden (the board is showing): keep the last size
    const n = this.sim?.n ?? 0;
    const dpr = Math.min(window.devicePixelRatio || 1, n > 1500 ? 1.5 : 2);
    this.renderer.resize(r.width, r.height, dpr);
    this.camera.setViewport(r.width, r.height);
    if (this.sim) {
      const aspect = this.visibleAspect();
      if (Math.abs(aspect - this.sim.params.aspect) > 0.12) {
        this.sim.setParams({ aspect });
        this.heat(0.3);
        this.autoFit = this.autoFit || this.selected < 0;
      }
    }
    this.request();
  }

  // ── DOM: dock, filters, banner ───────────────────────────────

  buildDock() {
    const set = (id, ic, label, fn) => {
      const b = $(id);
      b.append(icon(ic), h('span', { text: label }));
      b.addEventListener('click', fn);
      return b;
    };
    this.btn = {
      ripple: set('btn-ripple', 'ripple', 'Ripple', () => {
        this.setSetting('rippleMode', !this.settings.rippleMode);
        this.toast(this.settings.rippleMode ? 'Ripple on: tap an app to see what it affects' : 'Ripple off: tap an app to see its direct links');
      }),
      heat: set('btn-heat', 'heat', 'Reheat', () => this.reheat()),
      freeze: set('btn-freeze', 'freeze', 'Freeze', () => this.toggleFreeze()),
      fit: set('btn-fit', 'fit', 'Fit', () => { this.autoFit = false; this.fitView(true); }),
      list: set('btn-list', 'list', 'Apps', () => (this.sheetMode === 'list' ? this.closeSheet() : this.openSheet('list'))),
      more: set('btn-more', 'layers', 'Layers', () => (this.sheetMode === 'settings' ? this.closeSheet() : this.openSheet('settings'))),
    };
  }

  updateDock() {
    if (!this.btn) return;
    this.btn.ripple.setAttribute('aria-pressed', String(!!this.settings.rippleMode));
    const fz = this.btn.freeze;
    fz.setAttribute('aria-pressed', String(this.frozen));
    clear(fz).append(icon(this.frozen ? 'play' : 'freeze'), h('span', { text: this.frozen ? 'Resume' : 'Freeze' }));
    fz.title = this.frozen ? 'Resume layout (Space)' : 'Freeze layout (Space)';
    this.btn.list.setAttribute('aria-pressed', String(this.sheetMode === 'list'));
    this.btn.more.setAttribute('aria-pressed', String(this.sheetMode === 'settings'));
  }

  buildFilters() {
    const box = clear(this.el.filters);
    const hd = new Set(this.settings.hiddenDomains);
    const hs = new Set(this.settings.hiddenStages);
    const counts = new Map();
    const stageCounts = { planned: 0, building: 0, done: 0 };
    for (const nd of this.graph.nodes) {
      counts.set(nd.domain, (counts.get(nd.domain) ?? 0) + 1);
      stageCounts[nd.app.stage]++;
    }
    const chip = (content, pressed, onTap, onSolo, title) => {
      const b = h('button', { class: 'chip', type: 'button', 'aria-pressed': String(pressed), title }, ...content);
      let timer = 0, long = false;
      b.addEventListener('pointerdown', () => {
        long = false;
        timer = setTimeout(() => { long = true; navigator.vibrate?.(10); onSolo(); }, 520);
      });
      const cancel = () => clearTimeout(timer);
      b.addEventListener('pointerup', cancel);
      b.addEventListener('pointerleave', cancel);
      b.addEventListener('pointercancel', cancel);
      b.addEventListener('contextmenu', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        if (long) { long = false; return; }
        onTap();
      });
      // Keyboard and mouse users get "only this one" with Alt/Option-click or Shift+Enter.
      b.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); onSolo(); } });
      b.addEventListener('click', (e) => { if (e.altKey) { e.stopImmediatePropagation(); onSolo(); } }, { capture: true });
      return b;
    };
    this.data.domains.forEach((d, k) => {
      box.append(chip(
        [glyph(k, { size: 18 }), h('span', { class: 'c-name', text: d.name }), h('span', { class: 'n', text: String(counts.get(k) ?? 0) })],
        !hd.has(d.id),
        () => this.toggleHidden('hiddenDomains', d.id),
        () => this.solo('hiddenDomains', d.id, this.data.domains.map((x) => x.id)),
        `${d.name}: tap to show or hide; long-press or Alt-click to show only this domain`,
      ));
    });
    box.append(h('span', { class: 'chip-sep', 'aria-hidden': 'true' }));
    for (const st of STAGES) {
      box.append(chip(
        [glyph(0, { stage: st, size: 18, color: '#c9d1de', shape: 'circle' }), h('span', { class: 'c-name', text: STAGE_LABEL[st] }), h('span', { class: 'n', text: String(stageCounts[st]) })],
        !hs.has(st),
        () => this.toggleHidden('hiddenStages', st),
        () => this.solo('hiddenStages', st, STAGES),
        `${STAGE_LABEL[st]}: tap to show or hide; long-press or Alt-click to show only this stage`,
      ));
    }
  }

  toggleHidden(key, id) {
    const set = new Set(this.settings[key]);
    if (set.has(id)) set.delete(id); else set.add(id);
    this.setSetting(key, [...set]);
  }

  solo(key, id, all) {
    const hidden = this.settings[key];
    const isSolo = hidden.length === all.length - 1 && !hidden.includes(id);
    this.setSetting(key, isSolo ? [] : all.filter((x) => x !== id));
  }

  updateBanner() {
    const b = this.el.banner;
    if (!this.rip) {
      b.hidden = true;
      this.el.app.classList.remove('has-banner');
      return;
    }
    this.el.app.classList.add('has-banner');
    const r = this.rip.result;
    const g = this.graph;
    const isDep = this.rip.source.type === 'dep';
    const name = isDep ? g.depById.get(this.rip.source.id)?.name : g.nodes[this.rip.source.index].app.name;
    const total = r.affected + (isDep ? r.layers[0].length : 0);
    const parts = [];
    for (let d = isDep ? 0 : 1; d < r.layers.length; d++) {
      if (r.layers[d].length) parts.push(`${r.layers[d].length} ${isDep && d === 0 ? 'direct users' : ORDINAL[d]}`);
    }
    clear(b).append(
      h('span', { class: 'ripple-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'b-text' }, h('b', { text: name }), ` ripple: ${plural(total, 'app')}`, parts.length && this.camera.w > 520 ? ` · ${parts.join(' · ')}` : ''),
      h('button', { type: 'button', 'aria-label': 'Hide ripple', onclick: () => (isDep ? this.clearSelection() : this.clearRipple()) }, icon('close')),
    );
    b.className = 'banner glass';
    b.hidden = false;
  }

  // ── Search ───────────────────────────────────────────────────

  bindSearch() {
    const { q, qClear, results } = this.el;
    q.addEventListener('input', () => this.setQuery(q.value));
    q.addEventListener('focus', () => { if (this.query) this.showResults(); });
    q.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== q) this.hideResults(); }, 180));
    q.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const n = Math.min(this.results.length, 8);
        if (!n) return;
        this.showResults();
        let a = this.activeResult + (e.key === 'ArrowDown' ? 1 : -1);
        if (a >= n) a = -1;
        if (a < -1) a = n - 1;
        this.activeResult = a;
        this.renderResults();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (this.activeResult >= 0) this.chooseResult(this.results[this.activeResult].i);
        else if (this.results.length === 1) this.chooseResult(this.results[0].i);
        else if (this.results.length > 1) {
          this.hideResults();
          q.blur();
          this.fitToNodes(this.results.map((r) => r.i));
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (this.query) this.setQuery('');
        else q.blur();
      }
    });
    qClear.addEventListener('click', () => {
      this.setQuery('');
      q.focus();
    });
    results.addEventListener('pointerdown', (e) => e.preventDefault()); // keep focus in the field
  }

  setQuery(text) {
    const { q, qCount, qClear } = this.el;
    this.query = text;
    if (q.value !== text) q.value = text;
    const trimmed = text.trim();
    qClear.hidden = !text;
    if (!trimmed) {
      this.matches = null;
      this.results = [];
      qCount.textContent = '';
      this.hideResults();
      this.request();
      return;
    }
    const res = search(this.index, trimmed);
    this.results = res.results.filter((r) => this.active[r.i]);
    const mask = new Uint8Array(this.graph.nodes.length);
    for (const r of this.results) mask[r.i] = 1;
    this.matches = mask;
    this.activeResult = -1;
    qCount.textContent = this.results.length === 1 ? '1 app' : `${this.results.length} apps`;
    if (document.activeElement === q) this.showResults();
    this.say(`${plural(this.results.length, 'app')} match.`);
    this.request();
  }

  showResults() {
    this.renderResults();
    this.el.results.hidden = false;
    this.el.results.className = 'results glass';
    this.el.q.setAttribute('aria-expanded', 'true');
  }

  hideResults() {
    this.el.results.hidden = true;
    this.el.q.setAttribute('aria-expanded', 'false');
  }

  renderResults() {
    const ul = clear(this.el.results);
    if (!this.results.length) {
      ul.append(h('li', { class: 'r-empty', role: 'option', 'aria-disabled': 'true', text: 'No apps match. Try a dataset, a domain, or is:building.' }));
      return;
    }
    const top = this.results.slice(0, 8);
    top.forEach((r, k) => {
      const nd = this.graph.nodes[r.i];
      const li = h('li', { role: 'option', id: `res-${k}`, 'aria-selected': String(k === this.activeResult) },
        glyph(nd.domain, { stage: nd.app.stage, size: 22 }),
        h('span', { class: 'r-text' },
          h('span', { class: 'r-name', text: nd.app.name }),
          h('span', { class: 'r-why', text: r.why ?? this.data.domains[nd.domain]?.name }),
        ),
      );
      li.addEventListener('click', () => this.chooseResult(r.i));
      ul.append(li);
    });
    if (this.results.length > top.length) {
      ul.append(h('li', { class: 'r-empty', role: 'option', 'aria-disabled': 'true', text: `${this.results.length - top.length} more highlighted on the map. Press Enter to fit them all.` }));
    }
    this.el.q.setAttribute('aria-activedescendant', this.activeResult >= 0 ? `res-${this.activeResult}` : '');
  }

  chooseResult(i) {
    this.hideResults();
    if (this.coarsePointer) this.el.q.blur();
    this.select(i, { focus: true });
  }

  // ── Sheet ────────────────────────────────────────────────────

  bindSheet() {
    const { grip, sheet } = this.el;
    let startY = 0, dragging = false, moved = 0;
    grip.addEventListener('pointerdown', (e) => {
      dragging = true;
      moved = 0;
      startY = e.clientY;
      grip.setPointerCapture(e.pointerId);
    });
    grip.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      moved = e.clientY - startY;
      sheet.style.transform = `translateY(${Math.max(-12, moved) * 0.6}px)`;
    });
    const end = () => {
      if (!dragging) return;
      dragging = false;
      sheet.style.transform = '';
      const size = sheet.dataset.size;
      const up = { mini: 'peek', peek: 'full', full: 'full' };
      const down = { full: 'peek', peek: 'mini', mini: null };
      if (Math.abs(moved) < 6) this.setSheetSize(size === 'full' ? 'mini' : up[size]);
      else if (moved < -30) this.setSheetSize(moved < -160 ? 'full' : up[size]);
      else if (moved > 40) {
        const next = moved > 200 ? null : down[size];
        if (next) this.setSheetSize(next);
        else this.closeSheet();
      }
    };
    grip.addEventListener('pointerup', end);
    grip.addEventListener('pointercancel', end);

    // In the mini sheet, a swipe on the content expands it instead of scrolling.
    let sy = null;
    this.el.sheetBody.addEventListener('pointerdown', (e) => { sy = sheet.dataset.size === 'mini' && !this.mqWide.matches ? e.clientY : null; });
    this.el.sheetBody.addEventListener('pointermove', (e) => {
      if (sy === null) return;
      if (sy - e.clientY > 12) { sy = null; this.setSheetSize('peek'); }
      else if (e.clientY - sy > 24) { sy = null; this.closeSheet(); }
    });
    this.el.sheetBody.addEventListener('wheel', (e) => { if (sheet.dataset.size === 'mini' && e.deltaY > 0 && !this.mqWide.matches) this.setSheetSize('peek'); }, { passive: true });
  }

  setSheetSize(size) {
    this.el.sheet.dataset.size = size;
    this.el.app.classList.toggle('sheet-full', size === 'full');
    this.el.grip.setAttribute('aria-label', size === 'full' ? 'Shrink panel' : 'Expand panel');
    this.el.grip.setAttribute('aria-expanded', String(size !== 'mini'));
  }

  openSheet(mode, arg = null) {
    const changed = mode !== this.sheetMode;
    this.sheetMode = mode;
    this.sheetArg = arg;
    const { sheet, sheetBody } = this.el;
    clear(sheetBody).append(this.panelFor(mode, arg));
    if (changed || sheet.hidden) {
      sheetBody.scrollTop = 0;
      this.setSheetSize(mode === 'list' || mode === 'settings' ? 'full' : 'mini');
    }
    sheet.hidden = false;
    sheet.classList.remove('closing');
    sheet.setAttribute('aria-label', mode === 'list' ? 'Apps' : mode === 'settings' ? 'Layers and physics' : 'Details');
    this.el.app.classList.add('sheet-open');
    this.updateDock();
  }

  panelFor(mode, arg) {
    if (mode === 'app') return appPanel(this, arg);
    if (mode === 'dep') return depPanel(this, arg);
    if (mode === 'list') return listPanel(this);
    return settingsPanel(this);
  }

  refreshSheet() {
    if (!this.sheetMode || this.el.sheet.hidden) return;
    if (this.sheetMode === 'app' && (this.sheetArg >= this.graph.nodes.length || !this.active[this.sheetArg])) return this.closeSheet();
    if (this.sheetMode === 'dep' && !this.graph.depById.has(this.sheetArg)) return this.closeSheet();
    const body = this.el.sheetBody;
    const top = body.scrollTop;
    const focusId = document.activeElement && body.contains(document.activeElement) ? document.activeElement.id : null;
    clear(body).append(this.panelFor(this.sheetMode, this.sheetArg));
    body.scrollTop = top;
    if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  }

  hideSheet() {
    this.sheetMode = null;
    this.sheetArg = null;
    this.el.sheet.hidden = true;
    this.el.app.classList.remove('sheet-open', 'sheet-full');
    this.updateDock();
  }

  closeSheet() {
    const mode = this.sheetMode;
    this.hideSheet();
    if (mode === 'app' || mode === 'dep') this.clearSelection();
    this.el.canvas.focus({ preventScroll: true });
  }

  // ── Settings ─────────────────────────────────────────────────

  setSetting(key, value, { live = false } = {}) {
    this.settings[key] = value;
    if (!live) this.store.save();
    switch (key) {
      case 'rippleMode':
        this.updateDock();
        if (!value && this.rip?.source.type === 'app') this.clearRipple();
        else if (value && this.selected >= 0 && !this.rip) this.startRipple({ type: 'app', index: this.selected });
        if (this.sheetMode === 'settings') this.refreshSheet();
        break;
      case 'rippleDepth':
      case 'rippleMin':
        this.reachCache = null;
        if (this.rip) this.startRipple(this.rip.source, { quiet: true });
        this.refreshSheet();
        break;
      case 'cluster':
      case 'charge':
      case 'linkDistance':
      case 'gravity':
        this.applyPhysics();
        this.heat(live ? 0.25 : 0.5);
        break;
      case 'edgeKinds':
        this.rebuildEdges();
        break;
      case 'hiddenDomains':
      case 'hiddenStages':
        this.applyFilters();
        break;
      case 'hud':
        this.el.hud.hidden = !value;
        break;
      default:
        break;
    }
    this.request();
  }

  // ── Keyboard ─────────────────────────────────────────────────

  bindKeys() {
    window.addEventListener('keydown', (e) => {
      const t = e.target;
      const typing = t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        this.el.q.focus();
        this.el.q.select();
        return;
      }
      if (e.key === 'Escape') {
        if (typing && t !== this.el.q) { t.blur(); return; }
        if (!this.el.results.hidden) return this.hideResults();
        if (this.query) return this.setQuery('');
        if (this.sheetMode) return this.closeSheet();
        if (this.rip || this.selected >= 0) return this.clearSelection();
        return;
      }
      if (typing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (this.host && /^[nN1-5]$/.test(e.key) && this.host.key?.(e.key)) { e.preventDefault(); return; }
      const onButton = t instanceof HTMLButtonElement || (t instanceof HTMLElement && t.closest('button, a, summary, [role="switch"], tr'));
      const pan = 70;
      switch (e.key) {
        case 'r': case 'R': this.reheat(); break;
        case ' ':
          if (onButton) return;
          e.preventDefault();
          this.toggleFreeze();
          break;
        case '0': this.autoFit = false; this.fitView(true); break;
        case 'p': case 'P': this.btn.ripple.click(); break;
        case 'l': case 'L': this.btn.list.click(); break;
        case ',': this.btn.more.click(); break;
        case '+': case '=': this.zoomBy(1.3); break;
        case '-': case '_': this.zoomBy(1 / 1.3); break;
        case 'ArrowLeft': case 'ArrowRight': case 'ArrowUp': case 'ArrowDown': {
          if (onButton && t !== this.el.canvas) return;
          e.preventDefault();
          const dx = e.key === 'ArrowLeft' ? pan : e.key === 'ArrowRight' ? -pan : 0;
          const dy = e.key === 'ArrowUp' ? pan : e.key === 'ArrowDown' ? -pan : 0;
          this.camera.animateTo({ x: this.camera.x + dx, y: this.camera.y + dy, k: this.camera.k }, this.reducedMotion ? 0 : 160);
          this.autoFit = false;
          this.request();
          break;
        }
        default:
          return;
      }
    });
  }

  // ── System: resize, visibility, hash, offline ─────────────────

  bindSystem() {
    new ResizeObserver(() => this.resize()).observe(this.el.app);
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.saveLayout();
        this.store.save(true);
      } else this.request();
    });
    window.addEventListener('pagehide', () => {
      this.saveLayout();
      this.store.save(true);
    });
    window.addEventListener('hashchange', () => this.applyHash());
    window.addEventListener('online', () => this.toast('Back online'));
    window.addEventListener('offline', () => this.toast('Offline. Everything here still works.'));
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.installPrompt = e;
      if (this.sheetMode === 'settings') this.refreshSheet();
    });
    window.addEventListener('appinstalled', () => {
      this.installPrompt = null;
      this.toast('Installed. Open it from your home screen.');
    });
  }

  applyHash() {
    let id = '';
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }
    if (!id) return;
    const nd = this.graph.byId.get(id);
    if (nd && this.active[nd.index] && this.selected !== nd.index) this.select(nd.index, { focus: true });
  }

  setHash(id) {
    try {
      const url = id ? `#${encodeURIComponent(id)}` : location.pathname + location.search;
      if ((id ? `#${id}` : '') !== decodeURIComponent(location.hash)) history.replaceState(null, '', url);
    } catch {
      /* sandboxed frames may refuse history access */
    }
  }

  registerServiceWorker() {
    // In a sandboxed frame even reading navigator.serviceWorker can throw.
    try {
      this._registerServiceWorker();
    } catch {
      this.swState = 'unsupported';
    }
  }

  _registerServiceWorker() {
    if (this.host) {
      // The board page owns the service worker, which caches both views.
      this.swState = this.host.offlineState?.() ?? 'unsupported';
      return;
    }
    if (!('serviceWorker' in navigator) || !/^https?:$/.test(location.protocol)) {
      this.swState = 'unsupported';
      return;
    }
    navigator.serviceWorker
      .register('../sw.js') // Slipway's worker, which precaches this map too
      .then((reg) => {
        this.swState = navigator.serviceWorker.controller || reg.active ? 'ready' : 'installing';
        reg.addEventListener('updatefound', () => {
          const w = reg.installing;
          w?.addEventListener('statechange', () => {
            if (w.state !== 'installed') return;
            if (navigator.serviceWorker.controller) {
              this.toast('A new version is ready', { action: { label: 'Reload', fn: () => { this.wantReload = true; w.postMessage('skip-waiting'); } }, ms: 12000 });
            } else {
              this.swState = 'ready';
              this.toast('Saved for offline use');
              if (this.sheetMode === 'settings') this.refreshSheet();
            }
          });
        });
      })
      .catch(() => {
        this.swState = 'unsupported';
      });
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (this.wantReload) location.reload();
    });
  }

  offlineLine() {
    const st = this.stats();
    return `${st.apps} apps · ${st.links} links · ${st.deps} deps`;
  }

  offlineDetail() {
    if (this.host) this.swState = this.host.offlineState?.() ?? 'unsupported';
    const kept = this.host ? 'Your layout, pins and settings are saved on this device; apps, stages and progress are saved with the board.' : 'Your layout, pins, stage edits and settings are saved on this device.';
    const store = this.store.available ? kept : 'This browser blocks storage here, so changes last until the page closes.';
    if (this.swState === 'ready') return `Saved for offline use: the app opens and works without a connection. ${store}`;
    if (this.swState === 'installing') return `Saving for offline use… ${store}`;
    if (this.swState === 'unsupported') return `Offline install isn't available in this view; open the app from its own address to install it. ${store}`;
    return store;
  }

  async install() {
    const p = this.installPrompt;
    if (!p) return;
    this.installPrompt = null;
    try {
      p.prompt();
      await p.userChoice;
    } catch {
      /* dismissed */
    }
    this.refreshSheet();
  }

  // ── Feedback ─────────────────────────────────────────────────

  toast(text, { action = null, ms = 2600 } = {}) {
    const t = this.el.toast;
    clearTimeout(this.toastTimer);
    clear(t).append(h('span', { text }));
    if (action) {
      t.append(h('button', { class: 'btn small primary', type: 'button', onclick: () => { t.hidden = true; action.fn(); } }, action.label));
    }
    t.hidden = false;
    // Restart the entrance animation.
    t.style.animation = 'none';
    void t.offsetWidth;
    t.style.animation = '';
    this.toastTimer = setTimeout(() => { t.hidden = true; }, ms);
  }

  say(text) {
    this.el.announce.textContent = text;
  }
}

function start() {
  try {
    window.__brainmap = new App();
  } catch (err) {
    console.error(err);
    const p = document.createElement('p');
    p.className = 'noscript';
    p.textContent = 'Something went wrong drawing the map. Reload to try again.';
    document.getElementById('app')?.append(p);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
else start();
