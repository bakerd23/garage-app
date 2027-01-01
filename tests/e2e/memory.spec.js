// Garage memory: conversations are saved, learned from and used later; the Memory page; FORScan's new tools.
import { test, expect } from '@playwright/test';
import { boot, mockAI, sseTool, forced, lastUserText, withoutFordNotes } from './helpers.js';

const carId = (page, name) => page.evaluate(n => window.__garage.S.vehicles.find(v => v.name === n).id, name);

test('it remembers: a conversation is saved, learned from, and used in the next one', async ({ page }) => {
  const errors = await boot(page, { key: true, provider: 'gemini', hash: 'ask' });
  await withoutFordNotes(page);
  const zid = await carId(page, 'Zorro');
  const reqs = await mockAI(page, body => {
    const all = JSON.stringify(body.messages);
    if (forced(body) === 'remember') return /What did we decide/.test(all)
      ? { sse: sseTool('remember', { title: 'Hose decision', summary: 'Confirmed the earlier PCV hose finding.', notes: [] }) }
      : { sse: sseTool('remember', { title: 'Zorro rough idle', summary: 'Rough idle; a smoke test found a cracked PCV hose.', notes: [{ vehicleId: zid, text: 'Smoke test on 2026-12-23 found a cracked PCV hose at the elbow; he plans to fit Motorcraft EV-262.' }] }) };
    const last = body.messages[body.messages.length - 1];
    if (Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result')) {
      const hits = JSON.parse(last.content.find(b => b.type === 'tool_result').content);
      return `Yes. You found a cracked PCV hose at the elbow ${hits.find(h => h.kind === 'memory').cite} and planned the Motorcraft part.`;
    }
    if (/What did we decide/.test(lastUserText(body))) return { sse: sseTool('recall_memory', { query: 'PCV hose', vehicleId: zid }) };
    return 'A cracked PCV hose fits those trims. Replace it and recheck the idle trims.';
  });

  await page.selectOption('#askV', zid);
  await expect(page.locator('#askMem')).toContainText('Everything you talk about here is saved');
  await expect(page.locator('#msgs .memnote')).toContainText('It remembers.');
  await page.fill('#askIn', 'Zorro idles rough. Smoke test showed smoke at the PCV elbow.'); await page.click('#askSend');
  await expect(page.locator('.msg.a').last()).toContainText('Replace it and recheck');

  // Starting a new chat reads the last one for memories, and says so.
  await page.click('#askNew');
  await expect(page.locator('#toast')).toContainText('Remembered 1 new thing for next time');
  await expect(page.locator('#askMem')).toContainText('On file for Zorro: 1 memory, 1 past conversation');
  await expect(page.locator('#msgs [data-resume]')).toContainText('Zorro rough idle');

  // The next conversation starts out knowing it, searches its memory, and cites it.
  await page.fill('#askIn', 'What did we decide about the hose?'); await page.click('#askSend');
  await expect(page.locator('.msg.a').last()).toContainText('You found a cracked PCV hose at the elbow');
  await expect(page.locator('.msg.a').last()).toContainText('Checked its memory: “PCV hose”');
  await expect(page.locator('.msg.a .mcite')).toContainText('remembered ·');
  const first = reqs.find(r => /What did we decide/.test(lastUserText(r.body)) && !forced(r.body)).body;
  const sys = first.system[0].text;
  expect(sys).toContain('cracked PCV hose at the elbow'); expect(sys).toMatch(/\[n:[\w-]+\]/); expect(sys).toContain('Rough idle; a smoke test found a cracked PCV hose.');
  expect(first.tools.map(t => t.name)).toEqual(expect.arrayContaining(['recall_memory', 'remember']));
  const toolRes = reqs.map(r => r.body.messages.at(-1)).find(m => Array.isArray(m.content) && m.content[0]?.type === 'tool_result').content[0].content;
  expect(toolRes).toContain('"kind":"conversation"'); expect(toolRes).toContain('Zorro idles rough');

  // Everything survives a reload: the memory page, the car page, and the old conversation reopens.
  await page.goto('/#garage'); await page.reload(); await page.waitForFunction(() => window.__garage?.ready);
  await expect(page.locator('#memCardTxt')).toContainText('1 memory');
  await page.goto('/#memory');
  await expect(page.locator('#memList')).toContainText('cracked PCV hose at the elbow');
  await expect(page.locator('#memList .memitem .chip').first()).toHaveText('Conversation');
  await expect(page.locator('#memChats .item')).toHaveCount(2);
  await page.locator('#memChats .item', { hasText: 'Zorro rough idle' }).getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/#ask$/);
  await expect(page.locator('.msg.u').first()).toContainText('Zorro idles rough');
  await expect(page.locator('.msg.a .learned')).toContainText('Remembered for next time');
  await expect(page.locator('#askV')).toHaveValue(zid);
  await page.goto('/#car-' + zid); await expect(page.locator('#carMem')).toContainText('cracked PCV hose');
  expect(errors).toEqual([]);
});

test('the memory page: tell it something, fix it, search everything, forget it', async ({ page }) => {
  const errors = await boot(page, { hash: 'memory' });
  await withoutFordNotes(page);
  const fid = await carId(page, 'Frenchy');
  await expect(page.locator('#memList')).toContainText('Nothing yet');
  await page.fill('#memText', 'Frenchy has a 2-inch lift from the previous owner.'); await page.selectOption('#memV', fid); await page.click('#memAdd button.pri');
  await expect(page.locator('#memList h3')).toContainText('Frenchy');
  await expect(page.locator('#memList')).toContainText('2-inch lift'); await expect(page.locator('#memList .chip').first()).toHaveText('You told it');
  await expect(page.locator('#memFigs .fig').first()).toContainText('1');
  await page.click('[data-medit]'); await page.fill('#dlgB textarea', 'Frenchy has a 2-inch lift and 33-inch tires.'); await page.click('#dlgOk');
  await expect(page.locator('#memList')).toContainText('33-inch tires');
  await page.evaluate(id => window.__garage.db.put('services', { vehicleId: id, date: '2026-11-30', title: 'Front brake pads', parts: [{ name: 'Pads', pn: 'BR-99' }], notes: 'Rotors still in spec' }), fid);
  await page.fill('#memQ', 'tires'); await expect(page.locator('#memHits')).toContainText('33-inch tires');
  await page.fill('#memQ', 'rotors'); await expect(page.locator('#memHits')).toContainText('Front brake pads'); await expect(page.locator('#memHits .chip')).toHaveText('repair log');
  await page.fill('#memQ', 'carburetor'); await expect(page.locator('#memHits')).toContainText('Found nothing');
  await page.click('[data-mdel]'); await expect(page.locator('[data-mdel]')).toHaveText('Tap again');
  await page.click('[data-mdel]'); await expect(page.locator('#memList')).toContainText('Nothing yet');
  expect(errors).toEqual([]);
});

/** A FORScan-style export: Ford PID names, milliseconds, a lean idle that clears up under load, and battery voltage. */
function forscanCsv({ leak = true } = {}) {
  const rows = ['Time (ms);RPM (1/min);LOAD (%);ECT (°F);SHRTFT1 (%);LONGFT1 (%);VPWR (V);VSS (mph)'];
  for (let i = 0; i < 1200; i++) {
    const s = i * .25, cruise = (s % 100) > 40, rpm = cruise ? 1800 + 900 * Math.sin(s / 7) ** 2 : 720 + (i % 3) * 5, load = cruise ? 35 + 40 * Math.sin(s / 7) ** 2 : 18;
    const trim = leak ? (cruise ? (load > 60 ? 1 : 4) : 16) : 1;
    rows.push([Math.round(s * 1000), rpm.toFixed(0), load.toFixed(1), (150 + Math.min(45, s)).toFixed(0), (trim + (i % 5) * .3).toFixed(1).replace('.', ','), '2,0', '14,1', cruise ? '45' : '0'].join(';'));
  }
  return rows.join('\n');
}

test("FORScan: Ford PID names, the fuel-trim map, X-Y plot, trends, a logging plan, questions, and the review is remembered", async ({ page }) => {
  const errors = await boot(page, { key: true, provider: 'gemini', hash: 'forscan' });
  await withoutFordNotes(page);
  const zid = await carId(page, 'Zorro');
  const reqs = await mockAI(page, body => {
    const f = forced(body);
    if (f === 'logging_plan') return { sse: sseTool('logging_plan', { pids: [{ pid: 'SHRTFT1', meaning: 'Short-term fuel trim, bank 1', why: 'Shows the lean spike as it happens' }, { pid: 'RPM', why: 'Engine speed' }], drive: ['Warm up fully', 'Idle 2 minutes'], lookFor: ['Trims above +10% at idle'] }) };
    if (f === 'set_plot') return { sse: sseTool('set_plot', { show: ['SHRTFT1', 'RPM'], note: 'Showing trims with RPM.', answer: 'The idle trims run about +16%, which is lean.' }) };
    if (f === 'log_findings') return { sse: sseTool('log_findings', { summary: 'Lean at idle, normal at cruise: likely a vacuum leak.', findings: [{ title: 'Lean idle', detail: 'SHRTFT1 near +16% at idle.', severity: 'problem', channels: ['SHRTFT1'], t0: 0, t1: 40 }] }) };
    return 'unexpected';
  });
  await page.setInputFiles('#fsFile', { name: 'zorro-idle.csv', mimeType: 'text/csv', buffer: Buffer.from(forscanCsv()) });
  await expect(page.locator('#fsName')).toContainText('zorro-idle');
  // Offline checks understand Ford's names
  await expect(page.locator('#fsAuto')).toContainText('Bank 1 running lean at idle');
  await expect(page.locator('#fsAuto')).toContainText('Charging voltage normal');
  // The trim map recognizes the pattern, and a cell highlights those moments on the chart
  await expect(page.locator('#fsMap')).toContainText('Vacuum leak pattern');
  await page.locator('#fsMap td[data-cell]').first().click();
  await expect(page.locator('#fsWin')).toContainText('Highlighted every moment at');
  // X-Y plot defaults to trim against RPM
  await expect(page.locator('#fsX')).toHaveValue('RPM'); await expect(page.locator('#fsY')).toHaveValue('SHRTFT1');
  expect(await page.locator('#fsXY').evaluate(c => c.height)).toBeGreaterThan(100);
  // Logging plan
  await page.selectOption('#fsVeh', zid);
  await page.fill('#fsPlanQ', 'Rough idle when warm'); await page.click('#fsPlanF button');
  await expect(page.locator('#fsPlanOut')).toContainText('SHRTFT1'); await expect(page.locator('#fsPlanOut')).toContainText('Idle 2 minutes');
  // A question about the log gets an answer
  await page.fill('#fsAsk', 'Does the idle look OK?'); await page.click('#fsAskF button[type=submit], #fsAskF button:not([type])');
  await expect(page.locator('#fsAiOut')).toContainText('The idle trims run about +16%');
  // Save it, then a second log: the trend table compares them
  await page.click('#fsSave'); await expect(page.locator('#fsTrendCard')).toBeVisible();
  await expect(page.locator('#fsTrend tbody tr')).toHaveCount(1);
  await page.setInputFiles('#fsFile', { name: 'zorro-after.csv', mimeType: 'text/csv', buffer: Buffer.from(forscanCsv({ leak: false })) });
  await page.selectOption('#fsVeh', zid);
  await expect(page.locator('#fsTrend tbody tr')).toHaveCount(2);
  await expect(page.locator('#fsTrend tbody tr').last()).toContainText('not saved');
  await expect(page.locator('#fsMap')).toContainText('Normal');
  // The AI review is kept as a memory of the car
  await page.click('#fsSave');
  await page.click('#fsAnalyze'); await expect(page.locator('#fsAiOut')).toContainText('likely a vacuum leak');
  await expect.poll(() => page.evaluate(() => window.__garage.S.notes.map(n => [n.source.kind, n.text]))).toEqual([['forscan', expect.stringContaining('Reviewed FORScan log "zorro-after": Lean at idle')]]);
  expect(await page.evaluate(() => window.__garage.S.logs.find(l => l.name === 'zorro-after').review)).toContain('vacuum leak');
  const analysis = reqs.find(r => forced(r.body) === 'log_findings').body.messages[0].content;
  expect(JSON.stringify(analysis)).toContain('Fuel trim map'); expect(JSON.stringify(analysis)).toContain('Earlier saved logs of this car');
  expect(errors).toEqual([]);
});

test('memories are brought up to date instead of piling up; what he typed is never rewritten', async ({ page }) => {
  await boot(page, { key: true, provider: 'gemini', hash: 'ask' }); await withoutFordNotes(page); const zid = await carId(page, 'Zorro'); let n = 0, seen = '';
  const notes = () => page.evaluate(() => window.__garage.S.notes.map(x => ({ id: x.id, text: x.text, was: (x.was || []).length, kind: x.source.kind })));
  await page.evaluate(async z => { const m = await import('/js/memory.js'); await m.remember({ vehicleId: z, text: 'Belt squeal when cold, I think the idler pulley', source: { kind: 'you' } }); }, zid);
  const mine = (await notes())[0].id;
  await mockAI(page, body => {
    if (forced(body) !== 'remember') return 'Noted.';
    n++; seen = JSON.stringify(body.messages); const old = (seen.match(/\[(\w+)\] Zorro: Squeal/) || [])[1];
    const text = n === 1 ? 'Squeal from the belt area since 2026-11-02' : n === 2 ? 'Squeal from the belt area since 2026-11-02, suspected idler pulley' : n === 3 ? 'Idler pulley replaced on 2026-11-09, which cured the noise' : 'Idler pulley replaced on 2026-11-09';
    return { sse: sseTool('remember', { title: 'Belt', summary: 's', notes: [{ vehicleId: zid, text, replaces: n === 3 ? [old, mine] : [] }] }) };
  });
  await page.selectOption('#askV', zid); let first;
  for (let i = 1; i <= 4; i++) {
    await page.fill('#askIn', 'Update ' + i); await page.click('#askSend'); await expect(page.locator('#askStop')).toBeHidden(); await page.click('#askNew'); await expect.poll(() => n).toBe(i); await page.waitForTimeout(300);
    const a = (await notes()).filter(x => x.kind === 'chat'); expect(a.length).toBe(1); first ||= a[0].id; expect(a[0].id).toBe(first); expect(a[0].was).toBe([0, 1, 2, 2][i - 1]);
  }
  const all = await notes(); expect(all.find(x => x.kind === 'chat').text).toContain('cured the noise'); expect(all.find(x => x.id === mine).text).toBe('Belt squeal when cold, I think the idler pulley'); expect(all.length).toBe(2);
});
