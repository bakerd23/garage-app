// A shop manual goes straight from his computer to his phone: real WebRTC between two browsers, the real relay for the handshake.
import { test, expect } from '@playwright/test';
import { makeCloud, hostCloud } from '../cloud.js';
import { makeZip, SHOP_FILES } from '../zip.js';
import { randomBytes } from 'node:crypto';

async function device(browser, cloud) {
  const ctx = await browser.newContext(), page = await ctx.newPage(); await hostCloud(ctx, cloud);
  await page.addInitScript(() => { localStorage.setItem('garage-auto-manuals', 'off'); localStorage.setItem('garage-toured', '1'); localStorage.setItem('garage-relay-code', 'family-code'); localStorage.setItem('garage-sync', 'test-code-aaaaaaaaaaaaaaaaaaaaaa'); });
  await page.goto('/#manuals'); await page.waitForFunction(() => window.__garage?.ready); return { ctx, page };
}
test('send to phone: arrives whole and searchable, resumes after a drop, and is never uploaded', async ({ browser }) => {
  test.setTimeout(90000); const cloud = makeCloud(), pc = await device(browser, cloud), ph = await device(browser, cloud);
  const big = { ...SHOP_FILES }; const top = Object.keys(big)[0].split('/')[0]; big[(Object.keys(big).every(k => k.startsWith(top + '/')) ? top + '/' : '') + 'images/big.bin'] = randomBytes(30e6);
  await pc.page.evaluate(() => 0); await pc.page.selectOption('#mf-vehicle', { label: 'Frenchy · 2015 Wrangler' });
  await pc.page.setInputFiles('#mf-file', { name: 'shop.zip', mimeType: 'application/zip', buffer: makeZip(big) }); await pc.page.click('#manForm button.pri'); await expect(pc.page.locator('#mfMsg')).toContainText('Done: 3 pages', { timeout: 20000 });
  await expect(ph.page.locator('#shareCard')).toBeHidden();
  await pc.page.click('[data-sendman]'); await expect(pc.page.locator('#shareCard')).toBeInViewport(); await pc.page.waitForTimeout(900); await pc.page.click('[data-sendman]'); await expect(pc.page.locator('#shareMsg')).toContainText('Ready.', { timeout: 15000 }); await pc.page.click('[data-sendman]'); await pc.page.waitForTimeout(2500); await expect(pc.page.locator('#shareMsg')).toContainText('Ready.');
  // The phone drops out after its third part is saved.
  await ph.page.evaluate(async () => { const { db } = window.__garage, P = RTCPeerConnection.prototype, a = P.setLocalDescription; window.__n = 0; P.setLocalDescription = function (...x) { window.__pc = this; return a.apply(this, x); }; const t = setInterval(async () => { if ((await db.all('blobs')).filter(b => b.part).length >= 3) { clearInterval(t); window.__pc.close(); window.__cut = true; } }, 5); });
  await ph.page.click('#shareGet', { timeout: 15000 });
  await ph.page.waitForFunction(() => window.__cut || /Done/.test(document.querySelector('#shareMsg').textContent)); const cut = await ph.page.evaluate(() => !/Done:/.test(document.querySelector('#shareMsg').textContent)); expect(cut).toBe(true);
  await expect(ph.page.locator('#shareStop')).toHaveText('Close', { timeout: 60000 }); const kept = await ph.page.evaluate(async () => (await window.__garage.db.all('blobs')).filter(b => b.part).length); expect(kept).toBeGreaterThanOrEqual(3);
  await ph.page.click('#shareStop'); await ph.page.click('#shareGet', { timeout: 20000 });
  await expect(ph.page.locator('#shareMsg')).toContainText('Done: 3 pages', { timeout: 30000 }); await expect(pc.page.locator('#shareMsg')).toContainText('Done.');
  const hash = d => d.page.evaluate(async () => { const { db, S } = window.__garage, b = await db.getBlob(S.manuals[0].blobId); return [S.manuals[0].id, b.size, [...new Uint8Array(await crypto.subtle.digest('SHA-256', await b.arrayBuffer()))].join()]; });
  expect(await hash(ph)).toEqual(await hash(pc));
  await ph.page.reload(); await ph.page.waitForFunction(() => window.__garage?.ready); await expect(ph.page.frameLocator('#mvFrame').locator('h1')).toBeVisible();
  await ph.page.fill('#mvFind', 'widget cap'); await expect(ph.page.locator('#mvHits button').first()).toBeVisible();
  // Nothing of it reached the service, the handshake is blank, and it stays out of sync and backups.
  const db = [...cloud.garages.values()][0].db; expect(db.prepare('SELECT SUM(LENGTH(b)) AS n FROM piece').get().n).toBeLessThan(200); expect(JSON.stringify(db.prepare('SELECT d FROM rec').all())).not.toContain('"kind":"zip"');
  expect(await ph.page.evaluate(async () => { const { db } = window.__garage, b = JSON.parse(await db.exportBackup()); return [b.blobs.length, (await db.outbox()).filter(o => o.s === 'blobs' || o.s === 'manuals').length]; })).toEqual([0, 0]);
  const del = ph.page.locator('[data-delman]'); await del.click(); await del.click(); await expect(ph.page.locator('#manList')).toContainText('No manuals yet'); expect(await ph.page.evaluate(async () => (await window.__garage.db.all('blobs')).length)).toBe(0);
  await pc.ctx.close(); await ph.ctx.close();
});
