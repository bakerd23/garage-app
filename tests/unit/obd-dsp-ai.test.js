import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePid, parseDtcs, decodeDtcHex, encodeDtc, cleanLines, SimElm, ObdSession, liveCallouts, PIDS } from '../../js/obd.js';
import { fft, spectrum, peaks, orderAnalysis, guessRpm, synthEngine, wavBytes } from '../../js/dsp.js';

test('parsePid: RPM, coolant, trims, speed, with noise lines', () => {
  assert.equal(parsePid('410C1AF8\r\r>', '0C'), 1726);
  assert.equal(parsePid('SEARCHING...\r41 0C 0F A0\r\r>', '0C'), 1000);
  assert.equal(Math.round(parsePid('41057B\r>', '05')), 181); // 123-40=83C = 181F
  assert.equal(parsePid('410680\r>', '06'), 0);
  assert.ok(Math.abs(parsePid('4106A0\r>', '06') - 25) < .01);
  assert.ok(Math.abs(parsePid('410D64\r>', '0D') - 62.137) < .01);
  assert.equal(parsePid('NO DATA\r>', '0C'), null);
  assert.equal(parsePid('7E8 03 41 0C 1A F8', '0C'), 1726, 'tolerates header bytes');
});
test('DTC encode/decode and Mode 03 parsing (CAN, legacy, multi-frame, multi-ECU)', () => {
  assert.equal(decodeDtcHex('0171'), 'P0171'); assert.equal(decodeDtcHex('C035'), 'U0035'); assert.equal(decodeDtcHex('4123'), 'C0123'); assert.equal(decodeDtcHex('0000'), null);
  for (const c of ['P0171', 'P0300', 'U0100', 'B1318', 'C0035', 'P2A00']) assert.equal(decodeDtcHex(encodeDtc(c)), c);
  assert.deepEqual(parseDtcs('43020171030\r\r>'.replace('030', '0300'), '43'), ['P0171', 'P0300']);
  assert.deepEqual(parseDtcs('43014300000000\r>', '43'), ['P0143'], 'legacy 3-code frame with padding, code containing 43');
  assert.deepEqual(parseDtcs('4300\r>', '43'), []);
  assert.deepEqual(parseDtcs('00A\r0:430401710174\r1:03000303AAAA\r\r>', '43'), ['P0171', 'P0174', 'P0300', 'P0303']);
  assert.deepEqual(parseDtcs('47010171\r47010174\r>', '47').sort(), ['P0171', 'P0174']);
  assert.deepEqual(cleanLines('SEARCHING...\r41 00 BE 3F\r>'), ['4100BE3F']);
});
test('Simulator speaks ELM327 and the session reads data and codes', async () => {
  let t = 0; const sim = new SimElm('vacuum', () => t);
  const samples = []; const s = new ObdSession(sim, { onSample: x => samples.push(x) });
  await s.init();
  const codes = await s.readDtcs(); assert.deepEqual(codes.stored, ['P0171']); assert.deepEqual(codes.pending, ['P0174']);
  for (const pid of ['0C', '05', '06', '0D', '10', '42']) { const v = parsePid(await sim.send('01' + pid), pid); assert.ok(v != null && isFinite(v), pid); assert.ok(v >= PIDS[pid].min - 1 && v <= PIDS[pid].max + 1, pid + '=' + v); }
  t = 10; assert.ok(parsePid(await sim.send('0106'), '06') > 8, 'lean at idle in vacuum scenario');
  assert.ok(await s.clearDtcs()); assert.deepEqual((await s.readDtcs()).stored, []);
  const run = s.start(); await new Promise(r => setTimeout(r, 300)); s.stop(); await run;
  assert.ok(samples.length >= 1 && samples[0].rpm > 500);
});
test('liveCallouts: flags lean idle, cold engine, low voltage', () => {
  const idle = [...Array(50)].map((_, i) => ({ t: i * 6, rpm: 700, speed: 0, stft1: 16, ltft1: 8, ect: 150, volt: 12.6 }));
  const keys = liveCallouts(idle).map(c => c.key);
  assert.ok(keys.includes('leanidle')); assert.ok(keys.includes('cold')); assert.ok(keys.includes('volt'));
  assert.deepEqual(liveCallouts(idle.slice(0, 5)), []);
});
test('FFT of a pure tone peaks at the right bin', () => {
  const n = 1024, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.sin(2 * Math.PI * 50 * i / n);
  fft(re, im); let best = 0; for (let k = 1; k < n / 2; k++) if (Math.hypot(re[k], im[k]) > Math.hypot(re[best], im[best])) best = k;
  assert.equal(best, 50);
});
test('spectrum + peaks + order analysis on a synthetic V6 idle with belt squeal', () => {
  const rate = 22050, sig = synthEngine({ rpm: 750, cylinders: 6, sampleRate: rate, seconds: 3, squealHz: 2350 });
  const spec = spectrum(sig, rate, 8192), pk = peaks(spec, { fMin: 10, fMax: 4000, count: 6 });
  const fire = 750 / 60 * 3; // 37.5 Hz
  assert.ok(pk.some(p => Math.abs(p.hz - fire) < 2), 'firing peak ' + JSON.stringify(pk));
  assert.ok(pk.some(p => Math.abs(p.hz - 2350) < 4), 'squeal peak');
  const rows = orderAnalysis(pk, 750, 6);
  assert.match(rows.find(r => Math.abs(r.hz - fire) < 2).source, /firing frequency/);
  assert.match(rows.find(r => Math.abs(r.hz - 2350) < 4).source, /belt|bearing|not tied/);
  assert.ok(Math.abs(guessRpm(pk, 6) - 750) < 40);
  assert.equal(new DataView(wavBytes(sig.subarray(0, 100), rate)).getUint32(24, true), rate);
});
