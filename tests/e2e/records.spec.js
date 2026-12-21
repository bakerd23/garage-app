// Records: IndexedDB persistence across reloads, the log form, reminders, tools, VIN check, backup and restore, exports.
import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { boot } from './helpers.js';

test('log entry, reminder completion and tools persist across reloads', async ({ page }) => {
  const errors = await boot(page);
  await page.goto('/#garage'); await page.locator('.carcard', { hasText: 'Arnold' }).click();
  await page.click('#remStd');
  await expect(page.locator('#carRem .item')).toHaveCount(9);
  await page.click('#carLog');
  await expect(page.locator('#v-log')).toBeVisible();
  await page.fill('#lf-mileage', '98450');
  await page.fill('#lf-title', 'Oil and filter change');
  await page.fill('#lf-parts', 'Oil filter | FL-500S | 9.99\nMotorcraft 5W-20 6 qt | | 32.00');
  await page.locator('#lf-rems label', { hasText: 'Oil and filter change' }).locator('input').check();
  await page.click('#lfSave');
  await expect(page.locator('#toast')).toContainText('Saved to Arnold');
  await page.goto('/#tools'); await page.fill('#tf-name', 'Test light, Feeler gauges'); await page.click('#toolForm button.pri');
  await expect(page.locator('#toolOwn')).toContainText('Feeler gauges');
  await page.reload(); await page.waitForFunction(() => window.__garage?.S.ready);
  await page.goto('/#log');
  await expect(page.locator('#logList')).toContainText('Oil and filter change');
  await expect(page.locator('#logCount')).toContainText('1 entry · $42');
  await page.goto('/#tools'); await expect(page.locator('#toolOwn')).toContainText('Test light');
  await page.goto('/#garage');
  await expect(page.locator('#recentList')).toContainText('Oil and filter change');
  await page.locator('.carcard', { hasText: 'Arnold' }).click();
  await expect(page.locator('#carKv')).toContainText('98,450 mi');
  const oil = page.locator('#carRem .item', { hasText: 'Oil and filter change' });
  await expect(oil.locator('.chip')).toHaveText('OK');
  // edit and delete
  await page.goto('/#log'); await page.locator('#logList [data-svcedit]').first().click();
  await expect(page.locator('#logHead')).toHaveText('Edit entry');
  await page.fill('#lf-hours', '1.5'); await page.click('#lfSave'); await expect(page.locator('#toast')).toContainText('Entry updated');
  expect(errors).toEqual([]);
});

test('VIN decoding on the profile and adding a vehicle', async ({ page }) => {
  await boot(page);
  await page.goto('/#garage'); await page.click('#addCar');
  await page.fill('#dlgB input[name=name]', 'Testy'); await page.fill('#dlgB input[name=model]', 'Ranger'); await page.click('#dlgOk');
  await expect(page.locator('.carcard', { hasText: 'Testy' })).toBeVisible();
  await page.locator('.carcard', { hasText: 'Testy' }).click(); await page.click('#carTabs [data-tab=profile]');
  await page.fill('#cf-vin', '1FMHK8D83BGA12345');
  await expect(page.locator('#vinOut')).toContainText(/Check digit|Valid VIN/);
  await page.fill('#cf-vin', '1FMHK8D8XBGA12345'.slice(0, 8) + 'X' + 'BGA12345');
  await expect(page.locator('#vinOut')).not.toBeEmpty();
});

test('backup download and restore round-trip, plus CSV export', async ({ page }) => {
  await boot(page);
  await page.goto('/#tools'); await page.fill('#tf-name', 'Backup-check wrench'); await page.click('#toolForm button.pri');
  await page.goto('/#log'); await page.selectOption('#lf-vehicle', { index: 3 }); await page.fill('#lf-title', 'Backup test job'); await page.fill('#lf-cost', '12'); await page.click('#lfSave');
  const csvDl = page.waitForEvent('download'); await page.click('#expCsv'); const csv = await readFile(await (await csvDl).path(), 'utf8');
  expect(csv).toContain('Backup test job'); expect(csv.split('\n')[0]).toContain('Date,Vehicle,Mileage');
  await page.goto('/#settings');
  const dl = page.waitForEvent('download'); await page.click('#bkExport'); const file = await (await dl).path();
  const json = JSON.parse(await readFile(file, 'utf8')); expect(json.app).toBe('garage'); expect(json.stores.vehicles.length).toBe(6);
  // wipe by deleting things, then restore
  await page.evaluate(async () => { const { db } = window.__garage; for (const t of [...window.__garage.S.tools]) await db.del('tools', t.id); for (const s of [...window.__garage.S.services]) await db.del('services', s.id); });
  await page.goto('/#tools'); await expect(page.locator('#toolOwn')).not.toContainText('Backup-check wrench');
  await page.goto('/#settings');
  page.once('dialog', d => d.accept());
  await page.setInputFiles('#bkImport', file);
  await expect(page.locator('#bkMsg')).toContainText('Restored 6 vehicles, 1 log entries');
  await page.reload(); await page.waitForFunction(() => window.__garage?.S.ready);
  await page.goto('/#tools'); await expect(page.locator('#toolOwn')).toContainText('Backup-check wrench');
  await page.goto('/#log'); await expect(page.locator('#logList')).toContainText('Backup test job');
  // garbage restore is rejected
  await page.goto('/#settings'); page.once('dialog', d => d.accept());
  await page.setInputFiles('#bkImport', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nope":1}') });
  await expect(page.locator('#bkMsg')).toContainText('not a garage backup');
});

test('settings: key save/remove, theme, gift note edit', async ({ page }) => {
  await boot(page);
  await page.goto('/#settings');
  // free Gemini is the default provider
  await expect(page.locator('#provSel')).toHaveValue('gemini');
  await expect(page.locator('#provHelpGemini')).toBeVisible(); await expect(page.locator('#provHelpClaude')).toBeHidden();
  await expect(page.locator('#provHelpGemini a')).toHaveAttribute('href', 'https://aistudio.google.com/apikey');
  await expect(page.locator('#keyIn')).toHaveAttribute('placeholder', 'AIza...');
  await page.goto('/#ask'); await expect(page.locator('#askSend')).toBeDisabled(); await expect(page.locator('#v-ask .nokey')).toContainText('Gemini');
  await page.goto('/#settings');
  await page.fill('#keyIn', 'AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'); await page.click('#keySave');
  await expect(page.locator('#keyMsg')).toContainText('Key saved');
  expect(await page.evaluate(() => localStorage.getItem('garage-gemini-key'))).toBe('AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  await expect(page.locator('#usage')).toContainText('AI requests today');
  await page.goto('/#ask'); await expect(page.locator('#askSend')).toBeEnabled();
  await expect(page.locator('#v-log .ainame').first()).toHaveText('Gemini');
  // switch to Claude: keys are kept per provider
  await page.goto('/#settings'); await page.selectOption('#provSel', 'claude');
  await expect(page.locator('#provHelpClaude')).toBeVisible(); await expect(page.locator('#keyIn')).toHaveAttribute('placeholder', 'sk-ant-...');
  await page.goto('/#ask'); await expect(page.locator('#askSend')).toBeDisabled();
  await page.goto('/#settings');
  await page.fill('#keyIn', 'sk-ant-abc123'); await page.click('#keySave');
  await expect(page.locator('#keyMsg')).toContainText('Key saved');
  expect(await page.evaluate(() => localStorage.getItem('garage-anthropic-key'))).toBe('sk-ant-abc123');
  expect(await page.evaluate(() => localStorage.getItem('garage-gemini-key'))).toBe('AIzaSyABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  await expect(page.locator('#usage')).toContainText('Estimated spend');
  await page.goto('/#ask'); await expect(page.locator('#askSend')).toBeEnabled(); await expect(page.locator('#v-log .ainame').first()).toHaveText('Claude');
  await page.goto('/#settings'); await page.click('#keyDel'); expect(await page.evaluate(() => localStorage.getItem('garage-anthropic-key'))).toBeNull();
  await page.selectOption('#provSel', 'gemini'); await page.click('#keyDel'); expect(await page.evaluate(() => localStorage.getItem('garage-gemini-key'))).toBeNull();
  await page.selectOption('#themeSel', 'dark'); expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe('dark');
  await page.fill('#sf-from', 'Your kid'); await page.click('#setForm button.pri');
  await page.goto('/#about'); await expect(page.locator('#lFrom')).toHaveText('— Your kid');
});
