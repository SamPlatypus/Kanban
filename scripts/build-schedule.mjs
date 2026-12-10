// Build the Schedule view: Team Scheduler (schedule/, Kotlin + Compose) compiled to
// WebAssembly, copied to www/schedule/, and listed in the service worker's precache.
//   npm run build:schedule             → Gradle build, then copy
//   npm run build:schedule -- --copy   → copy the last Gradle build only
//
// Needs JDK 17 or later; Gradle downloads Kotlin, Compose, Node.js and Binaryen itself.
// www/ has no build step of its own (it is what GitHub Pages and the APK ship), so the
// output is committed: run this after changing anything under schedule/.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PROJECT = join(ROOT, 'schedule');
const DIST = join(PROJECT, 'app/build/dist/wasmJs/productionExecutable');
const OUT = join(ROOT, 'www/schedule');
const SW = join(ROOT, 'www/sw.js');
/** What the page needs: the page, the loader, its WebAssembly modules and their licences (no source map). */
const SHIPPED = (f) => f === 'index.html' || f === 'schedule.js' || f === 'schedule.js.LICENSE.txt' || f.endsWith('.wasm');
export const SW_START = '  // Schedule (Team Scheduler, compiled to WebAssembly): written by npm run build:schedule';
export const SW_END = '  // end of Schedule';

/** Put the files under www/schedule/ in the service worker's precache list. */
export function listInServiceWorker(sw, files) {
  const start = sw.indexOf(SW_START);
  const end = sw.indexOf(SW_END);
  if (start < 0 || end < start) throw new Error(`sw.js: the Schedule block (${SW_START.trim()} … ${SW_END.trim()}) is missing`);
  const lines = files.map((f) => `  'schedule/${f}',\n`).join('');
  return sw.slice(0, start) + SW_START + '\n' + lines + sw.slice(end);
}

function main() {
  if (!process.argv.includes('--copy')) {
    const gradlew = process.platform === 'win32' ? 'gradlew.bat' : './gradlew';
    execFileSync(gradlew, [':app:wasmJsBrowserDistribution', '--console=plain'], { cwd: PROJECT, stdio: 'inherit', shell: process.platform === 'win32' });
  }
  if (!existsSync(join(DIST, 'schedule.js'))) throw new Error(`No build in ${DIST}: run without --copy`);
  const files = readdirSync(DIST).filter(SHIPPED).sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const f of files) cpSync(join(DIST, f), join(OUT, f));
  writeFileSync(SW, listInServiceWorker(readFileSync(SW, 'utf8'), files));
  console.log(`www/schedule/: ${files.join(', ')}`);
  console.log('Listed in www/sw.js. Bump VERSION there (and APP_VERSION) when you release.');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
