// OBD-II over an ELM327 adapter: protocol parsing (pure), transports (Web Serial, Web Bluetooth) and a simulator
// that speaks the same text protocol, so the whole pipeline can be demoed and tested without a car.

/** Standard Mode 01 PIDs we poll. f(A,B,...) per SAE J1979. */
export const PIDS = {
  '04': { key: 'load', name: 'Engine load', unit: '%', min: 0, max: 100, f: b => b[0] * 100 / 255 },
  '05': { key: 'ect', name: 'Coolant temp', unit: '°F', min: -40, max: 260, f: b => (b[0] - 40) * 9 / 5 + 32 },
  '06': { key: 'stft1', name: 'STFT B1', unit: '%', min: -25, max: 25, f: b => b[0] / 1.28 - 100 },
  '07': { key: 'ltft1', name: 'LTFT B1', unit: '%', min: -25, max: 25, f: b => b[0] / 1.28 - 100 },
  '0B': { key: 'map', name: 'Intake manifold pressure', unit: 'kPa', min: 0, max: 255, f: b => b[0] },
  '0C': { key: 'rpm', name: 'Engine RPM', unit: 'rpm', min: 0, max: 7000, f: b => (b[0] * 256 + b[1]) / 4 },
  '0D': { key: 'speed', name: 'Vehicle speed', unit: 'mph', min: 0, max: 120, f: b => b[0] * 0.621371 },
  '0F': { key: 'iat', name: 'Intake air temp', unit: '°F', min: -40, max: 200, f: b => (b[0] - 40) * 9 / 5 + 32 },
  '10': { key: 'maf', name: 'MAF', unit: 'g/s', min: 0, max: 200, f: b => (b[0] * 256 + b[1]) / 100 },
  '11': { key: 'tps', name: 'Throttle position', unit: '%', min: 0, max: 100, f: b => b[0] * 100 / 255 },
  '14': { key: 'o2', name: 'O2 B1S1', unit: 'V', min: 0, max: 1.1, f: b => b[0] / 200 },
  '42': { key: 'volt', name: 'Module voltage', unit: 'V', min: 10, max: 16, f: b => (b[0] * 256 + b[1]) / 1000 },
};
export const PID_BY_KEY = Object.fromEntries(Object.entries(PIDS).map(([pid, p]) => [p.key, { pid, ...p }]));
export const DEFAULT_POLL = ['0C', '0D', '05', '06', '07', '10', '04', '11', '14', '42'];

/** Clean a raw ELM reply into hex lines (removes prompt, echoes, SEARCHING..., spaces, ISO-TP frame indexes). */
export function cleanLines(raw) {
  return String(raw).replace(/>/g, '').split(/[\r\n]+/).map(l => l.trim()).filter(Boolean)
    .filter(l => !/^(SEARCHING|BUS INIT|OK$|ELM|\?$)/i.test(l))
    .map(l => l.replace(/\s+/g, '').toUpperCase())
    .map(l => l.replace(/^[0-9A-F]:/, ''));
}

export const NO_DATA = /NO ?DATA|UNABLE|ERROR|STOPPED|CAN ?ERROR|BUFFER/i;

/** Parse a Mode 01 reply for one PID. Returns number or null. */
export function parsePid(raw, pid) {
  if (NO_DATA.test(raw)) return null;
  const def = PIDS[pid.toUpperCase()]; if (!def) return null;
  for (const l of cleanLines(raw)) {
    const i = l.indexOf('41' + pid.toUpperCase());
    if (i >= 0) {
      const hex = l.slice(i + 4), bytes = [];
      for (let k = 0; k + 1 < hex.length; k += 2) bytes.push(parseInt(hex.slice(k, k + 2), 16));
      if (!bytes.length) return null;
      return def.f(bytes);
    }
  }
  return null;
}

/** Decode a 2-byte DTC (hex string of 4 chars). */
export function decodeDtcHex(h) {
  if (!/^[0-9A-F]{4}$/i.test(h) || /^0000$/.test(h)) return null;
  const b = parseInt(h, 16);
  return 'PCBU'[(b >> 14) & 3] + ((b >> 12) & 3) + ((b >> 8) & 15).toString(16).toUpperCase() + ((b >> 4) & 15).toString(16).toUpperCase() + (b & 15).toString(16).toUpperCase();
}

/** Parse Mode 03 (stored) or 07 (pending) reply into codes. mode = '43' | '47'. Handles CAN count byte and multi-frame. */
export function parseDtcs(raw, mode = '43') {
  if (NO_DATA.test(raw)) return [];
  let lines = cleanLines(raw);
  // multi-frame (ISO-TP) reply: first line is the byte count (e.g. "00A"), frames follow and form one response
  let multi = false;
  if (lines.length > 1 && /^[0-9A-F]{3}$/.test(lines[0])) { lines = [lines.slice(1).join('')]; multi = true; }
  const out = new Set();
  const responses = lines.filter(l => l.startsWith(mode)).map(l => l.slice(mode.length));
  for (let hex of responses) {
    // CAN: first byte is the number of codes; payload is 2 bytes each
    if (multi || hex.length % 4 === 2) { const n = parseInt(hex.slice(0, 2), 16); hex = hex.slice(2, 2 + n * 4); }
    for (let i = 0; i + 4 <= hex.length; i += 4) { const c = decodeDtcHex(hex.slice(i, i + 4)); if (c) out.add(c); }
  }
  return [...out];
}

export function encodeDtc(code) {
  const sys = 'PCBU'.indexOf(code[0]); const d = parseInt(code[1], 16), rest = parseInt(code.slice(2), 16);
  return ((sys << 14) | (d << 12) | rest).toString(16).toUpperCase().padStart(4, '0');
}

export const INIT = ['ATZ', 'ATE0', 'ATL0', 'ATS0', 'ATH0', 'ATAT1', 'ATSP0', '0100'];

/* ---------------- Simulator ---------------- */
const hx = (n, len = 2) => Math.max(0, Math.min(16 ** len - 1, Math.round(n))).toString(16).toUpperCase().padStart(len, '0');

export const SCENARIOS = {
  healthy: { label: 'Healthy engine', dtcs: [] },
  vacuum: { label: 'Vacuum leak (lean at idle)', dtcs: ['P0171'] },
  thermostat: { label: 'Thermostat stuck open', dtcs: ['P0128'] },
  misfire: { label: 'Cylinder 3 misfire', dtcs: ['P0303', 'P0300'] },
};

/** Simulated ELM327 + engine. Time is driven by now() so tests can step it. */
export class SimElm {
  constructor(scenario = 'healthy', now = () => performance.now() / 1000) {
    this.scenario = SCENARIOS[scenario] ? scenario : 'healthy'; this.now = now; this.t0 = now();
    this.dtcs = [...SCENARIOS[this.scenario].dtcs]; this.pending = this.scenario === 'vacuum' ? ['P0174'] : [];
    this.seed = 11; this.ect = 95; this.lastT = 0; this.ltft = this.scenario === 'vacuum' ? 9 : 1.5; this.name = 'Simulator';
  }
  rnd() { this.seed = (this.seed * 16807) % 2147483647; return this.seed / 2147483647 - .5; }
  state() {
    const s = this.now() - this.t0, dt = Math.max(0, s - this.lastT); this.lastT = s;
    const sc = this.scenario;
    // drive cycle: idle 0-20s, cruise 20-60, idle 60-80, accelerate 80-95, cruise ... repeats every 120s
    const c = s % 120;
    const speed = c < 20 ? 0 : c < 30 ? (c - 20) * 4.5 : c < 60 ? 45 + 5 * Math.sin(c / 4) : c < 65 ? Math.max(0, 45 - (c - 60) * 9) : c < 80 ? 0 : c < 95 ? (c - 80) * 4.3 : 64 + 3 * Math.sin(c / 3);
    const idle = speed < 1;
    let rpm = idle ? 700 + 15 * this.rnd() : 1100 + speed * 26 + (c >= 80 && c < 95 ? 900 : 0) + 40 * this.rnd();
    if (sc === 'misfire') rpm += (this.rnd() > .35 ? -70 : 0) * (idle ? 1.6 : .6);
    const target = sc === 'thermostat' ? 150 : 200;
    this.ect += (target - this.ect) * Math.min(1, dt * .05);
    const tps = idle ? 0 : 12 + speed * .25 + (c >= 80 && c < 95 ? 25 : 0);
    const load = idle ? 21 + 2 * this.rnd() : 28 + tps * .8;
    const maf = rpm / 1000 * 2.6 * (.35 + tps / 45) + .2 * this.rnd();
    let stft = 3 * this.rnd();
    if (sc === 'vacuum') stft += idle ? 16 + 3 * this.rnd() : 4;
    if (sc === 'thermostat') stft += 3;
    if (sc === 'misfire') stft += 2 + 3 * this.rnd();
    const warm = this.ect > 150 || sc === 'thermostat';
    const o2 = !warm ? .45 : sc === 'misfire' && this.rnd() > .2 ? .2 + .1 * this.rnd() : .45 + .38 * Math.sin(s * (idle ? 2.6 : 6.5)) + .04 * this.rnd();
    return { rpm, speedKph: speed / .621371, ectC: (this.ect - 32) * 5 / 9, stft, ltft: this.ltft, maf, load, tps, o2, iatC: 22, map: idle ? 32 : 40 + tps * .6, volt: idle ? 14.1 : 14.3 };
  }
  async send(cmd) {
    cmd = String(cmd).trim().toUpperCase().replace(/\s+/g, '');
    await new Promise(r => setTimeout(r, 4));
    if (cmd === 'ATZ') return '\r\rELM327 v1.5\r\r>';
    if (cmd === 'ATI') return 'ELM327 v1.5\r\r>';
    if (cmd === 'ATRV') return '14.2V\r\r>';
    if (cmd === 'ATDPN') return 'A6\r\r>';
    if (cmd.startsWith('AT')) return 'OK\r\r>';
    if (cmd === '0100') return 'SEARCHING...\r41 00 BE 3F A8 13\r\r>'.replace(/ /g, '');
    if (cmd === '03') return this.dtcs.length ? '43' + hx(this.dtcs.length) + this.dtcs.map(encodeDtc).join('') + '\r\r>' : '4300\r\r>';
    if (cmd === '07') return this.pending.length ? '47' + hx(this.pending.length) + this.pending.map(encodeDtc).join('') + '\r\r>' : '4700\r\r>';
    if (cmd === '04') { this.dtcs = []; this.pending = []; return '44\r\r>'; }
    if (/^01[0-9A-F]{2}$/.test(cmd)) {
      const p = cmd.slice(2), st = this.state(); let data;
      switch (p) {
        case '04': data = hx(st.load * 2.55); break;
        case '05': data = hx(st.ectC + 40); break;
        case '06': data = hx((st.stft + 100) * 1.28); break;
        case '07': data = hx((st.ltft + 100) * 1.28); break;
        case '0B': data = hx(st.map); break;
        case '0C': data = hx(st.rpm * 4, 4); break;
        case '0D': data = hx(st.speedKph); break;
        case '0F': data = hx(st.iatC + 40); break;
        case '10': data = hx(st.maf * 100, 4); break;
        case '11': data = hx(st.tps * 2.55); break;
        case '14': data = hx(st.o2 * 200) + 'FF'; break;
        case '42': data = hx(st.volt * 1000, 4); break;
        default: return 'NO DATA\r\r>';
      }
      return '41' + p + data + '\r\r>';
    }
    return '?\r\r>';
  }
  async open() { } async close() { }
}

/* ---------------- Real transports ---------------- */
class LineReader {
  constructor() { this.buf = ''; this.waiters = []; }
  push(text) { this.buf += text; this.flush(); }
  flush() { const i = this.buf.indexOf('>'); if (i >= 0 && this.waiters.length) { const out = this.buf.slice(0, i + 1); this.buf = this.buf.slice(i + 1); this.waiters.shift()(out); this.flush(); } }
  next(timeout = 4000) {
    return new Promise((res, rej) => {
      const t = setTimeout(() => { const k = this.waiters.indexOf(w); if (k >= 0) this.waiters.splice(k, 1); rej(Error('Adapter did not answer in time')); }, timeout);
      const w = v => { clearTimeout(t); res(v); }; this.waiters.push(w); this.flush();
    });
  }
}

export class SerialElm {
  constructor() { this.name = 'USB adapter'; this.rd = new LineReader(); }
  static supported() { return typeof navigator !== 'undefined' && 'serial' in navigator; }
  async open() {
    this.port = await navigator.serial.requestPort();
    await this.port.open({ baudRate: 38400 });
    this.writer = this.port.writable.getWriter();
    const dec = new TextDecoder(); this.reader = this.port.readable.getReader();
    (async () => { try { for (; ;) { const { value, done } = await this.reader.read(); if (done) break; this.rd.push(dec.decode(value)); } } catch { } })();
  }
  async send(cmd) { const p = this.rd.next(cmd === 'ATZ' || cmd === '0100' ? 10000 : 4000); await this.writer.write(new TextEncoder().encode(cmd + '\r')); return p; }
  async close() { try { await this.reader?.cancel(); this.writer?.releaseLock(); await this.port?.close(); } catch { } }
}

const BLE_SERVICES = [0xFFF0, 0xFFE0, 0x18F0, 0xFFE5, 'e7810a71-73ae-499d-8c15-faa9aef0c3f2', '0000fff0-0000-1000-8000-00805f9b34fb'];
export class BleElm {
  constructor() { this.name = 'Bluetooth adapter'; this.rd = new LineReader(); }
  static supported() { return typeof navigator !== 'undefined' && 'bluetooth' in navigator; }
  async open() {
    this.dev = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: BLE_SERVICES });
    const gatt = await this.dev.gatt.connect(); this.name = this.dev.name || this.name;
    let write = null, notify = null;
    for (const s of await gatt.getPrimaryServices()) {
      for (const c of await s.getCharacteristics().catch(() => [])) {
        if (!notify && (c.properties.notify || c.properties.indicate)) notify = c;
        if (!write && (c.properties.write || c.properties.writeWithoutResponse)) write = c;
      }
      if (write && notify) break;
    }
    if (!write || !notify) throw Error('This Bluetooth device does not look like an ELM327 adapter.');
    this.write = write; const dec = new TextDecoder();
    await notify.startNotifications(); notify.addEventListener('characteristicvaluechanged', e => this.rd.push(dec.decode(e.target.value)));
  }
  async send(cmd) {
    const p = this.rd.next(cmd === 'ATZ' || cmd === '0100' ? 10000 : 4000), data = new TextEncoder().encode(cmd + '\r');
    if (this.write.properties.writeWithoutResponse) await this.write.writeValueWithoutResponse(data); else await this.write.writeValue(data);
    return p;
  }
  async close() { try { this.dev?.gatt?.disconnect(); } catch { } }
}

/** Drives an adapter: init, poll loop, DTC read/clear. */
export class ObdSession {
  constructor(transport, { onSample, onLog, poll = DEFAULT_POLL } = {}) { this.tr = transport; this.onSample = onSample; this.onLog = onLog || (() => { }); this.poll = poll; this.running = false; this.supported = null; }
  async init() {
    await this.tr.open();
    for (const c of INIT) { const r = await this.tr.send(c); this.onLog(c + ' → ' + r.replace(/[\r\n>]+/g, ' ').trim()); }
  }
  async readDtcs() { const s = parseDtcs(await this.tr.send('03'), '43'), p = parseDtcs(await this.tr.send('07'), '47'); return { stored: s, pending: p.filter(c => !s.includes(c)) }; }
  async clearDtcs() { const r = await this.tr.send('04'); return /44/.test(r); }
  async start() {
    this.running = true; const t0 = performance.now();
    while (this.running) {
      const vals = {};
      for (const pid of this.poll) { if (!this.running) break; try { const v = parsePid(await this.tr.send('01' + pid), pid); if (v != null) vals[PIDS[pid].key] = v; } catch (e) { this.onLog('01' + pid + ' failed: ' + e.message); } }
      if (this.running) this.onSample?.({ t: (performance.now() - t0) / 1000, ...vals });
      await new Promise(r => setTimeout(r, 30));
    }
  }
  stop() { this.running = false; }
  async close() { this.stop(); await this.tr.close(); }
}

/** Rule-based live co-pilot: looks at a window of recent samples and returns plain-English callouts. */
export function liveCallouts(samples) {
  const out = []; if (samples.length < 10) return out;
  const recent = samples.slice(-40), avg = k => { const v = recent.map(s => s[k]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
  const idle = recent.every(s => (s.speed ?? 0) < 1 && (s.rpm ?? 0) < 1100);
  const stft = avg('stft1'), ltft = avg('ltft1'), ect = avg('ect'), rpm = avg('rpm'), volt = avg('volt');
  if (stft != null && stft + (ltft || 0) > 10) out.push({ key: 'lean' + (idle ? 'idle' : ''), sev: 'problem', text: `Fuel trims are adding ${(stft + (ltft || 0)).toFixed(0)}%${idle ? ' at idle' : ''}. ${idle ? 'Lean at idle that improves with RPM usually means a vacuum leak.' : 'Lean under load points toward fuel delivery or the MAF.'}` });
  if (stft != null && stft + (ltft || 0) < -10) out.push({ key: 'rich', sev: 'watch', text: `Fuel trims are pulling ${Math.abs(stft + (ltft || 0)).toFixed(0)}%, so it's running rich. Check for a leaking injector or purge valve.` });
  if (idle && rpm != null) { const v = recent.map(s => s.rpm).filter(x => x != null); const sd = Math.sqrt(v.reduce((a, x) => a + (x - rpm) ** 2, 0) / v.length); if (sd > 30) out.push({ key: 'idle', sev: 'watch', text: `Idle is rough: RPM is swinging about ±${sd.toFixed(0)}. Combined with the trims, that points to a misfire or vacuum leak.` }); }
  const span = samples.length > 1 ? samples[samples.length - 1].t - samples[0].t : 0;
  if (ect != null && span > 240 && ect < 165) out.push({ key: 'cold', sev: 'watch', text: `Coolant is only ${ect.toFixed(0)}°F after ${Math.round(span / 60)} minutes. A thermostat stuck open is likely.` });
  if (ect != null && ect > 235) out.push({ key: 'hot', sev: 'problem', text: `Coolant is at ${ect.toFixed(0)}°F. That's hot: check the fans and coolant level.` });
  if (volt != null && (volt < 13.2) && rpm > 500) out.push({ key: 'volt', sev: 'watch', text: `Charging voltage is ${volt.toFixed(1)} V with the engine running. Normal is 13.5-14.7 V; check the alternator and belt.` });
  return out;
}
