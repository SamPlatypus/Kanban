// Local persistence: settings, stage edits, imported data and the settled
// layout, so the map reopens exactly where you left it, offline.
// Storage can be missing or full (private mode, sandboxed frames): every
// call fails soft and the app works the same, just without memory.

const KEY = 'studio-brain-map/v1';

export const DEFAULT_SETTINGS = Object.freeze({
  rippleMode: true,
  rippleDepth: 3,
  rippleMin: 0.2,
  labels: 'auto',
  cluster: false,
  animateGlow: true,
  hud: false,
  edgeKinds: ['dataset', 'api', 'library', 'framework'],
  hiddenDomains: [],
  hiddenStages: [],
  charge: -150,
  linkDistance: 70,
  gravity: 0.045,
});

function read() {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (!raw) return {};
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

export class Store {
  constructor() {
    const s = read();
    this.settings = { ...DEFAULT_SETTINGS, ...(s.settings && typeof s.settings === 'object' ? s.settings : {}) };
    this.edits = s.edits && typeof s.edits === 'object' ? s.edits : {};
    this.layouts = s.layouts && typeof s.layouts === 'object' ? s.layouts : {};
    this.customData = s.customData && typeof s.customData === 'object' ? s.customData : null;
    this._timer = 0;
    this.available = this._probe();
  }

  _probe() {
    try {
      const k = KEY + ':probe';
      globalThis.localStorage.setItem(k, '1');
      globalThis.localStorage.removeItem(k);
      return true;
    } catch {
      return false;
    }
  }

  save(now = false) {
    clearTimeout(this._timer);
    const write = () => {
      try {
        globalThis.localStorage?.setItem(
          KEY,
          JSON.stringify({ settings: this.settings, edits: this.edits, layouts: this.layouts, customData: this.customData }),
        );
      } catch {
        /* storage full or blocked: keep running without it */
      }
    };
    if (now) write();
    else this._timer = setTimeout(write, 400);
  }

  setSetting(key, value) {
    this.settings[key] = value;
    this.save();
  }

  /** Layout memory is per dataset, so the sample and imported data never collide. */
  layoutFor(datasetKey) {
    return this.layouts[datasetKey] ?? null;
  }

  saveLayout(datasetKey, layout) {
    // Keep at most a few datasets' layouts.
    const keys = Object.keys(this.layouts).filter((k) => k !== datasetKey);
    while (keys.length > 4) delete this.layouts[keys.shift()];
    this.layouts[datasetKey] = layout;
    this.save();
  }

  clearLayout(datasetKey) {
    delete this.layouts[datasetKey];
    this.save();
  }
}

/** Stable short hash of a dataset's ids, used to key its saved layout. */
export function datasetKey(data) {
  const s = data.apps.map((a) => a.id).join('|') + '#' + data.domains.map((d) => d.id).join('|');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return 'd' + (h >>> 0).toString(36);
}
