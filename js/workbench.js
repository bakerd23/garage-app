// Diagnostic workbench: the AI proposes one test at a time (using owned tools), he records the result by number,
// pass/fail, text/voice or a photo of the meter, and the ranked list of likely causes updates with each result.
import * as db from './db.js';
import { S } from './db.js';
import * as ai from './ai.js';
import { esc, today, uid, fmtDay, shrinkImage } from './util.js';
import { describeDtc } from './dtc.js';
import { $, toast, veh, thinking, aiErrText, needKey, historyFor, ownedTools, vehLine, specsText } from './core.js';
import { searchManuals, searchShop } from './manuals.js';
import * as memory from './memory.js';

let cur = null, busy = false, prevCauses = {};
const SCHEMA = {
  type: 'object',
  properties: {
    reasoning: { type: 'string', description: '2-3 sentences: what the latest evidence means and why the ranking changed' },
    causes: { type: 'array', description: 'Ranked likely causes, 3-6 items, likelihoods roughly summing to 100', items: { type: 'object', properties: { name: { type: 'string' }, likelihood: { type: 'integer', minimum: 0, maximum: 100 }, why: { type: 'string', description: 'One short sentence' } }, required: ['name', 'likelihood', 'why'] } },
    next_test: { type: ['object', 'null'], description: 'The single most informative next test, or null if concluded', properties: { title: { type: 'string' }, why: { type: 'string' }, instructions: { type: 'array', items: { type: 'string' } }, tool: { type: 'string' }, expected: { type: 'string', description: 'Expected reading/outcome if healthy, with numbers and units' }, record: { type: 'string', enum: ['number', 'passfail', 'text', 'photo'] }, unit: { type: 'string' }, safety: { type: 'string' } }, required: ['title', 'instructions', 'expected', 'record'] },
    conclusion: { type: ['object', 'null'], properties: { diagnosis: { type: 'string' }, confidence: { type: 'integer' }, fix: { type: 'string' }, parts: { type: 'array', items: { type: 'string' } } } },
    buy_tool: { type: ['string', 'null'], description: 'A tool worth buying for this diagnosis, if any' },
  },
  required: ['reasoning', 'causes'],
};

async function think(resultPhoto) {
  const v = veh(cur.vehicleId); busy = true; renderSession(true);
  const steps = cur.steps.filter(s => s.result != null).map((s, i) => `${i + 1}. ${s.title} (expected: ${s.expected}) → RESULT: ${s.result}${s.photo ? ' [photo of reading attached]' : ''}`).join('\n');
  const look = cur.symptom + ' ' + (cur.codes || []).join(' '), shop = await searchShop(look, v.id, 4, 3000);
  const manual = [...shop.map(h => `[shop manual ${h.manualId} p.${h.page}] ${h.text}`), ...(await searchManuals(look, v.id, null, 3)).map(h => `[manual ${h.manualId} p.${h.page}] ${h.text.slice(0, 600)}`)].join('\n');
  const content = [];
  if (resultPhoto) content.push(await ai.imageBlock(resultPhoto));
  content.push({ type: 'text', text: `Vehicle: ${vehLine(v)}\nSymptom: ${cur.symptom}\nCodes: ${(cur.codes || []).map(c => c + ' (' + (describeDtc(c) || '?') + ')').join(', ') || 'none'}\nTools he owns: ${ownedTools().join(', ') || 'basic hand tools, multimeter, OBD-II adapter with FORScan'}\nSpecs:\n${specsText(v.id) || 'none'}\nRecent service history: ${JSON.stringify(historyFor(v.id).slice(0, 10))}\nWhat the garage remembers about this car (earlier symptoms, readings, parts, what was ruled out):\n${memory.memoryBrief(v.id, { max: 30, chats: 4 })}\nManual excerpts:\n${manual || 'none'}\n\nTests done so far:\n${steps || 'none yet'}\n${resultPhoto ? 'The attached photo shows the reading for the latest test; read the value from it.' : ''}\nPrevious ranking: ${JSON.stringify(cur.causes || [])}\n\nUse what's remembered: don't repeat tests already done recently, and weigh earlier findings. Update the ranked causes using all the evidence, then give the single next test that best separates the top causes (cheapest/easiest first, only tools he owns unless one is truly needed). Give exact expected readings, from the manual excerpts when they have them; say "typical" when they don't. If the evidence is conclusive (top cause >= 80%), return next_test null and a conclusion.` });
  try {
    const r = await ai.extract({ system: 'You are a master automotive diagnostician running a structured, evidence-driven diagnosis with a home mechanic who is an engineer. One test at a time. Think like a Bayesian: update likelihoods from each result.', content, name: 'diagnostic_step', description: 'Updated causes and the next test', schema: SCHEMA, max_tokens: 3000 });
    prevCauses = Object.fromEntries((cur.causes || []).map(c => [c.name.toLowerCase(), c.likelihood]));
    cur.causes = (r.causes || []).sort((a, b) => b.likelihood - a.likelihood); cur.reasoning = r.reasoning || '';
    if (r.next_test) cur.steps.push({ ...r.next_test, result: null });
    cur.conclusion = r.conclusion || null; if (r.conclusion) cur.status = 'concluded';
    if (r.conclusion?.diagnosis && !cur.remembered) { cur.remembered = true; const done = cur.steps.filter(s => s.result != null); await memory.remember({ vehicleId: cur.vehicleId, text: `Diagnosed "${cur.symptom.slice(0, 120)}"${(cur.codes || []).length ? ' (' + cur.codes.join(', ') + ')' : ''} as ${r.conclusion.diagnosis}${r.conclusion.confidence ? ' (' + r.conclusion.confidence + '% confident)' : ''} after ${done.length} test${done.length === 1 ? '' : 's'}${done.length ? ': ' + done.slice(-3).map(s => s.title + ' → ' + s.result).join('; ') : ''}.`, source: { kind: 'diag', id: cur.id, title: cur.title } }); }
    if (r.buy_tool && !S.tools.some(t => t.name.toLowerCase() === r.buy_tool.toLowerCase())) { await db.put('tools', { id: uid(), name: r.buy_tool, kind: 'want', notes: 'Suggested by the workbench for: ' + cur.title }); toast('Added "' + r.buy_tool + '" to the tool wishlist'); }
    await save();
  } catch (e) { cur.error = aiErrText(e); }
  busy = false; renderSession();
}
async function save() { cur.updated = Date.now(); delete cur.error; await db.put('sessions', cur); }

async function start(e) {
  e.preventDefault(); const vid = $('#wbV').value, sym = $('#wbSym').value.trim(); if (!vid) return toast('Pick the vehicle.'); if (!sym) return toast('Describe what it\'s doing.'); if (!needKey()) return;
  const codes = ($('#wbCodes').value.toUpperCase().match(/[PBCU][0-9A-F]{4}/g) || []);
  cur = { id: uid(), kind: 'diag', vehicleId: vid, title: (codes.length ? codes.join(', ') + ': ' : '') + sym.slice(0, 60), date: today(), symptom: sym, codes, steps: [], causes: [], status: 'open', created: Date.now() };
  prevCauses = {}; $('#wbStart').hidden = true; $('#wbSession').hidden = false; await think();
}
async function record(value, photo) {
  const st = cur.steps[cur.steps.length - 1]; if (!st || busy) return;
  st.result = value; if (photo) st.photo = await db.putBlob(photo, 'reading.jpg');
  await save(); await think(photo);
}

function renderSession(pending) {
  if (!cur) return; const v = veh(cur.vehicleId);
  $('#wbTitle').textContent = (v ? v.name + ': ' : '') + cur.title;
  const st = cur.steps[cur.steps.length - 1], open = st && st.result == null;
  const t = $('#wbTest');
  if (pending) t.innerHTML = thinking(cur.steps.length ? ai.name() + ' is weighing that result…' : ai.name() + ' is thinking through the possibilities…');
  else if (cur.error) t.innerHTML = `<p>${esc(cur.error)}</p><button id="wbRetry">Try again</button>`;
  else if (cur.conclusion) {
    const c = cur.conclusion;
    t.innerHTML = `<div class="small mute">Diagnosis</div><h3>${esc(c.diagnosis)}</h3>${c.confidence ? `<span class="chip ok">${esc(c.confidence)}% confident</span>` : ''}<p>${esc(c.fix || '')}</p>${c.parts?.length ? `<p class="small"><b>Parts:</b> ${esc(c.parts.join(', '))}</p>` : ''}<div class="row"><button class="pri" id="wbLog">Log this diagnosis</button><button id="wbPlan">Plan the fix</button><button class="ghost" id="wbMore">Keep testing</button></div>`;
  } else if (open) {
    const rec = st.record === 'passfail' ? `<div class="row"><button class="pri" data-pf="Pass">Pass / as expected</button><button data-pf="Fail">Fail / not as expected</button></div><input id="wbNote" placeholder="Optional details" style="margin-top:8px">`
      : st.record === 'number' ? `<div class="row"><input id="wbNum" inputmode="decimal" placeholder="Reading" style="flex:1 1 140px"><span class="mute">${esc(st.unit || '')}</span><button class="pri" id="wbRec">Record</button></div><input id="wbNote" placeholder="Optional details" style="margin-top:8px">`
        : `<textarea id="wbText" placeholder="What did you find?"></textarea><div class="row" style="margin-top:6px"><button class="pri" id="wbRec">Record</button><button class="mic" data-for="wbText" type="button">Speak</button></div>`;
    t.innerHTML = `<div class="small mute">Test ${cur.steps.length}${st.tool ? ' · ' + esc(st.tool) : ''}</div><h3>${esc(st.title)}</h3>${st.why ? `<p class="small mute" style="margin:0 0 8px">${esc(st.why)}</p>` : ''}<ol>${(st.instructions || []).map(i => `<li>${esc(i)}</li>`).join('')}</ol><div class="expect"><b>Healthy:</b> ${esc(st.expected)}</div>${st.safety ? `<p class="small"><b>Safety:</b> ${esc(st.safety)}</p>` : ''}${rec}<div class="row" style="margin-top:8px"><label class="btn ghost" style="color:var(--ink);font-size:15px">Photo of the meter<input type="file" id="wbPhoto" accept="image/*" capture="environment" hidden></label><button class="ghost" id="wbSkip">Can't do this test</button></div>`;
  } else t.innerHTML = '<p class="mute">Session ended.</p>';
  $('#wbSteps').innerHTML = cur.steps.filter(s => s.result != null).map(s => `<li class="done">${esc(s.title)}<div class="r">→ ${esc(s.result)}</div><div class="small mute">Expected: ${esc(s.expected)}</div>${s.photo ? `<img data-blob="${esc(s.photo)}" alt="Meter photo" style="max-width:120px;border-radius:4px">` : ''}</li>`).join('') || '<li class="mute">None yet.</li>';
  $('#wbCauses').innerHTML = (cur.causes || []).map(c => { const p = prevCauses[c.name.toLowerCase()]; const d = p == null ? '' : c.likelihood > p + 2 ? 'up' : c.likelihood < p - 2 ? 'down' : ''; return `<div class="cause ${d}"><b>${esc(c.name)}</b><span class="pct">${c.likelihood}%${d === 'up' ? ' ▲' : d === 'down' ? ' ▼' : ''}</span><div class="cb"><i style="width:${Math.max(2, c.likelihood)}%"></i></div><div class="why">${esc(c.why)}</div></div>`; }).join('') || '<p class="mute small">Causes appear after the first step.</p>';
  $('#wbReason').textContent = cur.reasoning || '';
}

function renderPast() {
  const s = $('#wbPast'), list = S.sessions.filter(x => x.kind === 'diag').sort((a, b) => (b.updated || 0) - (a.updated || 0)), sig = list.map(x => x.id + x.status).join();
  if (s.dataset.sig === sig) return; s.dataset.sig = sig;
  s.innerHTML = '<option value="">Past sessions…</option>' + list.map(x => `<option value="${esc(x.id)}">${esc(veh(x.vehicleId)?.name || '')} · ${esc(x.title)} (${esc(fmtDay(x.date))})</option>`).join(''); s.hidden = !list.length;
}
export function open(id) { const s = S.sessions.find(x => x.id === id); if (!s) return; cur = JSON.parse(JSON.stringify(s)); prevCauses = {}; $('#wbStart').hidden = true; $('#wbSession').hidden = false; renderSession(); }

export function init() {
  $('#wbStart').addEventListener('submit', start);
  $('#wbCodes').addEventListener('input', e => { const cs = e.target.value.toUpperCase().match(/[PBCU][0-9A-F]{4}/g) || []; $('#wbCodeInfo').innerHTML = cs.map(c => `<div><b>${esc(c)}</b>: ${esc(describeDtc(c) || 'unknown')}</div>`).join(''); });
  $('#wbPast').addEventListener('change', e => { if (e.target.value) open(e.target.value); e.target.value = ''; });
  $('#wbNew').onclick = () => { cur = null; $('#wbStart').hidden = false; $('#wbSession').hidden = true; $('#wbSym').value = ''; $('#wbCodes').value = ''; $('#wbCodeInfo').innerHTML = ''; };
  $('#wbEnd').onclick = async () => { if (!cur) return; if (cur.status === 'open') cur.status = 'ended'; await save(); toast('Session saved to ' + (veh(cur.vehicleId)?.name || 'the vehicle') + "'s history"); $('#wbNew').click(); };
  $('#wbTest').addEventListener('click', async e => {
    const t = e.target; if (busy || !cur) return;
    const note = () => $('#wbNote')?.value.trim();
    if (t.dataset.pf) record(t.dataset.pf + (note() ? ': ' + note() : ''));
    else if (t.id === 'wbRec') { const n = $('#wbNum'), x = $('#wbText'); const val = n ? (n.value.trim() ? n.value.trim() + ' ' + (cur.steps.at(-1).unit || '') + (note() ? ' (' + note() + ')' : '') : '') : x?.value.trim(); if (!val) return toast('Enter the result first.'); record(val.trim()); }
    else if (t.id === 'wbSkip') record("Couldn't do this test (no access or tool). Suggest another.");
    else if (t.id === 'wbRetry') think();
    else if (t.id === 'wbMore') { cur.conclusion = null; cur.status = 'open'; think(); }
    else if (t.id === 'wbLog') { const { saveService } = await import('./app.js'); const c = cur.conclusion; await saveService({ id: uid(), vehicleId: cur.vehicleId, date: today(), category: 'Diagnosis', title: 'Diagnosed: ' + c.diagnosis, notes: `${cur.symptom}\nTests: ${cur.steps.filter(s => s.result != null).map(s => s.title + ' → ' + s.result).join('; ')}\nFix: ${c.fix || ''}`, parts: [], via: 'Workbench' }); cur.status = 'logged'; await save(); toast('Logged to ' + veh(cur.vehicleId)?.name); }
    else if (t.id === 'wbPlan') { const { planFor } = await import('./job.js'); planFor(cur.vehicleId, cur.conclusion.fix || cur.conclusion.diagnosis); }
  });
  $('#wbTest').addEventListener('change', async e => { if (e.target.id !== 'wbPhoto') return; const f = e.target.files[0]; if (!f) return; const note = $('#wbNum')?.value || $('#wbText')?.value || $('#wbNote')?.value || ''; record('See photo of the reading' + (note ? ' (' + note + ')' : ''), await shrinkImage(f)); });
}
export function render() { renderPast(); }
