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

test('seed data, a guided tour on first open, and no-key prompts', async ({ page }) => {
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('garage-auto-manuals', 'off'));
  await page.goto('/');
  // First open: a walkthrough of the features, not a note.
  await expect(page.locator('#tour')).toBeVisible();
  await expect(page.locator('#tourT')).toHaveText("Welcome to Rob's Garage");
  await page.click('#tourNext');
  await expect(page.locator('#tourT')).toHaveText('Every car has its own page');
  await expect(page.locator('#tourX')).toContainText('Arnold, Eastwood, Golfball, Frenchy, Zorro and Inglewood');
  // The spotlight slides into place, so wait until it surrounds the control.
  const spot = sel => expect(async () => { const [h, t] = await Promise.all([page.locator('#tourHole').boundingBox(), page.locator(sel).first().boundingBox()]); expect(h.x).toBeLessThanOrEqual(t.x + 1); expect(h.y).toBeLessThanOrEqual(t.y + 1); expect(h.x + h.width).toBeGreaterThanOrEqual(Math.min(t.x + t.width, page.viewportSize().width - 8) - 1); }).toPass({ timeout: 4000 });
  await spot('#cars');
  await page.click('#tourNext'); await expect(page.locator('#tourT')).toHaveText('It remembers'); await spot('#memCard');
  // Every step lands on its page and spotlights a control that is really there.
  const titles = [];
  for (let i = 0; i < 20; i++) {
    const t = await page.locator('#tourT').textContent(); titles.push(t);
    if (t === "That's the tour") break;
    await page.click('#tourNext');
    await expect(page.locator('#tourT')).not.toHaveText(t);
  }
  expect(titles).toContain('FORScan logs'); expect(titles).toContain('Hands-free jobs'); expect(titles).toContain('See and edit what it knows'); expect(titles).toContain('Setup guide');
  await page.click('#tourNext'); // Done
  await expect(page.locator('#tour')).toBeHidden(); await expect(page).toHaveURL(/#garage$/);
  await expect(page.locator('.carcard')).toHaveCount(6);
  await expect(page.locator('.carcard .nm')).toHaveText(['Arnold', 'Eastwood', 'Golfball', 'Frenchy', 'Zorro', 'Inglewood']);
  await expect(page.locator('.carcard .meta')).toContainText(['2018 Ford Flex', '2008 Ford Escape', '2005 Mercury Montego', '2015 Jeep Wrangler', '2013 Ford Edge', '2011 Ford Taurus']);
  await expect(page.locator('.carcard', { hasText: 'year?' })).toHaveCount(0);
  const cars = await page.evaluate(() => Object.fromEntries(window.__garage.S.vehicles.map(v => [v.name, v.color])));
  expect(cars).toEqual({ Arnold: '#7d8389', Eastwood: '#f2f1ec', Golfball: '#f2f1ec', Frenchy: '#f2c318', Zorro: '#1c1c1c', Inglewood: '#f2f1ec' });
  await page.goto('/#ask');
  await expect(page.locator('#v-ask [data-nokey]')).toBeVisible();
  await expect(page.locator('#askSend')).toBeDisabled();
  await page.reload(); await page.waitForFunction(() => window.__garage?.ready); await expect(page.locator('#tour')).toBeHidden(); // only once
  await page.goto('/#settings'); await page.click('#tourSet'); await expect(page.locator('#tour')).toBeVisible(); await page.click('#tourSkip'); await expect(page.locator('#tour')).toBeHidden();
  await page.reload(); await page.waitForFunction(() => window.__garage?.ready); await expect(page.locator('#tour')).toBeHidden(); // a replay doesn't bring it back on open
  await page.goto('/#about'); await page.click('#tourAbout'); await expect(page.locator('#tour')).toBeVisible(); await page.keyboard.press('Escape'); await expect(page.locator('#tour')).toBeHidden();
  expect(errors).toEqual([]);
});

test('a garage set up before the car facts were known picks them up, keeping his own edits', async ({ page }) => {
  const errors = await boot(page);
  // Turn this into an old garage: original placeholders, except a color he changed himself.
  await page.evaluate(async () => {
    const { db, S } = window.__garage;
    // Golfball's year was corrected by hand, so it must stay.
    const old = { Arnold: { color: '#2f3e4e' }, Eastwood: { year: 2012, color: '#8a1e1e' }, Golfball: { year: 2004, color: '#e9e7e1' }, Frenchy: { year: '', color: '#b9b09a' }, Zorro: { year: '' }, Inglewood: { name: 'Englewood', year: '', color: '#123456' } };
    for (const v of S.vehicles) await db.put('vehicles', { ...v, ...old[v.name] });
    const { seedRev, ...rest } = S.settings;
    await db.put('settings', { ...rest, giftMessage: rest.giftMessage.replace('Inglewood', 'Englewood'), garageName: "Dad's Garage" });
  });
  await page.reload();
  await page.waitForFunction(() => window.__garage?.ready && window.__garage.S.ready);
  const got = await page.evaluate(() => Object.fromEntries(window.__garage.S.vehicles.map(v => [v.name, [v.year, v.color]])));
  expect(got).toEqual({
    Arnold: [2018, '#7d8389'], Eastwood: [2008, '#f2f1ec'], Golfball: [2004, '#f2f1ec'],
    Frenchy: [2015, '#f2c318'], Zorro: [2013, '#1c1c1c'], Inglewood: [2011, '#123456'],
  });
  const st = await page.evaluate(() => window.__garage.S.settings);
  expect(st.seedRev).toBe(5); expect(st.garageName).toBe("Rob's Garage");
  expect(st.giftMessage).toContain('Zorro and Inglewood each');
  expect(st.giftMessage).not.toContain('Englewood');
  expect(errors).toEqual([]);
});

test('setup guide: what can be added, with live counts, and nothing required up front', async ({ page }) => {
  const errors = await boot(page);
  await expect(page.locator('#guideCard')).toBeVisible();
  await expect(page.locator('#brandName')).toHaveText("Rob's Garage");
  await page.click('#guideCard'); await expect(page).toHaveURL(/#guide$/);
  await expect(page.locator('.gstep h3')).toHaveText(['Car details', 'Past repairs and maintenance', 'Tools on hand', 'When things were last done', 'Things the AI should know', 'A baseline FORScan log', "Owner's manuals"]);
  await expect(page.locator('#g-history .gstat')).toHaveText('Nothing logged yet');
  await expect(page.locator('#g-tools .gstat')).toHaveText('5 tools listed');
  await expect(page.locator('#g-cars .gstat')).toHaveText('Mileage set on 0 of 6 cars');
  // Adding something later updates the guide.
  await page.click('#g-tools a'); await expect(page).toHaveURL(/#tools$/);
  await page.fill('#tf-name', 'Fuel pressure gauge'); await page.click('#toolForm button');
  await page.goto('/#guide'); await expect(page.locator('#g-tools .gstat')).toHaveText('6 tools listed');
  // The car button opens that car's profile, where mileage goes.
  await page.click('#g-cars a'); await expect(page.locator('[data-pane="profile"]')).toBeVisible(); await expect(page).toHaveURL(/#car-[^~]+$/);
  expect(errors).toEqual([]);
});

test("Eastwood's Ford maintenance schedule is built in, and the old booklet is taken out of a garage that had it", async ({ page }) => {
  const errors = await boot(page);
  const rems = () => page.evaluate(() => { const { S } = window.__garage; const e = S.vehicles.find(v => v.name === 'Eastwood'); return S.reminders.filter(r => r.vehicleId === e.id).map(r => [r.title, r.everyMiles, r.everyMonths, r.source?.page]); });
  const r = await rems();
  expect(r).toContainEqual(['Change engine oil and filter', 7500, 6, 5]);
  expect(r).toContainEqual(['Replace spark plugs', 90000, null, 23]);
  expect(r).toContainEqual(['Change engine coolant (Motorcraft Premium Gold)', 45000, 36, 5]);
  expect(r).toHaveLength(12);
  // Only Eastwood gets it; the special-conditions intervals are memories the AI reads.
  expect(await page.evaluate(() => window.__garage.S.reminders.length)).toBe(12);
  expect(await page.evaluate(() => window.__garage.S.notes.filter(n => n.source?.kind === 'ford').map(n => n.text))).toEqual([
    expect.stringMatching(/^Ford 2008 Scheduled Maintenance Guide, owner checks \(p\. 8\)\. Every month/), expect.stringMatching(/^Ford 2008 Scheduled Maintenance Guide, special operating conditions \(p\. 42-45\)/)]);
  await page.click('.carcard:has-text("Eastwood")');
  await expect(page.locator('#v-car')).toContainText('Ford schedule p.');
  // An older garage that downloaded the booklet as a manual: it is removed, and the schedule is added once.
  await page.evaluate(async () => {
    const { db, S } = window.__garage;
    const e = S.vehicles.find(v => v.name === 'Eastwood');
    for (const r of [...S.reminders]) await db.del('reminders', r.id);
    await db.put('manuals', { id: 'oldguide', vehicleId: e.id, title: '2008 Ford Escape Maintenance Guide', src: 'https://www.fordservicecontent.com/Ford_Content/catalog/owner_guides/08frdmg3e.pdf', pages: 48 });
    await db.put('settings', { ...S.settings, seedRev: 4 });
  });
  await page.reload(); await page.waitForFunction(() => window.__garage?.ready && window.__garage.S.ready);
  expect(await page.evaluate(() => window.__garage.S.manuals.some(m => m.id === 'oldguide'))).toBe(false);
  expect(await rems()).toHaveLength(12);
  expect(await page.evaluate(() => window.__garage.S.notes.filter(n => n.source?.kind === 'ford').length)).toBe(2);
  expect(errors).toEqual([]);
});
