// Every page renders at phone and desktop width, in light and dark, without console errors or horizontal overflow.
import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

const VIEWS = ['garage', 'ask', 'diagnose', 'job', 'live', 'sound', 'forscan', 'manuals', 'log', 'tools', 'settings', 'about'];
for (const scheme of ['light', 'dark']) {
  test(`all pages render (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const errors = await boot(page);
    for (const v of VIEWS) {
      await page.goto('/#' + v);
      await expect(page.locator('#v-' + v)).toBeVisible();
      await expect(page.locator(`nav a[data-v="${v}"]`)).toHaveClass(/on/);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, v + ' has horizontal overflow').toBeLessThanOrEqual(1);
    }
    // a car page too
    await page.goto('/#garage'); await page.locator('.carcard').first().click();
    await expect(page.locator('#carName')).toHaveText('Arnold');
    for (const tab of ['specs', 'history', 'profile', 'overview']) { await page.click(`#carTabs [data-tab="${tab}"]`); await expect(page.locator(`[data-pane="${tab}"]`)).toBeVisible(); }
    expect(errors).toEqual([]);
  });
}

test('seed data, gift note on first open, and no-key prompts', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto('/');
  await expect(page.locator('#welcome')).toBeVisible();
  await expect(page.locator('#wTitle')).toHaveText('Merry Christmas, Dad');
  await expect(page.locator('#wMsg')).toContainText('Arnold, Eastwood, Golfball, Frenchy, Zorro and Englewood');
  await page.click('#wGo');
  await expect(page.locator('#welcome')).toBeHidden();
  await expect(page.locator('.carcard')).toHaveCount(6);
  await expect(page.locator('.carcard .nm')).toHaveText(['Arnold', 'Eastwood', 'Golfball', 'Frenchy', 'Zorro', 'Englewood']);
  await expect(page.locator('.carcard').nth(3)).toContainText('year?');
  await expect(page.locator('.carcard').nth(4)).toContainText('2013 Ford Edge');
  const cars = await page.evaluate(() => Object.fromEntries(window.__garage.S.vehicles.map(v => [v.name, v.color])));
  expect(cars).toEqual({ Arnold: '#7d8389', Eastwood: '#f2f1ec', Golfball: '#f2f1ec', Frenchy: '#f2c318', Zorro: '#1c1c1c', Englewood: '#f2f1ec' });
  await page.goto('/#ask');
  await expect(page.locator('#v-ask [data-nokey]')).toBeVisible();
  await expect(page.locator('#askSend')).toBeDisabled();
  await page.reload(); await expect(page.locator('#welcome')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a garage set up before the car facts were known picks them up, keeping his own edits', async ({ page }) => {
  const errors = await boot(page);
  // Turn this into an old garage: original placeholders, except a color he changed himself.
  await page.evaluate(async () => {
    const { db, S } = window.__garage;
    const old = { Arnold: { color: '#2f3e4e' }, Eastwood: { color: '#8a1e1e' }, Golfball: { color: '#e9e7e1' }, Frenchy: { color: '#b9b09a' }, Zorro: { year: '' }, Englewood: { color: '#123456' } };
    for (const v of S.vehicles) await db.put('vehicles', { ...v, ...old[v.name] });
    const { seedRev, ...rest } = S.settings; await db.put('settings', rest);
  });
  await page.reload();
  await page.waitForFunction(() => window.__garage?.ready && window.__garage.S.ready);
  const got = await page.evaluate(() => Object.fromEntries(window.__garage.S.vehicles.map(v => [v.name, [v.year, v.color]])));
  expect(got.Arnold[1]).toBe('#7d8389');
  expect(got.Eastwood[1]).toBe('#f2f1ec');
  expect(got.Frenchy[1]).toBe('#f2c318');
  expect(got.Zorro[0]).toBe(2013);
  expect(got.Englewood[1]).toBe('#123456');
  expect(await page.evaluate(() => window.__garage.S.settings.seedRev)).toBe(2);
  expect(errors).toEqual([]);
});
