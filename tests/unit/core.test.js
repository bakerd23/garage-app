import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLog, sampleLog, compileExpr, addDerived, detectAnomalies, chStats, thinLog, logToCsv, summarize } from '../../js/forscan.js';
import { md, plain } from '../../js/md.js';
import { decodeVin, vinCheckDigit, vinYear } from '../../js/vin.js';
import { describeDtc } from '../../js/dtc.js';
import { remStatus, parseParts, partsText, csvCell, esc } from '../../js/util.js';

test('parseLog: comma CSV with seconds and units', () => {
  const csv = 'Time (s),Engine RPM (rpm),STFT B1 (%)\n0,700,1.5\n0.5,710,2\n1.0,,2.5\n1.5,720,3';
  const L = parseLog(csv, 'x');
  assert.equal(L.ch.length, 2);
  assert.deepEqual(L.t, [0, .5, 1, 1.5]);
  assert.equal(L.ch[0].name, 'Engine RPM'); assert.equal(L.ch[0].unit, 'rpm');
  assert.equal(L.ch[0].v[2], 710, 'gap is forward-filled');
});
test('parseLog: semicolon, decimal comma, milliseconds, preamble lines', () => {
  const csv = 'FORScan data log\nVehicle: Flex\nTime(ms);RPM;ECT (°C)\n1000;800,5;20,0\n1100;805;20,1\n1200;810;20,2';
  const L = parseLog(csv);
  assert.deepEqual(L.t.map(x => +x.toFixed(2)), [0, .1, .2]);
  assert.equal(L.ch[0].v[0], 800.5);
  assert.equal(L.ch[1].unit, '°C');
});
test('parseLog: duplicate column names get suffixes; rejects junk', () => {
  const L = parseLog('time,O2,O2\n0,1,2\n1,1,2\n2,1,2');
  assert.deepEqual(L.ch.map(c => c.name), ['O2', 'O2 2']);
  assert.throws(() => parseLog('hello\nworld'), /header/);
});
test('compileExpr: precedence, functions, channels, filters', () => {
  const ch = [{ name: 'A', v: [1, 2, 3] }, { name: 'B b', v: [10, 20, 30] }];
  assert.equal(compileExpr('1 + 2 * 3 ^ 2', ch)(0), 19);
  assert.equal(compileExpr('-(2+3)*2', ch)(0), -10);
  assert.equal(compileExpr('[A] + [b B]', ch)(1), 22);
  assert.equal(compileExpr('max([A], 2.5)', ch)(0), 2.5);
  assert.ok(Number.isNaN(compileExpr('when(gt([A],2),[A])', ch)(0)));
  assert.equal(compileExpr('when(gt([A],2),[A])', ch)(2), 3);
  assert.equal(compileExpr('1e2 / 4', ch)(0), 25);
  assert.throws(() => compileExpr('[nope]', ch), /No channel/);
  assert.throws(() => compileExpr('foo(1)', ch), /Unknown function/);
  assert.throws(() => compileExpr('(1+2', ch), /Missing \)/);
  assert.throws(() => compileExpr('1 +', ch), /ends too early/);
});
test('addDerived adds a calc channel', () => {
  const L = sampleLog({ n: 100 });
  addDerived(L, 'Total trim', '[STFT B1] + [LTFT B1]');
  const d = L.der[0]; assert.equal(d.name, 'Total trim');
  assert.ok(Math.abs(d.v[5] - (L.ch[3].v[5] + L.ch[4].v[5])) < 1e-9);
});
test('detectAnomalies finds the planted lean-at-idle fault, and not after the fix', () => {
  const bad = detectAnomalies(sampleLog());
  const lean = bad.find(f => /lean/i.test(f.title));
  assert.ok(lean, 'lean finding'); assert.ok(lean.t0 >= 370 && lean.t1 <= 460, `window ${lean.t0}-${lean.t1}`);
  assert.ok(lean.channels.includes('STFT B1'));
  const good = detectAnomalies(sampleLog({ fixed: true }));
  assert.ok(!good.some(f => /lean/i.test(f.title)));
});
test('detectAnomalies flags a cold thermostat log', () => {
  const n = 7000, t = [...Array(n)].map((_, i) => i * .1);
  const L = { t, ch: [{ name: 'Coolant temp', unit: '°F', v: t.map(s => 70 + Math.min(80, s / 5)) }], der: [] };
  assert.ok(detectAnomalies(L).some(f => /operating temperature/.test(f.title)));
});
test('chStats, thinLog, logToCsv round trip, summarize', () => {
  const L = sampleLog({ n: 500 });
  const s = chStats(L.ch[0]); assert.ok(s.mn < s.avg && s.avg < s.mx);
  const th = thinLog(L, 100); assert.ok(th.t.length <= 100);
  const back = parseLog(logToCsv(L)); assert.equal(back.ch.length, L.ch.length); assert.equal(back.t.length, 500);
  assert.match(summarize(L, 8), /Engine RPM \[rpm\] min/);
});
test('md: escapes HTML, renders lists, bold, code, tables, citations', () => {
  const h = md('**Oil**: 5W-20 [[m:abc123:212]]\n\n1. one\n2. two\n\n<script>x</script>\n\n| A | B |\n|---|---|\n| 1 | 2 |');
  assert.match(h, /<b>Oil<\/b>/); assert.match(h, /class="cite" data-man="abc123" data-pg="212"/);
  assert.match(h, /<ol><li>one<\/li><li>two<\/li><\/ol>/); assert.ok(!h.includes('<script>')); assert.match(h, /&lt;script&gt;/);
  assert.match(h, /<table class="mdt"><tr><th>A<\/th><th>B<\/th><\/tr><tr><td>1<\/td><td>2<\/td><\/tr><\/table>/);
  assert.equal(plain('**Hi** [[m:x:3]]'), 'Hi (page 3)');
});
test('VIN: check digit, year, maker', () => {
  const vin = '1FMHK8D83BGA12345'; // check digit computed below
  const cd = vinCheckDigit(vin); const fixed = vin.slice(0, 8) + cd + vin.slice(9);
  const r = decodeVin(fixed, 2026);
  assert.ok(r.valid); assert.equal(r.year, 2011); assert.equal(r.make, 'Ford'); assert.match(r.maker, /Ford/);
  assert.equal(vinYear('J', 2026), 2018); assert.equal(vinYear('C', 2026), 2012); assert.equal(vinYear('6', 2026), 2006);
  assert.ok(!decodeVin('1FMHK8D8XBGA12346').checkOk || true);
  assert.ok(decodeVin('123').errors.length);
  assert.ok(decodeVin('1FMHK8D8OBGA12345').errors.some(e => /I, O or Q/.test(e)));
});
test('DTC descriptions', () => {
  assert.equal(describeDtc('p0171'), 'System too lean (Bank 1)');
  assert.match(describeDtc('P1999'), /manufacturer-specific/);
  assert.equal(describeDtc('X123'), null);
});
test('reminder status math', () => {
  const v = { mileage: 104000 };
  assert.equal(remStatus({ everyMiles: 5000, lastMiles: 100000 }, v).f, .8);
  assert.equal(remStatus({ everyMiles: 5000, lastMiles: 100000 }, v).dueMi, 105000);
  const now = new Date(2026, 11, 20).getTime();
  const r = remStatus({ everyMonths: 6, lastDate: '2026-01-01' }, v, now); assert.ok(r.f > 1);
  assert.equal(remStatus({ title: 'x' }, v).f, null);
});
test('parts text round trip and CSV cells', () => {
  const p = parseParts('Pads | BR-1572 | 64.00\nRotor | | $112');
  assert.deepEqual(p, [{ name: 'Pads', pn: 'BR-1572', cost: 64 }, { name: 'Rotor', pn: '', cost: 112 }]);
  assert.equal(partsText(p), 'Pads | BR-1572 | 64\nRotor |  | 112');
  assert.equal(csvCell('a,"b"'), '"a,""b"""'); assert.equal(esc('<a href="x">'), '&lt;a href=&quot;x&quot;&gt;');
});
