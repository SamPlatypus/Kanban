// Write the combined sample studio (board + network map) to one JSON file:
//   npm run sample            → docs/combined-sample-data.json
//   node scripts/export-sample.mjs path/to/out.json
//
// The file is a Slipway backup: Settings → Restore from backup loads it, and
// the Network view draws the same apps. It is built on a fixed clock
// (REFERENCE_DATE) with seeded ids, so the output only changes when the sample
// or the schema does; tests/sample.test.mjs checks the committed copy is current.
import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const REFERENCE_DATE = '2026-12-10T12:00:00.000Z';
export const OUT = fileURLToPath(new URL('../docs/combined-sample-data.json', import.meta.url));

/** Run fn with Date, crypto.randomUUID and Math.random pinned, in UTC. */
async function pinned(fn) {
  const RealDate = Date;
  const fixed = RealDate.parse(REFERENCE_DATE);
  class FixedDate extends RealDate {
    constructor(...args) { if (args.length) super(...args); else super(fixed); }
    static now() { return fixed; }
  }
  let n = 0;
  const uuid = () => {
    const x = createHash('sha1').update(`slipway-sample-${++n}`).digest('hex');
    return `${x.slice(0, 8)}-${x.slice(8, 12)}-4${x.slice(13, 16)}-a${x.slice(17, 20)}-${x.slice(20, 32)}`;
  };
  let seed = 42;
  const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const saved = { tz: process.env.TZ, uuid: Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID'), random: Math.random };
  process.env.TZ = 'UTC';
  globalThis.Date = FixedDate;
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: uuid, configurable: true, writable: true });
  Math.random = random;
  try {
    return await fn(fixed);
  } finally {
    globalThis.Date = RealDate;
    if (saved.uuid) Object.defineProperty(globalThis.crypto, 'randomUUID', saved.uuid);
    else delete globalThis.crypto.randomUUID;
    Math.random = saved.random;
    if (saved.tz === undefined) delete process.env.TZ;
    else process.env.TZ = saved.tz;
  }
}

/** The combined sample as a Slipway backup object. */
export async function buildSample() {
  return pinned(async () => {
    const { sampleState } = await import('../www/js/seed.js');
    const state = sampleState();
    return { app: 'slipway', exportedAt: REFERENCE_DATE, ...state };
  });
}

/** The backup as written to disk. */
export async function sampleJSON() {
  return JSON.stringify(await buildSample(), null, 2) + '\n';
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const out = process.argv[2] || OUT;
  const text = await sampleJSON();
  writeFileSync(out, text);
  const data = JSON.parse(text);
  console.log(`Wrote ${out}: ${data.apps.length} apps, ${data.domains.length} domains, ${data.deps.length} shared assets.`);
}
