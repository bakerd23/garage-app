// Builds a manuals pack: runs the app locally, uploads each PDF through the real Manuals page
// (so the text is read and indexed exactly as on a phone), then saves the pack file.
//
//   node tools/make-pack.mjs <folder of PDFs> <output.json>
//
// PDFs are named "<Car>-<anything>.pdf"; the first word picks the car (e.g. "Arnold-2018-Ford-Flex-Owners-Manual.pdf").
// The title shown in the app comes from the rest of the name. The pack holds the manufacturers' manuals,
// so keep it out of the public repo: it is meant for loading on one person's device.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { readdirSync, writeFileSync, statSync } from 'node:fs';
import { join, resolve, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const [dir, out] = process.argv.slice(2).map(p => p && resolve(p));
if (!dir || !out) { console.error('usage: node tools/make-pack.mjs <pdf folder> <output.json>'); process.exit(1); }
const root = fileURLToPath(new URL('..', import.meta.url));
const port = 4190 + Math.floor(Math.random() * 9);
const srv = spawn(process.execPath, ['tests/serve.js', String(port)], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));

const files = readdirSync(dir).filter(f => /\.pdf$/i.test(f)).sort();
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  page.on('pageerror', e => console.error('page error:', e.message));
  await page.addInitScript(() => localStorage.setItem('garage-welcomed', '1'));
  await page.goto(`http://localhost:${port}/#manuals`);
  await page.waitForFunction(() => window.__garage?.ready && window.__garage.S.ready);
  for (const f of files) {
    const [car, ...rest] = basename(f, '.pdf').split('-');
    const title = rest.join(' ').replace(/Owners Manual/i, "Owner's Manual");
    const vid = await page.evaluate(n => window.__garage.S.vehicles.find(v => v.name.toLowerCase() === n.toLowerCase())?.id, car);
    if (!vid) throw Error(`No car named ${car} for ${f}`);
    await page.selectOption('#mf-vehicle', vid);
    await page.fill('#mf-title', title);
    await page.setInputFiles('#mf-file', join(dir, f));
    await page.click('#manForm button.pri');
    await page.waitForFunction(() => /^Done|failed|not a PDF|Invalid/i.test(document.querySelector('#mfMsg')?.textContent || ''), null, { timeout: 600000 });
    const msg = await page.textContent('#mfMsg');
    console.log(`${car}: ${title} (${(statSync(join(dir, f)).size / 1048576).toFixed(1)} MB) -> ${msg}`);
    if (!/^Done/.test(msg)) throw Error(msg);
  }
  const pack = await page.evaluate(() => window.__garage.db.exportPack());
  writeFileSync(out, pack);
  console.log(`Pack saved: ${out} (${(pack.length / 1048576).toFixed(1)} MB)`);
} finally { await browser.close(); srv.kill(); }
