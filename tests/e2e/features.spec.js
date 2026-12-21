// Feature flows that run without AI: PDF upload/search/viewer, FORScan import and tools, OBD simulator, sound analyzer.
import { test, expect } from '@playwright/test';
import { boot, makePdf, MANUAL_PAGES } from './helpers.js';
import { sampleLog, logToCsv } from '../../js/forscan.js';
import { synthEngine, wavBytes } from '../../js/dsp.js';

test('manual PDF upload, indexing, find-in-manual and viewer page jumps', async ({ page }) => {
  const errors = await boot(page);
  await page.goto('/#manuals');
  await page.selectOption('#mf-vehicle', { index: 1 });
  await page.fill('#mf-title', 'Flex test manual');
  await page.setInputFiles('#mf-file', { name: 'flex.pdf', mimeType: 'application/pdf', buffer: makePdf(MANUAL_PAGES) });
  await page.click('#manForm button.pri');
  await expect(page.locator('#mfMsg')).toContainText('Done: 6 pages are searchable', { timeout: 20000 });
  await expect(page.locator('#manList')).toContainText('Flex test manual');
  await page.locator('[data-openman]').first().click();
  await expect(page.locator('#mvOf')).toHaveText('of 6');
  await page.fill('#mvFind', 'lug nut');
  await expect(page.locator('#mvHits')).toContainText('2');
  await page.locator('#mvHits [data-pg="2"]').click();
  await expect(page.locator('#mvPage')).toHaveValue('2');
  await expect(page.locator('#mvCanvas')).toHaveAttribute('data-page', '2');
  const h = await page.locator('#mvCanvas').evaluate(c => c.height); expect(h).toBeGreaterThan(100);
  // search API used by the assistant
  const hits = await page.evaluate(async () => (await import('/js/manuals.js')).searchManuals('engine oil capacity'));
  expect(hits[0].page).toBe(3); expect(hits[0].text).toContain('6.0 quarts');
  // persists across reload (pages and blob in IndexedDB)
  await page.reload(); await page.waitForFunction(() => window.__garage?.S.ready);
  await page.goto('/#manuals'); await page.locator('[data-openman]').first().click(); await expect(page.locator('#mvOf')).toHaveText('of 6');
  // delete
  await page.locator('[data-delman]').first().click(); await page.locator('[data-delman]').first().click();
  await expect(page.locator('#manList')).toContainText('No manuals yet');
  expect(errors).toEqual([]);
});

test('FORScan: CSV import, offline checks zoom, calculated channel, compare, save and reload', async ({ page }) => {
  const errors = await boot(page);
  await page.goto('/#forscan');
  await expect(page.locator('#fsName')).toContainText('Sample drive');
  await page.setInputFiles('#fsFile', { name: 'drive.csv', mimeType: 'text/csv', buffer: Buffer.from(logToCsv(sampleLog({ n: 5000 }))) });
  await expect(page.locator('#fsName')).toContainText('drive · 5,000 samples');
  await expect(page.locator('#fsChans input')).toHaveCount(9);
  const lean = page.locator('#fsAuto .find', { hasText: 'lean' });
  await expect(lean).toBeVisible(); await lean.click();
  await expect(page.locator('#fsWin')).not.toContainText('Showing 0.0s');
  await page.fill('#fsExpr', 'Total trim = [STFT B1] + [LTFT B1]'); await page.click('#fsDer button');
  await expect(page.locator('#fsDerMsg')).toHaveText('Added.');
  await expect(page.locator('#fsChans')).toContainText('Total trim');
  await page.fill('#fsExpr', 'Bad = [Nope] * 2'); await page.click('#fsDer button'); await expect(page.locator('#fsDerMsg')).toContainText('No channel');
  // drag zoom on the canvas
  await page.click('#fsReset');
  const box = await page.locator('#fsCanvas').boundingBox();
  await page.mouse.move(box.x + box.width * .3, box.y + 30); await page.mouse.down(); await page.mouse.move(box.x + box.width * .5, box.y + 30, { steps: 5 }); await page.mouse.up();
  await expect(page.locator('#fsWin')).not.toContainText('Showing 0.0s');
  await page.click('#fsCmpSample');
  await expect(page.locator('#fsCmpName')).toContainText('Comparing with');
  await expect(page.locator('#fsStats')).toContainText('After avg');
  const png = page.waitForEvent('download'); await page.click('#fsPng'); expect((await png).suggestedFilename()).toMatch(/\.png$/);
  await page.selectOption('#fsVeh', { index: 1 }); await page.click('#fsSave');
  await expect(page.locator('#toast')).toContainText('Saved to Arnold');
  await page.reload(); await page.waitForFunction(() => window.__garage?.S.ready);
  await page.goto('/#forscan'); const opt = await page.locator('#fsSaved option').nth(1).getAttribute('value');
  await page.selectOption('#fsSaved', opt); await expect(page.locator('#fsName')).toContainText('drive');
  await page.setInputFiles('#fsFile', { name: 'junk.csv', mimeType: 'text/csv', buffer: Buffer.from('hello\nthere') });
  await expect(page.locator('#toast')).toContainText('No header row');
  expect(errors).toEqual([]);
});

test('live OBD simulator: gauges, co-pilot callout, read/explain/clear codes, record and save', async ({ page }) => {
  const errors = await boot(page);
  await page.goto('/#live');
  await page.selectOption('#liveScen', 'vacuum');
  await page.click('#liveSim');
  await expect(page.locator('#liveState')).toContainText('Simulator');
  await expect(page.locator('[data-g="rpm"] .gv')).not.toHaveText('—');
  const rpm = Number((await page.locator('[data-g="rpm"] .gv').textContent()).replace(/,/g, '')); expect(rpm).toBeGreaterThan(500);
  await page.click('#liveRec');
  await expect(page.locator('#callouts .callout').first()).toContainText(/lean|vacuum/i, { timeout: 20000 });
  await page.click('#dtcRead');
  await expect(page.locator('#dtcOut')).toContainText('P0171');
  await expect(page.locator('#dtcOut')).toContainText('System too lean (Bank 1)');
  await expect(page.locator('#dtcOut')).toContainText('P0174');
  page.once('dialog', d => d.accept()); await page.click('#dtcClear');
  await expect(page.locator('#dtcOut')).toContainText('No trouble codes');
  await page.click('#liveRec');
  await page.selectOption('#liveVeh', { index: 1 }); await page.click('#liveSave');
  await expect(page.locator('#liveRecMsg')).toContainText('Saved to Arnold');
  await page.click('#liveStop'); await expect(page.locator('#liveState')).toContainText('Disconnected');
  await page.locator('#liveRecMsg a').click(); await expect(page.locator('#fsName')).toContainText('Live recording');
  expect(errors).toEqual([]);
});

test('sound analyzer: demo sound and an uploaded WAV produce peaks matched to engine orders', async ({ page }) => {
  const errors = await boot(page);
  await page.goto('/#sound');
  await page.click('#sndDemo');
  await expect(page.locator('#sndPeaks')).toContainText('firing frequency');
  await expect(page.locator('#sndPeaks')).toContainText(/belt squeal|bearing/);
  const sig = synthEngine({ rpm: 1500, cylinders: 4, sampleRate: 22050, seconds: 2 });
  await page.fill('#sndRpm', '1500'); await page.fill('#sndCyl', '4');
  await page.setInputFiles('#sndFile', { name: 'idle.wav', mimeType: 'audio/wav', buffer: Buffer.from(wavBytes(sig, 22050)) });
  await expect(page.locator('#sndMsg')).toContainText('idle.wav');
  await expect(page.locator('#sndPeaks')).toContainText('50'); // 1500 rpm, 4 cyl -> 50 Hz firing
  expect(errors).toEqual([]);
});
