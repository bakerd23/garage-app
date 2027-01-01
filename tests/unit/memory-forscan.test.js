import { test } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const F = await import('../../js/forscan.js');
const { S } = await import('../../js/db.js');
const memory = await import('../../js/memory.js');
const { md, plain } = await import('../../js/md.js');

/* ---------- FORScan ---------- */
const mk = (n, chans) => ({ t: [...Array(n)].map((_, i) => i * .5), ch: Object.entries(chans).map(([name, f]) => ({ name, unit: name === 'ECT' ? '°F' : '', v: [...Array(n)].map((_, i) => f(i)) })), der: [] });

test("findCh understands FORScan's Ford PID names as well as generic ones", () => {
  const L = mk(2, Object.fromEntries(['RPM', 'VSS', 'ECT', 'SHRTFT1', 'LONGFT1', 'SHRTFT2', 'LONGFT2', 'O2S11', 'VPWR', 'TFT', 'LOAD', 'TP'].map(n => [n, () => 0])));
  const r = Object.fromEntries(['rpm', 'speed', 'ect', 'stft1', 'ltft1', 'stft2', 'ltft2', 'o2', 'volt', 'tft', 'load', 'tps'].map(k => [k, F.findCh(L, k)?.name]));
  assert.deepEqual(r, { rpm: 'RPM', speed: 'VSS', ect: 'ECT', stft1: 'SHRTFT1', ltft1: 'LONGFT1', stft2: 'SHRTFT2', ltft2: 'LONGFT2', o2: 'O2S11', volt: 'VPWR', tft: 'TFT', load: 'LOAD', tps: 'TP' });
  const G = mk(2, { 'Short term fuel trim Bank 2': () => 0, 'Short term fuel trim Bank 1': () => 0, 'O2 B1S1 voltage': () => 0 });
  assert.equal(F.findCh(G, 'stft1').name, 'Short term fuel trim Bank 1'); assert.equal(F.findCh(G, 'stft2').name, 'Short term fuel trim Bank 2');
  assert.equal(F.findCh(G, 'volt'), null, 'an O2 sensor voltage is not the system voltage');
});

test('a real-style FORScan log: lean bank 1 only, low charging voltage, misfires and hot transmission are all flagged', () => {
  const L = mk(400, { RPM: i => 750 + (i % 5), VSS: () => 0, ECT: () => 195, SHRTFT1: () => 14, LONGFT1: () => 4, SHRTFT2: () => 1, LONGFT2: () => 1, VPWR: () => 12.6, TFT: i => 200 + i / 8, MISFIRE_CYL3: i => Math.floor(i / 40), MISFIRE_CYL1: () => 0 });
  const titles = F.detectAnomalies(L).map(f => f.severity + ': ' + f.title);
  assert.ok(titles.includes('problem: Bank 1 leaner than bank 2'), titles.join(' | '));
  assert.ok(titles.includes('problem: Charging voltage low'));
  assert.ok(titles.includes('problem: Misfires counted on MISFIRE_CYL3'));
  assert.ok(titles.includes('watch: Transmission fluid running hot'));
  const ok = F.detectAnomalies(mk(400, { RPM: () => 750, VSS: () => 0, ECT: () => 195, SHRTFT1: () => 1, SHRTFT2: () => 0, VPWR: () => 14.2 })).map(f => f.title);
  assert.ok(ok.includes('Charging voltage normal')); assert.ok(!ok.some(t => /leaner|Misfire/.test(t)));
});

test('trim map tells a vacuum leak from a fuel delivery problem, and skips a cold engine', () => {
  const vac = F.trimMap(F.sampleLog());
  assert.equal(vac.pattern, 'vacuum'); assert.match(vac.verdict, /vacuum leak/); assert.ok(vac.idle > 10);
  // lean only when load is high
  const fuel = F.trimMap(mk(600, { RPM: i => 800 + (i % 30) * 100, LOAD: i => (i % 10) * 10, ECT: () => 195, SHRTFT1: i => (i % 10) >= 6 ? 15 : 1 }));
  assert.equal(fuel.pattern, 'fuel'); assert.ok(fuel.high > 10 && fuel.low < 5);
  const cells = fuel.cells.flat().filter(Boolean); assert.ok(cells.every(c => c.n > 0 && isFinite(c.avg)));
  // throttle stands in for load; a cold engine gives no map
  assert.equal(F.trimMap(mk(600, { RPM: () => 800, TP: () => 10, ECT: () => 120, SHRTFT1: () => 20 })), null);
  assert.equal(F.trimMap(mk(600, { RPM: () => 800, TP: () => 10, ECT: () => 195, SHRTFT1: () => 0 })).loadName, 'Throttle %');
  assert.equal(F.trimMap(mk(50, { RPM: () => 800 })), null);
});

test('logMetrics gives comparable warm-engine numbers; xyPoints respects the window', () => {
  const m = F.logMetrics(F.sampleLog());
  assert.ok(m.idleTrim > 10, 'the sample has a lean idle'); assert.ok(Math.abs(m.cruiseTrim) < 5); assert.equal(m.volts, null); assert.ok(m.maxEct > 190);
  const fixed = F.logMetrics(F.sampleLog({ fixed: true, seed: 19 })); assert.ok(fixed.idleTrim < m.idleTrim - 8, 'the "after" log idles near zero trim');
  const L = F.sampleLog(), p = F.xyPoints(L, 'Engine RPM', 'STFT B1', 100, 200);
  assert.ok(p.length > 100 && p.every(([, , t]) => t >= 100 && t <= 200));
  assert.ok(F.xyPoints(L, 'Engine RPM', 'STFT B1', 0, Infinity, 500).length <= 500);
  assert.deepEqual(F.xyPoints(L, 'nope', 'STFT B1'), []);
});

/* ---------- memory ---------- */
function garage() {
  S.vehicles = [{ id: 'z', name: 'Zorro', year: 2013, make: 'Ford', model: 'Edge' }, { id: 'f', name: 'Frenchy', year: 2015, make: 'Jeep', model: 'Wrangler' }];
  S.notes = [
    { id: 'n1', vehicleId: 'z', text: 'Replaced the PCV valve on 2026-12-20 at 141,200 mi; idle trims dropped from +14% to +3%.', date: '2026-12-20', source: { kind: 'chat', id: 'c1', title: 'Zorro rough idle' }, created: 2 },
    { id: 'n2', vehicleId: 'f', text: 'Has a 2-inch lift and 33-inch tires from the previous owner.', date: '2026-12-01', source: { kind: 'you' }, created: 1 },
    { id: 'n3', vehicleId: null, text: 'Prefers Motorcraft parts on the Fords.', date: '2026-11-02', source: { kind: 'chat' }, created: 0 },
  ];
  S.chats = [{ id: 'c1', vehicleId: 'z', title: 'Zorro rough idle', summary: 'Rough idle traced to a cracked PCV hose.', date: '2026-12-19', updated: new Date(2026, 11, 19, 12).getTime(), msgs: [{ role: 'user', text: 'Zorro idles rough and smells of oil' }, { role: 'assistant', text: 'Check the PCV hose for cracks.' }] }];
  S.services = [{ id: 's1', vehicleId: 'z', date: '2026-12-20', title: 'PCV valve and hose', parts: [{ name: 'PCV valve', pn: 'EV-262' }], notes: 'Hose was cracked at the elbow', mileage: 141200 }];
  S.sessions = [{ id: 'd1', kind: 'diag', vehicleId: 'z', date: '2026-12-18', title: 'P0171: rough idle', symptom: 'rough idle', codes: ['P0171'], steps: [{ title: 'Smoke test', result: 'Smoke at PCV elbow' }], conclusion: { diagnosis: 'Cracked PCV hose', confidence: 90 } }];
  S.logs = [{ id: 'l1', vehicleId: 'z', name: 'Idle after PCV', date: '2026-12-21', review: 'Reviewed FORScan log: idle trims now +3%, normal.' }];
  S.manuals = [{ id: 'm1', vehicleId: 'z', pages: 533 }];
}

test('memoryBrief puts citable memories, past conversations and diagnoses into the prompt', () => {
  garage();
  const z = memory.memoryBrief('z');
  assert.match(z, /\[n:n1\] 2026-12-20 \(Zorro; from Conversation "Zorro rough idle"\): Replaced the PCV valve/);
  assert.match(z, /\[n:n3\].*whole garage.*Motorcraft/, 'garage-wide memories come along');
  assert.doesNotMatch(z, /lift/, "another car's memories stay out");
  assert.match(z, /Earlier conversations:\n- 2026-12-19 Zorro: "Zorro rough idle": Rough idle traced/);
  assert.match(z, /Concluded diagnoses:\n- 2026-12-18 Zorro: "P0171: rough idle" → Cracked PCV hose \(90%\)/);
  assert.match(memory.memoryBrief(null), /lift/);
  S.notes = []; S.chats = []; S.sessions = []; assert.match(memory.memoryBrief('z'), /nothing remembered yet/);
});

test('recall searches memories, conversations, the repair log, diagnoses and FORScan reviews', () => {
  garage();
  const kinds = memory.recall('PCV hose', 'z').map(h => h.kind);
  for (const k of ['memory', 'conversation', 'repair log', 'diagnosis', 'FORScan review']) assert.ok(kinds.includes(k), k + ' in ' + kinds);
  const mem = memory.recall('PCV').find(h => h.kind === 'memory'); assert.equal(mem.cite, '[[n:n1]]'); assert.equal(mem.car, 'Zorro');
  assert.deepEqual(memory.recall('lift tires', 'z').filter(h => h.car === 'Frenchy'), [], 'limited to the car asked about');
  assert.equal(memory.recall('lift tires')[0].id, 'n2');
  assert.deepEqual(memory.recall('carburetor'), []);
  assert.ok(memory.recall('what did we do last time PCV').length, 'filler words are ignored');
});

test('stats count what is remembered; citations render as chips and are dropped from speech', () => {
  garage();
  assert.deepEqual(memory.stats('z'), { notes: 1, chats: 1, repairs: 1, diag: 1, jobs: 0, logs: 1, pages: 533 });
  assert.deepEqual(memory.statLine('z'), ['1 memory', '1 past conversation', '1 repair', '1 diagnosis', '1 saved log']);
  const html = memory.decorate(md('Last time you replaced it [[n:n1]].'));
  assert.match(html, /class="mcite" data-note="n1" title="Replaced the PCV valve[^"]*">remembered · /);
  assert.equal(memory.decorate(md('Gone [[n:nope]].')), '<p>Gone .</p>', 'a forgotten memory leaves no broken chip');
  assert.equal(plain('Last time [[n:n1]] you did it.'), 'Last time  you did it.');
});

test('a thermostat stuck open is caught even when the log is a little under ten minutes', () => {
  const t = [], ect = [], rpm = [];
  for (let i = 0; i < 2900; i++) { const s = i * .2; t.push(s); ect.push(Math.min(165, 68 + s * .4)); rpm.push(750); }
  const L = { name: 'cold', t, ch: [{ name: 'ECT', unit: '°F', v: ect }, { name: 'RPM', unit: 'rpm', v: rpm }], der: [] };
  assert.ok(F.detectAnomalies(L).some(f => f.title === 'Engine never reached operating temperature'));
  // Still warming at the end of a short log: not enough to blame the thermostat.
  const short = { ...L, t: t.slice(0, 1000), ch: [{ name: 'ECT', unit: '°F', v: t.slice(0, 1000).map(s => 68 + s * .3) }, L.ch[1]] };
  assert.ok(!F.detectAnomalies(short).some(f => f.title === 'Engine never reached operating temperature'));
});

test('the same memory told again is recognised; different sides, numbers and days are not merged', () => {
  S.vehicles = [{ id: 'z', name: 'Zorro', year: 2013, make: 'Ford', model: 'Edge' }]; const same = (a, b) => memory.sameMemory(a, b, 'z');
  assert.ok(same('Zorro (2013 Ford Edge) developed a squeal from the belt area on 2026-11-02', 'Zorro: 2013 Ford Edge developed a squeal from the belt area on 2026-11-02, suspected idler pulley, and he plans to replace it'));
  assert.ok(same('Squeal from the belt area, suspected idler pulley; he decided to do it without the puller tool', 'Squeal from the belt area, suspected idler pulley; he decided to wait for the puller tool'));
  assert.ok(!same('Replaced front brake pads and rotors', 'Replaced rear brake pads and rotors'));
  assert.ok(!same('Compression on cylinder 1 was 150 psi', 'Compression on cylinder 2 was 165 psi'));
  assert.ok(!same('Battery voltage resting 12.4 measured on 2026-11-02', 'Battery voltage resting 12.4 measured on 2026-12-02'));
  assert.ok(!same('Squeal from the belt area', 'Fitted a new cabin air filter'));
});
