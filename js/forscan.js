// FORScan CSV parsing, sample log generation, calculated channels, statistics and offline anomaly detection.
// Pure module (no DOM) so it runs in Node tests.
import { lb, r3 } from './util.js';

/** Parse a FORScan data-log CSV (comma, semicolon or tab; seconds or ms time). */
export function parseLog(text, name = 'Log') {
  const lines = String(text).split(/\r?\n/).filter(l => l.trim());
  const cnt = c => lines.slice(0, 30).reduce((a, l) => a + l.split(c).length - 1, 0);
  const d = [';', ',', '\t'].sort((a, b) => cnt(b) - cnt(a))[0];
  const split = l => l.split(d).map(s => s.trim().replace(/^"|"$/g, ''));
  const toN = s => s === '' || s == null ? NaN : +(d === ';' ? String(s).replace(',', '.') : s);
  const isNum = s => isFinite(toN(s));
  let h = -1;
  for (let i = 0; i < Math.min(lines.length - 1, 60); i++) {
    const f = split(lines[i]);
    if (f.length >= 2 && f.filter(isNum).length < f.length / 2) {
      const g = split(lines[i + 1]);
      if (g.filter(isNum).length >= Math.max(2, g.length / 3)) { h = i; break; }
    }
  }
  if (h < 0) throw Error('No header row found. Is this a FORScan CSV export?');
  const hdr = split(lines[h]);
  const cols = hdr.map(x => { const m = /^(.*?)\s*[([]([^)\]]*)[)\]]\s*$/.exec(x); return { name: ((m ? m[1] : x) || 'Column').trim(), unit: m ? m[2].trim() : '' }; });
  let ti = hdr.findIndex(x => /time/i.test(x)); if (ti < 0) ti = 0;
  const t = [], vals = cols.map(() => []);
  for (let i = h + 1; i < lines.length; i++) {
    const r = split(lines[i]); const tv = toN(r[ti]); if (!isFinite(tv)) continue;
    t.push(tv); for (let j = 0; j < cols.length; j++) if (j !== ti) vals[j].push(toN(r[j]));
  }
  if (t.length < 2) throw Error('The file has fewer than two data rows.');
  const dts = []; for (let i = 1; i < Math.min(t.length, 500); i++) dts.push(t[i] - t[i - 1]); dts.sort((a, b) => a - b);
  const ms = /^ms$|msec/i.test(cols[ti].unit) || /\(ms\)/i.test(hdr[ti]) || dts[dts.length >> 1] >= 20;
  const t0 = t[0], ts = t.map(x => (x - t0) / (ms ? 1000 : 1));
  const ch = [], seen = {};
  cols.forEach((c, j) => {
    if (j === ti) return; const v = vals[j]; let last = NaN, any = false;
    for (let i = 0; i < v.length; i++) { if (isFinite(v[i])) { last = v[i]; any = true; } else v[i] = last; }
    // back-fill leading gaps with first value
    const first = v.findIndex(isFinite); if (first > 0) for (let i = 0; i < first; i++) v[i] = v[first];
    if (any) { let nm = c.name; if (seen[nm]) nm += ' ' + (++seen[nm]); else seen[nm] = 1; ch.push({ name: nm, unit: c.unit, v }); }
  });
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
    return `${c.name} [${c.unit || '?'}] min ${r3(s.mn)} max ${r3(s.mx)} avg ${r3(s.avg)} | ${b.join(',')}`;
  }).join('\n');
}

/** Find a channel by fuzzy role. */
export function findCh(L, role) {
  const R = {
    rpm: /\brpm\b|engine speed/i, speed: /vehicle speed|\bvss\b|\bspeed\b/i, ect: /coolant|\bect\b/i,
    stft1: /(stft|short.?term.*trim).*(b(ank)?\s*1|1)|^stft$/i, ltft1: /(ltft|long.?term.*trim).*(b(ank)?\s*1|1)|^ltft$/i,
    stft2: /(stft|short.?term.*trim).*(b(ank)?\s*2|2)/i, ltft2: /(ltft|long.?term.*trim).*(b(ank)?\s*2|2)/i,
    o2: /(o2|ho2s).*(b1\s*s1|11|bank\s*1\s*sensor\s*1)/i, maf: /\bmaf\b|mass air/i, tps: /throttle/i, load: /load/i, iat: /intake air temp|\biat\b/i, volt: /volt/i,
  };
  return allCh(L).find(c => R[role]?.test(c.name)) || null;
}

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
    const s = chStats(ect), f = /c/i.test(ect.unit) && !/f/i.test(ect.unit) ? 1 : 0; // celsius?
    const warm = f ? 82 : 180, hot = f ? 110 : 230;
    if (T > 600 && s.mx < warm) out.push({ title: 'Engine never reached operating temperature', detail: `Coolant peaked at ${s.mx.toFixed(0)}${ect.unit} after ${Math.round(T / 60)} minutes. A thermostat stuck open is the usual cause; it also skews fuel trims and economy.`, severity: 'watch', channels: [ect.name], t0: null, t1: null });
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
    let cross = 0, k = 0; for (let i = 1; i < n; i++) { if (ect && ect.v[i] < 150) continue; k++; if ((o2.v[i - 1] - .45) * (o2.v[i] - .45) < 0) cross++; }
    const dur = k / n * T, rate = dur > 0 ? cross / 2 / dur : 0;
    if (dur > 30 && rate < .3) out.push({ title: 'Upstream O2 sensor switching slowly', detail: `The front O2 sensor crossed 0.45 V only ${rate.toFixed(2)} times per second once warm. A healthy sensor in closed loop switches about 1-5 times per second; a lazy one can cause poor economy.`, severity: 'watch', channels: [o2.name], t0: null, t1: null });
    else if (dur > 30) out.push({ title: 'Upstream O2 sensor is switching', detail: `About ${rate.toFixed(1)} switches per second when warm, which looks healthy.`, severity: 'ok', channels: [o2.name], t0: null, t1: null });
  }
  if (!out.length) out.push({ title: 'Nothing unusual found', detail: 'The automatic checks (fuel trims, warm-up, idle stability, O2 switching) found nothing out of range. AI analysis can look deeper.', severity: 'ok', channels: [], t0: null, t1: null });
  const rank = { problem: 0, watch: 1, ok: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]).slice(0, 10);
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
