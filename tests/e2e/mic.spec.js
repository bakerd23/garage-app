// Dictation on a phone whose speech service ignores stop() and never reports that it ended, as iPhones can.
import { test, expect } from '@playwright/test';
import { boot } from './helpers.js';

test('Stop always stops, and late words never write over the box', async ({ page }) => {
  await page.addInitScript(() => {
    window.webkitSpeechRecognition = window.SpeechRecognition = class { constructor() { window.__rec = this; this.calls = []; } start() { this.calls.push('start'); } stop() { this.calls.push('stop'); } abort() { this.calls.push('abort'); } };
    window.__say = (t, isFinal = true) => { const r = [{ transcript: t }]; r.isFinal = isFinal; window.__rec.onresult({ resultIndex: 0, results: [r] }); };
  });
  const errors = await boot(page, { hash: 'ask' }), mic = page.locator('.mic[data-for="askIn"]'), calls = () => page.evaluate(() => window.__rec.calls);
  await mic.click(); await expect(mic).toHaveText('Stop'); await page.evaluate(() => window.__say('brake', false)); await expect(page.locator('#askIn')).toHaveValue('brake');
  await mic.click(); await expect(mic).toHaveText('Speak', { timeout: 300 });
  await page.evaluate(() => window.__say('brake pads')); await expect(page.locator('#askIn')).toHaveValue('brake pads '); // the last words still land
  await expect.poll(calls).toEqual(['start', 'stop', 'abort']);
  await mic.click(); await expect(mic).toHaveText('Stop'); await page.fill('#askIn', ''); await page.evaluate(() => window.__say('late words')); // as after Send
  await expect(page.locator('#askIn')).toHaveValue(''); await expect(mic).toHaveText('Speak');
  await mic.click(); await page.evaluate(() => { location.hash = 'garage'; }); await expect.poll(calls).toContain('abort');
  expect(errors).toEqual([]);
});
