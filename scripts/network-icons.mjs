// Rasterise the network map's www/network/icons/icon.svg into the PNG sizes its
// manifest and iOS need. Uses Playwright's Chromium (dev-only).
//   node scripts/network-icons.mjs
import { createRequire } from 'node:module';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const dir = fileURLToPath(new URL('../www/network/icons/', import.meta.url));
const svg = await readFile(dir + 'icon.svg', 'utf8');

// Maskable: full-bleed background, artwork inside the 80% safe circle.
const maskable = svg
  .replace('<rect width="512" height="512" rx="112" fill="#0b0e14"/>', '<rect width="512" height="512" fill="#0b0e14"/><g transform="translate(256 256) scale(.74) translate(-256 -256)">')
  .replace('</svg>', '</g></svg>');

const browser = await chromium.launch();
const page = await browser.newPage();
async function shot(markup, size, out, bg = 'transparent') {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:${bg}">${markup.replace('<svg ', `<svg width="${size}" height="${size}" `)}</body></html>`);
  await writeFile(dir + out, await page.screenshot({ omitBackground: bg === 'transparent' }));
  console.log('wrote', out);
}
await shot(svg, 192, 'icon-192.png');
await shot(svg, 512, 'icon-512.png');
await shot(maskable, 512, 'icon-maskable-512.png', '#0b0e14');
// iOS rounds corners itself and shows transparency as black: use the square variant.
await shot(maskable.replace('scale(.74)', 'scale(.9)'), 180, 'apple-touch-icon.png', '#0b0e14');
await browser.close();
