// Jobs: the AI plans a repair (parts, tools, torque specs, steps, time), then hands-free mode reads each step aloud
// and listens for "next", "back", "repeat", "torque", "parts", "tools" or any spoken question. Finishing logs the job.
import * as db from './db.js';
import { S } from './db.js';
import * as ai from './ai.js';
import { md, plain } from './md.js';
import { esc, today, uid, fmtDay } from './util.js';
import { $, toast, veh, thinking, aiErrText, needKey, historyFor, ownedTools, vehLine, specsText, canSpeak, canDictate, speak, stopSpeaking, newRecognizer, endRecognizer } from './core.js';
import * as memory from './memory.js';
import { searchManuals, searchShop } from './manuals.js';
import { verify } from './verify.js';

let plan = null, idx = 0, rec = null, running = false, answering = false, t0 = 0;
const SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' }, summary: { type: 'string', description: 'One sentence' },
    minutes: { type: 'integer', description: 'Realistic time for a careful home mechanic' }, difficulty: { type: 'string', enum: ['easy', 'moderate', 'hard'] },
    parts: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, pn: { type: 'string', description: 'Motorcraft/OEM or common aftermarket number if known, else empty' }, qty: { type: 'string' }, estCost: { type: ['number', 'null'] } }, required: ['name'] } },
    tools: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, owned: { type: 'boolean', description: 'true if it is in his tool list' } }, required: ['name', 'owned'] } },
    torque: { type: 'array', items: { type: 'object', properties: { fastener: { type: 'string' }, spec: { type: 'string', description: 'e.g. "98 lb-ft (133 Nm)"' }, page: { type: ['integer', 'null'] }, manualId: { type: ['string', 'null'] } }, required: ['fastener', 'spec'] } },
    steps: { type: 'array', items: { type: 'object', properties: { text: { type: 'string', description: 'One clear action, spoken-friendly, 1-3 sentences' }, torque: { type: 'string' }, caution: { type: 'string' } }, required: ['text'] } },
    safety: { type: 'array', items: { type: 'string' } },
    specsNote: { type: 'string', description: 'Say which specs are from his manual vs typical values to verify' },
  },
  required: ['title', 'minutes', 'parts', 'tools', 'torque', 'steps'],
};

/** Shop manual pages for a job: how it comes apart, how it goes back, and the torques. */
async function shopPages(q, vid) {
  const seen = new Map(); for (const [x, n] of [[q, 3], [q + ' removal', 3], [q + ' installation', 3], [q + ' torque specifications', 2]]) for (const h of await searchShop(x, vid, n, 5000)) if (!seen.has(h.manualId + h.page)) seen.set(h.manualId + h.page, h);
  return [...seen.values()].slice(0, 8);
}
const asPages = hits => hits.map(h => ({ manualId: h.manualId, page: h.page, text: h.text, shop: h.type === 'shop manual' }));
/** Marks a torque the AI gave that isn't on the manual pages it was shown, for this fastener. */
const checked = (spec, what, pages) => !spec || /verif/i.test(spec) || !verify(`${what}: ${spec}`, pages).unverified.length ? spec : spec + ' (not verified)';

export function planFor(vehicleId, text) { location.hash = 'job'; setTimeout(() => { $('#jobV').value = vehicleId; $('#jobQ').value = text; $('#jobForm').requestSubmit(); }, 0); }

async function makePlan(e) {
  e.preventDefault(); const v = veh($('#jobV').value), q = $('#jobQ').value.trim(); if (!v) return toast('Pick the vehicle.'); if (!q) return; if (!needKey($('#jobMsg'))) return;
  $('#jobGo').disabled = true; $('#jobMsg').innerHTML = thinking(ai.name() + ' is planning the job…');
  try {
    const shop = await shopPages(q, v.id), hits = [...shop, ...await searchManuals(q + ' torque specification', v.id, null, shop.length ? 2 : 4)];
    const r = await ai.extract({
      system: 'You plan automotive repair jobs for a careful home mechanic (an engineer) with a modest set of tools. Be specific to the vehicle. When shop manual excerpts are given, follow their procedure, order, directions and torques, and give the page for each torque. For a torque that is not in the excerpts say "typical, verify" in the spec. Steps must be in order, one action each, written to be read aloud.',
      content: `Vehicle: ${vehLine(v)}\nJob: ${q}\nTools he owns: ${ownedTools().join(', ') || 'basic hand tools'}\nSpecs on file:\n${specsText(v.id) || 'none'}\nManual excerpts (cite page and manualId for torque specs you take from these):\n${hits.map(h => `[${h.type || "owner's manual"}, manualId ${h.manualId} page ${h.page}] ${h.type ? h.text : h.text.slice(0, 900)}`).join('\n') || 'none'}\nRecent history: ${JSON.stringify(historyFor(v.id).slice(0, 6))}\nWhat the garage remembers about this car (quirks, parts already fitted, earlier findings):\n${memory.memoryBrief(v.id, { max: 20, chats: 3 })}`,
      name: 'job_plan', description: 'A complete job plan', schema: SCHEMA, max_tokens: 6000,
    });
    const pages = asPages(hits), has = t => pages.some(p => p.manualId === t.manualId && p.page === t.page);
    for (const t of r.torque || []) { if (!has(t)) { t.page = null; t.manualId = null; } t.spec = checked(t.spec, t.fastener, pages); }
    for (const s of r.steps || []) s.torque = checked(s.torque, s.text, pages);
    plan = { id: uid(), kind: 'job', vehicleId: v.id, date: today(), request: q, ...r, title: r.title || q, status: 'planned', checks: {} };
    await db.put('sessions', plan); $('#jobMsg').textContent = ''; showPlan();
  } catch (err) { $('#jobMsg').textContent = aiErrText(err); }
  $('#jobGo').disabled = false;
}
function showPlan() {
  if (!plan) return; const v = veh(plan.vehicleId);
  $('#jobPlan').hidden = false; $('#jobRunner').hidden = true;
  $('#jobTitle').textContent = (v ? v.name + ': ' : '') + plan.title;
  const cost = (plan.parts || []).reduce((a, p) => a + (p.estCost || 0), 0);
  $('#jobMeta').innerHTML = [`<span class="chip">~${plan.minutes} min</span>`, plan.difficulty ? `<span class="chip">${esc(plan.difficulty)}</span>` : '', cost ? `<span class="chip">~$${Math.round(cost)} parts</span>` : '', `<span class="chip">${esc(plan.status)}</span>`].join(' ');
  const ck = (k, label, sub = '') => `<label><input type="checkbox" data-ck="${esc(k)}"${plan.checks?.[k] ? ' checked' : ''}><span>${esc(label)}${sub ? ` <span class="small mute">${esc(sub)}</span>` : ''}</span></label>`;
  $('#jobParts').innerHTML = (plan.parts || []).map((p, i) => ck('p' + i, (p.qty ? p.qty + '× ' : '') + p.name, [p.pn, p.estCost ? '$' + p.estCost : ''].filter(Boolean).join(' · '))).join('') || '<p class="mute small">No parts needed.</p>';
  $('#jobTools').innerHTML = (plan.tools || []).map((t, i) => ck('t' + i, t.name, t.owned ? '' : 'not in your list')).join('');
  $('#jobTorque').innerHTML = (plan.torque || []).map(t => `<div class="item"><div>${esc(t.fastener)}</div><div><span class="torque">${esc(t.spec)}</span>${t.page && t.manualId ? ` <a href="#manuals" class="cite" data-man="${esc(t.manualId)}" data-pg="${esc(t.page)}">p.&nbsp;${esc(t.page)}</a>` : ''}</div></div>`).join('') || '<p class="mute small">None.</p>';
  $('#jobSteps').innerHTML = (plan.steps || []).map((s, i) => `<li class="${plan.checks?.['s' + i] ? 'done' : ''}">${esc(s.text)}${s.torque ? ` <span class="torque">${esc(s.torque)}</span>` : ''}${s.caution ? `<div class="small" style="color:var(--red)">⚠ ${esc(s.caution)}</div>` : ''}</li>`).join('');
  $('#jobSafety').innerHTML = [...(plan.safety || []).map(s => '⚠ ' + esc(s)), plan.specsNote ? `<span class="mute">${esc(plan.specsNote)}</span>` : ''].filter(Boolean).join('<br>');
  $('#jobRun').hidden = !(plan.steps || []).length;
}

/* ---------- hands-free runner ---------- */
function say(text, then) { $('#jrAnswer').innerHTML = ''; pauseListen(); speak(text, { onend: () => { then?.(); resumeListen(); } }); }
function showStep() {
  const s = plan.steps[idx]; $('#jrCount').textContent = `Step ${idx + 1} of ${plan.steps.length}`;
  $('#jrStep').textContent = s.text;
  $('#jrExtra').innerHTML = [s.torque ? `Torque: <span class="torque">${esc(s.torque)}</span>` : '', s.caution ? `<span style="color:var(--red)">⚠ ${esc(s.caution)}</span>` : ''].filter(Boolean).join(' · ');
  $('#jrPrev').disabled = idx === 0; $('#jrNext').textContent = idx === plan.steps.length - 1 ? 'Finish' : 'Next';
}
function readStep() { const s = plan.steps[idx]; say(`Step ${idx + 1}. ${s.text}${s.torque ? ' Torque to ' + s.torque + '.' : ''}${s.caution ? ' Caution: ' + s.caution : ''}`); }
function go(d) {
  plan.checks['s' + idx] = d > 0 || plan.checks['s' + idx];
  if (d > 0 && idx === plan.steps.length - 1) { finish(); return; }
  idx = Math.max(0, Math.min(plan.steps.length - 1, idx + d)); showStep(); readStep(); db.put('sessions', plan);
}
function startRunner() {
  if (!plan?.steps?.length) return; running = true; idx = 0; t0 = Date.now(); plan.status = 'in progress'; plan.started = plan.started || Date.now(); db.put('sessions', plan);
  $('#jobPlan').hidden = true; $('#jobRunner').hidden = false; showStep();
  $('#jrMic').hidden = !canDictate;
  const intro = `Hands-free mode. ${plan.steps.length} steps, about ${plan.minutes} minutes. ${canDictate ? 'Say next, back, repeat, torque, parts, or ask me anything.' : ''}`;
  if (canDictate) startListen();
  say(intro, () => readStep());
  if (!canSpeak) readStep();
}
function stopRunner() { running = false; stopSpeaking(); stopListen(); $('#jobRunner').hidden = true; showPlan(); }

/* speech recognition: continuous, paused while speaking so it doesn't hear itself */
let listenWanted = false, paused = false;
function startListen() { listenWanted = true; paused = false; openRec(); }
function stopListen() { listenWanted = false; endRecognizer(rec); rec = null; setListen(false); }
function pauseListen() { paused = true; endRecognizer(rec); }
function resumeListen() { paused = false; if (listenWanted && running && !rec) openRec(); }
function setListen(on) { $('#jrDot').classList.toggle('on', on); $('#jrListen').textContent = on ? 'Listening' : canDictate ? 'Paused' : 'Voice control not supported here'; }
function openRec() {
  if (rec || paused || !listenWanted) return; rec = newRecognizer({ continuous: true, interim: false }); if (!rec) return;
  rec.onresult = e => { const r = e.results[e.results.length - 1]; if (r.isFinal) heard(r[0].transcript); };
  rec.onstart = () => setListen(true);
  rec.onend = () => { rec = null; setListen(false); if (listenWanted && running && !paused) setTimeout(openRec, 250); };
  rec.onerror = e => { if (e.error === 'not-allowed') { listenWanted = false; toast('Microphone permission was denied, so voice commands are off. The buttons still work.'); } };
  try { rec.start(); } catch { rec = null; }
}
export function heard(text) {
  const t = text.toLowerCase().trim(); $('#jrHeard').textContent = '“' + text + '”'; if (!running || answering) return;
  if (/^(next|done|ok(ay)? next|go on|continue|next step|got it)\b/.test(t)) go(1);
  else if (/^(back|previous|go back|last step)\b/.test(t)) go(-1);
  else if (/^(repeat|again|say (that|it) again|what\??$)/.test(t)) readStep();
  else if (/torque|how tight/.test(t) && !/why/.test(t)) { const s = plan.steps[idx]; say(s.torque ? `Torque to ${s.torque}.` : (plan.torque || []).length ? plan.torque.map(x => `${x.fastener}: ${x.spec}`).join('. ') : 'No torque spec for this step.'); }
  else if (/^(what )?parts/.test(t)) say('Parts: ' + (plan.parts || []).map(p => (p.qty ? p.qty + ' ' : '') + p.name).join(', '));
  else if (/^(what )?tools/.test(t)) say('Tools: ' + (plan.tools || []).map(x => x.name).join(', '));
  else if (/^(finish|all done|job done|finished)\b/.test(t)) finish();
  else if (/^(stop listening|pause)\b/.test(t)) { stopListen(); say('Voice control paused. Tap Ask to talk again.'); }
  else if (t.length > 3) askQuestion(text);
}
async function askQuestion(q) {
  if (!ai.hasKey()) { say('Add your API key in Settings so I can answer questions.'); return; }
  answering = true; $('#jrAnswer').innerHTML = thinking('Thinking…');
  const v = veh(plan.vehicleId);
  try {
    let text = ''; const shop = await searchShop(q + ' ' + plan.title, v?.id, 3, 3000);
    await ai.stream({ max_tokens: 400, system: `You are helping a home mechanic hands-free in the middle of a job. He can't look at the screen much. Answer in 1-3 short spoken sentences, numbers in words-friendly form. Vehicle: ${vehLine(v)}. Job plan: ${JSON.stringify({ title: plan.title, torque: plan.torque, parts: plan.parts })}. Current step ${idx + 1}: ${plan.steps[idx].text}${shop.length ? '\nShop manual pages (use these for any figure, and say so if the answer isn\'t here): ' + JSON.stringify(shop) : ''}`, messages: [{ role: 'user', content: q }], onText: t => { text = t; $('#jrAnswer').innerHTML = md(t); } });
    text = verify(text, [...asPages(shop), { manualId: 'plan', page: 0, text: (plan.torque || []).filter(t => t.page && !/verif/i.test(t.spec)).map(t => t.fastener + ': ' + t.spec).join('\n') }]).text; $('#jrAnswer').innerHTML = md(text);
    answering = false; const keep = $('#jrAnswer').innerHTML; say(plain(text)); $('#jrAnswer').innerHTML = keep;
  } catch (e) { answering = false; $('#jrAnswer').textContent = aiErrText(e); }
}
async function finish() {
  if (!plan) return; const v = veh(plan.vehicleId);
  const hours = plan.started ? Math.max(.1, Math.round((Date.now() - plan.started) / 360000) / 10) : +(plan.minutes / 60).toFixed(1);
  const words = s => new Set(String(s).toLowerCase().match(/[a-z]{4,}/g) || []);
  const jw = words(plan.title + ' ' + plan.request);
  const rems = S.reminders.filter(r => r.vehicleId === plan.vehicleId && [...words(r.title)].filter(w => !['change', 'replace', 'replacement'].includes(w)).some(w => jw.has(w))).map(r => r.id);
  const { saveService } = await import('./app.js');
  await saveService({ id: uid(), vehicleId: plan.vehicleId, date: today(), mileage: v?.mileage ?? null, category: /inspect/i.test(plan.title) ? 'Inspection' : /oil|filter|rotation|fluid|plug|wiper/i.test(plan.title) ? 'Maintenance' : 'Repair', title: plan.title, parts: (plan.parts || []).map(p => ({ name: p.name, pn: p.pn || '', cost: p.estCost ?? null })), cost: (plan.parts || []).reduce((a, p) => a + (p.estCost || 0), 0) || null, laborHours: hours, notes: [plan.summary, (plan.torque || []).length ? 'Torque: ' + plan.torque.map(t => `${t.fastener} ${t.spec}`).join('; ') : '', 'Logged automatically from hands-free job mode. Part costs are estimates; edit if needed.'].filter(Boolean).join('\n'), via: 'Job mode' }, rems);
  plan.status = 'done'; plan.finished = Date.now(); await db.put('sessions', plan);
  running = false; stopListen(); stopSpeaking();
  $('#jobRunner').hidden = true; showPlan();
  toast(`Logged "${plan.title}" to ${v?.name || 'the log'}${rems.length ? ' and updated ' + rems.length + ' reminder' + (rems.length > 1 ? 's' : '') : ''}. Edit it on the Log page if needed.`);
  if (canSpeak) speak('Nice work. The job is logged.');
}
function renderPast() {
  const s = $('#jobPast'), list = S.sessions.filter(x => x.kind === 'job').sort((a, b) => String(b.date).localeCompare(a.date)), sig = list.map(x => x.id + x.status).join();
  if (s.dataset.sig === sig) return; s.dataset.sig = sig; s.innerHTML = '<option value="">Saved jobs…</option>' + list.map(x => `<option value="${esc(x.id)}">${esc(veh(x.vehicleId)?.name || '')} · ${esc(x.title)} (${esc(x.status)})</option>`).join(''); s.hidden = !list.length;
}
export function open(id) { const s = S.sessions.find(x => x.id === id); if (!s) return; plan = JSON.parse(JSON.stringify(s)); plan.checks ||= {}; showPlan(); }

export function init() {
  $('#jobForm').addEventListener('submit', makePlan);
  $('#jobPast').addEventListener('change', e => { if (e.target.value) open(e.target.value); e.target.value = ''; });
  $('#jobRun').onclick = startRunner; $('#jobFinish').onclick = finish;
  $('#jrNext').onclick = () => go(1); $('#jrPrev').onclick = () => go(-1); $('#jrRepeat').onclick = readStep; $('#jrExit').onclick = stopRunner;
  $('#jrMic').onclick = () => { if (!listenWanted) startListen(); else { stopSpeaking(); paused = false; openRec(); } };
  $('#jobPlan').addEventListener('change', e => { const k = e.target.dataset.ck; if (k && plan) { plan.checks[k] = e.target.checked; db.put('sessions', plan); } });
}
export function render() { renderPast(); }
export function leave() { if (running) { stopListen(); stopSpeaking(); running = false; $('#jobRunner').hidden = true; showPlan(); } }
