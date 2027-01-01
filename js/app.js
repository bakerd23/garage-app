// App shell: startup, seed data, routing and the record-keeping views (garage, car, log, tools, settings, about).
import * as db from './db.js';
import { S } from './db.js';
import { esc, today, fmtDay, num, mi, money, money2, uid, ymm, okColor, remStatus, remLabel, remClass, parseParts, partsText, csvCell, download, shrinkImage } from './util.js';
import * as ai from './ai.js';
import { md } from './md.js';
import { decodeVin } from './vin.js';
import { $, $$, toast, status, veh, vehicles, garageName, thinking, aiErrText, needKey, historyFor, maintenanceFor, openDlg, initDlg, fld, carPic, fillVSel, initMics, canSpeak, canDictate, pickVoice, vehLine, specsText, locked, setterName } from './core.js';
import * as ask from './ask.js';
import * as manuals from './manuals.js';
import * as share from './share.js';
import { relayCode } from './catalog.js';
import * as forscan from './forscan-view.js';
import * as live from './live.js';
import * as workbench from './workbench.js';
import * as job from './job.js';
import * as sound from './sound.js';
import * as snap from './snap.js';
import * as memory from './memory.js';
import * as memView from './memory-view.js';
import { startTour, maybeTour } from './tour.js';
import * as guide from './guide.js';
import { scheduleFor } from './schedules.js';
import * as sync from './sync.js';
import * as setup from './setup.js';

export const APP_VERSION = 19; // the number in sw.js

const GIFT_TITLE = 'Merry Christmas, Dad';
const GIFT_MSG = `For all the Saturdays in the garage. Every car in this family has run a little longer because of you.

Now Arnold, Eastwood, Golfball, Frenchy, Zorro and Inglewood each have their own records, their manuals are in your pocket, and you've got a shop assistant that never gets tired of questions. It was built by AI, which seemed right for you.

I hope you love it.`;
const SEED = [
  { name: 'Arnold', year: 2018, make: 'Ford', model: 'Flex', engine: '3.5L V6', cyl: 6, color: '#7d8389' },
  { name: 'Eastwood', year: 2008, make: 'Ford', model: 'Escape', engine: '', cyl: '', color: '#f2f1ec' },
  { name: 'Golfball', year: 2005, make: 'Mercury', model: 'Montego', engine: '3.0L V6', cyl: 6, color: '#f2f1ec' },
  { name: 'Frenchy', year: 2015, make: 'Jeep', model: 'Wrangler', engine: '', cyl: '', color: '#f2c318' },
  { name: 'Zorro', year: 2013, make: 'Ford', model: 'Edge', engine: '', cyl: '', color: '#1c1c1c' },
  { name: 'Inglewood', year: 2011, make: 'Ford', model: 'Taurus', engine: '', cyl: '', color: '#f2f1ec' },
];
const SEED_TOOLS = ['Digital multimeter', 'OBD-II adapter with FORScan', 'Floor jack and jack stands', '3/8" and 1/2" socket sets', 'Click-type torque wrench'];

// Facts learned after the first release. Applied once to a garage that was already set up,
// and only where the car still holds the original placeholder, so nothing Dad changed is overwritten.
const SEED_FIXES = [
  { rev: 2, name: 'Arnold', was: { color: '#2f3e4e' }, set: { color: '#7d8389' } },
  { rev: 2, name: 'Eastwood', was: { color: '#8a1e1e' }, set: { color: '#f2f1ec' } },
  { rev: 2, name: 'Golfball', was: { color: '#e9e7e1' }, set: { color: '#f2f1ec' } },
  { rev: 2, name: 'Frenchy', was: { color: '#b9b09a' }, set: { color: '#f2c318' } },
  { rev: 2, name: 'Zorro', was: { year: '' }, set: { year: 2013 } },
  { rev: 2, name: 'Englewood', was: { color: '#7b8187' }, set: { color: '#f2f1ec' } },
  { rev: 3, name: 'Eastwood', was: { year: 2012 }, set: { year: 2008 } },
  { rev: 3, name: 'Golfball', was: { year: 2006 }, set: { year: 2005 } },
  { rev: 3, name: 'Frenchy', was: { year: '' }, set: { year: 2015 } },
  { rev: 3, name: 'Englewood', was: { year: '' }, set: { year: 2011 } },
  { rev: 3, name: 'Englewood', was: { name: 'Englewood' }, set: { name: 'Inglewood' } },
];
const SEED_REV = 5;

async function fixSeed() {
  if (!S.settings.seeded || (S.settings.seedRev || 1) >= SEED_REV) return;
  const from = S.settings.seedRev || 1;
  for (const fx of SEED_FIXES) {
    if (fx.rev <= from) continue;
    const v = S.vehicles.find(x => x.name === fx.name); if (!v) continue;
    const patch = {};
    for (const [k, old] of Object.entries(fx.was)) if (String(v[k] ?? '').toLowerCase() === String(old).toLowerCase()) patch[k] = fx.set[k];
    if (Object.keys(patch).length) await db.put('vehicles', { ...v, ...patch });
  }
  const st = { ...S.settings, id: 'main', seedRev: SEED_REV };
  // The gift note names the cars: correct the Taurus's spelling if the note still has the original wording.
  if (from < 4 && st.garageName === "Dad's Garage") st.garageName = "Rob's Garage";
  if (from < 5) { await dropOldGuide(); await applySchedules(); }
  if (from < 3 && st.giftMessage) st.giftMessage = st.giftMessage.replace('Zorro and Englewood each', 'Zorro and Inglewood each');
  await db.put('settings', st);
}

/** Built-in factory schedules (js/schedules.js): reminders citing the booklet's pages, plus its owner checks and
 * special-conditions intervals as memories. Adds only what isn't there, so his own edits stay. */
async function applySchedules() {
  for (const v of S.vehicles) {
    const sc = scheduleFor(v); if (!sc) continue;
    for (const [i, it] of sc.items.entries()) {
      const ex = S.reminders.find(r => r.vehicleId === v.id && r.title.toLowerCase() === it.item.toLowerCase());
      if (!ex) await db.put('reminders', { id: `sch-${v.id}-${i}`, vehicleId: v.id, title: it.item, everyMiles: it.everyMiles, everyMonths: it.everyMonths, lastDate: null, lastMiles: null, note: it.note || '', source: { book: sc.book, page: it.page } }, SEEDED);
    }
    // Saved whole (ordinary memories are capped at 600 characters) and matched by ref, so an edit by him isn't re-added.
    for (const [i, text] of (sc.notes || []).entries()) { const ref = sc.car.name + ':' + i; if (!S.notes.some(n => n.source?.kind === 'ford' && n.source.ref === ref)) await db.put('notes', { id: `ford-${v.id}-${i}`, vehicleId: v.id, text, source: { kind: 'ford', ref }, date: today(), created: Date.now() }, SEEDED); }
  }
}
/** The separate 2008 maintenance booklet was downloaded as a manual before its schedule was built in: take it out. */
async function dropOldGuide() {
  for (const m of S.manuals.filter(m => /08frdmg3e\.pdf$/.test(m.src || '') || /Maintenance Guide$/.test(m.title || ''))) {
    await db.delPages(m.id); await db.delBlob(m.blobId); await db.del('manuals', m.id);
    for (const r of S.reminders.filter(r => r.source?.manualId === m.id)) await db.put('reminders', { ...r, source: null });
  }
}

// Starting data has the same ids and the same very early time on every device, so his phone and computer start from the
// same cars instead of two sets, and anything he has changed on one beats the starting data on the other.
const SEEDED = { t: 1 };
async function seed(from = '') {
  if (S.vehicles.length || S.settings.seeded) {
    await fixSeed();
    if (from && from !== S.settings.giftFrom) await db.put('settings', { ...S.settings, id: 'main', giftFrom: from });
    return;
  }
  let i = 0; for (const v of SEED) await db.put('vehicles', { ...v, id: v.name.toLowerCase(), order: i++ }, SEEDED);
  for (const [n, name] of SEED_TOOLS.entries()) await db.put('tools', { id: 'tool-' + n, name, kind: 'own' }, SEEDED);
  await applySchedules();
  await db.put('settings', { id: 'main', seeded: true, garageName: "Rob's Garage", giftTitle: GIFT_TITLE, giftMessage: GIFT_MSG, giftFrom: from, laborRate: 120, seedRev: SEED_REV }, SEEDED);
}

/* ---------- routing ---------- */
const VIEWS = ['garage', 'car', 'log', 'ask', 'diagnose', 'job', 'live', 'sound', 'forscan', 'manuals', 'memory', 'tools', 'guide', 'settings', 'about'];
const MOD = { ask, manuals, forscan, live, diagnose: workbench, job, sound, memory: memView, guide };
export const cur = { v: 'garage', arg: null };
function route() {
  if (location.hash.startsWith('#setup=')) { location.reload(); return; } // a setup link opened while the app was already open
  const h = setup.page(); let v = h, arg = null, tab = null;
  if (h === 'giver') { unlock(); return; }
  if (h.startsWith('car-')) { v = 'car'; [arg, tab] = h.slice(4).split('~'); if (tab) history.replaceState(null, '', '#car-' + arg); }
  if (!VIEWS.includes(v)) v = 'garage';
  const changed = cur.v !== v || cur.arg !== arg; const prev = cur.v; cur.v = v; cur.arg = arg;
  $$('main>section').forEach(s => s.hidden = s.id !== 'v-' + v);
  $$('nav a').forEach(a => a.classList.toggle('on', a.dataset.v === (v === 'car' ? 'garage' : v)));
  if (changed) { if (prev !== v) MOD[prev]?.leave?.(); onEnter[v]?.(arg); MOD[v]?.enter?.(arg); window.scrollTo(0, 0); $('nav a.on')?.scrollIntoView?.({ inline: 'nearest', block: 'nearest' }); }
  if (tab && v === 'car') setCarTab(tab);
  setup.carry(); render();
}
const onEnter = {};
function render() {
  fillVSel();
  $('#brandName').textContent = garageName();
  document.body.classList.toggle('locked', locked());
  refreshAi();
  ({ garage: renderGarage, car: renderCar, log: renderLog, tools: renderTools, settings: renderSettings, about: renderAbout })[cur.v]?.();
  MOD[cur.v]?.render?.(cur.arg);
}
export const rerender = render;
function refreshAi() {
  const k = ai.hasKey();
  $$('.ainame').forEach(e => e.textContent = ai.name());
  const lockMsg = `The AI isn't switched on on this device yet. Ask ${setterName()} to send the setup link again.`;
  $$('[data-nokey]').forEach(e => { e.hidden = k; if (!k && locked()) e.textContent = lockMsg; });
  $('#askSend').disabled = !k;
}

/* ---------- blobs into <img data-blob> ---------- */
const hydrate = new MutationObserver(() => { for (const img of document.querySelectorAll('img[data-blob]:not([src])')) db.blobUrl(img.dataset.blob).then(u => { if (u) img.src = u; }); });

/* ---------- garage ---------- */
function renderGarage() {
  const vs = vehicles();
  const due = S.reminders.filter(r => { const v = veh(r.vehicleId); const s = v && remStatus(r, v); return s && s.f != null && s.f >= .85; });
  $('#garageSub').textContent = `${vs.length} vehicle${vs.length == 1 ? '' : 's'} · ${due.length} item${due.length == 1 ? '' : 's'} due`;
  $('#cars').innerHTML = vs.map(v => {
    const rs = S.reminders.filter(r => r.vehicleId === v.id).map(r => remStatus(r, v).f).filter(f => f != null);
    const worst = rs.length ? Math.max(...rs) : null;
    const chip = worst == null ? '' : `<span class="chip ${remClass(worst)}">${worst >= 1 ? 'Overdue' : worst >= .85 ? 'Due soon' : 'Up to date'}</span>`;
    const sp = S.specs.find(s => s.id === v.id) ? '<span class="flag">SPEC SHEET</span> ' : '';
    return `<a class="carcard" href="#car-${esc(v.id)}">${carPic(v)}<div class="nm">${esc(v.name)}</div><div class="meta"><span>${esc(ymm(v)) || 'Details needed'}${v.year ? '' : ' <span class="chip">year?</span>'}</span>${chip}</div><div class="small mute">${sp}${v.mileage ? mi(v.mileage) : 'Mileage not set'}</div></a>`;
  }).join('') + `<button class="addcar" id="addCar">+ Add a vehicle</button>`;
  const all = S.reminders.map(r => ({ r, v: veh(r.vehicleId), s: remStatus(r, veh(r.vehicleId)) })).filter(x => x.v && x.s.f != null).sort((a, b) => b.s.f - a.s.f).slice(0, 6);
  $('#dueList').innerHTML = all.length ? all.map(x => remRow(x.r, x.v, true)).join('') : `<p class="mute">${S.reminders.length ? 'Nothing scheduled yet. Open a vehicle and set when each item was last done.' : 'No reminders yet. Upload a manual and the AI builds the schedule, or open a vehicle and add a typical one.'}</p>`;
  const rec = [...S.services].sort((a, b) => String(b.date).localeCompare(a.date)).slice(0, 6);
  $('#recentList').innerHTML = rec.length ? rec.map(s => svcRow(s, true)).join('') : '<p class="mute">No work logged yet. Say what you did on the <a href="#log">Log</a> page, or finish a job in hands-free mode and it logs itself.</p>';
  const yr = String(new Date().getFullYear()), ys = S.services.filter(s => String(s.date).startsWith(yr));
  const spent = ys.reduce((a, s) => a + (+s.cost || 0), 0), hrs = ys.reduce((a, s) => a + (+s.laborHours || 0), 0), rate = +S.settings.laborRate || 120;
  $('#figs').innerHTML = [[money(spent), `Spent on parts in ${yr}`], [ys.length, `Jobs done in ${yr}`], [money(hrs * rate), `Shop labor saved (est. at $${rate}/hr)`], [S.sessions.filter(x => x.kind === 'diag').length, 'Diagnostic sessions']].map(([n, l]) => `<div class="fig"><div class="n">${esc(n)}</div><div class="mute">${esc(l)}</div></div>`).join('');
  const per = vs.map(v => ({ v, c: S.services.filter(s => s.vehicleId === v.id).reduce((a, s) => a + (+s.cost || 0), 0) })), max = Math.max(1, ...per.map(p => p.c));
  $('#costBars').innerHTML = per.some(p => p.c) ? per.map(p => `<div class="costbar"><span>${esc(p.v.name)}</span><span><i style="width:${(p.c / max * 100).toFixed(1)}%;background:${okColor(p.v.color)};outline:1px solid var(--line)"></i></span><span>${money(p.c)}</span></div>`).join('') : '<p class="mute small">Appears once jobs with costs are logged.</p>';
  renderMemCard(); guide.renderCard();
  briefAuto();
}
function renderMemCard() {
  const s = memory.stats(null), parts = memory.statLine(null), last = [...S.notes].sort((a, b) => (b.created || 0) - (a.created || 0))[0];
  $('#memCardTxt').innerHTML = (parts.length ? 'On file: ' + esc(parts.join(', ')) + '. The AI reads these before it answers.' : 'Every conversation, repair and diagnosis is saved here, and the AI writes down what matters for next time.') + (last ? `<div class="small mute">Latest: ${esc(veh(last.vehicleId)?.name ? veh(last.vehicleId).name + ': ' : '')}${esc(last.text.length > 110 ? last.text.slice(0, 110) + '…' : last.text)}</div>` : '');
  $('#memCardN').textContent = s.notes + s.chats + s.repairs + s.diag + s.logs;
}
function remRow(r, v, showCar) {
  const st = remStatus(r, v), f = st.f, cls = remClass(f);
  const when = [st.dueMi ? mi(st.dueMi) : '', st.dueDate ? st.dueDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : ''].filter(Boolean).join(' or ');
  const src = r.source?.book ? ` <span class="small mute" title="${esc(r.source.book)}">Ford schedule p.&nbsp;${esc(r.source.page)}</span>` : r.source?.page ? ` <a href="#manuals" class="cite" data-man="${esc(r.source.manualId)}" data-pg="${esc(r.source.page)}">p.&nbsp;${esc(r.source.page)}</a>` : '';
  return `<div class="item"><div><b>${esc(r.title)}</b>${src}${showCar ? ` · <a href="#car-${esc(v?.id)}">${esc(v?.name || '')}</a>` : ''}<div class="small mute">${when ? 'Due ' + esc(when) : 'Every ' + esc([r.everyMiles ? (+r.everyMiles).toLocaleString() + ' mi' : '', r.everyMonths ? r.everyMonths + ' months' : ''].filter(Boolean).join(' / '))}${r.lastDate ? ' · last ' + esc(fmtDay(r.lastDate)) : ''}</div></div>
  <div class="row" style="gap:4px"><span class="chip ${cls}">${remLabel(f)}</span>${showCar ? '' : `<button class="ghost" data-remedit="${esc(r.id)}">Edit</button>`}</div>
  <div class="bar"><i class="${cls}" style="width:${Math.min(100, Math.max(2, (f ?? 0) * 100))}%"></i></div></div>`;
}
export function svcRow(s, showCar, withNotes) {
  const v = veh(s.vehicleId);
  return `<div class="item"><div><b>${esc(s.title)}</b>${showCar && v ? ` · <a href="#car-${esc(v.id)}">${esc(v.name)}</a>` : ''}${s.via ? ` <span class="flag">${esc(s.via)}</span>` : ''}<div class="small mute">${esc(fmtDay(s.date))}${s.mileage ? ' · ' + mi(s.mileage) : ''}${s.parts?.length ? ' · ' + esc(s.parts.map(p => p.name).join(', ')) : ''}</div>${s.notes && (!showCar || withNotes) ? `<div class="small">${esc(s.notes)}</div>` : ''}${s.photoIds?.length && !showCar ? `<div class="thumbs">${s.photoIds.map(p => `<img data-blob="${esc(p)}" alt="">`).join('')}</div>` : ''}</div>
  <div style="text-align:right">${s.cost ? `<b>${money(s.cost)}</b>` : ''}<div><button class="ghost small" data-svcedit="${esc(s.id)}">Edit</button></div></div></div>`;
}

/* briefing */
let briefBusy = false, briefLoaded = false;
async function briefAuto() {
  if (briefLoaded) return; briefLoaded = true;
  const b = await db.get('meta', 'briefing');
  if (b?.text) $('#briefOut').innerHTML = md(b.text) + `<div class="small mute">Briefing from ${esc(fmtDay(b.day))}</div>`;
  if (ai.hasKey() && b?.day !== today() && S.vehicles.length && !ai.offline()) runBrief();
}
async function runBrief() {
  const out = $('#briefOut'); if (briefBusy || !needKey(out)) return; briefBusy = true;
  out.innerHTML = thinking(ai.name() + ' is looking over the fleet…');
  const month = new Date().toLocaleString('en-US', { month: 'long' });
  const fleet = vehicles().map(v => {
    const due = maintenanceFor(v).filter(m => m.status !== 'ok').map(m => `${m.item}: ${m.status}${m.dueMiles ? ' (due ' + m.dueMiles + ' mi)' : ''}${m.dueDate ? ' (due ' + m.dueDate + ')' : ''}`).join('; ');
    const last = historyFor(v.id).slice(0, 3).map(h => `${h.date} ${h.title}`).join('; ');
    const flags = S.sessions.filter(s => s.vehicleId === v.id).slice(-2).map(s => `${s.kind === 'diag' ? 'diagnosis' : 'job'} "${s.title}" ${s.status || ''}`).join('; ');
    const mem = memory.notesFor(v.id).filter(n => n.vehicleId === v.id).slice(0, 3).map(n => n.text).join(' | ');
    return `- ${v.name} (${ymm(v) || 'model unknown'}, ${v.mileage ? v.mileage + ' mi' : 'mileage unknown'}). Due: ${due || 'nothing flagged'}. Recent work: ${last || 'none logged'}. Sessions: ${flags || 'none'}. Remembered: ${mem || 'nothing yet'}.`;
  }).join('\n');
  try {
    let text = '';
    await ai.stream({
      model: ai.modelFor('quick'), max_tokens: 500,
      system: `You write a short morning briefing for a home mechanic (an engineer) who keeps the family's cars running. Plain, direct and specific, no fluff. Markdown: one opening sentence, then 3-5 bullets, most important first. Mention cars by nickname in **bold**. Include one seasonal tip for ${month} (he's in the northern US). If something remembered (an open problem, a planned repair) matters this week, mention it. If records are sparse, suggest one high-value thing to set up (like uploading a manual). No preamble, under 120 words.`,
      messages: [{ role: 'user', content: `Today is ${today()}.\nFleet:\n${fleet}` }],
      onText: t => { text = t; out.innerHTML = md(t); },
    });
    await db.put('meta', { id: 'briefing', day: today(), text });
    out.innerHTML = md(text) + `<div class="small mute">Briefing from ${esc(fmtDay(today()))} · Haiku</div>`;
  } catch (e) { out.innerHTML = `<span class="mute">${esc(aiErrText(e))}</span>`; }
  briefBusy = false;
}

/* ---------- car page ---------- */
let carFormFor = null, carTab = 'overview';
onEnter.car = () => { carFormFor = null; setCarTab('overview'); $('#fcOut').textContent = ai.name() + " reads this car's age, mileage and history, plus known weak points for the model, and predicts what's coming up."; };
function setCarTab(t) { carTab = t; $$('#carTabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t)); $$('#v-car [data-pane]').forEach(p => p.hidden = p.dataset.pane !== t); }
function renderCar() {
  const v = veh(cur.arg);
  if (!v) { $('#carName').textContent = S.ready ? 'Vehicle not found' : 'Loading…'; $('#carPic').innerHTML = ''; return; }
  $('#carPic').innerHTML = carPic(v);
  $('#carName').textContent = v.name; $('#carYmm').textContent = ymm(v) || 'Add the year, make and model under Profile';
  const kv = [['Mileage', v.mileage ? mi(v.mileage) + (v.mileageDate ? ' (' + fmtDay(v.mileageDate) + ')' : '') : ''], ['Engine', v.engine], ['VIN', v.vin], ['Tires', v.tire], ['Oil', v.oil]].filter(x => x[1]);
  $('#carKv').innerHTML = kv.map(([k, x]) => `<dt>${k}</dt><dd>${esc(x)}</dd>`).join('');
  const rs = S.reminders.filter(r => r.vehicleId === v.id).sort((a, b) => String(a.title).localeCompare(b.title));
  $('#carRem').innerHTML = rs.length ? rs.map(r => remRow(r, v)).join('') : '<p class="mute">No schedule yet. Upload the owner\'s manual and the AI builds it, or add a typical one.</p>';
  $('#remStd').hidden = rs.length > 0;
  const hs = S.services.filter(s => s.vehicleId === v.id).sort((a, b) => String(b.date).localeCompare(a.date));
  $('#carHist').innerHTML = hs.length ? hs.map(s => svcRow(s)).join('') : '<p class="mute">No work logged for ' + esc(v.name) + ' yet.</p>';
  const ms = S.manuals.filter(m => m.vehicleId === v.id), ls = S.logs.filter(l => l.vehicleId === v.id), ss = S.sessions.filter(s => s.vehicleId === v.id);
  $('#carDocs').innerHTML = (ms.map(m => `<div class="item"><div><b>${esc(m.title)}</b><div class="small mute">Manual${m.pages ? ' · ' + m.pages + ' pages' : ''}</div></div><button class="ghost" data-openman="${esc(m.id)}">Open</button></div>`).join('')
    + ls.map(l => `<div class="item"><div><b>${esc(l.name)}</b><div class="small mute">${l.source === 'obd' ? 'Live OBD recording' : 'FORScan log'} · ${esc(fmtDay(l.date))}</div></div><button class="ghost" data-openlog="${esc(l.id)}">Plot</button></div>`).join('')
    + ss.map(s => `<div class="item"><div><b>${esc(s.title)}</b><div class="small mute">${s.kind === 'diag' ? 'Diagnostic session' : 'Job plan'} · ${esc(fmtDay(s.date))}${s.status ? ' · ' + esc(s.status) : ''}</div></div><button class="ghost" data-opensess="${esc(s.id)}">Open</button></div>`).join('')) || '<p class="mute">No manuals, logs or sessions yet.</p>';
  const mem = memory.notesFor(v.id).filter(n => n.vehicleId === v.id);
  $('#carMem').innerHTML = (mem.length ? mem.slice(0, 5).map(n => memView.noteRow(n)).join('') + (mem.length > 5 ? `<a href="#memory" class="small">All ${mem.length} memories</a>` : '') : `<p class="mute small">Nothing yet. What you discuss about ${esc(v.name)} in the shop assistant, diagnoses and log reviews is remembered here.</p>`);
  renderSpecs(v);
  if (carFormFor !== v.id) {
    carFormFor = v.id; for (const k of ['name', 'year', 'make', 'model', 'trim', 'engine', 'cyl', 'vin', 'mileage', 'body', 'tire', 'oil', 'notes']) $('#cf-' + k).value = v[k] ?? '';
    $('#cf-color').value = okColor(v.color).length === 7 ? okColor(v.color) : '#8a8f94'; vinCheck();
  }
}
function renderSpecs(v) {
  const sp = S.specs.find(s => s.id === v.id), man = sp && S.manuals.find(m => m.id === sp.manualId);
  $('#specSrc').textContent = sp ? (man ? `Built by AI from "${man.title}" on ${fmtDay(sp.built)}. Tap a page number to see the source.` : 'Added by hand or from photos.') : '';
  if (!sp || !Object.values(sp.groups || {}).some(a => a?.length)) {
    $('#specOut').innerHTML = `<div class="card" style="grid-column:1/-1"><b>No spec sheet yet.</b><p class="small mute">Upload ${esc(v.name)}'s owner's manual on the <a href="#manuals">Manuals</a> page and the AI reads it and fills this in: fluids and capacities, tire pressures, bulbs, fuses and the maintenance schedule, each linked to its page.</p></div>`; return;
  }
  const cite = it => it.page && sp.manualId ? `<a href="#manuals" class="cite" data-man="${esc(sp.manualId)}" data-pg="${esc(it.page)}">p.&nbsp;${esc(it.page)}</a>` : '';
  $('#specOut').innerHTML = Object.entries(sp.groups).filter(([, a]) => a?.length).map(([g, items]) => `<div class="card"><h4>${esc(g)}</h4><div class="list">${items.map(it => `<div class="item"><div><span class="small mute">${esc(it.name)}</span><div><b>${esc(it.value)}</b></div>${it.note ? `<div class="small mute">${esc(it.note)}</div>` : ''}</div><div>${cite(it)}</div></div>`).join('')}</div></div>`).join('');
}
function vinCheck() {
  const s = $('#cf-vin').value.trim(), out = $('#vinOut'); if (!s) { out.textContent = ''; return; }
  const r = decodeVin(s);
  out.innerHTML = r.errors.length ? `<span style="color:var(--red)">${esc(r.errors.join(' '))}</span>` : `<span style="color:var(--ok)">Valid VIN</span> · ${esc([r.year, r.make || r.maker, r.plant ? 'built in ' + r.plant : '', 'serial ' + r.serial].filter(Boolean).join(' · '))}`;
}
async function saveCar(e) {
  e.preventDefault(); const v = veh(cur.arg); if (!v) return;
  const d = {}; for (const k of ['name', 'year', 'make', 'model', 'trim', 'engine', 'cyl', 'vin', 'body', 'tire', 'oil', 'notes', 'color']) d[k] = $('#cf-' + k).value.trim();
  d.vin = d.vin.toUpperCase(); d.year = d.year ? (num(d.year) || d.year) : ''; d.cyl = num(d.cyl) || '';
  if (d.vin && !d.year) { const r = decodeVin(d.vin); if (r.valid) d.year = r.year; }
  const m = num($('#cf-mileage').value); if (m !== (v.mileage ?? null)) { d.mileage = m; d.mileageDate = today(); }
  await db.update('vehicles', v.id, d); carFormFor = null; toast('Profile saved');
}
const STD = [['Oil and filter change', 5000, 6], ['Tire rotation', 7500, 6], ['Engine air filter', 30000, 36], ['Cabin air filter', 20000, 24], ['Brake fluid flush', null, 36], ['Coolant replacement', 100000, 72], ['Spark plugs', 100000, null], ['Wiper blades', null, 12], ['Battery test', null, 12]];
function remDialog(r, vid) {
  r = r || {};
  openDlg(r.id ? 'Edit reminder' : 'New reminder',
    fld('title', 'Item', r.title, 'text', 'style="grid-column:1/-1"') + fld('everyMiles', 'Every (miles)', r.everyMiles ?? '') + fld('everyMonths', 'Every (months)', r.everyMonths ?? '') + fld('lastDate', 'Last done', r.lastDate || '', 'date') + fld('lastMiles', 'At mileage', r.lastMiles ?? '') + (r.id ? '<button type="button" class="ghost" id="remDelB" style="grid-column:1/-1;justify-self:start">Delete reminder</button>' : ''),
    async fd => { if (!fd.title.trim()) return false; await db.put('reminders', { ...r, id: r.id || uid(), vehicleId: r.vehicleId || vid, title: fd.title.trim(), everyMiles: num(fd.everyMiles), everyMonths: num(fd.everyMonths), lastDate: fd.lastDate || null, lastMiles: num(fd.lastMiles) }); });
  $('#remDelB')?.addEventListener('click', async () => { await db.del('reminders', r.id); $('#dlg').close(); });
}
async function forecast() {
  const v = veh(cur.arg), out = $('#fcOut'); if (!v || !needKey(out)) return;
  out.innerHTML = thinking(ai.name() + ' is reviewing ' + v.name + '…'); $('#fcGo').disabled = true;
  try {
    const r = await ai.extract({
      system: 'You are a seasoned mechanic planning upcoming maintenance for a home mechanic (an engineer with a modest set of tools).',
      content: `Today is ${today()}.\nVehicle: ${vehLine(v)}\nReminders: ${JSON.stringify(maintenanceFor(v))}\nSpec sheet:\n${specsText(v.id) || 'none'}\nService history, newest first: ${JSON.stringify(historyFor(v.id).slice(0, 30))}\nWhat the garage remembers about this car:\n${memory.memoryBrief(v.id, { max: 30, chats: 4 })}\n\nUsing typical intervals, known weak points for this model and age, and the history, list what's coming up (max 7 items). If the year is unknown, say so in "watch" and keep advice general. Don't repeat work done recently.`,
      name: 'forecast', description: 'Upcoming maintenance forecast',
      schema: { type: 'object', properties: { items: { type: 'array', items: { type: 'object', properties: { item: { type: 'string' }, when: { type: 'string', description: 'e.g. "~92,000 mi" or "spring 2027"' }, why: { type: 'string' }, priority: { type: 'string', enum: ['now', 'soon', 'later'] } }, required: ['item', 'when', 'why', 'priority'] } }, watch: { type: 'string', description: 'One known failure point for this model/year to keep an eye on' } }, required: ['items'] },
    });
    out.innerHTML = (r.items || []).map(x => `<div class="fc"><span class="chip ${x.priority === 'now' ? 'bad' : x.priority === 'soon' ? 'warn' : ''}">${esc(x.priority || '')}</span><div><b>${esc(x.item)}</b> <span class="mute">${esc(x.when)}</span><div class="small">${esc(x.why)}</div></div></div>`).join('') + (r.watch ? `<p class="small"><b>Watch:</b> ${esc(r.watch)}</p>` : '') + '<p class="small mute">AI estimate. Check intervals against the owner\'s manual.</p>';
  } catch (e) { out.textContent = aiErrText(e); }
  $('#fcGo').disabled = false;
}

/* ---------- log ---------- */
let editingId = null, editingPhotos = [], remChecked = new Set();
onEnter.settings = () => { if (localStorage.getItem('garage-dad-sync') || !locked()) renderHealth(); };
onEnter.log = () => { if (!$('#lf-date').value) $('#lf-date').value = today(); syncRemChecks(); };
function renderLog() {
  const q = $('#logQ').value.trim().toLowerCase(), fv = $('#logV').value;
  let rows = [...S.services].sort((a, b) => String(b.date).localeCompare(a.date));
  if (fv) rows = rows.filter(s => s.vehicleId === fv);
  if (q) rows = rows.filter(s => [s.title, s.notes, s.category, ...(s.parts || []).flatMap(p => [p.name, p.pn]), veh(s.vehicleId)?.name].join(' ').toLowerCase().includes(q));
  $('#logCount').textContent = rows.length + ' entr' + (rows.length == 1 ? 'y' : 'ies') + (rows.length ? ' · ' + money(rows.reduce((a, s) => a + (+s.cost || 0), 0)) : '');
  $('#logList').innerHTML = rows.length ? rows.map(s => svcRow(s, true, true)).join('') : `<p class="mute">${S.services.length ? 'Nothing matches.' : 'Nothing logged yet. Entries appear here as you add them.'}</p>`;
  if (document.activeElement?.id !== 'lf-vehicle') syncRemChecks();
}
function syncRemChecks() {
  const vid = $('#lf-vehicle').value, v = veh(vid);
  $$('#lf-rems input').forEach(i => i.checked ? remChecked.add(i.value) : remChecked.delete(i.value));
  const rs = S.reminders.filter(r => r.vehicleId === vid);
  $('#lf-rems').innerHTML = rs.length ? '<div class="small mute" style="font-weight:600">This job takes care of:</div>' + rs.map(r => `<label><input type="checkbox" value="${esc(r.id)}"${remChecked.has(r.id) ? ' checked' : ''}>${esc(r.title)}</label>`).join('') : '';
  if (v && !$('#lf-mileage').value && !editingId && v.mileage) $('#lf-mileage').placeholder = 'Last: ' + Math.round(v.mileage).toLocaleString();
}
function clearLogForm() { editingId = null; editingPhotos = []; $('#logForm').reset(); $('#lf-date').value = today(); $('#lf-thumbs').innerHTML = ''; $('#logHead').textContent = 'Log a job'; $('#lfDel').hidden = true; remChecked.clear(); syncRemChecks(); }
export function editService(id) {
  const s = S.services.find(x => x.id === id); if (!s) return; location.hash = 'log';
  editingId = id; editingPhotos = [...(s.photoIds || [])];
  $('#lf-vehicle').value = s.vehicleId || ''; $('#lf-date').value = s.date || ''; $('#lf-mileage').value = s.mileage ?? ''; $('#lf-cat').value = s.category || 'Maintenance';
  $('#lf-title').value = s.title || ''; $('#lf-parts').value = partsText(s.parts); $('#lf-cost').value = s.cost ?? ''; $('#lf-hours').value = s.laborHours ?? ''; $('#lf-notes').value = s.notes || '';
  $('#lf-thumbs').innerHTML = editingPhotos.map(p => `<img data-blob="${esc(p)}" alt="">`).join('');
  $('#logHead').textContent = 'Edit entry'; $('#lfDel').hidden = false; remChecked.clear(); syncRemChecks(); window.scrollTo(0, 0);
}
/** Save a service entry (used by the form, job mode, workbench and snap). Updates mileage and completes reminders. */
export async function saveService(e, reminderIds = []) {
  const v = veh(e.vehicleId); const rec = await db.put('services', { created: Date.now(), ...e, updated: Date.now() });
  if (v && e.mileage && (v.mileage == null || e.mileage > v.mileage)) await db.update('vehicles', v.id, { mileage: e.mileage, mileageDate: e.date });
  for (const id of reminderIds) { const r = S.reminders.find(x => x.id === id); if (r) await db.put('reminders', { ...r, lastDate: e.date, lastMiles: e.mileage ?? r.lastMiles }); }
  return rec;
}
async function submitLog(ev) {
  ev.preventDefault(); const btn = $('#lfSave'); btn.disabled = true;
  try {
    const photos = [...editingPhotos];
    for (const f of $('#lf-photos').files) photos.push(await db.putBlob(await shrinkImage(f, 1600), f.name));
    const parts = parseParts($('#lf-parts').value), vid = $('#lf-vehicle').value;
    const cost = num($('#lf-cost').value) ?? (parts.reduce((a, p) => a + (p.cost || 0), 0) || null);
    const old = editingId && S.services.find(x => x.id === editingId);
    await saveService({ ...(old || {}), id: editingId || uid(), vehicleId: vid, date: $('#lf-date').value, mileage: num($('#lf-mileage').value), category: $('#lf-cat').value, title: $('#lf-title').value.trim(), parts, cost, laborHours: num($('#lf-hours').value), notes: $('#lf-notes').value.trim(), photoIds: photos }, $$('#lf-rems input:checked').map(i => i.value));
    toast(editingId ? 'Entry updated' : 'Saved to ' + (veh(vid)?.name || 'the log')); clearLogForm(); $('#qfText').value = ''; $('#qfMsg').textContent = '';
  } catch (err) { toast(err.message || 'Could not save'); }
  btn.disabled = false;
}
async function quickFill() {
  const txt = $('#qfText').value.trim(), files = [...$('#qfPhoto').files];
  if (!txt && !files.length) return toast('Describe the job or add a receipt photo first.');
  if (!needKey()) return;
  $('#qfGo').disabled = true; $('#qfMsg').innerHTML = thinking(ai.name() + ' is filling in the form…');
  const vl = vehicles().map(vehLine).join('\n'), rl = S.reminders.map(r => `${r.id} | ${r.vehicleId} | ${r.title}`).join('\n');
  try {
    const content = [];
    for (const f of files.slice(0, 3)) content.push(await ai.imageBlock(await shrinkImage(f)));
    content.push({ type: 'text', text: `Turn a home mechanic's description of a job${files.length ? ' and the attached receipt/invoice photo' : ''} into a service log entry. Today is ${today()}.\nVehicles:\n${vl}\nMaintenance reminders (id | vehicle id | item):\n${rl || 'none'}\nDescription: """${txt || '(none, use the photo)'}"""\nUse null when unknown and never invent numbers. Match the vehicle by nickname or model. Relative dates like "yesterday" are relative to today. Notes: clean, specific, past tense; keep torque specs, readings and observations he mentioned.` });
    const r = await ai.extract({ content, name: 'log_entry', description: 'A service log entry', schema: LOG_SCHEMA });
    fillLogForm(r); $('#qfMsg').textContent = 'Done. Check the fields, then save.'; $('#qfPhoto').value = '';
  } catch (e) { $('#qfMsg').textContent = aiErrText(e); }
  $('#qfGo').disabled = false;
}
export const LOG_SCHEMA = { type: 'object', properties: { vehicleId: { type: ['string', 'null'] }, date: { type: ['string', 'null'], description: 'YYYY-MM-DD' }, mileage: { type: ['number', 'null'] }, title: { type: 'string' }, category: { type: 'string', enum: ['Maintenance', 'Repair', 'Diagnosis', 'Upgrade', 'Inspection'] }, parts: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, pn: { type: 'string' }, cost: { type: ['number', 'null'] } }, required: ['name'] } }, cost: { type: ['number', 'null'] }, laborHours: { type: ['number', 'null'] }, notes: { type: 'string' }, reminderIds: { type: 'array', items: { type: 'string' } } }, required: ['title', 'category'] };
export function fillLogForm(r) {
  if (r.vehicleId && veh(r.vehicleId)) $('#lf-vehicle').value = r.vehicleId;
  if (r.date) $('#lf-date').value = r.date; if (r.mileage != null) $('#lf-mileage').value = r.mileage; if (r.category) $('#lf-cat').value = r.category; if (r.title) $('#lf-title').value = r.title;
  if (Array.isArray(r.parts)) $('#lf-parts').value = partsText(r.parts); if (r.cost != null) $('#lf-cost').value = r.cost; if (r.laborHours != null) $('#lf-hours').value = r.laborHours; if (r.notes) $('#lf-notes').value = r.notes;
  remChecked = new Set(Array.isArray(r.reminderIds) ? r.reminderIds.map(String) : []); syncRemChecks();
}
function buildCsv() {
  const rows = [['Date', 'Vehicle', 'Mileage', 'Work', 'Type', 'Parts', 'Cost', 'Hours', 'Notes']];
  for (const s of [...S.services].sort((a, b) => String(a.date).localeCompare(b.date))) rows.push([s.date, veh(s.vehicleId)?.name || '', s.mileage ?? '', s.title, s.category || '', (s.parts || []).map(p => [p.name, p.pn, p.cost].filter(x => x != null && x !== '').join(' ')).join('; '), s.cost ?? '', s.laborHours ?? '', s.notes || '']);
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}
function buildReport(vid) {
  const vs = vid ? [veh(vid)] : vehicles();
  const body = vs.filter(Boolean).map(v => { const hs = historyFor(v.id); return `<h2>${esc(v.name)}: ${esc(ymm(v))}</h2><p>${v.vin ? 'VIN ' + esc(v.vin) + ' · ' : ''}${v.mileage ? esc(mi(v.mileage)) : ''}</p><table><tr><th>Date</th><th>Mileage</th><th>Work</th><th>Parts</th><th>Cost</th></tr>${hs.map(h => `<tr><td>${esc(h.date)}</td><td>${h.mileage != null ? esc(Math.round(h.mileage).toLocaleString()) : ''}</td><td>${esc(h.title)}${h.notes ? `<br><small>${esc(h.notes)}</small>` : ''}</td><td>${esc(h.parts)}</td><td>${h.cost != null ? esc(money(h.cost)) : ''}</td></tr>`).join('') || '<tr><td colspan="5">No entries</td></tr>'}</table>`; }).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Service history</title><style>body{font:14px/1.45 system-ui,sans-serif;max-width:900px;margin:30px auto;padding:0 16px;color:#111}h1{font-size:28px}h2{margin-top:30px;border-bottom:3px solid #c8231b}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccc;padding:6px;text-align:left;vertical-align:top}small{color:#555}</style></head><body><h1>Service history: ${esc(garageName())}</h1><p>Prepared ${esc(fmtDay(today()))}. Print or save as PDF from your browser.</p>${body}</body></html>`;
}

/* ---------- tools ---------- */
function renderTools() {
  const row = t => `<div class="item"><div><b>${esc(t.name)}</b>${t.notes ? `<div class="small mute">${esc(t.notes)}</div>` : ''}</div><div class="row" style="gap:2px">${t.kind === 'want' ? `<button class="ghost" data-got="${esc(t.id)}">Got it</button>` : ''}<button class="ghost" data-tdel="${esc(t.id)}" aria-label="Remove ${esc(t.name)}">Remove</button></div></div>`;
  const own = S.tools.filter(t => t.kind !== 'want').sort((a, b) => String(a.name).localeCompare(b.name)), want = S.tools.filter(t => t.kind === 'want');
  $('#toolOwn').innerHTML = own.map(row).join('') || '<p class="mute">List the tools on hand: multimeter, torque wrench, OBD-II adapter, jack stands…</p>';
  $('#toolWant').innerHTML = want.map(row).join('') || '<p class="mute">Tools you\'d like. The workbench and job planner add suggestions here when a job calls for one.</p>';
}
async function toolPhoto(e) {
  const f = e.target.files[0]; e.target.value = ''; if (!f || !needKey()) return;
  $('#toolMsg').innerHTML = thinking(ai.name() + ' is looking through the toolbox…');
  try {
    const r = await ai.extract({ content: [await ai.imageBlock(await shrinkImage(f)), { type: 'text', text: `List the distinct automotive tools visible in this photo, using common names a mechanic would use (e.g. "3/8in drive ratchet", "Torque wrench (click type)", "Digital multimeter"). Group obvious sets (a socket set is one entry). Skip anything already in this list: ${S.tools.map(t => t.name).join(', ') || 'none'}.` }], name: 'tools_seen', schema: { type: 'object', properties: { tools: { type: 'array', items: { type: 'string' } } }, required: ['tools'] } });
    for (const name of r.tools || []) await db.put('tools', { id: uid(), name, kind: 'own', notes: 'Added from a photo' });
    $('#toolMsg').textContent = (r.tools || []).length ? `Added ${r.tools.length}: ${r.tools.join(', ')}` : 'No new tools spotted.';
  } catch (err) { $('#toolMsg').textContent = aiErrText(err); }
}

/* ---------- settings ---------- */
let setFilled = false;
async function renderSettings() {
  $('#lockAi').textContent = ai.hasKey() ? `Switched on and ready. ${setterName() === 'whoever set up the app' ? 'It was set up for you' : setterName() + ' set it up'}, and looks after it.` : `Not switched on yet on this device. Ask ${setterName()} to send the setup link again.`;
  if (locked()) { if (!setFilled && S.ready) { setFilled = true; $('#sf-rate').value = S.settings.laborRate || ''; $('#themeSel').value = localStorage.getItem('garage-theme') || ''; } }
  else await renderAiSettings();
  if (!setFilled && S.ready) { setFilled = true; const s = S.settings; $('#sf-name').value = s.garageName || ''; $('#sf-title').value = s.giftTitle || ''; $('#sf-msg').value = s.giftMessage || ''; $('#sf-from').value = s.giftFrom || ''; $('#sf-rate').value = s.laborRate || ''; $('#sendFrom').value = s.giftFrom || ''; $('#themeSel').value = localStorage.getItem('garage-theme') || ''; }
  $('#textSel').value = localStorage.getItem('garage-text') || ''; renderSync();
  const vs = $('#voiceSel');
  if (canSpeak && vs.options.length <= 1) { const voices = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang)); vs.innerHTML = '<option value="">Default voice</option>' + voices.map(v => `<option>${esc(v.name)}</option>`).join(''); vs.value = localStorage.getItem('garage-voice') || ''; }
  $('#voiceInfo').textContent = [canSpeak ? 'Read-aloud works in this browser.' : 'Read-aloud is not supported in this browser.', canDictate ? 'Dictation works in this browser.' : 'Voice dictation is not supported in this browser (Chrome, Edge and Safari support it).'].join(' ');
  const si = await db.storageInfo(); $('#storeInfo').textContent = `Using ${(si.usage / 1048576).toFixed(1)} MB on this device${si.quota ? ' of ' + Math.round(si.quota / 1048576).toLocaleString() + ' MB available' : ''}. ${si.persisted ? 'Storage is marked persistent, so the browser will not clear it.' : 'The browser has not marked storage persistent yet; install the app to the home screen to protect it.'}`;
}
let aiSetBusy = false;
async function renderAiSettings() {
  if (aiSetBusy) return; aiSetBusy = true;
  try {
    const p = ai.provider(), P = ai.PROVIDERS[p], k = ai.getKey(), sel = $('#modelSel');
    $('#sendKey').disabled = !k; $('#sendKeyLabel').textContent = k ? 'Include the ' + P.label.split(' (')[0] + ' key saved in this browser (ends in ' + k.slice(-4) + ')' : 'No AI key is saved in this browser yet. Add one above to include it.';
    $('#provSel').value = p; $('#provHelpGemini').hidden = p !== 'gemini'; $('#provHelpClaude').hidden = p !== 'claude';
    $('#keyIn').placeholder = k ? 'Key saved: …' + k.slice(-4) : P.keyHint; $('#keyIn').setAttribute('aria-label', P.company + ' API key');
    const u = ai.usage(), fig = ([n, l]) => `<div class="fig"><div class="n">${esc(n)}</div><div class="mute small">${esc(l)}</div></div>`;
    if (p === 'claude') {
      if (document.activeElement !== sel) { sel.innerHTML = Object.entries(ai.MODELS).map(([id, m]) => `<option value="${id}">${esc(m.label)} · $${m.in}/$${m.out} per M tokens</option>`).join(''); sel.value = ai.defaultModel(); }
      $('#modelNote').textContent = 'Quick jobs (briefing, live co-pilot) use Haiku; deep log analysis uses Opus. Everything else uses the default.';
      $('#usageHead').textContent = 'Estimated spending';
      $('#usage').innerHTML = [[money2(u.cost), 'Estimated spend'], [u.calls, 'AI requests'], [Math.round(u.inTok / 1000) + 'k', 'Tokens read'], [Math.round(u.outTok / 1000) + 'k', 'Tokens written']].map(fig).join('') + `<p class="small mute" style="grid-column:1/-1;margin:0">${u.since ? 'Since ' + esc(fmtDay(u.since.slice(0, 10))) + '. ' : ''}An estimate from token counts at list prices; your Anthropic Console shows the real bill. Gemini requests count as $0.</p>`;
    } else {
      let ids = []; if (k) { try { ids = await ai.geminiModels(); } catch { } }
      const r = ai.rankGemini(ids), opts = [...new Set([...r.default, ...r.deep])], ex = new Set(ai.exhaustedToday());
      if (document.activeElement !== sel) { sel.innerHTML = '<option value="auto">Automatic (recommended)</option>' + opts.map(id => `<option value="${esc(id)}">${esc(id)}${ex.has(id) ? ' (used up today)' : ''}</option>`).join(''); sel.value = opts.includes(ai.defaultModel()) ? ai.defaultModel() : 'auto'; }
      $('#modelNote').textContent = !k ? 'Save a key to see which free models it can use.' : r.default.length ? 'It tries them in this order: ' + r.default.slice(0, 4).join(' → ') + '. Quick jobs start with the lightest model, and deep analysis tries the strongest first.' : '';
      $('#usageHead').textContent = 'Usage (free)';
      $('#usage').innerHTML = [[u.today.calls, 'AI requests today'], [u.calls, 'All-time requests'], [Math.round(u.inTok / 1000) + 'k', 'Tokens read'], [ex.size ? ex.size + ' used up' : 'All ready', 'Free models today']].map(fig).join('') + '<p class="small mute" style="grid-column:1/-1;margin:0">Gemini\'s free tier is never billed. Daily allowances reset at midnight Pacific time.</p>';
    }
  } finally { aiSetBusy = false; }
}
function applyTheme() { const x = localStorage.getItem('garage-text'); x ? document.documentElement.dataset.text = x : delete document.documentElement.dataset.text; const t = localStorage.getItem('garage-theme'); t ? document.documentElement.dataset.theme = t : delete document.documentElement.dataset.theme; }

/* ---------- about / welcome ---------- */
function renderAbout() {
  const s = S.settings; $('#lTitle').textContent = s.giftTitle || 'About this garage'; $('#lMsg').textContent = s.giftMessage || ''; $('#lFrom').textContent = s.giftFrom ? '— ' + s.giftFrom : '';
  const k = ai.hasKey();
  const L = [['Garage memory', 'Saves every conversation and keeps what matters (readings, parts, what was ruled out, plans) as memories it reads before answering. See and edit them on the Memory page.', true],
    ['Manual intelligence', 'Reads an owner\'s manual PDF and builds the car\'s spec sheet and maintenance schedule, every fact linked to its page.', k],
    ['Shop assistant', 'Searches the manuals and cites the page, reads service history, maintenance status and the tool list, and looks at photos.', k],
    ['Diagnostic workbench', 'Runs one test at a time with your tools; the ranked list of causes shifts as results come in.', k],
    ['Hands-free job mode', 'Plans the job, reads each step aloud and answers spoken questions. Finishing writes the log entry.', k && canSpeak],
    ['Live OBD co-pilot', 'Watches live engine data and calls out anomalies in plain English. Reads and explains trouble codes.', true],
    ['Engine sound analyzer', 'Spectrogram and engine-order analysis of a recording; the AI interprets the peaks.', true],
    ['Snap and identify', 'A photo of a part, leak, warning light, tire, receipt or VIN plate gets identified and filed.', k],
    ['FORScan analysis', 'Plots logs, runs offline checks, and the AI reads the whole log, zooms to findings and judges before/after repairs.', true],
    ['Garage briefing', 'A short daily summary across the fleet.', k]];
  $('#aiList').innerHTML = L.map(([t, d, on]) => `<div class="item"><div><b>${t}</b><div class="small mute">${d}</div></div><span class="chip ${on ? 'ok' : ''}">${on ? 'On' : 'Needs key'}</span></div>`).join('');
}

/* ---------- events ---------- */
function bind() {
  initDlg(); initMics();
  $('#carMem').addEventListener('click', e => memView.handleClick(e));
  $('#carTabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) setCarTab(b.dataset.tab); });
  $('#carForm').addEventListener('submit', saveCar);
  $('#cf-vin').addEventListener('input', vinCheck);
  $('#cf-photo').addEventListener('change', async e => { const f = e.target.files[0], v = veh(cur.arg); if (!f || !v) return; const id = await db.putBlob(await shrinkImage(f, 1600), f.name); await db.update('vehicles', v.id, { photoId: id }); toast('Photo saved'); e.target.value = ''; });
  let delArm = 0;
  $('#carDel').onclick = async () => { const v = veh(cur.arg); if (!v) return; if (Date.now() - delArm > 4000) { delArm = Date.now(); $('#carDel').textContent = 'Tap again to delete ' + v.name; setTimeout(() => $('#carDel').textContent = 'Delete vehicle', 4000); return; } await db.del('vehicles', v.id); location.hash = 'garage'; toast(v.name + ' removed. Its log entries are kept.'); };
  $('#carLog').onclick = () => { location.hash = 'log'; clearLogForm(); $('#lf-vehicle').value = cur.arg || ''; syncRemChecks(); };
  $('#carAsk').onclick = () => { const id = cur.arg; location.hash = 'ask'; $('#askV').value = id || ''; $('#askIn').focus(); };
  $('#carDiag').onclick = () => { const id = cur.arg; location.hash = 'diagnose'; $('#wbV').value = id || ''; };
  $('#remAdd').onclick = () => remDialog(null, cur.arg);
  $('#remStd').onclick = async () => { for (const [t, m, mo] of STD) await db.put('reminders', { id: uid(), vehicleId: cur.arg, title: t, everyMiles: m, everyMonths: mo, lastDate: null, lastMiles: null }); toast('Typical schedule added. Tap Edit to set when each was last done.'); };
  $('#fcGo').onclick = forecast;
  $('#specBuild').onclick = () => { const v = veh(cur.arg); const m = S.manuals.find(x => x.vehicleId === v?.id && x.indexed && x.kind !== 'zip'); if (!m) { toast('Upload an owner\'s manual for ' + (v?.name || 'this car') + ' first.'); location.hash = 'manuals'; return; } manuals.buildSpecs(m.id, $('#specOut')); };
  $('#specAdd').onclick = () => openDlg('Add a spec', fld('group', 'Group (e.g. Fluids)', 'Fluids') + fld('name', 'Item', '') + fld('value', 'Value', '', 'text', 'style="grid-column:1/-1"'), async fd => { if (!fd.name.trim() || !fd.value.trim()) return false; await addSpec(cur.arg, fd.group.trim() || 'Other', { name: fd.name.trim(), value: fd.value.trim() }); });
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-remedit],[data-svcedit],[data-openman],[data-openlog],[data-opensess],#addCar,.cite'); if (!t) return;
    if (t.dataset.remedit) { const r = S.reminders.find(x => x.id === t.dataset.remedit); r && remDialog(r); }
    else if (t.dataset.svcedit) editService(t.dataset.svcedit);
    else if (t.dataset.openman) { location.hash = 'manuals'; manuals.openManual(t.dataset.openman, 1); }
    else if (t.dataset.openlog) { location.hash = 'forscan'; forscan.loadSaved(t.dataset.openlog); }
    else if (t.dataset.opensess) { const s = S.sessions.find(x => x.id === t.dataset.opensess); if (s?.kind === 'diag') { location.hash = 'diagnose'; workbench.open(s.id); } else if (s) { location.hash = 'job'; job.open(s.id); } }
    else if (t.id === 'addCar') openDlg('Add a vehicle', fld('name', 'Nickname', '', 'text', 'style="grid-column:1/-1"') + fld('year', 'Year') + fld('make', 'Make', 'Ford') + fld('model', 'Model', '', 'text', 'style="grid-column:1/-1"'), async fd => { if (!fd.name.trim()) return false; await db.put('vehicles', { id: uid(), name: fd.name.trim(), year: num(fd.year) || '', make: fd.make.trim(), model: fd.model.trim(), order: S.vehicles.length }); }, 'Add');
    else if (t.classList.contains('cite')) { e.preventDefault(); const m = S.manuals.find(x => x.id === t.dataset.man); if (m) { $$('dialog[open]').forEach(d => d.close()); location.hash = 'manuals'; manuals.openManual(m.id, +t.dataset.pg); } else toast('That manual is no longer here.'); }
  });
  $('#briefGo').onclick = runBrief;
  $('#gSnap').onclick = () => snap.openSnap();
  // log
  $('#logQ').addEventListener('input', renderLog); $('#logV').addEventListener('change', renderLog);
  $('#lf-vehicle').addEventListener('change', () => { remChecked.clear(); syncRemChecks(); });
  $('#lf-parts').addEventListener('change', () => { const sum = parseParts($('#lf-parts').value).reduce((a, p) => a + (p.cost || 0), 0); if (sum && !$('#lf-cost').value) $('#lf-cost').value = sum.toFixed(2); });
  $('#logForm').addEventListener('submit', submitLog);
  $('#lfClear').onclick = clearLogForm;
  let lfDelArm = 0;
  $('#lfDel').onclick = async () => { if (!editingId) return; if (Date.now() - lfDelArm > 4000) { lfDelArm = Date.now(); $('#lfDel').textContent = 'Tap again to delete'; setTimeout(() => $('#lfDel').textContent = 'Delete entry', 4000); return; } await db.del('services', editingId); clearLogForm(); toast('Entry deleted'); };
  $('#qfPhoto').addEventListener('change', e => $('#qfMsg').textContent = e.target.files.length ? 'Receipt photo attached' : '');
  $('#qfGo').onclick = quickFill;
  $('#expCsv').onclick = () => download('service-log-' + today() + '.csv', buildCsv(), 'text/csv');
  $('#expRep').onclick = () => download('service-history-' + today() + '.html', buildReport($('#logV').value), 'text/html');
  // tools
  $('#toolForm').addEventListener('submit', async e => { e.preventDefault(); const n = $('#tf-name').value.trim(); if (!n) return; for (const name of n.split(/\s*[,;]\s*/).filter(Boolean)) await db.put('tools', { id: uid(), name, kind: $('#tf-kind').value }); $('#tf-name').value = ''; });
  $('#v-tools').addEventListener('click', async e => { const g = e.target.closest('[data-got]'), d = e.target.closest('[data-tdel]'); if (g) await db.update('tools', g.dataset.got, { kind: 'own' }); if (d) await db.del('tools', d.dataset.tdel); });
  $('#toolPhoto').addEventListener('change', toolPhoto);
  // settings
  $('#provSel').onchange = e => { ai.setProvider(e.target.value); $('#keyMsg').textContent = ai.hasKey() ? 'Switched to ' + ai.name() + '.' : 'Switched to ' + ai.name() + '. Paste its key below.'; render(); };
  $('#keySave').onclick = () => { const k = $('#keyIn').value.trim(); if (!k) return toast('Paste the key first.'); const P = ai.PROVIDERS[ai.provider()]; $('#keyMsg').textContent = P.keyRe.test(k) ? 'Key saved in this browser. Press Test to check it.' : `That doesn't look like a ${P.company} key (they start with ${P.keyHint.replace('...', '')}), but it was saved anyway.`; ai.setKey(k); $('#keyIn').value = ''; render(); };
  $('#keyDel').onclick = () => { ai.setKey(null); $('#keyMsg').textContent = 'Key removed from this browser.'; render(); };
  $('#keyTest').onclick = async () => { if (!needKey($('#keyMsg'))) return; $('#keyMsg').innerHTML = thinking(`Asking ${ai.name()} to say hello…`); try { let t = ''; if (ai.provider() === 'gemini') await ai.geminiModels({ force: true }); await ai.stream({ model: ai.modelFor('quick'), max_tokens: 40, messages: [{ role: 'user', content: 'Reply with a five-word greeting for a home mechanic.' }], onText: x => t = x }); $('#keyMsg').textContent = `It works. ${ai.name()} says: ` + t.trim(); } catch (e) { $('#keyMsg').textContent = aiErrText(e); } renderSettings(); };
  $('#modelSel').onchange = e => ai.setDefaultModel(e.target.value);
  $('#usageReset').onclick = () => { ai.resetUsage(); renderSettings(); };
  $('#themeSel').onchange = e => { e.target.value ? localStorage.setItem('garage-theme', e.target.value) : localStorage.removeItem('garage-theme'); applyTheme(); forscan.redraw?.(); };
  $('#textSel').onchange = e => { e.target.value ? localStorage.setItem('garage-text', e.target.value) : localStorage.removeItem('garage-text'); applyTheme(); forscan.redraw?.(); };
  $('#syncGo').onclick = () => sync.syncNow();
  $('#healthGo').onclick = renderHealth;
  $('#sendOld').onchange = e => { const d = setup.readLink(e.target.value); if (d?.s) { localStorage.setItem('garage-dad-sync', d.s); $('#sendMsg').textContent = 'Got it. New links from this browser open the same garage.'; renderHealth(); } else $('#sendMsg').textContent = 'That isn\'t a link with a sync code in it.'; e.target.value = ''; };
  for (const [box, btn, out] of [['#pasteIn', '#pasteGo', '#pasteMsg'], ['#relinkIn', '#relinkGo', '#relinkMsg']]) $(btn).onclick = () => { if (!setup.pasteLink($(box).value)) $(out).textContent = 'That isn\'t a setup link. Copy the whole link from the text message and paste it here.'; };
  $('#installGo').onclick = async () => { const e = installEvent; installEvent = null; await e?.prompt(); maybeInstallTip(); };
  $('#voiceSel').onchange = e => { localStorage.setItem('garage-voice', e.target.value); pickVoice(e.target.value); };
  $('#bkExport').onclick = async () => { $('#bkMsg').innerHTML = thinking('Packing up…'); try { const s = await db.exportBackup(p => $('#bkMsg').innerHTML = thinking('Packing files ' + Math.round(p * 100) + '%')); download('garage-backup-' + today() + '.json', s, 'application/json'); $('#bkMsg').textContent = `Backup downloaded (${(s.length / 1048576).toFixed(1)} MB). Keep it somewhere safe, like email or a cloud drive.`; } catch (e) { $('#bkMsg').textContent = 'Backup failed: ' + e.message; } };
  $('#bkImport').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    $('#bkMsg').innerHTML = thinking('Reading the file…');
    let text; try { text = await f.text(); } catch (err) { $('#bkMsg').textContent = 'Could not read that file: ' + err.message; return; }
    // A manuals pack only adds manuals, so it needs no warning.
    const pack = /"kind"\s*:\s*"manuals-pack"/.test(text.slice(0, 200));
    if (!pack && !confirm('Restoring replaces everything on this device with the backup. Continue?')) { $('#bkMsg').textContent = ''; return; }
    $('#bkMsg').innerHTML = thinking(pack ? 'Adding manuals…' : 'Restoring…');
    try { const r = await db.importBackup(text); $('#bkMsg').textContent = r.pack ? db.packMessage(r.pack) : `Restored ${r.vehicles} vehicles, ${r.services} log entries, ${r.manuals} manuals and ${r.blobs} files.`; setFilled = false; render(); } catch (err) { $('#bkMsg').textContent = err.message; }
  });
  $('#rateForm').addEventListener('submit', async e => { e.preventDefault(); await db.put('settings', { ...S.settings, id: 'main', laborRate: num($('#sf-rate').value) || null }); toast('Saved'); });
  $('#setForm').addEventListener('submit', async e => { e.preventDefault(); await db.put('settings', { ...S.settings, id: 'main', garageName: $('#sf-name').value.trim(), giftTitle: $('#sf-title').value.trim(), giftMessage: $('#sf-msg').value.trim(), giftFrom: $('#sf-from').value.trim(), laborRate: num($('#sf-rate').value) || 120 }); toast('Saved'); });
  $('#tourAbout').onclick = startTour; $('#tourSet').onclick = startTour;
  $('#fab').onclick = () => snap.openSnap();
  $('#installOk').onclick = () => { localStorage.setItem('garage-install-tip', 'done'); setup.carry(); $('#installTip').hidden = true; };
  $('#sendMake').onclick = async () => {
    const from = $('#sendFrom').value.trim(), withKey = $('#sendKey').checked && ai.hasKey();
    if (from && from !== S.settings.giftFrom) await db.put('settings', { ...S.settings, id: 'main', giftFrom: from });
    // One garage for him, however many times a link is made: the code is kept and reused.
    let code = localStorage.getItem('garage-dad-sync'); if (!code && relayCode()) { code = sync.newCode(); localStorage.setItem('garage-dad-sync', code); }
    localStorage.setItem('garage-giver', '1');
    $('#sendLink').value = setup.setupLink({ key: withKey ? ai.getKey() : '', provider: ai.provider(), from, code: relayCode(), sync: relayCode() ? code : '' });
    $('#sendOut').hidden = false;
    $('#sendMsg').textContent = (relayCode() ? '' : 'This browser has no manuals code yet, so the Ford manuals won\'t download on his phone and his devices won\'t sync. Open your own setup link first. ') + (withKey ? `The link turns on ${ai.name()} with this browser's key${from ? ' and signs the note as ' + from : ''}.` : `The link has no AI key${from ? '; it signs the note as ' + from : ''}. He would need to add a key in Settings himself.`);
  };
  $('#sendCopy').onclick = async () => { try { await navigator.clipboard.writeText($('#sendLink').value); toast('Link copied'); } catch { $('#sendLink').select(); toast('Press Ctrl+C to copy'); } };
}

/** Add one spec item to a vehicle's spec sheet (used by snap and the dialog). */
export async function addSpec(vid, group, item) {
  const sp = S.specs.find(s => s.id === vid) || { id: vid, groups: {}, built: today() };
  const g = sp.groups[group] ||= []; const i = g.findIndex(x => x.name.toLowerCase() === item.name.toLowerCase()); i >= 0 ? g[i] = item : g.push(item);
  await db.put('specs', sp);
}

/** #giver: shows the AI and app settings again on a phone that a setup link locked. */
function unlock() {
  localStorage.removeItem('garage-locked'); if (!db.syncCode()) localStorage.setItem('garage-giver', '1'); history.replaceState(null, '', location.pathname + location.search + '#settings');
  toast('App settings are showing on this device.'); route();
}
function renderAuto(a) {
  const box = $('#autoMan'); if (!box) return;
  if (!a.total) { box.hidden = true; return; }
  box.hidden = false;
  const ok = a.done, n = a.total;
  if (a.running) { $('#autoHead').textContent = `Getting the owner's manuals ready (${ok} of ${n} done)`; $('#autoNow').textContent = a.now + ' You can use the app meanwhile.'; $('#autoProg').hidden = false; }
  else if (!a.failed.length) { $('#autoHead').textContent = `All the owner's manuals are ready to search.`; $('#autoNow').innerHTML = 'Open them under <a href="#manuals">Manuals</a>, or just ask a question.'; $('#autoProg').hidden = true; }
  else { $('#autoHead').textContent = `${ok} of ${n} owner's manuals are ready.`; $('#autoNow').textContent = `Couldn't download ${a.failed.join(', ')} just now. The app will try again the next time it opens.`; $('#autoProg').hidden = true; }
  const part = (a.now.match(/page (\d+) of (\d+)/) || []).slice(1).map(Number);
  $('#autoBar').style.width = (100 * (ok + (part.length ? part[0] / part[1] : 0)) / n).toFixed(1) + '%';
}

let installEvent = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvent = e; maybeInstallTip(); });
addEventListener('appinstalled', () => { installEvent = null; $('#installTip').hidden = true; });
function maybeInstallTip() {
  const ios = setup.isIos(), show = !setup.installed() && localStorage.getItem('garage-install-tip') !== 'done' && (ios || (installEvent && locked()));
  $('#installTip').hidden = !show; $('#tipIos').hidden = !ios; $('#tipOther').hidden = ios; $('#installGo').hidden = ios || !installEvent;
  $('#pasteCard').hidden = !setup.needsPaste();
}

/* ---------- connection, sync and health ---------- */
function showNet() { status(ai.offline() ? 'No internet connection. Manuals, records and FORScan charts still work; the AI needs a connection.' : ''); }
const ago = t => { const m = Math.round((Date.now() - t) / 60e3); return !t ? 'never' : m < 1 ? 'just now' : m < 60 ? m + ' min ago' : m < 1440 ? Math.round(m / 60) + (Math.round(m / 60) === 1 ? ' hour ago' : ' hours ago') : fmtDay(new Date(t).toLocaleDateString('en-CA')); };
function renderSync() {
  const st = sync.STATE, on = !!db.syncCode(); $('#syncCard').hidden = !on; if (!on) return;
  const n = st.waiting + st.files;
  $('#syncMsg').textContent = st.busy ? 'Syncing…' : { '': `Up to date. Last synced ${ago(st.last)}.`, offline: `No connection right now. Changes are saved here and go out by themselves later. Last synced ${ago(st.last)}.`, refused: `Sync isn't allowed with this setup link. Ask ${setterName()} for a new one. Everything is still saved on this device.`, full: `The shared storage is full. Everything is still saved on this device. Let ${setterName()} know.` }[st.error] ?? `Sync is having trouble and will keep trying. Last synced ${ago(st.last)}.`;
  $('#syncWait').textContent = !st.busy && n ? `${n} change${n === 1 ? '' : 's'} waiting.` : '';
}
/** What the giver's health page sees from this device: times, counts and error codes. Never questions, answers or records. */
async function healthReport() {
  const u = ai.usage(), h = ai.aiHealth(), ua = navigator.userAgent, si = await db.storageInfo().catch(() => ({}));
  const kind = /iPhone/.test(ua) ? 'iPhone' : setup.isIos() ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows computer' : 'Computer';
  return {
    kind, app: setup.installed(), version: APP_VERSION, provider: ai.provider(), key: ai.hasKey(),
    ai: { ok: h.ok || 0, fail: h.fail || 0, code: h.code || '', status: h.status || 0 }, quota: h.quotaDay === ai.quotaDay(), usedUp: ai.provider() === 'gemini' ? ai.exhaustedToday().length : 0,
    today: u.today.calls, manuals: S.manuals.filter(m => db.isOfficial(m) && m.indexed).length, manualsMissing: manuals.missingOfficial().length,
    kept: !!si.persisted, errors: sync.errors(),
  };
}
const AI_FAIL = { auth: 'the AI key was rejected. Make a new key and send him a new link', permission: 'the AI key isn\'t allowed to do that. Make a new key and send him a new link', quota: 'the free daily limit was used up', rate: 'too many requests at once', overloaded: 'the AI service was overloaded', server: 'the AI service had an error', timeout: 'the AI took too long to answer', network: 'the connection dropped', billing: 'the Claude account is out of credit', region: 'Gemini isn\'t offered there' };
/** One device in plain words. */
export function healthRow(d, now = Date.now()) {
  const s = d.status || {}, a = s.ai || {}, bad = [], fine = [];
  const failing = a.fail > (a.ok || 0);
  if (!s.key) bad.push('No AI key on this device.');
  else if (s.quota && failing) bad.push('The free daily AI limit is used up. It resets at midnight Pacific.');
  else if (failing) bad.push(`The AI's last answer failed ${ago(a.fail)}: ${AI_FAIL[a.code] || 'error ' + (a.status || a.code)}.`);
  else fine.push(a.ok ? `The AI is working. Last answer ${ago(a.ok)}, ${s.today || 0} request${s.today === 1 ? '' : 's'} on its latest day.` : 'The AI is on but hasn\'t been used yet.');
  if (s.manualsMissing) bad.push(`${s.manuals} of ${s.manuals + s.manualsMissing} owner's manuals are ready; the rest download when the app is open.`); else fine.push(`All ${s.manuals} owner's manuals are ready.`);
  return { name: (s.kind || 'Device') + (s.app ? ', from its icon' : ', in the browser'), seen: `Last used ${ago(d.seen)}`, ok: !bad.length, quiet: now - d.seen > 14 * 864e5, bad, fine, errors: (s.errors || []).map(e => `${ago(e.at)}: ${e.where}: ${e.msg}${e.n > 1 ? ` (${e.n} times)` : ''}`) };
}
async function renderHealth() {
  const code = localStorage.getItem('garage-dad-sync'), out = $('#healthOut'); if (locked()) return;
  if (!code) { out.innerHTML = '<p class="small mute" style="margin:0">Shows up once you make his link above. If you already sent him one from another browser, paste it above first.</p>'; return; }
  if (!relayCode()) { out.innerHTML = '<p class="small mute" style="margin:0">This browser needs your own setup link first.</p>'; return; }
  out.innerHTML = thinking('Checking…');
  try {
    const h = await sync.health(code);
    out.innerHTML = h.devices.length ? h.devices.map(d => healthRow(d, h.now)).map(r => `<div class="item"><div><b>${esc(r.name)}</b><div class="small mute">${esc(r.seen)}</div>${[...r.bad, ...r.fine].map(t => `<div class="small">${esc(t)}</div>`).join('')}${r.errors.length ? `<details class="small"><summary>Recent errors (${r.errors.length})</summary>${r.errors.map(t => `<div class="mute">${esc(t)}</div>`).join('')}</details>` : ''}</div><span class="chip ${r.ok ? 'ok' : 'warn'}">${r.ok ? 'Working' : 'Look at this'}</span></div>`).join('') + `<p class="small mute" style="margin:8px 0 0">${h.records} records backed up, ${(h.bytes / 1048576).toFixed(1)} MB.</p>` : '<p class="small mute" style="margin:0">He hasn\'t opened the link yet.</p>';
  } catch (e) { out.innerHTML = `<p class="small mute" style="margin:0">${e.kind === 'offline' ? 'Couldn\'t reach the storage. Check your connection.' : e.kind === 'refused' ? 'The storage refused this browser\'s code. Open your own setup link again.' : 'The storage had an error. Try again in a minute.'}</p>`; }
}

async function start() {
  addEventListener('error', e => sync.note('app', e.message)); addEventListener('unhandledrejection', e => sync.note('app', e.reason?.message || e.reason));
  applyTheme(); if (canSpeak) { speechSynthesis.onvoiceschanged = () => pickVoice(localStorage.getItem('garage-voice') || ''); pickVoice(localStorage.getItem('garage-voice') || ''); }
  hydrate.observe(document.body, { childList: true, subtree: true });
  bind();
  for (const m of [ask, manuals, share, forscan, live, workbench, job, sound, snap, memView]) m.init?.();
  let link = {}, broken = false;
  try {
    link = await setup.applySetup(); await db.openDb(); await db.load(); await seed(link.from);
    sync.setHooks(healthReport, async (kind, id) => { if (kind === 'blobs') await manuals.readArrived(id).catch(e => sync.note('manual', e.message)); });
    sync.onSync(() => { if (cur.v === 'settings') renderSync(); });
    await sync.start();
  }
  catch (e) { broken = true; status('Could not open storage on this device: ' + (e.message || e) + '. Private browsing can block it.'); console.warn(e); }
  navigator.storage?.persist?.().catch(() => { });
  db.onChange(() => render()); ai.onAiChange(() => { if (cur.v === 'settings') renderSettings(); refreshAi(); });
  addEventListener('hashchange', route);
  route(); maybeTour(); maybeInstallTip(); if (link.message) toast(link.message);
  addEventListener('online', () => { showNet(); manuals.autoManuals(); }); addEventListener('offline', showNet); if (!broken) showNet();
  manuals.onAuto(renderAuto);
  if (S.ready && localStorage.getItem('garage-auto-manuals') !== 'off') setTimeout(() => manuals.autoManuals(), 1500);
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || localStorage.getItem('garage-sw') === '1')) navigator.serviceWorker.register('sw.js').catch(() => { });
  window.__garage = { db, S, ai, sync, ready: true };
}
start();
