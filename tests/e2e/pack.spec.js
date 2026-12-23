// Manuals pack: made on one device, added on another without replacing anything there.
import { test, expect } from '@playwright/test';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { boot, makePdf, MANUAL_PAGES } from './helpers.js';

const TAURUS_PAGES = [['2011 Taurus Owner Guide'], ['Capacities', 'Engine oil capacity 5.5 quarts with filter.']];

async function upload(page, carName, title, pages) {
  const vid = await page.evaluate(n => window.__garage.S.vehicles.find(v => v.name === n).id, carName);
  await page.selectOption('#mf-vehicle', vid);
  await page.fill('#mf-title', title);
  await page.setInputFiles('#mf-file', { name: title + '.pdf', mimeType: 'application/pdf', buffer: makePdf(pages) });
  await page.click('#manForm button.pri');
  await expect(page.locator('#mfMsg')).toContainText('Done');
}

test('a manuals pack adds manuals to the right cars, keeps what is there, and skips repeats', async ({ browser }) => {
  // Device 1: the giver's computer builds the pack. Pretend it is an older garage where the Taurus was still "Englewood".
  const maker = await browser.newPage();
  const e1 = await boot(maker, { hash: 'manuals' });
  await upload(maker, 'Arnold', "2018 Ford Flex Owner's Manual", MANUAL_PAGES);
  await maker.evaluate(async () => { const { db, S } = window.__garage; const v = S.vehicles.find(x => x.name === 'Inglewood'); await db.put('vehicles', { ...v, name: 'Englewood' }); });
  await upload(maker, 'Englewood', "2011 Ford Taurus Owner's Manual", TAURUS_PAGES);
  await maker.evaluate(async () => { const { db, S } = window.__garage; const a = S.vehicles.find(x => x.name === 'Arnold'); await db.put('specs', { id: a.id, manualId: S.manuals.find(m => m.vehicleId === a.id).id, built: '2026-12-23', groups: [{ title: 'Fluids', items: [{ label: 'Engine oil', value: '6.0 qt' }] }], summary: 'From the pack' }); });
  const pack = await maker.evaluate(() => window.__garage.db.exportPack());
  expect(JSON.parse(pack)).toMatchObject({ app: 'garage', kind: 'manuals-pack', manuals: [{ car: { name: 'Arnold' } }, { car: { name: 'Englewood' } }] });
  const file = join(mkdtempSync(join(tmpdir(), 'pack-')), 'pack.json'); writeFileSync(file, pack);
  expect(e1).toEqual([]);

  // Device 2: Dad's phone, already in use, with a log entry of his own.
  const dad = await browser.newContext();
  const page = await dad.newPage();
  const errors = await boot(page, { hash: 'manuals' });
  await page.evaluate(async () => { const { db, S } = window.__garage; await db.put('services', { id: 's1', vehicleId: S.vehicles[0].id, date: '2026-12-01', title: 'Oil change', category: 'Maintenance' }); });
  await expect(page.locator('#packCard')).toBeVisible();
  await page.setInputFiles('#packIn', file);
  await expect(page.locator('#packMsg')).toContainText("Added 2 manuals: 2018 Ford Flex Owner's Manual (Arnold), 2011 Ford Taurus Owner's Manual (Inglewood).");
  await expect(page.locator('#packCard')).toBeHidden();
  await expect(page.locator('#manList')).toContainText('6 pages');
  const st = await page.evaluate(() => { const { S } = window.__garage; return { services: S.services.length, manuals: S.manuals.map(m => [S.vehicles.find(v => v.id === m.vehicleId).name, m.indexed, m.pages]), spec: S.specs.map(s => [S.vehicles.find(v => v.id === s.id).name, s.summary]) }; });
  expect(st).toEqual({ services: 1, manuals: [['Arnold', true, 6], ['Inglewood', true, 2]], spec: [['Arnold', 'From the pack']] });

  // The manual is searchable and opens straight away, with no reading pass on this device.
  const hits = await page.evaluate(async () => (await import('./js/manuals.js')).searchManuals('engine oil capacity quarts'));
  expect(hits.length).toBeGreaterThan(0);
  await expect(page.locator('#mvTitle')).toContainText('Owner');

  // Loading it again through Settings → Restore adds nothing, asks nothing, and wipes nothing.
  let dialog = false; page.on('dialog', d => { dialog = true; d.dismiss(); });
  await page.goto('/#settings');
  await page.setInputFiles('#bkImport', file);
  await expect(page.locator('#bkMsg')).toContainText('2 were already here.');
  expect(dialog).toBe(false);
  expect(await page.evaluate(() => [window.__garage.S.manuals.length, window.__garage.S.services.length])).toEqual([2, 1]);

  // A file that is not a pack is refused politely.
  await page.goto('/#manuals');
  await page.evaluate(() => { document.getElementById('packCard').hidden = false; });
  await page.setInputFiles('#packIn', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"app":"other"}') });
  await expect(page.locator('#packMsg')).toContainText('not a manuals pack');
  expect(errors).toEqual([]);
  await dad.close();
});
