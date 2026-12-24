// Setting up Dad's phone without touching it: a setup link turns on the AI, signs the note and carries
// the manuals code, and the official owner's manuals download and get read by themselves on first open.
import { test, expect } from '@playwright/test';
import { boot, makePdf, GEMINI_TEST_KEY } from './helpers.js';

const OFFICIAL_COUNT = 7;
const CODE = 'family-code';

/** Stands in for the private relay (needs the code), Mopar (open to web apps) and Ford (refuses web apps); counts requests. */
async function mockManualServers(page, { fail = () => false } = {}) {
  const hits = [];
  await page.route(/workers\.dev\/m\/|vehicleinfo\.mopar\.com\/|fordservicecontent\.com/, route => {
    const u = route.request().url(); hits.push(u);
    if (/fordservicecontent/.test(u)) return route.abort();
    if (/workers\.dev/.test(u) && !u.endsWith('?t=' + CODE)) return route.fulfill({ status: 403, body: 'Not allowed' });
    if (fail(u)) return route.fulfill({ status: 503, body: 'busy' });
    const name = u.split('?')[0].split('/').pop();
    return route.fulfill({ status: 200, contentType: 'application/pdf', headers: { 'access-control-allow-origin': '*' }, body: makePdf([[`Manual ${name}`, 'Introduction'], ['Capacities', `Engine oil capacity for ${name} is 6.0 quarts.`]]) });
  });
  return hits;
}
const carsOf = page => page.evaluate(() => { const { S } = window.__garage; return S.manuals.map(m => [S.vehicles.find(v => v.id === m.vehicleId).name, m.title, m.indexed, m.pages]).sort(); });

test('the setup link turns on the AI, signs the note, brings the manuals code and leaves nothing in the address bar', async ({ browser }) => {
  // On the giver's computer: this browser has the manuals code and a key; make the link in Settings.
  const giver = await browser.newPage();
  await giver.addInitScript(c => localStorage.setItem('garage-relay-code', c), CODE);
  await boot(giver, { hash: 'settings', key: true, provider: 'gemini' });
  await giver.fill('#sendFrom', 'Your kid');
  await expect(giver.locator('#sendKeyLabel')).toContainText('ends in ' + GEMINI_TEST_KEY.slice(-4));
  await giver.click('#sendMake');
  const link = await giver.inputValue('#sendLink');
  expect(link).toMatch(/\/#setup=[A-Za-z0-9_-]+$/);
  expect(link).not.toContain(GEMINI_TEST_KEY);
  await expect(giver.locator('#sendMsg')).toHaveText('The link turns on Gemini with this browser\'s key and signs the note as Your kid.');

  // On Dad's phone: a brand-new browser that has never seen the app opens the link.
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const errors = []; page.on('pageerror', e => errors.push(e.message));
  await page.route(/generativelanguage\.googleapis\.com/, r => r.fulfill({ status: 200, contentType: 'application/json', body: '{"models":[]}' }));
  await page.addInitScript(() => localStorage.setItem('garage-auto-manuals', 'off'));
  await page.goto(link);
  await page.waitForFunction(() => window.__garage?.ready);
  await expect(page.locator('#tour')).toBeVisible();
  await expect(page.locator('#tourX')).toContainText('Set up for you by Your kid');
  expect(page.url()).toMatch(/#garage$/);
  expect(await page.evaluate(() => ['garage-ai-provider', 'garage-gemini-key', 'garage-relay-code'].map(k => localStorage.getItem(k)))).toEqual(['gemini', GEMINI_TEST_KEY, CODE]);
  await page.click('#tourSkip');
  await page.goto('/#ask'); await expect(page.locator('#askSend')).toBeEnabled();
  // His phone shows the car things but not the AI or app settings.
  await page.goto('/#settings');
  await expect(page.locator('#lockAi')).toHaveText('Switched on and ready. Your kid set it up, and looks after it.');
  for (const sel of ['#provSel', '#keyIn', '#modelSel', '#sendCard', '#sf-name', '#sf-msg']) await expect(page.locator(sel)).toBeHidden();
  for (const sel of ['#bkExport', '#tourSet', '#sf-rate', '#themeSel']) await expect(page.locator(sel)).toBeVisible();
  // A broken key there points to the person who set it up, not to settings he can't see.
  expect(await page.evaluate(async () => { const ai = await import('./js/ai.js'); return new ai.AiError('Your Google AI Studio key was rejected. Check it in Settings.', 'auth').message; })).not.toContain('Settings');
  // #giver shows the settings again on that device.
  await page.goto('/#giver'); await expect(page).toHaveURL(/#settings$/); await expect(page.locator('#keyIn')).toBeVisible();
  // A damaged link is harmless.
  await page.goto('/#setup=@@@'); await page.reload();
  await page.waitForFunction(() => window.__garage?.ready);
  expect(await page.evaluate(() => localStorage.getItem('garage-gemini-key'))).toBe(GEMINI_TEST_KEY);
  expect(errors).toEqual([]);
  await ctx.close();

  // Without a code in the giver's browser, the builder says the Ford manuals won't come along.
  const g2 = await browser.newContext(); const p2 = await g2.newPage();
  await boot(p2, { hash: 'settings' });
  await p2.click('#sendMake');
  await expect(p2.locator('#sendMsg')).toContainText("no manuals code yet, so the Ford manuals won't download");
  await g2.close();
});

test('official manuals come from the private relay on first open, once, and a failed one is retried next time', async ({ page }) => {
  let down = true; // the Taurus manual is unavailable on the first open
  const hits = await mockManualServers(page, { fail: u => down && u.includes('Inglewood-') });
  await page.addInitScript(c => localStorage.setItem('garage-relay-code', c), CODE);
  const errors = await boot(page, { autoManuals: true });
  await expect(page.locator('#autoMan')).toBeVisible();
  await expect(page.locator('#autoHead')).toHaveText(`${OFFICIAL_COUNT - 1} of ${OFFICIAL_COUNT} owner's manuals are ready.`, { timeout: 30000 });
  await expect(page.locator('#autoNow')).toContainText("Couldn't download 2011 Ford Taurus Owner's Manual just now");
  expect(await carsOf(page)).toEqual([
    ['Arnold', "2018 Ford Flex Owner's Manual", true, 2],
    ['Eastwood', '2008 Ford Escape Maintenance Guide', true, 2],
    ['Eastwood', "2008 Ford Escape Owner's Manual", true, 2],
    ['Frenchy', "2015 Jeep Wrangler Owner's Manual", true, 2],
    ['Golfball', "2005 Mercury Montego Owner's Manual", true, 2],
    ['Zorro', "2013 Ford Edge Owner's Manual", true, 2],
  ]);
  expect(hits).toHaveLength(OFFICIAL_COUNT);
  for (const u of hits) expect(u).toMatch(/workers\.dev\/m\/[A-Za-z0-9-]+\.pdf\?t=family-code$/);
  const hits1 = hits.length;

  // Next open: only the missing Taurus is fetched, and then everything is ready.
  down = false;
  await page.reload();
  await expect(page.locator('#autoHead')).toHaveText("All the owner's manuals are ready to search.", { timeout: 30000 });
  expect(hits.slice(hits1)).toEqual([expect.stringMatching(/Inglewood-2011-Ford-Taurus-Owners-Manual\.pdf\?t=family-code$/)]);
  const hits2 = hits.length;

  // He deletes one: it stays deleted, and nothing downloads on later opens.
  await page.evaluate(async () => { const { db, S } = window.__garage; await db.del('manuals', S.manuals.find(m => /Escape Maintenance/.test(m.title)).id); });
  await page.reload(); await page.waitForTimeout(2500);
  expect(hits.length).toBe(hits2);
  await expect(page.locator('#autoMan')).toBeHidden();
  expect(await page.evaluate(() => window.__garage.S.manuals.length)).toBe(OFFICIAL_COUNT - 1);

  // The downloaded text is searchable.
  const hit = await page.evaluate(async () => (await import('./js/manuals.js')).searchManuals('engine oil capacity quarts'));
  expect(hit.length).toBeGreaterThan(0);
  expect(errors.filter(e => !/status of 503/.test(e))).toEqual([]); // the unavailable file above is on purpose
});

test('without the code, the Jeep still comes straight from Mopar and the Ford manuals wait', async ({ page }) => {
  const hits = await mockManualServers(page);
  const errors = await boot(page, { autoManuals: true });
  await expect(page.locator('#autoHead')).toHaveText(`1 of ${OFFICIAL_COUNT} owner's manuals are ready.`, { timeout: 30000 });
  expect(await carsOf(page)).toEqual([['Frenchy', "2015 Jeep Wrangler Owner's Manual", true, 2]]);
  expect(hits.filter(u => /mopar/.test(u))).toHaveLength(1);
  expect(hits.filter(u => /fordservicecontent/.test(u))).toHaveLength(OFFICIAL_COUNT - 1);
  expect(errors.filter(e => !/net::ERR_FAILED|Failed to fetch|Failed to load resource/.test(e))).toEqual([]);
});
