// AI flows with both providers (Claude and Gemini) mocked at the network layer, each test run once per provider: streaming, tool loop, images, structured output, errors.
import { test, expect } from '@playwright/test';
import { boot, mockAI, sseTool, sseText, forced, lastUserText, makePdf, MANUAL_PAGES, TINY_PNG } from './helpers.js';

async function uploadManual(page) {
  await page.goto('/#manuals');
  await page.selectOption('#mf-vehicle', { index: 1 });
  await page.fill('#mf-title', 'Flex manual');
  await page.setInputFiles('#mf-file', { name: 'flex.pdf', mimeType: 'application/pdf', buffer: makePdf(MANUAL_PAGES) });
  await page.click('#manForm button.pri');
  await expect(page.locator('#mfMsg')).toContainText('Done', { timeout: 20000 });
}

for (const provider of ['claude', 'gemini']) test.describe(provider, () => {

  test('manual intelligence: upload builds the spec sheet and reminders with page links', async ({ page }) => {
    const errors = await boot(page, { key: true, provider });
    const reqs = await mockAI(page, body => {
      if (forced(body) === 'record_specs') {
        const text = lastUserText(body); expect(text).toContain('=== Page 3 ==='); expect(text).toContain('6.0 quarts');
        return { sse: sseTool('record_specs', { vehicle: { engine: '3.5L V6', oil: '5W-20, 6.0 qt with filter', tireSize: '235/60R18' }, groups: { 'Fluids and capacities': [{ name: 'Engine oil', value: 'SAE 5W-20, 6.0 qt with filter', page: 3 }, { name: 'Coolant', value: 'Motorcraft Orange, 12.4 qt', page: 3 }], 'Tires and wheels': [{ name: 'Cold pressure', value: '35 psi', page: 2 }, { name: 'Lug nut torque', value: '150 lb-ft', page: 2 }], Bulbs: [{ name: 'Low beam', value: 'H11', page: 4 }], Fuses: [{ name: 'Fuse 12 (20A)', value: 'Power point', page: 5 }] }, schedule: [{ item: 'Engine air filter', everyMiles: 30000, everyMonths: null, page: 6 }, { item: 'Tire rotation', everyMiles: 7500, everyMonths: null, page: 6 }, { item: 'Oil and filter change', everyMiles: 7500, everyMonths: 6, page: 6 }], summary: 'Found capacities, tires, bulbs, fuses and a 7,500-mile oil interval.' }) };
      }
      return 'ok';
    });
    await uploadManual(page);
    await expect(page.locator('#maOut')).toContainText('Arnold is set up', { timeout: 15000 });
    await expect(page.locator('#maOut')).toContainText('3 maintenance reminders created');
    await page.goto('/#garage'); await page.locator('.carcard', { hasText: 'Arnold' }).click();
    await expect(page.locator('#carRem')).toContainText('Engine air filter');
    await expect(page.locator('#carRem .cite').first()).toHaveText(/p.\s6/);
    await expect(page.locator('#carKv')).toContainText('235/60R18');
    await page.click('#carTabs [data-tab=specs]');
    await expect(page.locator('#specOut')).toContainText('SAE 5W-20, 6.0 qt with filter');
    await page.locator('#specOut .cite', { hasText: '2' }).first().click();
    await expect(page.locator('#v-manuals')).toBeVisible();
    await expect(page.locator('#mvPage')).toHaveValue('2');
    expect(reqs.filter(r => forced(r.body) === 'record_specs').length).toBe(1);
    expect(errors).toEqual([]);
  });

  test('shop assistant: streaming answer with a real tool loop, citations, photo, and usage tracking', async ({ page }) => {
    const errors = await boot(page, { key: true, provider });
    const reqs = await mockAI(page, (body, n) => {
      if (forced(body) === 'record_specs') return { sse: sseTool('record_specs', { groups: {}, schedule: [], summary: 'none' }) };
      if (forced(body) === 'remember') return { sse: sseTool('remember', { title: 'Arnold oil', summary: 'Oil type and capacity for Arnold.', notes: [] }) };
      const last = body.messages[body.messages.length - 1];
      if (Array.isArray(last.content) && last.content.some(b => b.type === 'tool_result')) {
        const tr = last.content.find(b => b.type === 'tool_result'); const results = JSON.parse(tr.content);
        const hit = results.find(r => /6\.0 quarts/.test(r.text));
        return `Arnold takes **SAE 5W-20**, **6.0 qt** with the filter [[m:${hit.manualId}:${hit.page}]].`;
      }
      return { sse: sseTool('search_manual', { query: 'engine oil capacity' }, { text: 'Let me check the manual.' }) };
    });
    await uploadManual(page); await expect(page.locator('#maOut')).toContainText('set up'); reqs.length = 0;
    await page.goto('/#ask');
    await page.selectOption('#askV', { index: 1 });
    await page.setInputFiles('#askPhoto', { name: 'dip.png', mimeType: 'image/png', buffer: TINY_PNG });
    await page.fill('#askIn', 'What oil does Arnold take?'); await page.click('#askSend');
    await expect(page.locator('.msg.a').last()).toContainText('6.0 qt');
    await expect(page.locator('.msg.a').last()).toContainText('Searched the manuals');
    const cite = page.locator('.msg.a .cite'); await expect(cite).toHaveText(/p.\s3/);
    expect(reqs.length).toBe(2);
    const first = reqs[0].body; expect(first.system[0].text).toContain('Arnold'); expect(first.tools.map(t => t.name)).toContain('search_manual');
    const img = first.messages[0].content.find(b => b.type === 'image'); expect(img.source.type).toBe('base64'); expect(img.source.media_type).toMatch(/image\/(png|jpeg)/);
    const second = reqs[1].body.messages; expect(second[1].role).toBe('assistant'); expect(second[2].content[0].type).toBe('tool_result');
    await cite.click(); await expect(page.locator('#mvPage')).toHaveValue('3');
    await page.goto('/#settings'); await expect(page.locator('#usage')).toContainText('AI requests'); await expect(page.locator('#usage .fig').nth(1)).toContainText('4'); // spec sheet + 2 chat turns + reading the chat for memories when he left the page
    expect(reqs.some(r => forced(r.body) === 'remember')).toBe(true);
    expect(await page.evaluate(() => window.__garage.S.chats.map(c => [c.title, c.summary, c.msgs.length]))).toEqual([['Arnold oil', 'Oil type and capacity for Arnold.', 2]]);
    expect(errors).toEqual([]);
  });

  test('AI errors are shown in plain English (401, 429, overloaded)', async ({ page }) => {
    await boot(page, { key: true, provider });
    let mode = 401;
    await mockAI(page, () => mode === 'stream' ? { sse: 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n' } : { status: mode, error: mode === 401 ? 'authentication_error' : 'rate_limit_error' });
    await page.goto('/#ask');
    await page.fill('#askIn', 'hello'); await page.click('#askSend');
    await expect(page.locator('.msg.a').last()).toContainText('key was rejected');
    mode = 429; await page.fill('#askIn', 'hello again'); await page.click('#askSend');
    await expect(page.locator('.msg.a').last()).toContainText(provider === 'claude' ? 'rate limit' : 'free Gemini allowance is used up');
    await page.evaluate(() => localStorage.removeItem('garage-gemini-exhausted'));
    mode = 'stream'; await page.fill('#askIn', 'third'); await page.click('#askSend');
    await expect(page.locator('.msg.a').last()).toContainText('overloaded');
  });

  test('quick-fill a log entry from text and a receipt photo', async ({ page }) => {
    const errors = await boot(page, { key: true, provider });
    const vid = await page.evaluate(() => window.__garage.S.vehicles.find(v => v.name === 'Zorro').id);
    const reqs = await mockAI(page, body => {
      expect(forced(body)).toBe('log_entry');
      return { sse: sseTool('log_entry', { vehicleId: vid, date: '2026-12-19', mileage: 98450, title: 'Front brake pads and rotors', category: 'Repair', parts: [{ name: 'Brake pads', pn: 'BR-1572', cost: 64 }, { name: 'Rotors', pn: '', cost: 112 }], cost: 176, laborHours: 2, notes: 'Torqued caliper brackets to 125 lb-ft.', reminderIds: [] }) };
    });
    await page.goto('/#log');
    await page.fill('#qfText', 'Did front pads and rotors on Zorro yesterday at 98,450.');
    await page.setInputFiles('#qfPhoto', { name: 'r.png', mimeType: 'image/png', buffer: TINY_PNG });
    await page.click('#qfGo');
    await expect(page.locator('#qfMsg')).toContainText('Check the fields');
    await expect(page.locator('#lf-title')).toHaveValue('Front brake pads and rotors');
    await expect(page.locator('#lf-parts')).toHaveValue(/BR-1572/);
    await expect(page.locator('#lf-vehicle')).toHaveValue(vid);
    expect(reqs[0].body.messages[0].content.some(b => b.type === 'image')).toBe(true);
    await page.click('#lfSave'); await expect(page.locator('#logList')).toContainText('Front brake pads');
    expect(errors).toEqual([]);
  });

  test('diagnostic workbench: tests, re-ranked causes, conclusion, logged and saved', async ({ page }) => {
    const errors = await boot(page, { key: true, provider });
    let step = 0;
    const reqs = await mockAI(page, body => {
      expect(forced(body)).toBe('diagnostic_step'); step++;
      if (step === 1) return { sse: sseTool('diagnostic_step', { reasoning: 'Lean on both banks at idle suggests unmetered air.', causes: [{ name: 'Vacuum leak', likelihood: 50, why: 'Lean at idle' }, { name: 'Dirty MAF', likelihood: 30, why: 'Under-reads' }, { name: 'Weak fuel pump', likelihood: 20, why: 'Low pressure' }], next_test: { title: 'Smoke or spray test', instructions: ['Idle the engine', 'Spray carb cleaner around the intake'], tool: 'Spray bottle', expected: 'RPM stays steady', record: 'passfail' }, conclusion: null, buy_tool: 'Smoke machine' }) };
      if (step === 2) { expect(lastUserText(body)).toContain('RESULT: Fail'); return { sse: sseTool('diagnostic_step', { reasoning: 'RPM rose when sprayed: a leak.', causes: [{ name: 'Vacuum leak', likelihood: 85, why: 'RPM changed with spray' }, { name: 'Dirty MAF', likelihood: 10, why: 'Less likely' }, { name: 'Weak fuel pump', likelihood: 5, why: 'Unlikely' }], next_test: { title: 'Measure idle STFT', instructions: ['Read STFT B1 in FORScan'], expected: 'Within ±5%', record: 'number', unit: '%' }, conclusion: null }) }; }
      expect(lastUserText(body)).toContain('RESULT: 14 %');
      return { sse: sseTool('diagnostic_step', { reasoning: 'Confirmed.', causes: [{ name: 'Vacuum leak', likelihood: 92, why: 'Confirmed' }], next_test: null, conclusion: { diagnosis: 'Cracked PCV hose', confidence: 90, fix: 'Replace the PCV hose', parts: ['PCV hose'] } }) };
    });
    await page.goto('/#diagnose');
    await page.selectOption('#wbV', { index: 1 }); await page.fill('#wbCodes', 'P0171 P0174');
    await expect(page.locator('#wbCodeInfo')).toContainText('System too lean (Bank 1)');
    await page.fill('#wbSym', 'Rough idle when cold'); await page.click('#wbGo');
    await expect(page.locator('#wbTest')).toContainText('Smoke or spray test');
    await expect(page.locator('#wbCauses .cause').first()).toContainText('50%');
    await page.locator('[data-pf="Fail"]').click();
    await expect(page.locator('#wbTest')).toContainText('Measure idle STFT');
    await expect(page.locator('#wbCauses .cause').first()).toContainText('85%');
    await expect(page.locator('#wbCauses .cause.up')).toHaveCount(1);
    await page.fill('#wbNum', '14'); await page.click('#wbRec');
    await expect(page.locator('#wbTest')).toContainText('Cracked PCV hose');
    await page.click('#wbLog'); await expect(page.locator('#toast')).toContainText('Logged to Arnold');
    await page.goto('/#tools'); await expect(page.locator('#toolWant')).toContainText('Smoke machine');
    await page.goto('/#log'); await expect(page.locator('#logList')).toContainText('Diagnosed: Cracked PCV hose');
    await page.goto('/#diagnose'); await expect(page.locator('#wbPast option')).toHaveCount(2);
    expect(reqs.length).toBe(3);
    // The diagnosis is remembered for later conversations, and later steps were given the car's memory.
    const notes = await page.evaluate(() => window.__garage.S.notes.filter(n => n.source.kind !== 'ford').map(n => [n.source.kind, n.text]));
    expect(notes).toEqual([['diag', expect.stringMatching(/^Diagnosed "Rough idle when cold" \(P0171, P0174\) as Cracked PCV hose \(90% confident\) after 2 tests: Smoke or spray test.*→ Fail/)]]);
    expect(lastUserText(reqs[0].body)).toContain('What the garage remembers about this car');
    await page.goto('/#memory'); await expect(page.locator('#memList .chip').first()).toHaveText('Diagnosis');
    expect(errors).toEqual([]);
  });

  test('job planner and hands-free runner: voice commands, finish logs the job', async ({ page }) => {
    const errors = await boot(page, { key: true, provider });
    await page.addInitScript(() => { window.__spoken = []; });
    const reqs = await mockAI(page, body => {
      if (forced(body) === 'job_plan') return { sse: sseTool('job_plan', { title: 'Front brake pads and rotors', summary: 'Replace front pads and rotors.', minutes: 90, difficulty: 'moderate', parts: [{ name: 'Brake pads', pn: 'BR-1572', qty: '1 set', estCost: 64 }], tools: [{ name: 'Torque wrench', owned: true }], torque: [{ fastener: 'Caliper bracket bolts', spec: '125 lb-ft' }, { fastener: 'Lug nuts', spec: '150 lb-ft' }], steps: [{ text: 'Loosen the lug nuts and lift the car onto stands.' }, { text: 'Remove the caliper bracket.', torque: '125 lb-ft' }, { text: 'Reassemble and torque the lug nuts.', torque: '150 lb-ft' }], safety: ['Use jack stands'] }) };
      return 'Use a C-clamp to push the piston back.';
    });
    await page.goto('/#job');
    await page.selectOption('#jobV', { index: 5 }); await page.fill('#jobQ', 'front brakes'); await page.click('#jobGo');
    await expect(page.locator('#jobTitle')).toContainText('Front brake pads and rotors');
    await expect(page.locator('#jobTorque')).toContainText('125 lb-ft');
    await expect(page.locator('#jobSteps li')).toHaveCount(3);
    await page.click('#jobRun');
    await expect(page.locator('#jrStep')).toContainText('Loosen the lug nuts');
    await page.evaluate(async () => { const m = await import('/js/job.js'); m.heard('next'); });
    await expect(page.locator('#jrStep')).toContainText('Remove the caliper bracket');
    await expect(page.locator('#jrExtra')).toContainText('125 lb-ft');
    await page.evaluate(async () => { const m = await import('/js/job.js'); m.heard('how do I push the piston back'); });
    await expect(page.locator('#jrAnswer')).toContainText('C-clamp');
    await page.click('#jrNext'); await expect(page.locator('#jrNext')).toHaveText('Finish');
    await page.click('#jrNext');
    await expect(page.locator('#toast')).toContainText('Logged "Front brake pads and rotors"');
    await page.goto('/#log'); await expect(page.locator('#logList')).toContainText('Job mode');
    expect(reqs.length).toBe(2);
    expect(errors).toEqual([]);
  });

  test('snap and identify: VIN plate photo files the VIN; FORScan plot/analyze/judge; briefing; forecast', async ({ page }) => {
    const errors = await boot(page, { key: true, provider });
    const vid = await page.evaluate(() => window.__garage.S.vehicles.find(v => v.name === 'Frenchy').id);
    const reqs = await mockAI(page, body => {
      const f = forced(body);
      if (f === 'identify_photo') { expect(body.messages[0].content[0].type).toBe('image'); return { sse: sseTool('identify_photo', { kind: 'vin_plate', title: 'VIN label', explanation: 'This is the **VIN** sticker.', urgency: 'info', vehicleId: vid, actions: [{ type: 'set_vin', label: 'Save VIN to Frenchy', vin: '1C4BJWDG5FL512345' }] }) }; }
      if (f === 'set_plot') return { sse: sseTool('set_plot', { show: ['Engine RPM', 'Hi trim'], derived: [{ name: 'Hi trim', expr: 'when(gt([Engine RPM],2000),[STFT B1])' }], range: { t0: 100, t1: 200 }, note: 'Showing trims above 2000 rpm.' }) };
      if (f === 'log_findings') { expect(body.model).toBe('claude-opus-5-5'); return { sse: sseTool('log_findings', { summary: 'Lean at idle around 6.5 minutes.', findings: [{ title: 'Lean spike at idle', detail: 'STFT hit +17%.', severity: 'problem', channels: ['STFT B1', 'Engine RPM'], t0: 380, t1: 450 }], nextSteps: ['Smoke test the intake'] }) }; }
      if (f === 'repair_verdict') return { sse: sseTool('repair_verdict', { verdict: 'fixed', headline: 'Idle trims are back near zero.', evidence: [{ channel: 'STFT B1', before: '+15%', after: '+1%', meaning: 'Leak gone' }] }) };
      if (f === 'forecast') return { sse: sseTool('forecast', { items: [{ item: 'Water pump', when: '~110,000 mi', why: 'Internal pump on the 3.5L', priority: 'soon' }], watch: 'PTU fluid' }) };
      if (body.model === 'claude-haiku-5-5') return 'Good morning. **Arnold** is due for an oil change.';
      return 'ok';
    });
    // briefing auto-runs on the garage page with a key
    await page.goto('/#garage'); await expect(page.locator('#briefOut')).toContainText('Arnold');
    // snap
    await page.click('#fab'); await page.setInputFiles('#snapFile', { name: 'vin.png', mimeType: 'image/png', buffer: TINY_PNG });
    await expect(page.locator('#snapOut')).toContainText('VIN label');
    await page.locator('[data-act="0"]').click(); await expect(page.locator('#toast')).toContainText('VIN saved to Frenchy');
    await page.click('#snapX');
    expect(await page.evaluate(id => window.__garage.S.vehicles.find(v => v.id === id).vin, vid)).toBe('1C4BJWDG5FL512345');
    // forecast
    await page.locator('.carcard', { hasText: 'Arnold' }).click(); await page.click('#fcGo'); await expect(page.locator('#fcOut')).toContainText('Water pump');
    // forscan AI
    await page.goto('/#forscan');
    await page.fill('#fsAsk', 'trims above 2000 rpm'); await page.click('#fsAskF button:not([type])');
    await expect(page.locator('#fsAiOut')).toContainText('Showing trims above 2000 rpm');
    await expect(page.locator('#fsChans')).toContainText('Hi trim');
    await page.click('#fsAnalyze'); await expect(page.locator('#fsAiOut')).toContainText('Lean spike at idle');
    await page.locator('#fsAiOut .find').first().click(); await expect(page.locator('#fsWin')).toContainText('5m');
    await page.click('#fsCmpSample'); await page.click('#fsJudge'); await expect(page.locator('#fsAiOut')).toContainText('Idle trims are back near zero');
    expect(reqs.length).toBeGreaterThanOrEqual(6);
    expect(errors).toEqual([]);
  });

});
