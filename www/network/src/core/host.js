// Board host. When the map runs inside Slipway (the board app), the page that
// frames it exposes window.slipwayNetwork: the board's apps as a map dataset,
// change notifications, and a way to write stage and progress back. The map
// then shows the board's data instead of its own sample, so both views share
// one source of truth. Opened on its own (/network/), there is no host and the
// map works exactly as before.

/**
 * @typedef {object} BoardHost
 * @property {() => object} dataset  the board's apps as { title, domains, deps, apps }
 * @property {(fn: () => void) => () => void} subscribe  fn runs after every board change; returns unsubscribe
 * @property {(id: string, stage: string) => Promise<boolean>} setStage  move the app's card; false if the user cancelled
 * @property {(id: string, progress: number) => void} setProgress  manual progress for an app in progress
 * @property {() => number} clearProgress  drop every manual progress value; returns how many there were
 * @property {(data: object) => { added: number, updated: number }} importDataset  merge a validated dataset into the board
 * @property {(id: string) => void} openDetails  open the app's page on the board
 * @property {() => string|null} takeReveal  an app the board asked the map to show, once
 * @property {() => string} offlineState  'ready' | 'installing' | 'unsupported'
 * @property {(key: string) => boolean} key  board shortcuts (N, 1–5) typed while the map has focus
 */

/** @returns {BoardHost|null} */
export function boardHost(win = globalThis.window) {
  try {
    if (!win || win.parent === win) return null;
    const host = win.parent.slipwayNetwork;
    return host && typeof host.dataset === 'function' && typeof host.subscribe === 'function' ? host : null;
  } catch {
    return null; // framed by another origin: run on our own
  }
}

/** Everything that decides the graph's shape: ids, domains, deps. Names, stages and progress don't. */
export function shapeKey(data) {
  return JSON.stringify([
    data.domains.map((d) => d.id),
    data.deps.map((d) => [d.id, d.kind]),
    data.apps.map((a) => [a.id, a.domain, a.deps]),
  ]);
}
