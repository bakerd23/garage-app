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
  await page.goto('/#ask');
  await expect(page.locator('#v-ask [data-nokey]')).toBeVisible();
  await expect(page.locator('#askSend')).toBeDisabled();
  await page.reload(); await expect(page.locator('#welcome')).toBeHidden();
  expect(errors).toEqual([]);
});
