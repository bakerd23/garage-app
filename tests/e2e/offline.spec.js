// In a garage with no signal: the app opens, manuals, records and FORScan work, and the AI says plainly that it can't.
import { test, expect } from '@playwright/test';
import { boot, makePdf, MANUAL_PAGES } from './helpers.js';
test.use({ serviceWorkers: 'allow' });

const OFFLINE = 'No internet connection, so the AI can\'t answer right now.';
test('with no connection everything but the AI works, and the AI says so at once', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('garage-sw', '1'));
  await boot(page, { key: true, provider: 'gemini', hash: 'manuals' });
  await page.selectOption('#mf-vehicle', { label: 'Arnold · 2018 Flex' }); await page.uncheck('#mf-auto');
  await page.setInputFiles('#mf-file', { name: 'flex.pdf', mimeType: 'application/pdf', buffer: makePdf(MANUAL_PAGES) }); await page.click('#manForm button.pri');
  await expect(page.locator('#manList')).toContainText('6 pages');
  await page.evaluate(() => navigator.serviceWorker.ready); await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await context.setOffline(true);
  await page.goto('/#garage'); await page.reload(); await page.waitForFunction(() => window.__garage?.ready); // opens from the phone's own copy
  await expect(page.locator('#status')).toContainText('No internet connection'); await expect(page.locator('.carcard')).toHaveCount(6);
  await page.goto('/#manuals'); await expect(page.locator('#mvOf')).toHaveText('of 6'); await page.fill('#mvFind', 'lug nut'); await expect(page.locator('#mvHits')).toContainText('2');
  await page.goto('/#log'); await page.selectOption('#lf-vehicle', { index: 1 }); await page.fill('#lf-title', 'Oil change'); await page.click('#lfSave'); await expect(page.locator('#logList')).toContainText('Oil change');
  await page.goto('/#forscan'); await expect(page.locator('#fsAuto')).toContainText('running lean'); await page.setInputFiles('#fsFile', { name: 'drive.csv', mimeType: 'text/csv', buffer: Buffer.from('Time(ms);RPM(1/min);ECT(°C)\n0;750,5;88\n100;;88,5\n200;760;', 'latin1') }); await expect(page.locator('#fsChans')).toContainText('°C');
  const t0 = Date.now(); await page.click('#fsAnalyze'); await expect(page.locator('#fsAiOut')).toContainText(OFFLINE);
  await page.goto('/#ask'); await page.fill('#askIn', 'What oil?'); await page.click('#askSend'); await expect(page.locator('#msgs')).toContainText(OFFLINE); expect(Date.now() - t0).toBeLessThan(6000);
  await context.setOffline(false); await expect(page.locator('#status')).toBeHidden();
});

test('one bar of signal: a request that hangs is given up on once nothing else gets through either', async ({ page }) => {
  await boot(page, { key: true, provider: 'gemini', hash: 'ask' });
  await page.evaluate(async () => { const ai = await import('./js/ai.js'); ai._net.every = 200; ai._net.wait = 300; });
  let up = true; await page.route(/\?ping=/, r => up ? r.fulfill({ status: 200 }) : new Promise(() => { }));
  await page.route(/streamGenerateContent/, () => new Promise(() => { }));
  await page.fill('#askIn', 'What oil?'); await page.click('#askSend');
  await page.waitForTimeout(1200); await expect(page.locator('#askStop')).toBeVisible(); // slow answer, good connection: keeps waiting
  up = false; await expect(page.locator('#msgs')).toContainText(OFFLINE);
  await expect(page.locator('#askSend')).toBeEnabled();
});

test('larger text applies everywhere, is remembered, and nothing runs off a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); const errors = await boot(page, { hash: 'settings' });
  const size = () => page.evaluate(() => parseFloat(getComputedStyle(document.body).fontSize)); expect(await size()).toBe(16);
  await page.selectOption('#textSel', 'xl'); await page.reload(); await page.waitForFunction(() => window.__garage?.ready); expect(await size()).toBeGreaterThan(21); await expect(page.locator('#textSel')).toHaveValue('xl');
  for (const v of ['garage', 'ask', 'diagnose', 'job', 'live', 'sound', 'forscan', 'manuals', 'memory', 'guide', 'log', 'tools', 'settings', 'about', 'car-' + await page.evaluate(() => window.__garage.S.vehicles[0].id)]) {
    await page.goto('/#' + v); await page.waitForTimeout(100);
    const wide = await page.evaluate(() => [document.documentElement.scrollWidth - innerWidth, ...[...document.querySelectorAll('main>section:not([hidden]) :is(button,.btn,h1,h2,h3,label,p)')].filter(e => e.getClientRects().length && e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.scroll,nav')).map(e => e.id || e.textContent.slice(0, 30))]);
    expect(wide.slice(1), v).toEqual([]); expect(wide[0], v).toBeLessThanOrEqual(1);
  }
  expect(errors).toEqual([]);
});
