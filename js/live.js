// Live OBD-II: ELM327 over Web Bluetooth / Web Serial, or the built-in simulator. Gauges, a scrolling chart,
// a rule-based co-pilot plus optional AI commentary, trouble codes, and recording to a saved log.
import * as ai from './ai.js';
import { md } from './md.js';
import { esc, today, fmtV } from './util.js';
import { PIDS, PID_BY_KEY, DEFAULT_POLL, SCENARIOS, SimElm, SerialElm, BleElm, ObdSession, liveCallouts } from './obd.js';
import { describeDtc } from './dtc.js';
import { $, toast, veh, vehicles, thinking, aiErrText, needKey, vehLine } from './core.js';
import { saveLog } from './forscan-view.js';

let sess = null, samples = [], rec = null, recording = false, lastCall = {}, aiTimer = null, aiBusy = false, drawReq = 0;
const GAUGES = ['rpm', 'speed', 'ect', 'stft1', 'ltft1', 'maf', 'load', 'tps', 'o2', 'volt'];
const CHART = [['rpm', '#d0352b'], ['stft1', '#2f6fd1'], ['ect', '#1f9e6b'], ['speed', '#c27c00']];

function setState(on, label) { $('#liveDot').classList.toggle('on', on); $('#liveState').textContent = label; $('#livePanel').hidden = !on && !samples.length; $('#liveStop').hidden = !on; ['#liveBle', '#liveUsb', '#liveSim', '#liveScen'].forEach(s => $(s).disabled = on); }
function log(line) { const p = $('#liveLog'); p.textContent = (p.textContent + line + '\n').slice(-6000); p.scrollTop = p.scrollHeight; }

async function connect(kind) {
  if (sess) return;
  let tr;
  try {
    tr = kind === 'sim' ? new SimElm($('#liveScen').value) : kind === 'usb' ? new SerialElm() : new BleElm();
    setState(false, 'Connecting…');
    sess = new ObdSession(tr, { onSample, onLog: log, poll: DEFAULT_POLL });
    await sess.init();
    samples = []; lastCall = {}; $('#callouts').innerHTML = '<p class="mute small">Watching. Callouts appear here.</p>'; $('#dtcOut').innerHTML = '';
    setState(true, (tr.name || 'Adapter') + (kind === 'sim' ? ': ' + SCENARIOS[tr.scenario].label : ''));
    $('#livePanel').hidden = false; buildGauges();
    sess.start().catch(e => { log('Stopped: ' + e.message); disconnect(); });
    if ($('#liveAi').checked) startAi();
  } catch (e) {
    sess = null; setState(false, 'Not connected');
    if (e?.name !== 'NotFoundError') toast(e?.message || 'Could not connect to the adapter.'); log('Connect failed: ' + (e?.message || e));
  }
}
async function disconnect() { const s = sess; sess = null; stopAi(); if (s) await s.close().catch(() => { }); setState(false, 'Disconnected'); if (recording) { recording = false; stopRec(); } }

function buildGauges() { $('#gauges').innerHTML = GAUGES.map(k => { const p = PID_BY_KEY[k]; return `<div class="gauge" data-g="${k}"><div class="gn">${esc(p.name)}</div><div class="gv">—</div><div class="small mute">${esc(p.unit)}</div><div class="gb"><i></i></div></div>`; }).join(''); }
function onSample(s) {
  samples.push(s); if (samples.length > 3000) samples.shift();
  if (recording) rec.push(s);
  for (const k of GAUGES) {
    const el = document.querySelector(`[data-g="${k}"]`); if (!el || s[k] == null) continue; const p = PID_BY_KEY[k], v = s[k];
    el.querySelector('.gv').textContent = fmtV(v); el.querySelector('.gb i').style.width = Math.max(0, Math.min(100, (v - p.min) / (p.max - p.min) * 100)) + '%';
    const bad = (k === 'stft1' || k === 'ltft1') && Math.abs(v) > 10 || k === 'ect' && v > 235; el.classList.toggle('warn', bad);
  }
  if (!drawReq) drawReq = requestAnimationFrame(() => { drawReq = 0; draw(); });
  if (samples.length % 8 === 0) {
    for (const c of liveCallouts(samples)) {
      if (Date.now() - (lastCall[c.key] || 0) < 45000) continue; lastCall[c.key] = Date.now(); addCallout(c.text, c.sev);
    }
  }
  if (recording) $('#liveRecMsg').textContent = `Recording: ${rec.length} samples`;
}
function addCallout(text, sev, isAi) {
  const box = $('#callouts'); if (box.querySelector('p.mute')) box.innerHTML = '';
  const t = samples.length ? samples[samples.length - 1].t : 0;
  box.insertAdjacentHTML('afterbegin', `<div class="callout ${isAi ? 'ai' : sev === 'problem' ? 'problem' : ''}"><div class="when">${isAi ? ai.name() + ' · ' : ''}${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}</div>${isAi ? md(text) : esc(text)}</div>`);
  while (box.children.length > 12) box.lastElementChild.remove();
}
function draw() {
  const c = $('#liveCanvas'), W = c.clientWidth || 600, H = 200, dpr = devicePixelRatio || 1; c.style.height = H + 'px'; c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d'); ctx.setTransform(dpr, 0, 0, dpr, 0, 0); if (!samples.length) return;
  const tEnd = samples[samples.length - 1].t, t0 = Math.max(0, tEnd - 60), vis = samples.filter(s => s.t >= t0), X = t => (t - t0) / 60 * W;
  ctx.font = '600 12px Barlow,sans-serif';
  CHART.forEach(([k, col], i) => {
    const p = PID_BY_KEY[k], Y = v => H - 8 - (v - p.min) / (p.max - p.min) * (H - 16);
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.beginPath(); let pen = false;
    for (const s of vis) { if (s[k] == null) continue; const x = X(s.t), y = Y(s[k]); pen ? ctx.lineTo(x, y) : ctx.moveTo(x, y); pen = true; }
    ctx.stroke(); ctx.fillStyle = col; const last = vis.length ? vis[vis.length - 1][k] : null; ctx.fillText(`${p.name} ${last != null ? fmtV(last) : '—'}`, 8 + i * Math.min(170, W / 4), 14);
  });
}

/* AI co-pilot: send a compact summary to the quick model every 30 s (Claude) or 90 s (Gemini, to spare the free daily allowance) */
function startAi() { if (!ai.hasKey()) { $('#liveAi').checked = false; needKey(); return; } stopAi(); aiTimer = setInterval(aiTick, ai.provider() === 'gemini' ? 90000 : 30000); setTimeout(aiTick, 8000); }
function stopAi() { clearInterval(aiTimer); aiTimer = null; }
async function aiTick() {
  if (aiBusy || !sess || samples.length < 20) return; aiBusy = true;
  const w = samples.slice(-200), keys = GAUGES.filter(k => w.some(s => s[k] != null));
  const stat = keys.map(k => { const v = w.map(s => s[k]).filter(x => x != null); const a = v.reduce((x, y) => x + y, 0) / v.length; return `${PID_BY_KEY[k].name}: avg ${a.toFixed(1)} min ${Math.min(...v).toFixed(1)} max ${Math.max(...v).toFixed(1)} ${PID_BY_KEY[k].unit}`; }).join('\n');
  const v = veh($('#liveVeh').value);
  try {
    let text = '';
    await ai.stream({ model: ai.modelFor('quick'), max_tokens: 160, system: 'You are a calm co-pilot watching live OBD-II data with a home mechanic (an engineer). In one or two short sentences, say what stands out right now and what it suggests. If everything looks normal, say so briefly. Use real numbers. No preamble.', messages: [{ role: 'user', content: `Vehicle (guess): ${v ? vehLine(v) : 'unknown'}\nLast ${(w[w.length - 1].t - w[0].t).toFixed(0)} s of live data:\n${stat}` }], onText: t => text = t });
    if (text) addCallout(text, 'watch', true);
  } catch (e) { addCallout(aiErrText(e), 'watch', true); stopAi(); $('#liveAi').checked = false; }
  aiBusy = false;
}

async function readCodes() {
  if (!sess) return toast('Connect first.');
  $('#dtcOut').innerHTML = thinking('Reading codes…');
  try {
    const r = await sess.readDtcs(), row = (c, kind) => `<div class="dtc"><b>${esc(c)}</b><span>${esc(describeDtc(c) || 'Unknown code')}</span><span class="chip ${kind === 'stored' ? 'bad' : 'warn'}">${kind}</span><button class="ghost small" data-explain="${esc(c)}" data-ai>Explain for this car</button></div>`;
    $('#dtcOut').innerHTML = [...r.stored.map(c => row(c, 'stored')), ...r.pending.map(c => row(c, 'pending'))].join('') || '<p class="mute">No trouble codes stored. 👍</p>';
  } catch (e) { $('#dtcOut').textContent = 'Could not read codes: ' + e.message; }
}
async function explain(code, btn) {
  const out = document.createElement('div'); out.className = 'small'; out.style.flexBasis = '100%'; btn.parentElement.append(out); btn.remove();
  if (!needKey(out)) return;
  const v = vehicles().find(x => x.id === $('#liveVeh')?.value) || vehicles()[0];
  try { await ai.stream({ max_tokens: 600, system: 'Explain an OBD-II trouble code to a home mechanic (an engineer). Markdown: what it means, the 3 most likely causes for this vehicle in order, and the first test to do with a multimeter or FORScan. Under 150 words.', messages: [{ role: 'user', content: `Code ${code} (${describeDtc(code) || ''}) on ${v ? vehLine(v) : 'a Ford'}.` }], onText: t => out.innerHTML = md(t) }); }
  catch (e) { out.textContent = aiErrText(e); }
}
function stopRec() { $('#liveRec').textContent = 'Record'; $('#liveSave').disabled = !(rec && rec.length > 5); }

export function init() {
  $('#liveScen').innerHTML = Object.entries(SCENARIOS).map(([k, s]) => `<option value="${k}">${esc(s.label)}</option>`).join(''); $('#liveScen').value = 'vacuum';
  const ble = BleElm.supported(), usb = SerialElm.supported();
  $('#liveBle').hidden = !ble; $('#liveUsb').hidden = !usb;
  $('#liveSupport').textContent = ble || usb ? 'Bluetooth LE and USB ELM327 adapters work in Chrome or Edge. Classic-Bluetooth-only adapters (most cheap blue ones) cannot be reached from a web page; use a BLE adapter such as Vgate iCar Pro BLE, OBDLink CX, or a USB cable adapter.' : 'This browser cannot talk to OBD adapters (that needs Chrome or Edge on Android, Windows, Mac or ChromeOS; iPhone browsers cannot). The simulator works everywhere.';
  $('#liveSim').onclick = () => connect('sim'); $('#liveBle').onclick = () => connect('ble'); $('#liveUsb').onclick = () => connect('usb');
  $('#liveStop').onclick = disconnect;
  $('#liveAi').onchange = e => e.target.checked ? startAi() : stopAi();
  $('#dtcRead').onclick = readCodes;
  $('#dtcClear').onclick = async () => { if (!sess) return; if (!confirm('Clear trouble codes and turn off the check engine light? Readiness monitors will reset too.')) return; const ok = await sess.clearDtcs(); toast(ok ? 'Codes cleared' : 'The adapter did not confirm the clear'); readCodes(); };
  $('#dtcOut').addEventListener('click', e => { const b = e.target.closest('[data-explain]'); if (b) explain(b.dataset.explain, b); });
  $('#liveRec').onclick = () => { if (recording) { recording = false; stopRec(); return; } if (!sess) return toast('Connect first.'); rec = []; recording = true; $('#liveRec').textContent = 'Stop recording'; $('#liveSave').disabled = true; };
  $('#liveSave').onclick = async () => {
    if (!rec || rec.length < 5) return; const keys = GAUGES.filter(k => rec.some(s => s[k] != null));
    const L = { name: 'Live recording ' + today(), t: rec.map(s => s.t - rec[0].t), ch: keys.map(k => ({ name: PID_BY_KEY[k].name, unit: PID_BY_KEY[k].unit, v: rec.map(s => s[k] ?? NaN) })), der: [] };
    const v = veh($('#liveVeh').value); if (!v) return toast('Pick which car this recording is from.');
    const r = await saveLog(L, v.id, 'obd'); rec = null; $('#liveSave').disabled = true; $('#liveRecMsg').innerHTML = `Saved to ${esc(v.name)}. <a href="#forscan" data-openlog="${esc(r.id)}">Open it in the plotter</a> for analysis.`;
  };
  new ResizeObserver(() => { if (!$('#v-live').hidden) draw(); }).observe($('#liveCanvas'));
}
export function leave() { /* keep the connection alive when switching tabs */ }
export function _test() { return { samples, sess }; }
