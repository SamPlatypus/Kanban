// Synthetic studio for performance testing: n apps over the five sample
// domains, with deps whose popularity follows a power law (a few shared
// libraries, a long tail of niche datasets), like a real portfolio.

import { SAMPLE } from './sample.js';

export function stressDataset(n = 800, seed = 7) {
  let s = seed >>> 0;
  const rand = () => ((s = (Math.imul(1664525, s) + 1013904223) >>> 0) / 4294967296);
  const kinds = ['dataset', 'api', 'library', 'framework'];
  const depCount = Math.max(12, Math.round(n * 0.75)); // ~4 users per dep, like a real portfolio
  const deps = Array.from({ length: depCount }, (_, k) => ({
    id: `dep-${k}`,
    name: `${['Data', 'Feed', 'Kit', 'Engine'][k % 4]} ${k + 1}`,
    kind: kinds[k % 4],
    note: 'Synthetic dependency for the stress test.',
  }));
  const stages = ['planned', 'building', 'done'];
  const apps = Array.from({ length: n }, (_, i) => {
    const domain = SAMPLE.domains[i % SAMPLE.domains.length].id;
    const m = 2 + Math.floor(rand() * 3);
    const set = new Set();
    // Mostly local deps (keeps neighbourhoods), now and then one of the few
    // popular shared ones.
    const popular = Math.max(3, Math.round(depCount * 0.03));
    while (set.size < m) {
      const local = Math.floor((i * (depCount - popular)) / n);
      const pick = rand() < 0.03 ? Math.floor(rand() * popular) : popular + ((local + Math.floor(rand() * 5)) % (depCount - popular));
      set.add(`dep-${pick}`);
    }
    const stage = stages[Math.floor(rand() * 3)];
    return {
      id: `app-${i + 1}`,
      name: `App ${i + 1}`,
      domain,
      stage,
      progress: stage === 'done' ? 100 : stage === 'planned' ? 0 : 10 + Math.floor(rand() * 80),
      platforms: ['Web'],
      started: '',
      updated: '',
      summary: 'Synthetic app for the stress test.',
      next: '',
      deps: [...set],
    };
  });
  return { version: 1, title: `Stress test (${n} apps)`, domains: SAMPLE.domains, deps, apps };
}
