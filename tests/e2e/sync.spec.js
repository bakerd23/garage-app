// One garage on his phone and his computer: the real sync service (relay/worker.js) runs inside the test.
import { test, expect } from '@playwright/test';
import { boot, mockAI, makePdf, MANUAL_PAGES, TINY_PNG, GEMINI_TEST_KEY } from './helpers.js';
import { makeCloud, hostCloud } from '../cloud.js';

const CODE = 'family-code', IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';
/** The giver's browser makes the link exactly as in real use. */
async function giverLink(browser, cloud) {
  const ctx = await browser.newContext(), page = await ctx.newPage(); await hostCloud(ctx, cloud);
  await page.addInitScript(c => localStorage.setItem('garage-relay-code', c), CODE);
  await boot(page, { hash: 'settings', key: true, provider: 'gemini' });
  await page.evaluate(() => window.__garage.db.put('tools', { id: 'giver-junk', name: 'Test entry from the giver', kind: 'own' }));
  await page.fill('#sendFrom', 'Your kid'); await page.click('#sendMake');
  return { ctx, page, link: await page.inputValue('#sendLink') };
}
async function device(browser, cloud, link, opts = {}, init) {
  const ctx = await browser.newContext(opts), page = await ctx.newPage(), errors = []; await hostCloud(ctx, cloud);
  page.on('pageerror', e => errors.push(e.message));
  await page.route(/generativelanguage\.googleapis\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"models":[]}' }));
  await page.addInitScript(() => { localStorage.setItem('garage-auto-manuals', 'off'); localStorage.setItem('garage-toured', '1'); });
  if (init) await page.addInitScript(init);
  await page.goto(link); await page.waitForFunction(() => window.__garage?.ready);
  return { ctx, page, errors };
}
const go = d => d.page.evaluate(() => window.__garage.sync.syncNow());
const both = async (a, b) => { await go(a); await go(b); };
const names = (d, s) => d.page.evaluate(s => window.__garage.S[s].map(x => x.name || x.title).sort(), s);
const put = (d, s, o) => d.page.evaluate(([s, o]) => window.__garage.db.put(s, o), [s, o]);

test('phone and computer keep one garage: edits, deletes, photos, logs and manuals go both ways', async ({ browser }) => {
  const cloud = makeCloud(CODE), giver = await giverLink(browser, cloud), phone = await device(browser, cloud, giver.link, { viewport: { width: 390, height: 844 } }), pc = await device(browser, cloud, giver.link);
  // One set of six cars, not two, and none of the giver's own entries.
  for (const d of [phone, pc]) {
    expect(await names(d, 'vehicles')).toEqual(['Arnold', 'Eastwood', 'Frenchy', 'Golfball', 'Inglewood', 'Zorro']);
    expect(await names(d, 'tools')).not.toContain('Test entry from the giver');
    expect(await d.page.evaluate(() => [window.__garage.S.settings.giftFrom, window.__garage.S.reminders.length])).toEqual(['Your kid', 12]);
  }
  // He logs a job with a photo on the phone, through the real form.
  await phone.page.goto('/#log'); await phone.page.selectOption('#lf-vehicle', { label: 'Arnold · 2018 Flex' });
  await phone.page.fill('#lf-title', 'Front brake pads'); await phone.page.fill('#lf-mileage', '98450');
  await phone.page.setInputFiles('#lf-photos', { name: 'pads.png', mimeType: 'image/png', buffer: TINY_PNG }); await phone.page.click('#lfSave');
  await expect(phone.page.locator('#logList')).toContainText('Front brake pads');
  await both(phone, pc);
  await pc.page.goto('/#log'); await expect(pc.page.locator('#logList')).toContainText('Front brake pads');
  await pc.page.goto('/#car-arnold'); await expect(pc.page.locator('#carKv')).toContainText('98,450');
  expect(await pc.page.evaluate(async () => { const { db, S } = window.__garage; return (await db.getBlob(S.services[0].photoIds[0]))?.size; })).toBeGreaterThan(50);
  // The computer saves a FORScan log and uploads a manual; the phone can plot one and search the other.
  await pc.page.evaluate(async () => { const fs = await import('./js/forscan-view.js'), f = await import('./js/forscan.js'); await fs.saveLog(f.sampleLog(), 'zorro'); });
  await pc.page.goto('/#manuals'); await pc.page.selectOption('#mf-vehicle', 'zorro'); await pc.page.fill('#mf-title', 'Edge service manual');
  await pc.page.setInputFiles('#mf-file', { name: 'edge.pdf', mimeType: 'application/pdf', buffer: makePdf(MANUAL_PAGES) }); await pc.page.click('#manForm button.pri');
  await expect(pc.page.locator('#manList')).toContainText('6 pages');
  await both(pc, phone);
  expect(await phone.page.evaluate(async () => { const { db, S } = window.__garage; return (await db.get('logdata', S.logs[0].id)).ch.length; })).toBe(9);
  await expect.poll(() => phone.page.evaluate(async () => (await (await import('./js/manuals.js')).searchManuals('lug nut torque', 'zorro')).map(h => h.page))).toContain(2);
  // Deleting on one takes it away on the other.
  await phone.page.evaluate(async () => { const { db, S } = window.__garage; await db.del('services', S.services[0].id); await db.del('vehicles', 'golfball'); });
  await both(phone, pc); expect(await names(pc, 'services')).toEqual([]); expect(await names(pc, 'vehicles')).not.toContain('Golfball');
  // A later device starts from the same garage: the deleted car does not come back with its starting data.
  const third = await device(browser, cloud, giver.link); expect(await names(third, 'vehicles')).not.toContain('Golfball'); await both(third, pc); expect(await names(pc, 'vehicles')).toHaveLength(5);
  for (const d of [phone, pc, third]) { expect(d.errors).toEqual([]); await d.ctx.close(); } await giver.ctx.close();
});

test('changes made with no connection wait, the latest edit wins, and a wiped phone gets everything back', async ({ browser }) => {
  const cloud = makeCloud(CODE), giver = await giverLink(browser, cloud), phone = await device(browser, cloud, giver.link), pc = await device(browser, cloud, giver.link);
  await phone.ctx.setOffline(true);
  await put(phone, 'notes', { id: 'n1', text: 'Written in the garage', vehicleId: 'zorro' }); await put(phone, 'tools', { id: 'tool-0', name: 'Fluke 87V', kind: 'own' });
  expect(await go(phone)).toBe(false);
  await phone.page.evaluate(() => { location.hash = 'settings'; }); await expect(phone.page.locator('#syncMsg')).toContainText('No connection right now'); await expect(phone.page.locator('#syncWait')).toHaveText('2 changes waiting.');
  await pc.page.waitForTimeout(20); await put(pc, 'tools', { id: 'tool-0', name: 'Fluke 117', kind: 'own' }); await go(pc); // later than the phone's edit
  await phone.ctx.setOffline(false); await go(phone); await both(phone, pc);
  for (const d of [phone, pc]) { expect(await names(d, 'tools')).toContain('Fluke 117'); expect(await names(d, 'tools')).not.toContain('Fluke 87V'); expect(await d.page.evaluate(() => window.__garage.S.notes.some(n => n.id === 'n1'))).toBe(true); }
  await expect(phone.page.locator('#syncMsg')).toContainText('Up to date');
  // The phone's storage is wiped (Safari does this after a week unused) and he taps the link again.
  await phone.ctx.close(); const again = await device(browser, cloud, giver.link);
  expect(await names(again, 'tools')).toContain('Fluke 117'); expect(await again.page.evaluate(() => window.__garage.S.notes.find(n => n.id === 'n1')?.text)).toBe('Written in the garage');
  // The storage itself is lost: the devices put it back.
  for (const { db } of cloud.garages.values()) db.exec('DELETE FROM rec');
  await go(pc); const fresh = await device(browser, cloud, giver.link); expect(await names(fresh, 'tools')).toContain('Fluke 117');
  // Restoring a backup replaces the garage on both devices.
  const backup = await fresh.page.evaluate(() => window.__garage.db.exportBackup()); await go(fresh); await put(pc, 'tools', { id: 'later', name: 'Added after the backup', kind: 'own' }); await both(pc, fresh);
  await fresh.page.evaluate(b => window.__garage.db.importBackup(b), backup); await both(fresh, pc);
  expect(await names(pc, 'tools')).toEqual(await names(fresh, 'tools')); expect(await names(pc, 'tools')).not.toContain('Added after the backup');
  for (const d of [again, pc, fresh, giver]) await d.ctx.close();
});

test('Dad\'s link leaves the giver\'s own garage alone; the health page shows his devices without any content', async ({ browser }) => {
  const cloud = makeCloud(CODE), giver = await giverLink(browser, cloud);
  await expect(giver.page.locator('#healthOut')).toBeVisible();
  await giver.page.goto(giver.link); await giver.page.waitForURL(/#garage$/); await giver.page.waitForFunction(() => window.__garage?.ready);
  await expect(giver.page.locator('#toast')).toContainText('private window'); expect(await names(giver, 'tools')).toContain('Test entry from the giver');
  expect(await giver.page.evaluate(() => localStorage.getItem('garage-locked'))).toBe(null);
  // A second link opens the same garage.
  await giver.page.goto('/#settings'); await giver.page.click('#sendMake'); const s = l => JSON.parse(Buffer.from(l.split('#setup=')[1], 'base64url')).s;
  expect(s(await giver.page.inputValue('#sendLink'))).toBe(s(giver.link)); expect(s(giver.link)).toMatch(/^[A-Za-z0-9_-]{32}$/);

  const phone = await device(browser, cloud, giver.link, { userAgent: IPHONE });
  await mockAI(phone.page, () => ({ status: 401 }));
  await phone.page.goto('/#ask'); await phone.page.fill('#askIn', 'Why does "Zorro" shudder on Elm Street'); await phone.page.click('#askSend'); await expect(phone.page.locator('#msgs')).toContainText('setup link again');
  await phone.page.evaluate(() => { setTimeout(() => { throw Error('Broke while reading "my private words" near here'); }, 0); }); await phone.page.waitForTimeout(50); await go(phone);
  await giver.page.click('#healthGo');
  const out = giver.page.locator('#healthOut'); await expect(out).toContainText('iPhone, in the browser'); await expect(out).toContainText('Look at this'); await expect(out).toContainText('the AI key was rejected'); await expect(out).toContainText('Last used just now');
  const stored = await (await cloud.fetch(new Request('https://r/health', { headers: { Authorization: `Bearer ${CODE}.${s(giver.link)}` } }))).text();
  for (const w of ['shudder', 'Elm', 'private words', GEMINI_TEST_KEY]) expect(stored).not.toContain(w);
  // The AI key never goes to the sync storage at all.
  for (const { db } of cloud.garages.values()) expect(JSON.stringify(db.prepare('SELECT d FROM rec').all())).not.toContain(GEMINI_TEST_KEY);
  await phone.page.goto('/#settings'); await expect(phone.page.locator('#healthCard')).toBeHidden(); await expect(phone.page.locator('#syncCard')).toBeVisible();
  await phone.ctx.close(); await giver.ctx.close();
});

test('on an iPhone the Home Screen icon brings the garage along, or asks for the link once', async ({ browser }) => {
  const cloud = makeCloud(CODE), giver = await giverLink(browser, cloud), opts = { userAgent: IPHONE, viewport: { width: 390, height: 844 }, hasTouch: true };
  const safari = await device(browser, cloud, giver.link, opts);
  await expect(safari.page.locator('#tipIos')).toBeVisible(); expect(await safari.page.locator('link[rel=manifest]').count()).toBe(0);
  await safari.page.click('nav a[data-v="log"]'); await expect(safari.page.locator('#v-log')).toBeVisible();
  await expect(safari.page).toHaveURL(/#log&setup=[\w-]+&toured=1$/); // what the icon saves
  await safari.page.goBack(); await expect(safari.page.locator('#v-garage')).toBeVisible();
  await put(safari, 'tools', { id: 'x1', name: 'Vacuum gauge', kind: 'own' }); await go(safari);
  const standalone = () => { Object.defineProperty(navigator, 'standalone', { value: true }); };
  const icon = await device(browser, cloud, safari.page.url(), opts, standalone); // storage of its own
  expect(await names(icon, 'tools')).toContain('Vacuum gauge'); await expect(icon.page.locator('#installTip')).toBeHidden(); expect(icon.page.url()).toMatch(/#garage$/);
  expect(await icon.page.evaluate(() => localStorage.getItem('garage-gemini-key'))).toBe(GEMINI_TEST_KEY);
  // Once he's done with the install steps the address stops carrying it, so sharing the page is safe.
  await safari.page.click('#installOk'); await expect(safari.page).toHaveURL(/#garage$/); await safari.page.click('nav a[data-v="log"]'); await expect(safari.page).toHaveURL(/#log$/);
  // If the address doesn't survive, a card asks for the link.
  const bare = await device(browser, cloud, '/', opts, standalone); await expect(bare.page.locator('#pasteCard')).toBeVisible();
  await bare.page.fill('#pasteIn', 'hello'); await bare.page.click('#pasteGo'); await expect(bare.page.locator('#pasteMsg')).toContainText("isn't a setup link");
  await bare.page.fill('#pasteIn', 'Merry Christmas! ' + giver.link); await bare.page.click('#pasteGo');
  await expect(bare.page.locator('#pasteCard')).toBeHidden(); await bare.page.waitForFunction(() => window.__garage?.ready); expect(await names(bare, 'tools')).toContain('Vacuum gauge');
  for (const d of [safari, icon, bare]) { expect(d.errors).toEqual([]); await d.ctx.close(); } await giver.ctx.close();
});
