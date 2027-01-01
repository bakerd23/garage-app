// A shop manual zip: add, view, search, and answers checked against the pages that were opened.
import { test, expect } from '@playwright/test';
import { boot, mockAI, sseTool, forced, makePdf } from './helpers.js';
import { makeZip, SHOP_FILES } from '../zip.js';

async function addShop(page) {
  await page.goto('/#manuals'); await page.selectOption('#mf-vehicle', { label: 'Frenchy · 2015 Wrangler' });
  await page.setInputFiles('#mf-file', { name: 'shop.zip', mimeType: 'application/zip', buffer: makeZip(SHOP_FILES) }); await page.click('#manForm button.pri');
  await expect(page.locator('#mfMsg')).toContainText('Done: 3 pages', { timeout: 20000 });
}
const ask = async (page, q) => { await page.fill('#askIn', q); await page.click('#askSend'); await expect(page.locator('#askStop')).toBeHidden(); };
const all = b => JSON.stringify(b.messages);

test('add, view with picture and links, nothing in it runs, left out of sync and backup, survives reload', async ({ page }) => {
  const errors = await boot(page); await page.evaluate(() => localStorage.setItem('garage-sync', 'test-code-aaaaaaaaaaaaaaaaaaaaaa')); await page.reload(); await page.waitForFunction(() => window.__garage?.ready);
  await addShop(page); const fr = page.frameLocator('#mvFrame');
  await expect(fr.locator('h1')).toHaveText('Gizmo Damper: Removal'); await expect(page.locator('#manList')).toContainText('on this device only');
  await expect.poll(() => fr.locator('img').evaluate(i => i.naturalWidth)).toBe(1);
  expect(await fr.locator('script').count()).toBe(0); expect(await page.evaluate(() => window.__ran)).toBeUndefined();
  await fr.locator('a[data-pg="30"]').click(); await expect(fr.locator('h1')).toHaveText('Torque Specifications'); await expect(page.locator('#mvPage')).toHaveValue('30');
  await page.click('#mvPrev'); await expect(fr.locator('h1')).toHaveText('Sealant Notes');
  await page.fill('#mvFind', 'widget cap'); await page.locator('#mvHits button').first().click(); await expect(fr.locator('h1')).toHaveText('Torque Specifications');
  const r = await page.evaluate(async () => { const { db } = window.__garage, out = await db.outbox(), b = JSON.parse(await db.exportBackup()); return { q: out.filter(o => ['manuals', 'blobs'].includes(o.s)).length, m: b.stores.manuals.length, p: b.stores.pages.length, b: b.blobs.length }; });
  expect(r).toEqual({ q: 0, m: 0, p: 0, b: 0 });
  await page.reload(); await page.waitForFunction(() => window.__garage?.ready); await expect(fr.locator('h1')).toBeVisible();
  page.once('dialog', d => d.dismiss()); const del = page.locator('[data-delman]'); await del.click(); await del.click(); await expect(page.locator('#manList')).toContainText('No manuals yet');
  expect(await page.evaluate(async () => (await window.__garage.db.all('pages')).length + (await window.__garage.db.all('blobs')).length)).toBe(0);
  expect(errors.filter(e => !/sync|relay|ERR_|403|Failed to load|Blocked script execution/i.test(e))).toEqual([]);
});

for (const provider of ['claude', 'gemini']) test.describe(provider, () => {
  test('a wrong figure is caught, looked up and corrected; the app supplies shop pages itself', async ({ page }) => {
    await boot(page, { key: true, provider }); let n = 0;
    await mockAI(page, body => {
      if (forced(body)) return { sse: sseTool(forced(body), { title: 't', summary: 's', notes: [] }) };
      n++; if (n === 1) { expect(all(body)).toContain('From the app, not from him: shop manual pages'); return 'Crankshaft damper bolt: **22 ft-lb**, per the manual.'; }
      if (n === 2) { expect(all(body)).toContain('22 ft-lb'); return { sse: sseTool('read_manual_page', { manualId: JSON.parse(all(body).match(/\[\{\\+"manualId.*?\}\]/)[0].replace(/\\+"/g, '"').replace(/\\+n/g, ' '))[0].manualId, page: 30 }) }; }
      const id = all(body).match(/manualId\W+(\w+)/)[1]; return `Crankshaft damper bolt: **45 ft-lb** [[m:${id}:30]].`;
    });
    await addShop(page); await page.goto('/#ask'); await page.selectOption('#askV', { label: 'Frenchy · 2015 Wrangler' });
    await ask(page, 'What torque for the crankshaft damper?'); const a = page.locator('.msg.a').last();
    await expect(a).toContainText('45 ft-lb'); await expect(a).not.toContainText('22 ft-lb'); await expect(a.locator('.unv')).toHaveCount(0); await expect(a).toContainText('Opened manual page 30'); expect(n).toBe(3);
    await a.locator('.cite').click(); await expect(page.frameLocator('#mvFrame').locator('h1')).toHaveText('Torque Specifications');
  });
  test('the 24 mm conversation: with only an owner\'s manual the figure is marked and the false credit called out', async ({ page }) => {
    await boot(page, { key: true, provider }); const seen = [];
    await mockAI(page, body => { if (forced(body)) return { sse: sseTool(forced(body), { title: 't', summary: 's', notes: [], groups: {}, schedule: [] }) }; seen.push(all(body)); return 'The crankshaft bolt takes a **24mm** socket. That comes from the Factory Service Manual (FSM).'; });
    await page.goto('/#manuals'); await page.selectOption('#mf-vehicle', { label: 'Frenchy · 2015 Wrangler' }); await page.uncheck('#mf-auto');
    await page.setInputFiles('#mf-file', { name: 'o.pdf', mimeType: 'application/pdf', buffer: makePdf([['Lug nut torque 100 ft-lbs']]) }); await page.click('#manForm button.pri'); await expect(page.locator('#mfMsg')).toContainText('Done', { timeout: 20000 });
    await page.goto('/#ask'); await page.selectOption('#askV', { label: 'Frenchy · 2015 Wrangler' }); await ask(page, 'What size socket turns the crankshaft?');
    const a = page.locator('.msg.a').last(); await expect(a.locator('.unv')).toHaveCount(1); await expect(a.locator('.srcnote')).toContainText('no shop manual page was opened'); expect(seen.length).toBe(2);
    await ask(page, 'What is your source for this socket size?'); expect(seen[2]).toContain('Do not defend it');
    expect(await page.evaluate(() => window.__garage.S.chats[0].msgs[1].src)).toContain('general knowledge');
  });
  test('job plan: torques not on the manual pages are marked', async ({ page }) => {
    await boot(page, { key: true, provider });
    await mockAI(page, body => { const id = all(body).match(/manualId (\w+) page 30/)?.[1]; expect(id).toBeTruthy(); return { sse: sseTool('job_plan', { title: 'Damper', minutes: 60, parts: [], tools: [], torque: [{ fastener: 'Crankshaft damper', spec: '45 ft-lb', page: 30, manualId: id }, { fastener: 'Camshaft widget cap', spec: '99 in-lb', page: 77, manualId: id }], steps: [{ text: 'Tighten the crankshaft damper', torque: '22 ft-lb' }] }) }; });
    await addShop(page); await page.goto('/#job'); await page.selectOption('#jobV', { label: 'Frenchy · 2015 Wrangler' }); await page.fill('#jobQ', 'Replace the crankshaft damper'); await page.click('#jobGo');
    await expect(page.locator('#jobTorque .item').nth(0)).not.toContainText('not verified'); await expect(page.locator('#jobTorque .item').nth(1)).toContainText('99 in-lb (not verified)'); await expect(page.locator('#jobTorque .cite')).toHaveCount(1); await expect(page.locator('#jobSteps')).toContainText('22 ft-lb (not verified)');
  });
});
