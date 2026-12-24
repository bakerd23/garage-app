// FORScan CSV parsing, sample log generation, calculated channels, statistics and offline anomaly detection.
// Pure module (no DOM) so it runs in Node tests.
import { lb, r3 } from './util.js';

/** The text of a log file: UTF-8, UTF-16 or (older Windows programs) Windows-1252, where a plain read would garble "°C". */
export function decodeLog(buf) {
  const b = new Uint8Array(buf);
  if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(b);
  if (b.length > 3 && b[1] === 0 && b[3] === 0) return new TextDecoder('utf-16le').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
function splitter(d) {
  return l => {
    if (!l.includes('"')) return l.split(d).map(s => s.trim());
    const out = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) { const c = l[i]; if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; } else if (c === d && !q) { out.push(cur.trim()); cur = ''; } else cur += c; }
    out.push(cur.trim()); return out;
  };
}
const NUM = /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i;
/** A cell as a number: "12.5", "12,5", "1,234.5", "1.234,5" or "1 234,5"; NaN if it isn't one. */
function cell(s) {
  if (!s) return NaN;
  if (NUM.test(s)) return +s;
  s = s.replace(/[\s\u00a0\u202f]/g, '');
  const c = s.lastIndexOf(','), p = s.lastIndexOf('.');
  if (c > p) s = s.replace(/\./g, '').replace(',', '.'); else if (c >= 0) s = s.replace(/,/g, '');
  return NUM.test(s) ? +s : NaN;
}
/** A time cell in seconds or ms: a number, 1:02:03.5 (seconds), or a date and time. clock is true for the last two. */
function timeCell(s) {
  const n = cell(s); if (isFinite(n)) return { v: n, clock: false };
  const m = /^(?:(\d{1,4})[-/.](\d{1,2})[-/.](\d{1,4})[ T])?(\d{1,3}):(\d{2})(?::(\d{2})(?:[.,:](\d{1,6}))?)?$/.exec(s || ''); if (!m) return { v: NaN, clock: false };
  const day = m[1] ? +(m[1].length > 2 ? m[3] : m[2]) : 0, frac = m[7] ? +('.' + m[7]) : 0;
  return { v: m[6] == null ? +m[4] * 60 + +m[5] : day * 86400 + +m[4] * 3600 + +m[5] * 60 + +m[6] + frac, clock: true };
}
const UNIT = /^(m?s|sec|msec|rpm|1\/min|r\/min|%|°?[cf]|deg ?[cf]?|°|m?v|m?a|g\/s|kg\/h|lb\/min|mph|km\/?h|kph|psi|k?pa|bar|m?bar|in ?hg|hz|ohm|nm|lb-?ft|ft-?lb|l|gal|mi|km|count|-|on\/off|yes\/no|λ|mm|in)?$/i;
const ON = /^(on|yes|true|open|active|closed loop|cl)$/i, OFF = /^(off|no|false|closed|inactive|open loop|ol)$/i, BLANK = /^(-+|n\/?a|nan|null|---|\?|no data)$/i;

/**
 * Parse a FORScan data-log CSV. Handles comma, semicolon or tab; decimal points or commas; seconds, ms or clock time;
 * lines above the header; units in the column name or on a line of their own; cells left empty because that PID
 * wasn't read in that sample (the last reading carries forward); and on/off style columns (as 1 and 0).
 */
export function parseLog(text, name = 'Log') {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r\n|\n|\r/).filter(l => /[^\s,;"]/.test(l) && !/^sep=.$/i.test(l));
  const isTime = f => isFinite(timeCell(f[0]).v);
  // The separator is the one that splits the rows into the most columns consistently. Commas come last, because with
  // semicolons or tabs they may only be decimal commas.
  let d = ',', split = splitter(','), best = null;
  const mid = lines.slice(Math.min(3, lines.length >> 1), 60);
  for (const x of [';', '\t', ',']) { const n = mid.filter(l => l.includes(x)).length; if (mid.length && n >= mid.length * .8) { best = x; break; } }
  if (best) { d = best; split = splitter(d); }
  // The first data row starts with a time, and so does the one after it.
  let r0 = -1, h = -1;
  for (let i = 1; i < Math.min(lines.length, 200); i++) {
    const f = split(lines[i]), g = lines[i + 1] && split(lines[i + 1]);
    if (f.length >= 2 && isTime(f) && (!g || (g.length >= 2 && isTime(g)))) { r0 = i; h = i - 1; break; }
  }
  if (h >= 0) { const f = split(lines[h]); if (f.length < 2 || f.filter(c => isFinite(cell(c))).length >= f.length / 2) h = -1; }
  if (h < 0) throw Error('No header row found. Is this a FORScan CSV export?');
  let hdr = split(lines[h]), units = null;
  if (h > 0 && hdr.every(c => UNIT.test(c.replace(/^[([]|[)\]]$/g, '')))) { const up = split(lines[h - 1]); if (up.length === hdr.length && up.some(c => c && !UNIT.test(c))) { units = hdr.map(c => c.replace(/^[([]|[)\]]$/g, '')); hdr = up; } }
  while (hdr.length > 2 && !hdr[hdr.length - 1]) hdr.pop();
  const cols = hdr.map((x, i) => { const m = /^(.*?)\s*[([]([^)\]]*)[)\]]\s*$/.exec(x) || /^(.+?),\s*([^,]{1,8})$/.exec(x); return { name: ((m ? m[1] : x) || 'Column').trim(), unit: units?.[i] || (m ? m[2].trim() : '') }; });
  let ti = hdr.findIndex(x => /^"?(time|timestamp|elapsed)/i.test(x)); if (ti < 0) ti = hdr.findIndex(x => /time/i.test(x)); if (ti < 0) ti = 0;
  // Commas used both between columns and inside numbers: every row has exactly twice as many pieces as the header.
  const n = cols.length, twice = d === ',' && lines.slice(r0, r0 + 20).every(l => split(l).length === 2 * n);
  const t = [], raw = cols.map(() => []); let clock = false, wide = 0;
  for (let i = r0; i < lines.length; i++) {
    let r = split(lines[i]); if (twice && r.length === 2 * n) r = cols.map((_, k) => r[2 * k] + '.' + r[2 * k + 1]);
    const tv = timeCell(r[ti]); if (!isFinite(tv.v)) continue; clock ||= tv.clock;
    if (r.length > n && r.slice(n).some(Boolean)) wide++;
    t.push(tv.v); for (let j = 0; j < n; j++) if (j !== ti) raw[j].push(r[j] ?? '');
  }
  if (t.length < 2) throw Error('The file has fewer than two data rows.');
  if (wide > t.length / 2) throw Error('The rows have more columns than the header. If the numbers use decimal commas, set FORScan to separate columns with semicolons and export again.');
  const dts = []; for (let i = 1; i < Math.min(t.length, 2000); i++) if (t[i] > t[i - 1]) dts.push(t[i] - t[i - 1]); dts.sort((a, b) => a - b);
  const step = dts[dts.length >> 1] || 1, unit = cols[ti].unit;
  const ms = !clock && (/^m(illi)?s(ec)?/i.test(unit) || /\bms\b|msec|millis/i.test(hdr[ti]) || (!/^s(ec|econds?)?$/i.test(unit) && step >= 20));
  // Time always runs forward: a restart (or midnight) continues from where the log was.
  let off = 0; const ts = new Array(t.length); for (let i = 0; i < t.length; i++) { if (i && t[i] < t[i - 1]) off += t[i - 1] - t[i] + step; ts[i] = (t[i] + off - t[0]) / (ms ? 1000 : 1); }
  const ch = [], seen = {};
  cols.forEach((c, j) => {
    if (j === ti) return; const w = raw[j], v = new Array(w.length); let num = 0, word = 0;
    for (let i = 0; i < w.length; i++) { v[i] = cell(w[i]); if (isFinite(v[i])) num++; else if (w[i] && !BLANK.test(w[i])) word++; }
    if (word > num) { // on/off or a named state
      const names = [...new Set(w.filter(x => x && !BLANK.test(x)))]; if (names.length > 12) return;
      const sw = names.every(x => ON.test(x) || OFF.test(x)) && (names.some(x => ON.test(x)) !== names.some(x => OFF.test(x)) || names.length === 2), order = names.sort();
      for (let i = 0; i < w.length; i++) v[i] = !w[i] || BLANK.test(w[i]) ? NaN : sw ? (ON.test(w[i]) ? 1 : 0) : order.indexOf(w[i]);
      c.unit = sw ? names.map(x => (ON.test(x) ? 1 : 0) + '=' + x).sort().join(' ') : order.map((x, k) => k + '=' + x).join(' '); num = word;
    }
    if (!num) return;
    let last = NaN; for (let i = 0; i < v.length; i++) { if (isFinite(v[i])) last = v[i]; else v[i] = last; }
    // back-fill leading gaps with first value
    const first = v.findIndex(isFinite); for (let i = 0; i < first; i++) v[i] = v[first];
    let nm = c.name; if (seen[nm]) nm += ' ' + (++seen[nm]); else seen[nm] = 1; ch.push({ name: nm, unit: c.unit, v });
  });
  if (!ch.length) throw Error('The file has times but no readings.');
  return { name, t: ts, ch, der: [] };
}

/** Deterministic made-up drive with a vacuum-leak style trim spike around 380-450 s. opts.fixed removes the fault. */
export function sampleLog(opts = {}) {
  const n = opts.n || 6000, t = [], C = {}; const add = (k, u) => C[k] = { name: k, unit: u, v: [] };
  add('Engine RPM', 'rpm'); add('Vehicle speed', 'mph'); add('Coolant temp', '°F'); add('STFT B1', '%'); add('LTFT B1', '%'); add('MAF', 'g/s'); add('Throttle position', '%'); add('O2 B1S1', 'V'); add('Engine load', '%');
  let ect = 72, seed = opts.seed || 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - .5;
  for (let i = 0; i < n; i++) {
    const s = i * .1; t.push(s);
    const sp = s < 40 ? 0 : s < 380 ? Math.max(0, 45 + 18 * Math.sin(s / 37) + 10 * Math.sin(s / 11)) : s < 450 ? 0 : Math.max(0, 30 + 12 * Math.sin(s / 23));
    const idle = sp < 1, rpm = idle ? (680 + 20 * rnd() + (!opts.fixed && s > 380 && s < 450 ? 40 * Math.sin(s * 3) : 0)) : (900 + sp * 31 + 120 * Math.sin(s / 5) + 30 * rnd());
    ect += (197 - ect) * .0009 + (ect > 196 ? -.02 : 0);
    const tp = idle ? 1.5 : 8 + sp * .32 + 6 * Math.sin(s / 5);
    const leak = !opts.fixed && s > 380 && s < 450 ? 14 + 3 * Math.sin(s) : 0;
    const stft = (rnd() * 6) + leak;
    C['Engine RPM'].v.push(rpm); C['Vehicle speed'].v.push(sp); C['Coolant temp'].v.push(ect); C['STFT B1'].v.push(stft); C['LTFT B1'].v.push(opts.fixed ? 1.2 : 2.3 + (s > 400 ? .8 : 0));
    C['MAF'].v.push(rpm / 1000 * 3.1 * (.3 + tp / 50) + rnd() * .3); C['Throttle position'].v.push(tp); C['O2 B1S1'].v.push(ect < 150 ? .45 : .45 + .4 * Math.sin(s * (idle ? 2.4 : 6)) + rnd() * .05); C['Engine load'].v.push(idle ? 22 + rnd() * 2 : 25 + tp * .9);
  }
  return { name: opts.fixed ? 'Sample drive after repair (made-up data)' : 'Sample drive (made-up data)', t, ch: Object.values(C), der: [], sample: true };
}

/** Compile a calculated-channel expression into k => value. Channels referenced as [Name]. */
export function compileExpr(src, chans) {
  let i = 0; const s = String(src); const ws = () => { while (/\s/.test(s[i] || '')) i++; }; const peek = () => { ws(); return s[i]; };
  const FN = { abs: Math.abs, sqrt: Math.sqrt, log: Math.log, exp: Math.exp, round: Math.round, min: Math.min, max: Math.max, gt: (a, b) => a > b ? 1 : 0, lt: (a, b) => a < b ? 1 : 0, when: (c, v) => c > 0 ? v : NaN };
  function prim() {
    ws(); const c = s[i];
    if (c === '(') { i++; const e = add(); ws(); if (s[i++] !== ')') throw Error('Missing )'); return e; }
    if (c === '-') { i++; const e = pw(); return k => -e(k); }
    if (c === '[') { const j = s.indexOf(']', i); if (j < 0) throw Error('Missing ]'); const nm = s.slice(i + 1, j).trim().toLowerCase(); i = j + 1; const ch = chans.find(x => x.name.toLowerCase() === nm); if (!ch) throw Error('No channel named "' + nm + '"'); const v = ch.v; return k => v[k]; }
    const m = /^(\d+\.?\d*(e[-+]?\d+)?|\.\d+)/i.exec(s.slice(i)); if (m) { i += m[0].length; const n = +m[0]; return () => n; }
    const f = /^([a-z]+)\s*\(/i.exec(s.slice(i)); if (f) { const fn = FN[f[1].toLowerCase()]; if (!fn) throw Error('Unknown function ' + f[1]); i += f[0].length; const args = [add()]; while (peek() === ',') { i++; args.push(add()); } ws(); if (s[i++] !== ')') throw Error('Missing )'); return k => fn(...args.map(a => a(k))); }
    throw Error(c == null ? 'Expression ends too early' : 'Unexpected "' + c + '"');
  }
  function pw() { const a = prim(); if (peek() === '^') { i++; const b = pw(); return k => a(k) ** b(k); } return a; }
  function mul() { let a = pw(); for (; ;) { const c = peek(); if (c === '*' || c === '/') { i++; const b = pw(), x = a; a = c === '*' ? k => x(k) * b(k) : k => x(k) / b(k); } else return a; } }
  function add() { let a = mul(); for (; ;) { const c = peek(); if (c === '+' || c === '-') { i++; const b = mul(), x = a; a = c === '+' ? k => x(k) + b(k) : k => x(k) - b(k); } else return a; } }
  const e = add(); ws(); if (i < s.length) throw Error('Unexpected "' + s[i] + '"'); return e;
}

export const allCh = L => L ? L.ch.concat(L.der) : [];
export function addDerived(L, name, expr) {
  name = String(name || '').trim(); expr = String(expr || '').trim(); if (!name || !expr) throw Error('Use the form: Name = expression');
  const f = compileExpr(expr, allCh(L).filter(c => c.name !== name)), n = L.t.length, v = new Array(n);
  for (let k = 0; k < n; k++) { const x = f(k); v[k] = isFinite(x) ? x : NaN; }
  L.der = L.der.filter(c => c.name !== name); L.der.push({ name, unit: '', v, expr });
  return name;
}

export function chStats(c, i0 = 0, i1 = c.v.length) {
  let mn = Infinity, mx = -Infinity, s = 0, k = 0, s2 = 0;
  for (let i = i0; i < i1; i++) { const v = c.v[i]; if (!isFinite(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; s += v; s2 += v * v; k++; }
  const avg = k ? s / k : NaN; return { mn, mx, avg, sd: k ? Math.sqrt(Math.max(0, s2 / k - avg * avg)) : NaN, n: k };
}

/** Bucketed summary for AI prompts: per channel unit/min/max/avg + NB bucket averages. */
export function summarize(L, NB = 48, maxCh = 24) {
  const T = L.t[L.t.length - 1], bw = T / NB;
  return allCh(L).slice(0, maxCh).map(c => {
    const s = chStats(c), b = [];
    for (let k = 0; k < NB; k++) { const i0 = lb(L.t, k * bw), i1 = lb(L.t, (k + 1) * bw); b.push(r3(chStats(c, i0, Math.max(i1, i0 + 1)).avg)); }
    // Averages hide activity (a switching O2 sensor averages to the same 0.45 V as a dead one), so add the spread and, for O2 sensors, the switching rate.
    let sd = 0, k = 0; for (const x of c.v) if (isFinite(x)) { sd += (x - s.avg) ** 2; k++; } sd = k ? Math.sqrt(sd / k) : 0;
    let extra = '';
    if (/o2|ho2s/i.test(c.name) && /^m?v/i.test(c.unit || 'V') && s.mx < 1.5 * o2Mid(c) / .45) { const mid = o2Mid(c); let cr = 0; for (let i = 1; i < c.v.length; i++) if ((c.v[i - 1] - mid) * (c.v[i] - mid) < 0) cr++; extra = ` switches ${(cr / Math.max(1, T)).toFixed(2)}/s across 0.45 V`; }
    return `${c.name} [${c.unit || '?'}] min ${r3(s.mn)} max ${r3(s.mx)} avg ${r3(s.avg)} sd ${r3(sd)}${extra} | ${b.join(',')}`;
  }).join('\n');
}

/**
 * Find a channel by fuzzy role. Understands generic OBD-II names ("STFT B1", "Short term fuel trim bank 1") and
 * FORScan's Ford PID names ("SHRTFT1", "LONGFT2", "VPWR", "TFT", "O2S11").
 */
const ST = /stft|shrtft|short.?term.*trim/i, LT = /ltft|longft|long.?term.*trim/i;
const bankN = (n, name) => new RegExp(`b(ank)?\\s*${n}(?!\\d)|(stft|shrtft|ltft|longft)\\s*${n}(?!\\d)`, 'i').test(name);
const ROLE = {
  rpm: n => /\brpm\b|engine speed/i.test(n), speed: n => /vehicle speed|\bvss\b|\bspeed\b/i.test(n), ect: n => /coolant|\bect\b|\bcht\b|cylinder head temp/i.test(n),
  stft1: n => ST.test(n) && (bankN(1, n) || !bankN(2, n)), ltft1: n => LT.test(n) && (bankN(1, n) || !bankN(2, n)),
  stft2: n => ST.test(n) && bankN(2, n), ltft2: n => LT.test(n) && bankN(2, n),
  o2: n => /(o2|ho2s).*(b1\s*s1|11|bank\s*1\s*sensor\s*1)/i.test(n), maf: n => /\bmaf\b|mass air/i.test(n) && !/volt/i.test(n), tps: n => /throttle|\btp\b|\btp_(rel|act)/i.test(n), load: n => /load/i.test(n), iat: n => /intake air temp|\biat\b/i.test(n),
  volt: n => /module voltage|battery|vpwr|system voltage|ecu.?volt|^volt/i.test(n), tft: n => /\btft\b|trans\w*.*temp/i.test(n), knock: n => /knock|\bkr\b|spark.*retard/i.test(n),
};
export function findCh(L, role) { const f = ROLE[role]; return f ? allCh(L).find(c => f(c.name)) || null : null; }
const isMisfire = n => /misf|mf_?cyl|misfire/i.test(n);
/** The rich/lean midpoint of a narrowband O2 sensor, in the channel's own unit. */
const o2Mid = c => /^mv/i.test(c.unit || '') ? 450 : .45;
const toF = (c, v) => /c/i.test(c.unit || '') && !/f/i.test(c.unit || '') ? v * 9 / 5 + 32 : v;

/**
 * Offline anomaly detection (no AI). Returns findings like the AI's:
 * {title, detail, severity:'ok'|'watch'|'problem', channels, t0, t1}
 */
export function detectAnomalies(L) {
  const out = [], t = L.t, n = t.length, T = t[n - 1];
  const rpm = findCh(L, 'rpm'), spd = findCh(L, 'speed'), ect = findCh(L, 'ect');
  const idleAt = i => (spd ? spd.v[i] < 1 : true) && (rpm ? rpm.v[i] < 1100 && rpm.v[i] > 300 : true);
  // windows where condition holds for >= minDur seconds
  const windows = (pred, minDur) => {
    const w = []; let s = -1;
    for (let i = 0; i <= n; i++) { const ok = i < n && pred(i); if (ok && s < 0) s = i; if (!ok && s >= 0) { if (t[i - 1] - t[s] >= minDur) w.push([s, i - 1]); s = -1; } }
    return w;
  };
  for (const [role, lab] of [['stft1', 'Bank 1'], ['stft2', 'Bank 2']]) {
    const c = findCh(L, role); if (!c) continue;
    const lt = findCh(L, role.replace('s', 'l'));
    const tot = i => c.v[i] + (lt ? lt.v[i] || 0 : 0);
    const lean = windows(i => tot(i) > 10, 3), rich = windows(i => tot(i) < -10, 3);
    for (const [a, b] of lean) {
      const idle = idleAt(a) && idleAt(b);
      const st = chStats({ v: c.v.slice(a, b + 1) });
      out.push({ title: `${lab} running lean${idle ? ' at idle' : ''}`, detail: `Short-term trim averaged ${st.avg.toFixed(1)}% (peak ${st.mx.toFixed(1)}%) for ${(t[b] - t[a]).toFixed(0)} s${lt ? ', with long-term trim adding ' + chStats(lt, a, b + 1).avg.toFixed(1) + '%' : ''}. ${idle ? 'Lean at idle that improves with load usually points to a vacuum leak (intake gasket, PCV, brake booster hose).' : 'Lean under load points more toward fuel delivery (weak pump, clogged filter) or a dirty MAF.'}`, severity: st.avg > 15 ? 'problem' : 'watch', channels: [c.name, ...(lt ? [lt.name] : []), ...(rpm ? [rpm.name] : [])], t0: r3(t[a]), t1: r3(t[b]) });
    }
    for (const [a, b] of rich) {
      const st = chStats({ v: c.v.slice(a, b + 1) });
      out.push({ title: `${lab} running rich`, detail: `Fuel trim averaged ${st.avg.toFixed(1)}% for ${(t[b] - t[a]).toFixed(0)} s. The computer is pulling fuel: check for a leaking injector, high fuel pressure, or a sticking purge valve.`, severity: 'watch', channels: [c.name], t0: r3(t[a]), t1: r3(t[b]) });
    }
    if (lt) { const s = chStats(lt); if (Math.abs(s.avg) > 8) out.push({ title: `${lab} long-term trim high`, detail: `Long-term trim averaged ${s.avg.toFixed(1)}% across the whole log, so the computer has learned a ${s.avg > 0 ? 'lean' : 'rich'} correction.`, severity: Math.abs(s.avg) > 15 ? 'problem' : 'watch', channels: [lt.name], t0: null, t1: null }); }
  }
  if (ect) {
    const s = chStats(ect), f = /c/i.test(ect.unit || '') && !/f/i.test(ect.unit || '') ? 1 : 0; // celsius?
    const warm = f ? 82 : 180, hot = f ? 110 : 230;
    const tl = chStats(ect, lb(t, T * .7)), flat = tl.n > 5 && tl.mx - tl.mn < 6;
    if ((T > 600 || (T > 420 && flat)) && s.mx < warm) out.push({ title: 'Engine never reached operating temperature', detail: `Coolant peaked at ${s.mx.toFixed(0)}${ect.unit} after ${Math.round(T / 60)} minutes. A thermostat stuck open is the usual cause; it also skews fuel trims and economy.`, severity: 'watch', channels: [ect.name], t0: null, t1: null });
    if (s.mx > hot) { const i = ect.v.indexOf(s.mx); out.push({ title: 'Coolant temperature very high', detail: `Coolant reached ${s.mx.toFixed(0)}${ect.unit}. Check coolant level, fan operation and the thermostat before driving further.`, severity: 'problem', channels: [ect.name], t0: r3(Math.max(0, t[i] - 10)), t1: r3(t[i]) }); }
    else if (s.mx >= warm) out.push({ title: 'Warm-up looks normal', detail: `Coolant climbed from ${ect.v[0].toFixed(0)} to about ${s.mx.toFixed(0)}${ect.unit} and held steady.`, severity: 'ok', channels: [ect.name], t0: null, t1: null });
  }
  if (rpm) {
    const idles = windows(idleAt, 8);
    for (const [a, b] of idles) {
      const s = chStats(rpm, a, b + 1);
      if (s.sd > 25) out.push({ title: 'Unsteady idle', detail: `Idle speed wandered with a spread of ±${s.sd.toFixed(0)} rpm (normal is under about ±20). Combined with trims this helps separate vacuum leaks from misfires.`, severity: 'watch', channels: [rpm.name], t0: r3(t[a]), t1: r3(t[b]) });
    }
  }
  const o2 = findCh(L, 'o2');
  if (o2 && T > 60) {
    const mid = o2Mid(o2); let cross = 0, k = 0; for (let i = 1; i < n; i++) { if (ect && toF(ect, ect.v[i]) < 150) continue; k++; if ((o2.v[i - 1] - mid) * (o2.v[i] - mid) < 0) cross++; }
    const dur = k / n * T, rate = dur > 0 ? cross / 2 / dur : 0;
    if (dur > 30 && rate < .3) out.push({ title: 'Upstream O2 sensor switching slowly', detail: `The front O2 sensor crossed 0.45 V only ${rate.toFixed(2)} times per second once warm. A healthy sensor in closed loop switches about 1-5 times per second; a lazy one can cause poor economy.`, severity: 'watch', channels: [o2.name], t0: null, t1: null });
    else if (dur > 30) out.push({ title: 'Upstream O2 sensor is switching', detail: `About ${rate.toFixed(1)} switches per second when warm, which looks healthy.`, severity: 'ok', channels: [o2.name], t0: null, t1: null });
  }
  // Bank against bank: one lean bank points at something only that bank shares; both lean points at MAF or fuel.
  const s1 = findCh(L, 'stft1'), s2 = findCh(L, 'stft2');
  if (s1 && s2) {
    const l1 = findCh(L, 'ltft1'), l2 = findCh(L, 'ltft2'); let a1 = 0, a2 = 0, k = 0;
    for (let i = 0; i < n; i++) { if (ect && toF(ect, ect.v[i]) < 150) continue; if (rpm && rpm.v[i] < 400) continue; a1 += s1.v[i] + (l1 ? l1.v[i] || 0 : 0); a2 += s2.v[i] + (l2 ? l2.v[i] || 0 : 0); k++; }
    if (k > 20) {
      a1 /= k; a2 /= k; const d = a1 - a2;
      if (Math.abs(d) > 8) out.push({ title: `Bank ${d > 0 ? 1 : 2} leaner than bank ${d > 0 ? 2 : 1}`, detail: `Total fuel trim averaged ${a1.toFixed(1)}% on bank 1 and ${a2.toFixed(1)}% on bank 2 once warm. When only one bank is off, look at what that bank alone has: an intake gasket or vacuum leak on that side, an injector, or that bank's O2 sensor. A MAF or fuel-pressure fault would move both banks together.`, severity: Math.abs(d) > 12 ? 'problem' : 'watch', channels: [s1.name, s2.name, ...(l1 ? [l1.name] : []), ...(l2 ? [l2.name] : [])], t0: null, t1: null });
      else if (a1 > 8 && a2 > 8) out.push({ title: 'Both banks lean by about the same amount', detail: `Total trim averaged ${a1.toFixed(1)}% and ${a2.toFixed(1)}%. A problem shared by both banks points at the MAF sensor (dirty or reading low), low fuel pressure, or a leak common to both (PCV, brake booster, throttle body gasket).`, severity: 'watch', channels: [s1.name, s2.name], t0: null, t1: null });
    }
  }
  const volt = findCh(L, 'volt');
  if (volt) {
    let s = 0, k = 0, mn = Infinity, mi = 0; for (let i = 0; i < n; i++) { if (rpm && rpm.v[i] < 500) continue; const v = volt.v[i]; if (!isFinite(v)) continue; s += v; k++; if (v < mn) { mn = v; mi = i; } }
    if (k > 20) {
      const avg = s / k;
      if (avg < 13.2) out.push({ title: 'Charging voltage low', detail: `With the engine running, system voltage averaged ${avg.toFixed(2)} V. A healthy charging system holds about 13.5–14.8 V. Check the battery terminals and ground straps, the belt, and the alternator output.`, severity: avg < 12.8 ? 'problem' : 'watch', channels: [volt.name], t0: null, t1: null });
      else if (avg > 15.0) out.push({ title: 'Charging voltage high', detail: `System voltage averaged ${avg.toFixed(2)} V with the engine running, above the usual 13.5–14.8 V. An overcharging alternator or regulator can cook the battery and modules.`, severity: 'problem', channels: [volt.name], t0: null, t1: null });
      else out.push({ title: 'Charging voltage normal', detail: `System voltage averaged ${avg.toFixed(2)} V with the engine running (healthy is about 13.5–14.8 V)${mn < 12 ? `, though it dipped to ${mn.toFixed(2)} V once` : ''}.`, severity: mn < 12 ? 'watch' : 'ok', channels: [volt.name], t0: mn < 12 ? r3(Math.max(0, t[mi] - 5)) : null, t1: mn < 12 ? r3(t[mi] + 5) : null });
    }
  }
  const tft = findCh(L, 'tft');
  if (tft) { let mx = -Infinity, mi = 0; for (let i = 0; i < n; i++) { const v = toF(tft, tft.v[i]); if (v > mx) { mx = v; mi = i; } } if (mx > 240) out.push({ title: 'Transmission fluid running hot', detail: `Transmission fluid reached ${mx.toFixed(0)}°F. Above about 240°F fluid life drops fast; check the fluid level and condition and the cooler, especially when towing.`, severity: mx > 260 ? 'problem' : 'watch', channels: [tft.name], t0: r3(Math.max(0, t[mi] - 20)), t1: r3(t[mi]) }); }
  const mfs = allCh(L).filter(c => isMisfire(c.name)).map(c => { let mn = Infinity, mx = -Infinity, first = -1; for (let i = 0; i < n; i++) { const v = c.v[i]; if (!isFinite(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; if (first < 0 && i > 0 && v > c.v[i - 1]) first = i; } return { c, count: mx - mn, first }; }).filter(x => x.count >= 3).sort((a, b) => b.count - a.count);
  if (mfs.length) out.push({ title: mfs.length === 1 ? `Misfires counted on ${mfs[0].c.name}` : `Misfires counted on ${mfs.length} cylinders`, detail: `The misfire counters rose during the log: ${mfs.slice(0, 4).map(x => x.c.name + ' +' + Math.round(x.count)).join(', ')}. ${mfs.length === 1 ? 'One cylinder points at that cylinder\'s coil, plug or injector: swap the coil with a neighbor and see if the misfire follows.' : 'Several cylinders at once points at something shared: fuel pressure, a vacuum leak, or ignition supply.'}`, severity: 'problem', channels: mfs.slice(0, 4).map(x => x.c.name), t0: mfs[0].first >= 0 ? r3(Math.max(0, t[mfs[0].first] - 10)) : null, t1: mfs[0].first >= 0 ? r3(Math.min(T, t[mfs[0].first] + 20)) : null });
  const kn = findCh(L, 'knock');
  if (kn) { const s = chStats(kn); const mx = Math.max(Math.abs(s.mx), Math.abs(s.mn)); if (mx > 6) { const i = kn.v.findIndex(v => Math.abs(v) === mx); out.push({ title: 'Knock retard', detail: `The computer pulled up to ${mx.toFixed(1)}° of timing for knock. Occasional small retard is normal; repeated retard under load points at low-octane fuel, carbon, or running hot.`, severity: mx > 10 ? 'problem' : 'watch', channels: [kn.name], t0: i >= 0 ? r3(Math.max(0, t[i] - 5)) : null, t1: i >= 0 ? r3(t[i] + 5) : null }); } }
  if (!out.length) out.push({ title: 'Nothing unusual found', detail: 'The automatic checks (fuel trims, warm-up, idle stability, O2 switching) found nothing out of range. AI analysis can look deeper.', severity: 'ok', channels: [], t0: null, t1: null });
  const rank = { problem: 0, watch: 1, ok: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]).slice(0, 12);
}

/** Thin a log for storage: returns {t, ch:[{name,unit,v}]} with at most ~maxPts points per channel. */
export function thinLog(L, maxPts = 4000) {
  const n = L.t.length, step = Math.max(1, Math.ceil(n / maxPts)), idx = [];
  for (let i = 0; i < n; i += step) idx.push(i);
  return { t: idx.map(i => r3(L.t[i])), ch: L.ch.map(c => ({ name: c.name, unit: c.unit, v: idx.map(i => r3(c.v[i])) })), step };
}

/** Write a log back to CSV (FORScan-ish format). */
export function logToCsv(L) {
  const cs = allCh(L); const rows = ['Time (s),' + cs.map(c => `${c.name}${c.unit ? ' (' + c.unit + ')' : ''}`).join(',')];
  for (let i = 0; i < L.t.length; i++) rows.push([r3(L.t[i]), ...cs.map(c => isFinite(c.v[i]) ? r3(c.v[i]) : '')].join(','));
  return rows.join('\n');
}


/* ---------- fuel trim map ---------- */
export const RPM_BINS = [0, 900, 1500, 2000, 2500, 3000, Infinity];
export const LOAD_BINS = [0, 20, 40, 60, 80, Infinity];
/**
 * Total fuel trim (short + long term) averaged in RPM × load cells, warm engine only. Where the trim goes lean
 * tells the classic story: lean at idle that fades with load = vacuum leak; lean that grows with load = fuel
 * delivery; lean everywhere = MAF or fuel pressure. Returns null without trim, RPM and load (or throttle) channels.
 */
export function trimMap(L, bank = 1) {
  const st = findCh(L, 'stft' + bank), rpm = findCh(L, 'rpm'); if (!st || !rpm) return null;
  const lt = findCh(L, 'ltft' + bank), ect = findCh(L, 'ect'); let ld = findCh(L, 'load'), loadName = 'Load %'; if (!ld) { ld = findCh(L, 'tps'); loadName = 'Throttle %'; } if (!ld) return null;
  const R = RPM_BINS.length - 1, C = LOAD_BINS.length - 1, sum = [...Array(R)].map(() => Array(C).fill(0)), cnt = [...Array(R)].map(() => Array(C).fill(0));
  const bin = (edges, v) => { for (let k = 0; k < edges.length - 1; k++) if (v < edges[k + 1]) return k; return edges.length - 2; };
  let idle = [0, 0], low = [0, 0], high = [0, 0], used = 0;
  for (let i = 0; i < L.t.length; i++) {
    const r = rpm.v[i], l = ld.v[i], tr = st.v[i] + (lt ? lt.v[i] || 0 : 0); if (!isFinite(r) || !isFinite(l) || !isFinite(tr) || r < 400) continue;
    if (ect && toF(ect, ect.v[i]) < 150) continue; // cold engine: open loop, trims don't mean much
    const a = bin(RPM_BINS, r), b = bin(LOAD_BINS, l); sum[a][b] += tr; cnt[a][b]++; used++;
    if (r < 900) { idle[0] += tr; idle[1]++; } if (l < 40) { low[0] += tr; low[1]++; } if (l >= 60) { high[0] += tr; high[1]++; }
  }
  if (used < 20) return null;
  const av = p => p[1] >= 10 ? p[0] / p[1] : null, I = av(idle), Lo = av(low), Hi = av(high);
  const cells = sum.map((row, a) => row.map((s, b) => cnt[a][b] ? { avg: r3(s / cnt[a][b]), n: cnt[a][b] } : null));
  let verdict = 'Fuel trims stay within about ±8% across the conditions in this log. Nothing points to a fueling problem.', pattern = 'ok';
  const lowSide = I ?? Lo;
  if (lowSide != null && lowSide > 8 && (Hi == null || Hi < lowSide - 4)) { verdict = 'Lean at idle and light load, getting better as load rises. That is the classic sign of unmetered air: a vacuum leak (intake gasket, PCV valve or hose, brake booster line) matters most when airflow is small.'; pattern = 'vacuum'; }
  else if (Hi != null && Hi > 8 && (lowSide == null || Hi > lowSide + 4)) { verdict = 'Leaner as load rises. Either fuel delivery can\'t keep up (weak pump, clogged filter, failing regulator, restricted injectors) or the MAF reads low at high airflow (often just dirty). To tell them apart: a MAF problem also shows at steady cruise and the MAF reads below what the engine should pull; a fuel problem shows lean O2 readings at full throttle and fuel pressure dropping under load.'; pattern = 'fuel'; }
  else if (lowSide != null && Hi != null && lowSide > 8 && Hi > 8) { verdict = 'Lean by about the same amount everywhere. A MAF sensor reading low (often just dirty) or low fuel pressure shifts all conditions alike.'; pattern = 'maf'; }
  else if (lowSide != null && lowSide < -8 && (Hi == null || Hi > lowSide + 4)) { verdict = 'Rich at idle, better under load: look for a leaking injector, a stuck-open purge valve, or high fuel pressure at idle.'; pattern = 'rich-idle'; }
  else if ((lowSide ?? 0) < -8 || (Hi ?? 0) < -8) { verdict = 'Running rich in part of the range: check for leaking injectors, a MAF reading high, or high fuel pressure.'; pattern = 'rich'; }
  return { bank, loadName, rpmBins: RPM_BINS, loadBins: LOAD_BINS, cells, idle: I == null ? null : r3(I), low: Lo == null ? null : r3(Lo), high: Hi == null ? null : r3(Hi), verdict, pattern, samples: used, channels: [st.name, ...(lt ? [lt.name] : []), rpm.name, ld.name] };
}

/* ---------- per-log health numbers, for trends across saved logs ---------- */
/** A few numbers that are comparable from one log to the next (null where the log lacks the channel). */
export function logMetrics(L) {
  const n = L.t.length, rpm = findCh(L, 'rpm'), spd = findCh(L, 'speed'), ect = findCh(L, 'ect'), st = findCh(L, 'stft1'), lt = findCh(L, 'ltft1'), volt = findCh(L, 'volt');
  const warm = i => !ect || toF(ect, ect.v[i]) >= 160;
  const avgWhere = (f, pred) => { let s = 0, k = 0; for (let i = 0; i < n; i++) if (pred(i)) { const v = f(i); if (isFinite(v)) { s += v; k++; } } return k >= 10 ? r3(s / k) : null; };
  const tot = i => st.v[i] + (lt ? lt.v[i] || 0 : 0);
  const idle = i => warm(i) && (spd ? spd.v[i] < 1 : true) && (rpm ? rpm.v[i] > 300 && rpm.v[i] < 1100 : true);
  const cruise = i => warm(i) && spd && spd.v[i] > (/km|kph/i.test(spd.unit || '') ? 48 : 30);
  return {
    idleTrim: st ? avgWhere(tot, idle) : null,
    cruiseTrim: st && spd ? avgWhere(tot, cruise) : null,
    ltft: lt ? avgWhere(i => lt.v[i], warm) : null,
    maxEct: ect ? r3(toF(ect, chStats(ect).mx)) : null,
    volts: volt ? avgWhere(i => volt.v[i], i => !rpm || rpm.v[i] > 500) : null,
    idleRpmSd: rpm ? (() => { const v = []; for (let i = 0; i < n; i++) if (idle(i)) v.push(rpm.v[i]); return v.length >= 20 ? r3(chStats({ v }).sd) : null; })() : null,
    duration: r3(L.t[n - 1]),
  };
}

/** Points for an X-Y scatter, thinned to at most max points, within the time window [t0, t1]. */
export function xyPoints(L, xName, yName, t0 = 0, t1 = Infinity, max = 5000) {
  const x = allCh(L).find(c => c.name === xName), y = allCh(L).find(c => c.name === yName); if (!x || !y) return [];
  const i0 = lb(L.t, t0), i1 = Math.min(L.t.length, lb(L.t, t1 + 1e-9)), step = Math.max(1, Math.ceil((i1 - i0) / max)), out = [];
  for (let i = i0; i < i1; i += step) if (isFinite(x.v[i]) && isFinite(y.v[i])) out.push([x.v[i], y.v[i], L.t[i]]);
  return out;
}
