// FORScan CSV files as they come off different laptops: separators, decimal commas, ms time, units, gaps, encodings, length.
// No genuine export was available to copy, so these cover each variation the format could plausibly take.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLog, decodeLog, detectAnomalies, findCh, logMetrics, trimMap, summarize, thinLog } from '../../js/forscan.js';

/** Rows the way a scan tool writes them: a few PIDs answered per sample, the rest of the cells empty. */
function csv({ sep = ',', comma = false, n = 400, time = 'Time(ms)', dt = 125, sparse = true, eol = '\r\n', trail = false, c = false } = {}) {
  const cols = [time, 'RPM(1/min)', 'VSS(' + (c ? 'km/h' : 'mph') + ')', 'ECT(' + (c ? '°C' : '°F') + ')', 'SHRTFT1(%)', 'LONGFT1(%)', 'LOAD(%)', 'O2S11(V)', 'VPWR(V)', 'BOO1'];
  const num = x => { const s = String(x); return comma ? s.replace('.', ',') : s; };
  const out = [cols.join(sep) + (trail ? sep : '')];
  for (let i = 0; i < n; i++) {
    const row = [num(i * dt), 750 + i % 7, 0, c ? 90 : 194, num(12.5), num(2.34), num(21.6), num(i % 4 < 2 ? .15 : .78), num(14.12), i % 20 < 5 ? 'On' : 'Off'];
    out.push(row.map((x, j) => !sparse || j === 0 || i === 0 ? (i === 0 && sparse && j > 1 ? '' : x) : (i + j) % 3 ? '' : x).join(sep) + (trail ? sep : ''));
  }
  return out.join(eol) + eol;
}
const names = L => L.ch.map(c => c.name);
const ALL = ['RPM', 'VSS', 'ECT', 'SHRTFT1', 'LONGFT1', 'LOAD', 'O2S11', 'VPWR', 'BOO1'];

for (const [what, o] of Object.entries({
  'comma': {}, 'comma, trailing separator, LF': { trail: true, eol: '\n' }, 'semicolon': { sep: ';' }, 'semicolon with decimal commas': { sep: ';', comma: true },
  'tab with decimal commas': { sep: '\t', comma: true }, 'every cell filled': { sparse: false }, 'old Mac line ends': { eol: '\r' }, 'semicolon, metric, trailing': { sep: ';', comma: true, trail: true, c: true },
})) test('reads a log: ' + what, () => {
  const L = parseLog(csv(o));
  assert.deepEqual(names(L), ALL);
  assert.equal(L.t.length, 400); assert.equal(L.t[8], 1, 'ms became seconds');
  const v = n => L.ch.find(c => c.name === n);
  assert.equal(v('SHRTFT1').v[200], 12.5); assert.equal(v('VPWR').v[399], 14.12); assert.equal(v('LONGFT1').unit, '%');
  assert.ok(L.ch.every(c => c.v.every(isFinite)), 'gaps are filled from the last reading');
  assert.equal(v('BOO1').unit, '0=Off 1=On'); assert.ok(v('BOO1').v.includes(1) && v('BOO1').v.includes(0));
  const f = detectAnomalies(L).map(x => x.title);
  assert.ok(f.includes('Bank 1 running lean at idle'), f.join()); assert.ok(f.includes('Charging voltage normal'));
});

test('decimal commas inside quotes, and doubled up without quotes', () => {
  assert.equal(parseLog('"Time(ms)","ECT(°C)","VPWR(V)"\n"0","88,5","14,1"\n"100","88,6","14,2"\n"200","88,7","14,2"').ch[1].v[0], 14.1);
  const L = parseLog('Time(s),ECT(°C),VPWR(V)\n0,0,88,5,14,1\n0,1,88,6,14,2\n0,2,88,7,14,2');
  assert.deepEqual([L.t, L.ch[0].v, L.ch[1].v], [[0, .1, .2], [88.5, 88.6, 88.7], [14.1, 14.2, 14.2]]);
  assert.throws(() => parseLog('Time(s),RPM,VPWR(V)\n0,1,750,14,1\n0,2,751,14,2\n0,3,751,14,2'), /semicolons/);
});

test('lines above the header, a line of units, a sep= line and a byte order mark', () => {
  const L = parseLog('\uFEFFsep=;\nFORScan v2.3;2026-12-25\nVehicle;Ford Escape\nSamples;3\nTime;RPM;ECT;SHRTFT1\nms;1/min;°C;%\n0;750;88;1,5\n100;;;2\n200;760;89;');
  assert.deepEqual(L.ch.map(c => [c.name, c.unit]), [['RPM', '1/min'], ['ECT', '°C'], ['SHRTFT1', '%']]);
  assert.deepEqual(L.t, [0, .1, .2]); assert.deepEqual(L.ch[2].v, [1.5, 2, 2]);
});

test('time as seconds, clock time, dates, and a log that restarts', () => {
  assert.deepEqual(parseLog('Time(s),RPM\n0,1\n30,2\n60,3').t, [0, 30, 60], 'slow sampling marked as seconds stays seconds');
  assert.deepEqual(parseLog('Time,RPM\n14:03:22.000,1\n14:03:22.500,2\n14:03:23.000,3').t, [0, .5, 1]);
  assert.deepEqual(parseLog('Time;RPM\n25.12.2026 23:59:59,500;1\n26.12.2026 00:00:00,500;2').t, [0, 1]);
  assert.deepEqual(parseLog('Time(ms),RPM\n0,1\n100,2\n200,3\n0,4\n100,5').t.map(x => +x.toFixed(3)), [0, .1, .2, .3, .4]);
});

test('named states, columns that never answered, and unreadable cells', () => {
  const L = parseLog('Time(ms),FUELSYS1,RPM,EGRDUTY(%),MAF(g/s)\n0,OL,750,,N/A\n100,CL,751,,3.1\n200,CL-Drive,752,,-\n300,CL,753,,3.3');
  assert.deepEqual(names(L), ['FUELSYS1', 'RPM', 'MAF']);
  assert.equal(L.ch[0].unit, '0=CL 1=CL-Drive 2=OL'); assert.deepEqual(L.ch[0].v, [2, 0, 1, 0]); assert.deepEqual(L.ch[2].v, [3.1, 3.1, 3.1, 3.3]);
});

test('files saved as Windows-1252 or UTF-16 keep the degree sign', () => {
  const s = 'Time(ms);ECT(°C)\n0;88\n100;89';
  const w = Uint8Array.from(s, c => c.charCodeAt(0)), u = new Uint8Array(2 + s.length * 2); u.set([0xFF, 0xFE]); [...s].forEach((c, i) => { u[2 + i * 2] = c.charCodeAt(0); });
  for (const b of [w, u, new TextEncoder().encode(s)]) assert.equal(parseLog(decodeLog(b.buffer)).ch[0].unit, '°C');
});

test('checks work in Celsius, km/h and mV', () => {
  const n = 1600, mk = o2 => ({ t: [...Array(n)].map((_, i) => i * .1), der: [], ch: [['RPM', '1/min', () => 2000], ['VSS', 'km/h', () => 40], ['ECT', '°C', () => 92], ['SHRTFT1', '%', () => 1], ['O2S11', 'mV', o2]].map(([name, unit, f]) => ({ name, unit, v: [...Array(n)].map((_, i) => f(i)) })) });
  const live = mk(i => i % 6 < 3 ? 120 : 800), dead = mk(() => 440);
  assert.ok(detectAnomalies(live).some(f => f.title === 'Upstream O2 sensor is switching'));
  assert.ok(detectAnomalies(dead).some(f => f.title === 'Upstream O2 sensor switching slowly'));
  assert.match(summarize(live), /O2S11.*switches/); assert.equal(logMetrics(live).cruiseTrim, null, '40 km/h is not cruising');
  assert.equal(findCh({ ch: [{ name: 'CHT' }], der: [] }, 'ect').name, 'CHT');
});

test('a very long log parses quickly and nothing chokes on it', () => {
  const s = csv({ n: 450000, dt: 50 }), t0 = Date.now(), L = parseLog(s);
  assert.equal(L.t.length, 450000); assert.ok(detectAnomalies(L).length); assert.ok(trimMap(L)); assert.ok(thinLog(L, 6000).t.length <= 6000); logMetrics(L);
  assert.ok(Date.now() - t0 < 20000, 'took ' + (Date.now() - t0) + ' ms'); console.log('450,000 rows in', Date.now() - t0, 'ms');
});
