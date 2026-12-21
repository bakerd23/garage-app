// Engine sound analyzer: microphone or audio file -> spectrogram, averaged spectrum, peak picking,
// engine-order matching from RPM and cylinder count, and an AI interpretation.
import * as ai from './ai.js';
import { md } from './md.js';
import { esc } from './util.js';
import { fft, spectrum, peaks, orderAnalysis, guessRpm, synthEngine } from './dsp.js';
import { $, toast, veh, thinking, aiErrText, needKey, vehLine } from './core.js';

let ctx = null, stream = null, analyser = null, liveRaf = 0, last = null;
const FMAX = 4000;

function heat(v) { // 0..1 -> color
  const s = [[0, 0, 0, 0], [.25, 40, 30, 120], [.5, 200, 30, 40], [.75, 255, 180, 0], [1, 255, 255, 220]];
  for (let i = 1; i < s.length; i++) if (v <= s[i][0]) { const a = s[i - 1], b = s[i], f = (v - a[0]) / (b[0] - a[0]); return `rgb(${a[1] + (b[1] - a[1]) * f | 0},${a[2] + (b[2] - a[2]) * f | 0},${a[3] + (b[3] - a[3]) * f | 0})`; }
  return 'rgb(255,255,220)';
}
function sizeCanvas(c, H) { const W = c.clientWidth || 600, dpr = devicePixelRatio || 1; c.style.height = H + 'px'; c.width = W * dpr; c.height = H * dpr; const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); return { g, W, H }; }

/** Static spectrogram of a sample buffer (STFT). */
function drawSpectrogram(samples, rate) {
  const { g, W, H } = sizeCanvas($('#sgCanvas'), 180), N = 2048, hop = Math.max(256, Math.floor((samples.length - N) / W)), cols = Math.floor((samples.length - N) / hop);
  g.fillStyle = '#000'; g.fillRect(0, 0, W, H); if (cols <= 0) return;
  const re = new Float64Array(N), im = new Float64Array(N), kMax = Math.floor(FMAX / (rate / N)), frames = [];
  let peak = 1e-9;
  for (let c = 0; c < cols; c++) { for (let i = 0; i < N; i++) { re[i] = samples[c * hop + i] * (.5 - .5 * Math.cos(2 * Math.PI * i / N)); im[i] = 0; } fft(re, im); const col = new Float32Array(kMax); for (let k = 0; k < kMax; k++) { col[k] = Math.log10(1e-6 + Math.hypot(re[k], im[k])); if (col[k] > peak) peak = col[k]; } frames.push(col); }
  const lo = peak - 3.2, cw = W / cols;
  frames.forEach((col, c) => { for (let y = 0; y < H; y++) { const k = Math.floor((1 - y / H) * (kMax - 1)); g.fillStyle = heat(Math.max(0, Math.min(1, (col[k] - lo) / (peak - lo)))); g.fillRect(c * cw, y, Math.ceil(cw), 1); } });
  axis(g, W, H);
}
function axis(g, W, H) { g.fillStyle = 'rgba(255,255,255,.8)'; g.font = '11px Barlow,sans-serif'; for (const f of [500, 1000, 2000, 3000]) { const y = H - f / FMAX * H; g.fillRect(0, y, 6, 1); g.fillText(f >= 1000 ? f / 1000 + ' kHz' : f + ' Hz', 8, y + 4); } }

function drawSpectrum(spec, pk) {
  const c = $('#specCanvas'), { g, W, H } = sizeCanvas(c, 150), ink = getComputedStyle(document.body).color;
  const { mag, df } = spec, kMax = Math.min(mag.length, Math.floor(1500 / df)); let mx = 1e-12; for (let k = 2; k < kMax; k++) mx = Math.max(mx, mag[k]);
  const X = f => f / 1500 * W, Y = m => H - 16 - Math.max(0, (Math.log10(m / mx + 1e-6) + 4) / 4) * (H - 26);
  g.strokeStyle = '#d0352b'; g.lineWidth = 1.3; g.beginPath(); for (let k = 1; k < kMax; k++) { const x = X(k * df), y = Y(mag[k]); k === 1 ? g.moveTo(x, y) : g.lineTo(x, y); } g.stroke();
  g.fillStyle = ink; g.font = '11px Barlow,sans-serif'; for (const f of [0, 250, 500, 750, 1000, 1250, 1500]) { g.fillText(f + '', Math.min(W - 26, X(f) + 2), H - 2); }
  pk.filter(p => p.hz < 1500).slice(0, 6).forEach(p => { const x = X(p.hz); g.fillStyle = 'rgba(255,212,0,.8)'; g.fillRect(x - .5, 0, 1.5, H - 16); g.fillStyle = ink; g.fillText(p.hz.toFixed(0), x + 3, 12); });
}

function analyze(samples, rate, label) {
  // average to mono already; trim to 20 s
  const s = samples.length > rate * 20 ? samples.subarray(0, rate * 20) : samples;
  drawSpectrogram(s, rate);
  const spec = spectrum(s, rate, rate > 30000 ? 16384 : 8192), pk = peaks(spec, { fMin: 15, fMax: FMAX, count: 10 });
  const cyl = +$('#sndCyl').value || 6; let rpm = +$('#sndRpm').value || null, guessed = false;
  if (!rpm) { rpm = guessRpm(pk, cyl); guessed = !!rpm; }
  const rows = orderAnalysis(pk, rpm, cyl);
  last = { rows, rpm, guessed, cyl, rate, label, seconds: s.length / rate, df: spec.df };
  drawSpectrum(spec, pk);
  $('#sndPeaks').innerHTML = `<thead><tr><th>Frequency</th><th>Strength</th><th>Order</th><th>Likely source</th></tr></thead><tbody>${rows.map(r => `<tr><td>${r.hz} Hz</td><td>${r.db} dB</td><td>${r.order != null ? r.order + '×' : '—'}</td><td>${esc(r.source || 'enter RPM to match orders')}</td></tr>`).join('')}</tbody>`;
  $('#sndMsg').textContent = `${label}: ${last.seconds.toFixed(1)} s at ${rate} Hz, resolution ${spec.df.toFixed(1)} Hz. ${rpm ? (guessed ? `RPM estimated at ${rpm} from the firing frequency (enter the real RPM for accuracy).` : `Orders computed for ${rpm} rpm, ${cyl} cylinders (crank order 1 = ${(rpm / 60).toFixed(1)} Hz).`) : 'Enter the RPM to match peaks to engine orders.'}`;
  $('#sndAi').innerHTML = '<span class="mute">Ready. Add a description, then ask the AI.</span>';
}

async function getCtx() { ctx ||= new (window.AudioContext || window.webkitAudioContext)(); if (ctx.state === 'suspended') await ctx.resume(); return ctx; }
async function openMic() {
  if (stream) return stream;
  if (!navigator.mediaDevices?.getUserMedia) throw Error('This browser cannot use the microphone.');
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  const c = await getCtx(); analyser = c.createAnalyser(); analyser.fftSize = 4096; analyser.smoothingTimeConstant = 0; c.createMediaStreamSource(stream).connect(analyser);
  return stream;
}
function closeMic() { cancelAnimationFrame(liveRaf); liveRaf = 0; stream?.getTracks().forEach(t => t.stop()); stream = null; analyser = null; $('#sndLive').textContent = 'Live view'; }
function liveDraw() {
  const c = $('#sgCanvas'); if (!c.height) sizeCanvas(c, 180);
  const g = c.getContext('2d'), W = c.clientWidth, H = 180, dpr = devicePixelRatio || 1, data = new Float32Array(analyser.frequencyBinCount), df = ctx.sampleRate / analyser.fftSize, kMax = Math.floor(FMAX / df);
  const step = () => {
    if (!analyser) return; analyser.getFloatFrequencyData(data);
    g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(c, -2 * dpr, 0); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    for (let y = 0; y < H; y++) { const k = Math.floor((1 - y / H) * (kMax - 1)); g.fillStyle = heat(Math.max(0, Math.min(1, (data[k] + 100) / 70))); g.fillRect(W - 2, y, 2, 1); }
    liveRaf = requestAnimationFrame(step);
  };
  step();
}
async function recordClip() {
  const btn = $('#sndRec');
  try {
    await openMic(); if (!liveRaf) { sizeCanvas($('#sgCanvas'), 180); liveDraw(); }
    const c = await getCtx(), rate = c.sampleRate, chunks = [], secs = 8;
    // capture raw samples through a ScriptProcessor (widely supported) for exact analysis
    const src = c.createMediaStreamSource(stream), proc = c.createScriptProcessor(4096, 1, 1), sink = c.createGain(); sink.gain.value = 0;
    proc.onaudioprocess = e => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(proc); proc.connect(sink); sink.connect(c.destination);
    btn.disabled = true;
    for (let i = secs; i > 0; i--) { btn.textContent = `Recording… ${i}`; await new Promise(r => setTimeout(r, 1000)); }
    proc.disconnect(); src.disconnect(); btn.disabled = false; btn.textContent = 'Record 8 seconds';
    const n = chunks.reduce((a, x) => a + x.length, 0), all = new Float32Array(n); let o = 0; for (const x of chunks) { all.set(x, o); o += x.length; }
    closeMic(); analyze(all, rate, 'Recording');
  } catch (e) { btn.disabled = false; btn.textContent = 'Record 8 seconds'; toast(e.name === 'NotAllowedError' ? 'Microphone permission was denied.' : e.message || 'Could not record.'); }
}
async function fromFile(f) {
  try { const c = await getCtx(), buf = await c.decodeAudioData(await f.arrayBuffer()); const ch = buf.getChannelData(0); analyze(new Float32Array(ch), buf.sampleRate, f.name); }
  catch (e) { toast('Could not read that audio file. Try WAV, MP3 or M4A.'); }
}
async function interpret() {
  const out = $('#sndAi'); if (!last) return toast('Record or load a sound first.'); if (!needKey(out)) return;
  const v = veh($('#sndV').value); out.innerHTML = thinking(ai.name() + ' is listening to the numbers…');
  try {
    await ai.stream({
      max_tokens: 900,
      system: 'You are an automotive NVH (noise, vibration, harshness) engineer helping a home mechanic who is an engineer. Interpret an engine sound from its spectral peaks and engine-order analysis plus his description. Markdown: a one-line verdict, then the 2-3 most likely sources ranked with the evidence (cite the frequencies/orders), then one or two quick confirmation tests (e.g. mechanic\'s stethoscope, pulling a belt for 30 seconds, spraying water on the belt, brake-cleaner around the intake). Be honest that a phone mic is limited. Under 220 words.',
      messages: [{ role: 'user', content: `Vehicle: ${v ? vehLine(v) : 'not specified'}\nHis description: ${$('#sndDesc').value.trim() || '(none)'}\nRPM: ${last.rpm || 'unknown'}${last.guessed ? ' (estimated from firing frequency)' : ''}, cylinders ${last.cyl}, 4-stroke. Crank order 1 = ${last.rpm ? (last.rpm / 60).toFixed(1) + ' Hz' : 'n/a'}.\nClip: ${last.seconds.toFixed(1)} s, resolution ${last.df.toFixed(1)} Hz.\nPeaks (strongest first): ${last.rows.map(r => `${r.hz} Hz, ${r.db} dB above floor${r.order != null ? ', order ' + r.order : ''}`).join('; ')}` }],
      onText: t => out.innerHTML = md(t),
    });
  } catch (e) { out.textContent = aiErrText(e); }
}

export function init() {
  $('#sndRec').onclick = recordClip;
  $('#sndLive').onclick = async () => { if (stream) { closeMic(); return; } try { await openMic(); sizeCanvas($('#sgCanvas'), 180); liveDraw(); $('#sndLive').textContent = 'Stop live view'; } catch (e) { toast(e.name === 'NotAllowedError' ? 'Microphone permission was denied.' : e.message); } };
  $('#sndFile').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) fromFile(f); });
  $('#sndDemo').onclick = () => { const rate = 22050; $('#sndRpm').value ||= 750; $('#sndDesc').value ||= 'Demo: idle with a high-pitched squeal on cold start'; analyze(synthEngine({ rpm: +$('#sndRpm').value || 750, cylinders: +$('#sndCyl').value || 6, sampleRate: rate, seconds: 4, squealHz: 2350 }), rate, 'Demo sound'); };
  $('#sndAsk').onclick = interpret;
  $('#sndV').addEventListener('change', e => { const v = veh(e.target.value); if (v?.cyl) $('#sndCyl').value = v.cyl; });
  if (!navigator.mediaDevices?.getUserMedia) { $('#sndRec').hidden = true; $('#sndLive').hidden = true; }
}
export function leave() { closeMic(); }
export function _last() { return last; }
