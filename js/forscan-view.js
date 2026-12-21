// FORScan view: lane chart with drag-zoom and cursor, calculated channels, offline checks,
// AI "plot this", AI log analysis that zooms to findings, before/after comparison, save/load and export.
import * as db from './db.js';
import { S } from './db.js';
import * as ai from './ai.js';
import { esc, today, uid, fmtT, fmtV, r3, lb, download } from './util.js';
import { parseLog, sampleLog, allCh, addDerived, chStats, summarize, detectAnomalies, thinLog, logToCsv } from './forscan.js';
import { $, toast, veh, thinking, aiErrText, needKey, vehLine } from './core.js';

const PAL = ['#d0352b', '#2f6fd1', '#1f9e6b', '#c27c00', '#8e4fc9', '#0f9bb0', '#d14f8f', '#6b7d1f', '#7a5a3a', '#4b5bd6'];
let LOG = null, CMP = null, sel = new Set(), VW = { t0: 0, t1: 1 }, HL = [], cursorT = null, drag = null;
const cv = () => $('#fsCanvas');
const PL = 10, PR = 10;
const end = () => LOG.t[LOG.t.length - 1] || 1;

export function setLog(L, { keepCmp = false } = {}) {
  LOG = L; HL = []; cursorT = null; sel = new Set(L.ch.slice(0, 4).map(c => c.name)); VW = { t0: 0, t1: end() };
  if (!keepCmp) setCmp(null);
  $('#fsName').textContent = L.name + ' · ' + L.t.length.toLocaleString() + ' samples · ' + fmtT(VW.t1) + ' · ' + L.ch.length + ' channels'; $('#fsAiOut').innerHTML = '';
  if (L.vehicleId) $('#fsVeh').value = L.vehicleId;
  renderChans(); drawChart(); renderAuto();
}
export const getLog = () => LOG;
function setCmp(L) {
  CMP = L; $('#fsCmpClear').hidden = !L; $('#fsJudge').hidden = !L;
  $('#fsCmpName').textContent = L ? `Comparing with "${L.name}" (dashed lines).` : 'Compare with another log (before/after a repair):';
  if (LOG) drawChart();
}
function renderChans() {
  const cs = allCh(LOG);
  $('#fsChans').innerHTML = cs.length ? cs.map((c, i) => `<label><input type="checkbox" data-ch="${esc(c.name)}"${sel.has(c.name) ? ' checked' : ''}><span class="sw" style="background:${PAL[i % PAL.length]}"></span><span>${esc(c.name)}${c.unit ? ` <span class="mute small">${esc(c.unit)}</span>` : ''}${c.expr ? ' <span class="chip">calc</span>' : ''}</span></label>`).join('') : '<span class="small mute">No log loaded.</span>';
}
function lanes() { return allCh(LOG).map((c, i) => ({ c, col: PAL[i % PAL.length] })).filter(x => sel.has(x.c.name)); }
function drawSeries(ctx, t, v, i0, i1, X, Y, W) {
  ctx.beginPath(); let pen = false; const n = i1 - i0;
  if (n <= W * 2) { for (let i = i0; i < i1; i++) { const y = v[i]; if (!isFinite(y)) { pen = false; continue; } const x = X(t[i]), yy = Y(y); pen ? ctx.lineTo(x, yy) : ctx.moveTo(x, yy); pen = true; } }
  else {
    let px = -1, lo = 0, hi = 0, has = false; const flush = () => { if (!has) return; const yl = Y(lo), yh = Y(hi); pen ? ctx.lineTo(px, yl) : ctx.moveTo(px, yl); ctx.lineTo(px, yh); pen = true; };
    for (let i = i0; i < i1; i++) { const x = Math.round(X(t[i])), y = v[i]; if (x !== px) { flush(); px = x; has = false; } if (!isFinite(y)) { flush(); has = false; pen = false; continue; } if (!has) { lo = hi = y; has = true; } else { if (y < lo) lo = y; if (y > hi) hi = y; } } flush();
  }
  ctx.stroke();
}
export function drawChart() {
  const c = cv(); const ctx = c.getContext('2d'), W = c.clientWidth || 600, dpr = devicePixelRatio || 1;
  const ln = LOG ? lanes() : [], LH = ln.length ? Math.max(64, Math.min(118, 480 / ln.length)) : 0, AX = 26, H = LOG ? Math.max(120, ln.length * LH + AX) : 0;
  c.style.height = H + 'px'; c.width = W * dpr; c.height = H * dpr; ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  renderStats(ln); if (!LOG) return;
  const ink = getComputedStyle(c).color, mute = getComputedStyle($('#fsWin')).color, lineC = 'rgba(128,128,128,.3)';
  const t = LOG.t, i0 = Math.max(0, lb(t, VW.t0) - 1), i1 = Math.min(t.length, lb(t, VW.t1) + 1), span = VW.t1 - VW.t0 || 1, X = x => PL + (x - VW.t0) / span * (W - PL - PR);
  for (const h of HL) { ctx.fillStyle = 'rgba(255,212,0,.28)'; ctx.fillRect(X(h.t0), 0, Math.max(2, X(h.t1) - X(h.t0)), H - AX); }
  ctx.font = '600 13px Barlow,sans-serif';
  ln.forEach(({ c: ch, col }, k) => {
    const y0 = k * LH + 4, hgt = LH - 10; let mn = Infinity, mx = -Infinity;
    for (let i = i0; i < i1; i++) { const v = ch.v[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
    const cc = CMP && allCh(CMP).find(x => x.name === ch.name);
    if (cc) { const j0 = Math.max(0, lb(CMP.t, VW.t0) - 1), j1 = Math.min(CMP.t.length, lb(CMP.t, VW.t1) + 1); for (let i = j0; i < j1; i++) { const v = cc.v[i]; if (v < mn) mn = v; if (v > mx) mx = v; } }
    if (!isFinite(mn)) { mn = 0; mx = 1; } if (mx - mn < 1e-9) { mx += 1; mn -= 1; } const pd = (mx - mn) * .08; mn -= pd; mx += pd;
    const Y = v => y0 + hgt - (v - mn) / (mx - mn) * hgt;
    ctx.strokeStyle = lineC; ctx.lineWidth = 1; ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(0, (k + 1) * LH - .5); ctx.lineTo(W, (k + 1) * LH - .5); ctx.stroke();
    if (cc) { ctx.strokeStyle = col; ctx.globalAlpha = .55; ctx.lineWidth = 1.4; ctx.setLineDash([5, 4]); const j0 = Math.max(0, lb(CMP.t, VW.t0) - 1), j1 = Math.min(CMP.t.length, lb(CMP.t, VW.t1) + 1); drawSeries(ctx, CMP.t, cc.v, j0, j1, X, Y, W); ctx.setLineDash([]); ctx.globalAlpha = 1; }
    ctx.strokeStyle = col; ctx.lineWidth = 1.6; drawSeries(ctx, t, ch.v, i0, i1, X, Y, W);
    let lab = ch.name + (ch.unit ? ' (' + ch.unit + ')' : '');
    if (cursorT != null) { const j = Math.min(t.length - 1, lb(t, cursorT)); lab += '  ' + fmtV(ch.v[j]); }
    ctx.fillStyle = col; ctx.fillText(lab, PL, y0 + 12);
    ctx.fillStyle = mute; ctx.textAlign = 'right'; ctx.fillText(fmtV(mx - pd), W - PR, y0 + 12); ctx.fillText(fmtV(mn + pd), W - PR, y0 + hgt); ctx.textAlign = 'left';
  });
  const ay = H - AX; ctx.fillStyle = mute; ctx.font = '13px Barlow,sans-serif';
  const raw = span / Math.max(2, W / 90), p10 = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 5, 10].map(m => m * p10).find(s => s >= raw) || raw;
  ctx.textAlign = 'center'; for (let s = Math.ceil(VW.t0 / step) * step; s <= VW.t1; s += step) { const x = X(s); ctx.fillRect(x, ay, 1, 5); ctx.fillText(fmtT(s), x, ay + 19); } ctx.textAlign = 'left';
  if (cursorT != null && cursorT >= VW.t0 && cursorT <= VW.t1) { ctx.fillStyle = ink; ctx.fillRect(X(cursorT), 0, 1, ay); }
  if (drag && drag.x1 != null) { ctx.fillStyle = 'rgba(127,127,127,.25)'; ctx.fillRect(Math.min(drag.x0, drag.x1), 0, Math.abs(drag.x1 - drag.x0), ay); }
}
export const redraw = () => { if (LOG) drawChart(); };
function renderStats(ln) {
  const tb = $('#fsStats'); if (!LOG || !ln.length) { tb.innerHTML = ''; return; }
  const t = LOG.t, i0 = lb(t, VW.t0), i1 = lb(t, VW.t1 + 1e-9), j = cursorT != null ? Math.min(t.length - 1, lb(t, cursorT)) : null;
  $('#fsWin').textContent = `Showing ${fmtT(VW.t0)} – ${fmtT(VW.t1)}. Drag across the chart to zoom, double-click to reset.`;
  tb.innerHTML = '<thead><tr><th>Channel</th><th>Min</th><th>Max</th><th>Avg</th>' + (CMP ? '<th>After avg</th>' : '') + (j != null ? `<th>At ${fmtT(t[j])}</th>` : '') + '</tr></thead><tbody>' + ln.map(({ c }) => {
    const s = chStats(c, i0, i1), cc = CMP && allCh(CMP).find(x => x.name === c.name);
    return `<tr><td>${esc(c.name)}${c.unit ? ' <span class="mute">' + esc(c.unit) + '</span>' : ''}</td><td>${fmtV(s.mn)}</td><td>${fmtV(s.mx)}</td><td>${fmtV(s.avg)}</td>${CMP ? `<td>${cc ? fmtV(chStats(cc).avg) : '—'}</td>` : ''}${j != null ? `<td>${fmtV(c.v[j])}</td>` : ''}</tr>`;
  }).join('') + '</tbody>';
}
function findingsHtml(F, summary, extra = '') {
  return (summary ? `<p style="margin-top:0">${esc(summary)}</p>` : '') + F.map((f, i) => `<button type="button" class="find ${f.severity === 'problem' ? 'problem' : f.severity === 'watch' ? 'watch' : ''}" data-f="${i}"><b>${esc(f.title)}</b>${f.t0 != null ? ` <span class="small mute">${esc(fmtT(+f.t0 || 0))}–${esc(fmtT(+f.t1 || 0))} · tap to show</span>` : f.channels?.length ? ' <span class="small mute">tap to show</span>' : ''}<div class="small">${esc(f.detail)}</div></button>`).join('') + extra;
}
function zoomTo(f) {
  const names = new Set(allCh(LOG).map(c => c.name)), cs = (f.channels || []).map(String).filter(n => names.has(n)); if (cs.length) sel = new Set(cs);
  if (f.t0 != null && f.t1 != null) { const a = +f.t0, z = +f.t1, p = Math.max(5, (z - a) * .5); HL = [{ t0: a, t1: z }]; VW = { t0: Math.max(0, a - p), t1: Math.min(end(), z + p) }; } else { HL = []; VW = { t0: 0, t1: end() }; }
  renderChans(); drawChart(); cv().scrollIntoView({ behavior: 'smooth', block: 'center' });
}
function bindFindings(box, F) { box.onclick = e => { const b = e.target.closest('[data-f]'); if (b) zoomTo(F[+b.dataset.f]); }; }
function renderAuto() {
  const F = LOG ? detectAnomalies(LOG) : []; const box = $('#fsAuto');
  box.innerHTML = LOG ? findingsHtml(F) : '<span class="small mute">Load a log.</span>'; bindFindings(box, F);
}

async function plotIt(e) {
  e.preventDefault(); const q = $('#fsAsk').value.trim(), out = $('#fsAiOut'); if (!q || !LOG || !needKey(out)) return;
  out.innerHTML = thinking(ai.name() + ' is setting up the plot…');
  const list = allCh(LOG).map(c => { const s = chStats(c); return `${c.name}${c.unit ? ' (' + c.unit + ')' : ''}: min ${r3(s.mn)} max ${r3(s.mx)}`; }).join('\n');
  try {
    const r = await ai.extract({
      content: `You control a plotting tool for an OBD-II data log exported from FORScan. Log length ${end().toFixed(1)} s. Channels:\n${list}\n\nRequest: "${q}"\n\nExpressions reference channels as [Exact Channel Name] and support + - * / ^, parentheses, abs sqrt log exp round min max, gt(a,b) and lt(a,b) returning 1 or 0, and when(cond,value) which keeps value where cond>0 and blanks it elsewhere (use this for filters like "only above 2000 rpm"). Add derived channels only when the request needs a calculation or filter. If a requested channel doesn't exist, pick the closest one and say so in note.`,
      name: 'set_plot', description: 'Configure the chart',
      schema: { type: 'object', properties: { show: { type: 'array', items: { type: 'string' }, description: 'Exact channel names to display (existing or new derived)' }, derived: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, expr: { type: 'string' } }, required: ['name', 'expr'] } }, range: { type: ['object', 'null'], properties: { t0: { type: 'number' }, t1: { type: 'number' } } }, note: { type: 'string', description: 'One short sentence saying what you did' } }, required: ['show', 'note'] },
    });
    const errs = []; for (const d of r.derived || []) { try { addDerived(LOG, d.name, d.expr); } catch (err) { errs.push(d.name + ': ' + err.message); } }
    const names = new Set(allCh(LOG).map(c => c.name)), show = (r.show || []).map(String).filter(n => names.has(n));
    if (show.length) sel = new Set(show);
    if (r.range && isFinite(r.range.t0) && isFinite(r.range.t1) && r.range.t1 > r.range.t0) VW = { t0: Math.max(0, +r.range.t0), t1: Math.min(end(), +r.range.t1) };
    renderChans(); drawChart();
    out.innerHTML = `<p style="margin:0">${esc(r.note || 'Done.')}</p>${errs.length ? `<p class="small mute">${esc(errs.join('; '))}</p>` : ''}`;
  } catch (err) { out.textContent = aiErrText(err); }
}
const FIND_SCHEMA = { type: 'object', properties: { summary: { type: 'string', description: '2-3 sentences' }, findings: { type: 'array', items: { type: 'object', properties: { title: { type: 'string' }, detail: { type: 'string', description: '2-4 sentences with the numbers' }, severity: { type: 'string', enum: ['ok', 'watch', 'problem'] }, channels: { type: 'array', items: { type: 'string' } }, t0: { type: ['number', 'null'] }, t1: { type: ['number', 'null'] } }, required: ['title', 'detail', 'severity', 'channels'] } }, nextSteps: { type: 'array', items: { type: 'string' } } }, required: ['summary', 'findings'] };
async function analyze() {
  const out = $('#fsAiOut'), btn = $('#fsAnalyze'); if (!LOG || !needKey(out)) return; btn.disabled = true;
  out.innerHTML = thinking((ai.provider() === 'claude' ? 'Claude (Opus)' : ai.name()) + ' is reading the whole log. This can take up to a minute…');
  const v = veh($('#fsVeh').value), NB = 48, auto = detectAnomalies(LOG).map(f => `${f.severity}: ${f.title}`).join('; ');
  try {
    const r = await ai.extract({
      model: ai.modelFor('deep'), max_tokens: 6000,
      system: 'You are an experienced automotive diagnostic engineer reviewing OBD-II data logs exported from FORScan.',
      content: `Vehicle: ${v ? vehLine(v) : 'not specified'}. Duration ${end().toFixed(0)} s, ${LOG.t.length} samples.\nFor each channel: unit, min, max, average, then ${NB} time-bucket averages (each ${(end() / NB).toFixed(1)} s wide; bucket 0 starts at t=0).\n${summarize(LOG, NB)}\n\nThe app's rule-based checks said: ${auto}\n\nSay what looks normal and flag anything abnormal: fuel trims beyond about ±10%, lean or rich bias, slow or stuck O2 switching, coolant not reaching operating temperature, idle instability, MAF or load inconsistent with RPM and throttle, misfire signs, and so on. Relate channels to each other. Give t0/t1 in seconds for time-specific findings so the app can zoom there. Say plainly when data is insufficient. Three to six findings, using exact channel names.`,
      name: 'log_findings', description: 'Findings from the log review', schema: FIND_SCHEMA,
    });
    const F = r.findings || [];
    out.innerHTML = findingsHtml(F, r.summary, ((r.nextSteps || []).length ? `<h4>Next steps</h4><ul>${r.nextSteps.map(s => `<li>${esc(s)}</li>`).join('')}</ul>` : '') + (LOG.sample ? '<p class="small mute">This is the made-up sample log, with a fake vacuum-leak-style trim spike planted around 6½ minutes.</p>' : ''));
    bindFindings(out, F);
  } catch (err) { out.textContent = aiErrText(err); }
  btn.disabled = false;
}
async function judge() {
  const out = $('#fsAiOut'); if (!LOG || !CMP || !needKey(out)) return;
  out.innerHTML = thinking(ai.name() + ' is comparing before and after…');
  const v = veh($('#fsVeh').value), recent = v ? S.services.filter(s => s.vehicleId === v.id).sort((a, b) => String(b.date).localeCompare(a.date)).slice(0, 3).map(s => s.date + ' ' + s.title).join('; ') : '';
  try {
    const r = await ai.extract({
      system: 'You are an automotive diagnostic engineer judging whether a repair fixed the problem, by comparing OBD-II logs from before and after.',
      content: `Vehicle: ${v ? vehLine(v) : 'not specified'}. Recent work: ${recent || 'not recorded'}.\n\nBEFORE log "${LOG.name}" (${end().toFixed(0)} s):\n${summarize(LOG, 32)}\nRule checks: ${detectAnomalies(LOG).map(f => f.severity + ': ' + f.title).join('; ')}\n\nAFTER log "${CMP.name}" (${CMP.t[CMP.t.length - 1].toFixed(0)} s):\n${summarize(CMP, 32)}\nRule checks: ${detectAnomalies(CMP).map(f => f.severity + ': ' + f.title).join('; ')}\n\nCompare like-for-like conditions (idle vs idle, cruise vs cruise). Decide whether the repair worked.`,
      name: 'repair_verdict', description: 'Before/after verdict',
      schema: { type: 'object', properties: { verdict: { type: 'string', enum: ['fixed', 'improved', 'no change', 'worse', 'inconclusive'] }, headline: { type: 'string' }, evidence: { type: 'array', items: { type: 'object', properties: { channel: { type: 'string' }, before: { type: 'string' }, after: { type: 'string' }, meaning: { type: 'string' } }, required: ['channel', 'before', 'after', 'meaning'] } }, advice: { type: 'string' } }, required: ['verdict', 'headline', 'evidence'] },
    });
    const cls = { fixed: 'ok', improved: 'ok', 'no change': 'warn', worse: 'bad', inconclusive: '' }[r.verdict] ?? '';
    out.innerHTML = `<p style="margin-top:0"><span class="chip ${cls}" style="font-size:16px">${esc(r.verdict)}</span> <b>${esc(r.headline)}</b></p><div class="scroll"><table><thead><tr><th>Channel</th><th>Before</th><th>After</th><th style="text-align:left">What it means</th></tr></thead><tbody>${(r.evidence || []).map(x => `<tr><td>${esc(x.channel)}</td><td>${esc(x.before)}</td><td>${esc(x.after)}</td><td style="white-space:normal;text-align:left">${esc(x.meaning)}</td></tr>`).join('')}</tbody></table></div>${r.advice ? `<p class="small">${esc(r.advice)}</p>` : ''}`;
  } catch (err) { out.textContent = aiErrText(err); }
}

function renderSaved() {
  const s = $('#fsSaved'), sig = S.logs.map(l => l.id).join(); if (s.dataset.sig !== sig) { s.dataset.sig = sig; s.innerHTML = '<option value="">Saved logs…</option>' + [...S.logs].sort((a, b) => String(b.date).localeCompare(a.date)).map(l => `<option value="${esc(l.id)}">${esc(veh(l.vehicleId)?.name || '')} · ${esc(l.name)}</option>`).join(''); }
  s.hidden = !S.logs.length;
}
export async function loadSaved(id) {
  const meta = S.logs.find(l => l.id === id), d = await db.get('logdata', id); if (!d) return toast('That log is missing.');
  setLog({ name: meta?.name || 'Saved log', vehicleId: meta?.vehicleId, t: [...d.t], ch: d.ch.map(c => ({ name: c.name, unit: c.unit || '', v: c.v.map(v => v == null ? NaN : v) })), der: [] });
}
/** Save a log (FORScan or live OBD recording). Returns the id. */
export async function saveLog(L, vehicleId, source = 'forscan') {
  const th = thinLog(L, 6000), id = uid();
  await db.putRaw('logdata', { id, t: th.t, ch: th.ch });
  await db.put('logs', { id, vehicleId, name: L.name, date: today(), channels: L.ch.length, duration: L.t[L.t.length - 1], source });
  return { id, thinned: th.step > 1, points: th.t.length };
}

export function init() {
  const c = cv();
  $('#fsChans').addEventListener('change', e => { const n = e.target.dataset.ch; if (n == null) return; e.target.checked ? sel.add(n) : sel.delete(n); drawChart(); });
  new ResizeObserver(() => { if (!$('#v-forscan').hidden && LOG) drawChart(); }).observe(c);
  const tAt = x => VW.t0 + (x - PL) / ((c.clientWidth || 1) - PL - PR) * (VW.t1 - VW.t0);
  c.addEventListener('pointerdown', e => { if (!LOG) return; drag = { x0: e.offsetX, x1: null, id: e.pointerId }; });
  c.addEventListener('pointermove', e => { if (!LOG) return; if (drag && Math.abs(e.offsetX - drag.x0) > 6) { if (drag.x1 == null) c.setPointerCapture(drag.id); drag.x1 = e.offsetX; } cursorT = tAt(e.offsetX); drawChart(); });
  c.addEventListener('pointerup', e => { if (!LOG || !drag) return; const d = drag; drag = null; if (d.x1 != null) { const a = tAt(Math.min(d.x0, d.x1)), b = tAt(Math.max(d.x0, d.x1)); if (b - a > .05) VW = { t0: Math.max(0, a), t1: Math.min(end(), b) }; } else cursorT = tAt(e.offsetX); drawChart(); });
  c.addEventListener('pointercancel', () => { drag = null; drawChart(); });
  c.addEventListener('dblclick', () => { if (LOG) { VW = { t0: 0, t1: end() }; drawChart(); } });
  $('#fsReset').onclick = () => { if (LOG) { VW = { t0: 0, t1: end() }; HL = []; drawChart(); } };
  $('#fsOut').onclick = () => { if (!LOG) return; const m = (VW.t0 + VW.t1) / 2, h = VW.t1 - VW.t0; VW = { t0: Math.max(0, m - h), t1: Math.min(end(), m + h) }; drawChart(); };
  $('#fsPng').onclick = () => { if (!LOG) return; c.toBlob(b => b && download((LOG.name || 'chart').replace(/[^\w-]+/g, '_') + '.png', b)); };
  $('#fsCsv').onclick = () => { if (LOG) download((LOG.name || 'log').replace(/[^\w-]+/g, '_') + '.csv', logToCsv(LOG), 'text/csv'); };
  $('#fsFile').addEventListener('change', async e => { const f = e.target.files[0]; if (!f) return; try { setLog(parseLog(await f.text(), f.name.replace(/\.(csv|txt)$/i, ''))); toast('Log loaded'); } catch (err) { toast(err.message); } e.target.value = ''; });
  $('#fsSample').onclick = () => { setLog(sampleLog()); toast('Loaded a made-up sample drive. Try "Analyze log".'); };
  $('#fsCmpFile').addEventListener('change', async e => { const f = e.target.files[0]; if (!f || !LOG) return; try { setCmp(parseLog(await f.text(), f.name.replace(/\.(csv|txt)$/i, ''))); } catch (err) { toast(err.message); } e.target.value = ''; });
  $('#fsCmpSample').onclick = () => { if (!LOG) setLog(sampleLog()); setCmp(sampleLog({ fixed: true, seed: 19 })); toast('Loaded a made-up "after repair" log to compare.'); };
  $('#fsCmpClear').onclick = () => setCmp(null);
  $('#fsDer').addEventListener('submit', e => { e.preventDefault(); if (!LOG) return; const s = $('#fsExpr').value, k = s.indexOf('='); try { if (k < 0) throw Error('Use the form: Name = expression'); sel.add(addDerived(LOG, s.slice(0, k), s.slice(k + 1))); $('#fsDerMsg').textContent = 'Added.'; $('#fsExpr').value = ''; renderChans(); drawChart(); } catch (err) { $('#fsDerMsg').textContent = err.message; } });
  $('#fsDerMsg').textContent = 'Use [Channel name], + − × ÷ ^, and abs sqrt min max. when(gt([Engine RPM],2000),[STFT B1]) keeps only samples above 2000 rpm.';
  $('#fsAskF').addEventListener('submit', plotIt);
  $('#fsAnalyze').onclick = analyze; $('#fsJudge').onclick = judge;
  $('#fsSaved').addEventListener('change', e => { if (e.target.value) loadSaved(e.target.value); e.target.value = ''; });
  $('#fsSave').onclick = async () => { if (!LOG) return; const vid = $('#fsVeh').value; if (!vid) return toast('Pick the vehicle this log came from.'); const r = await saveLog(LOG, vid); toast('Saved to ' + veh(vid).name + (r.thinned ? ' (thinned to ' + r.points + ' points)' : '')); };
}
export function enter() { if (!LOG) setLog(sampleLog()); else requestAnimationFrame(drawChart); }
export function render() { renderSaved(); }
