// Manuals: PDF upload, on-device text extraction (pdf.js), keyword search, viewer with page jumps,
// "ask this manual", and manual intelligence (the AI builds the spec sheet + maintenance schedule from the PDF).
import * as db from './db.js';
import { S } from './db.js';
import * as ai from './ai.js';
import { md } from './md.js';
import { esc, uid, today } from './util.js';
import { OFFICIAL, fetchUrl, carFor } from './catalog.js';
import { $, toast, veh, vehicles, thinking, aiErrText, needKey, vehLine } from './core.js';

let pdfP = null;
export function loadPdf() {
  return pdfP ??= new Promise((res, rej) => {
    if (window.pdfjsLib) return res(window.pdfjsLib);
    const s = document.createElement('script'); s.src = 'vendor/pdfjs/pdf.min.js';
    s.onload = () => { const L = window.pdfjsLib; if (!L) return rej(Error('PDF reader missing')); L.GlobalWorkerOptions.workerSrc = 'vendor/pdfjs/pdf.worker.min.js'; res(L); };
    s.onerror = () => rej(Error('The PDF reader failed to load.')); document.head.append(s);
  }).catch(e => { pdfP = null; throw e; });
}

const pageCache = new Map();
export async function manPages(id) { if (!pageCache.has(id)) pageCache.set(id, db.pagesFor(id)); return pageCache.get(id); }
const STOP = new Set('the and for with that this from your you are was what how does can not have has into when then than will its out about which where should there their'.split(' '));
export async function searchManuals(query, vehicleId, manualId, limit = 6) {
  const mans = S.manuals.filter(m => m.indexed && (!manualId || m.id === manualId) && (!vehicleId || m.vehicleId === vehicleId));
  const words = [...new Set(String(query).toLowerCase().match(/[a-z0-9]{3,}/g) || [])].filter(w => !STOP.has(w));
  if (!words.length || !mans.length) return [];
  const hits = [];
  for (const m of mans) {
    const pages = await manPages(m.id);
    pages.forEach((t, i) => {
      if (!t) return; const low = t.toLowerCase(); let sc = 0, hit = 0, first = -1;
      for (const w of words) { let c = 0, ix = low.indexOf(w); if (ix >= 0) { hit++; if (first < 0) first = ix; } while (ix >= 0 && c < 40) { c++; ix = low.indexOf(w, ix + w.length); } sc += Math.log(1 + c); }
      if (hit) hits.push({ m, page: i + 1, score: sc * hit * hit, first, t });
    });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit).map(h => ({ manualId: h.m.id, manual: h.m.title, page: h.page, text: h.t.slice(Math.max(0, h.first - 300), h.first + 1200) }));
}

function render() {
  const html = vehicles().map(v => S.manuals.filter(m => m.vehicleId === v.id).map(m => `<div class="item"><div><b>${esc(m.title)}</b><div class="small mute">${esc(v.name)}${m.pages ? ' · ' + m.pages + ' pages' : ''}${m.indexed ? '' : ' · not searchable yet'}${S.specs.find(s => s.manualId === m.id) ? ' · spec sheet built' : ''}</div></div><div class="row" style="gap:2px"><button class="ghost" data-openman="${esc(m.id)}">Open</button><button class="ghost" data-specman="${esc(m.id)}" data-ai>Specs</button><button class="ghost" data-delman="${esc(m.id)}" aria-label="Delete ${esc(m.title)}">Delete</button></div></div>`).join('')).join('');
  $('#manList').innerHTML = html || '<p class="mute">No manuals yet. Add the first one below.</p>';
  $('#packCard').hidden = S.manuals.length > 0;
}

async function upload(e) {
  e.preventDefault(); const f = $('#mf-file').files[0], vid = $('#mf-vehicle').value; if (!f || !vid) return toast('Choose the vehicle and a PDF.');
  const v = veh(vid), title = $('#mf-title').value.trim() || `${v?.name || ''} owner's manual`.trim();
  const bar = $('#mfBar'), msg = $('#mfMsg'), btn = e.target.querySelector('button.pri'); $('#mfProg').hidden = false; btn.disabled = true;
  const set = (p, t) => { bar.style.width = (p * 100).toFixed(1) + '%'; msg.textContent = t; };
  try {
    set(.02, 'Saving ' + (f.size / 1048576).toFixed(1) + ' MB on this device…');
    const { id, pages: n, empty } = await addManual(new Blob([f], { type: 'application/pdf' }), { vehicleId: vid, title, fileName: f.name }, (p, t) => set(.05 + .9 * p, t));
    set(1, `Done: ${n} pages are searchable.${empty > n / 2 ? ' Most pages have no text layer (a scanned manual), so search will be limited.' : ''}`);
    e.target.reset();
    if ($('#mf-auto').checked && ai.hasKey()) { openManual(id, 1); buildSpecs(id, $('#maOut')); }
  } catch (err) { msg.textContent = err?.message || 'Upload failed'; console.warn(err); }
  btn.disabled = false;
}

/** Saves a PDF as a manual for a car and reads every page into the search index, on this device. */
export async function addManual(blob, { vehicleId, title, fileName = '', src = '', id = uid() }, progress = () => { }) {
  const blobId = await db.putBlob(blob, fileName || title + '.pdf', { local: db.isOfficial({ src }) });
  await db.put('manuals', { id, vehicleId, title, blobId, size: blob.size, created: Date.now(), pages: 0, indexed: false, ...(src ? { src } : {}) });
  progress(0, 'Opening the PDF…');
  try {
    const { n, texts } = await readPages(blob, progress);
    await db.putPages(id, texts); pageCache.delete(id);
    await db.update('manuals', id, { pages: n, indexed: true });
    return { id, pages: n, empty: texts.filter(t => t.length < 20).length };
  } catch (err) { await db.del('manuals', id).catch(() => { }); await db.delBlob(blobId).catch(() => { }); throw err; }
}
async function readPages(blob, progress) {
  const L = await loadPdf(); const pdf = await L.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  try {
    const n = pdf.numPages, texts = [];
    for (let p = 1; p <= n; p++) {
      const pg = await pdf.getPage(p), tc = await pg.getTextContent(); let s = '';
      for (const it of tc.items) { s += it.str; s += it.hasEOL ? '\n' : ' '; }
      texts.push(s.replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim().slice(0, 8000)); pg.cleanup();
      if (p % 5 === 0 || p === n) progress(p / n, `Reading page ${p} of ${n}…`);
    }
    return { n, texts };
  } finally { pdf.destroy(); }
}
/** A manual he uploaded on his other device has arrived here: read its pages so it can be searched on this one too. */
export async function readArrived(blobId) {
  const m = S.manuals.find(m => m.blobId === blobId), blob = m && await db.getBlob(blobId); if (!blob || (await db.pagesFor(m.id)).length) return;
  const { texts } = await readPages(blob, () => { }); await db.putPages(m.id, texts); pageCache.delete(m.id);
}

/* ---------- official manuals, fetched on the phone the first time the app opens ---------- */
export const AUTO = { running: false, done: 0, total: 0, now: '', failed: [], finished: false };
const autoListeners = new Set();
export const onAuto = f => autoListeners.add(f);
const autoTell = () => autoListeners.forEach(f => f(AUTO));

/** The official manuals this garage still needs: its car exists, it was never fetched, and no manual with that title is on the car. */
export function missingOfficial() {
  const got = new Set(S.settings.autoManuals || []);
  return OFFICIAL.map(e => ({ e, v: carFor(e, S.vehicles) })).filter(({ e, v }) => v && !got.has(e.url)
    && !S.manuals.some(m => m.src === e.url || (m.vehicleId === v.id && m.title.toLowerCase() === e.title.toLowerCase())));
}

/** The same id on every device, so a page link or spec sheet made on one opens the right manual on the other. */
const officialId = (e, v) => S.manuals.some(m => m.id === 'om-' + v.id) ? uid() : 'om-' + v.id;

/** Downloads and reads each missing official manual, one at a time. Failures are tried again next time the app opens. */
export async function autoManuals({ fetcher = fetch } = {}) {
  if (AUTO.running) return AUTO;
  // One the app was closed on half way through reading: start it over, or it would stay unsearchable for good.
  for (const m of S.manuals.filter(m => db.isOfficial(m) && !m.indexed)) { await db.delPages(m.id); await db.delBlob(m.blobId); await db.del('manuals', m.id); }
  const todo = missingOfficial(); if (!todo.length || ai.offline()) return AUTO;
  Object.assign(AUTO, { running: true, done: 0, total: todo.length, now: '', failed: [], finished: false }); autoTell();
  for (const { e, v } of todo) {
    AUTO.now = `Downloading ${e.title} (${e.mb} MB)…`; autoTell();
    try {
      const r = await fetcher(fetchUrl(e), { signal: AbortSignal.timeout?.(180e3) }); // a dead connection shouldn't stall the rest
      if (!r.ok) throw Error('the server answered ' + r.status);
      const blob = new Blob([await r.arrayBuffer()], { type: 'application/pdf' });
      await addManual(blob, { vehicleId: v.id, title: e.title, fileName: e.url.split('/').pop(), src: e.url, id: officialId(e, v) }, (p, t) => { AUTO.now = `${e.title}: ${t}`; autoTell(); });
      await db.put('settings', { ...S.settings, id: 'main', autoManuals: [...new Set([...(S.settings.autoManuals || []), e.url])] });
      AUTO.done++;
    } catch (err) { console.warn('manual', e.title, err); AUTO.failed.push(e.title); }
    autoTell();
  }
  Object.assign(AUTO, { running: false, now: '', finished: true }); autoTell();
  return AUTO;
}

/* ---------- manual intelligence ---------- */
const TOPICS = {
  fluids: ['capacities specifications', 'engine oil capacity quarts', 'engine coolant capacity', 'transmission fluid', 'brake fluid specification', 'power steering fluid', 'refrigerant', 'fuel tank capacity', 'motorcraft specification', 'spark plug gap', 'washer fluid'],
  tires: ['tire pressure psi', 'tire size', 'wheel lug nut torque', 'spare tire inflation', 'tire and loading information'],
  bulbs: ['bulb replacement specification chart', 'headlamp bulb', 'tail lamp bulb', 'turn signal bulb', 'fog lamp bulb'],
  fuses: ['fuse panel', 'power distribution box', 'fuse amp rating', 'passenger compartment fuse', 'fuse relay protected circuits'],
  schedule: ['scheduled maintenance', 'maintenance schedule miles', 'normal maintenance intervals', 'every miles kilometers replace', 'inspect every', 'oil life monitor', 'special operating conditions', 'replace engine air filter', 'replace spark plugs', 'change engine coolant'],
  battery: ['battery group size', 'battery replacement'],
};
export const SPEC_SCHEMA = {
  type: 'object',
  properties: {
    vehicle: { type: 'object', properties: { engine: { type: 'string' }, oil: { type: 'string', description: 'Short oil summary, e.g. "5W-20, 6.0 qt with filter"' }, tireSize: { type: 'string' } } },
    groups: {
      type: 'object', description: 'Spec items grouped. Each item must cite the page it came from.',
      properties: Object.fromEntries(['Fluids and capacities', 'Tires and wheels', 'Bulbs', 'Fuses', 'Electrical', 'Other'].map(g => [g, { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, value: { type: 'string' }, page: { type: 'integer' }, note: { type: 'string' } }, required: ['name', 'value', 'page'] } }])),
    },
    schedule: { type: 'array', description: 'Maintenance items under normal conditions', items: { type: 'object', properties: { item: { type: 'string' }, everyMiles: { type: ['integer', 'null'] }, everyMonths: { type: ['integer', 'null'] }, page: { type: 'integer' }, note: { type: 'string' } }, required: ['item', 'page'] } },
    summary: { type: 'string', description: 'One or two sentences on what was found and anything notable (e.g. severe-duty intervals)' },
  },
  required: ['groups', 'schedule', 'summary'],
};

/** Select the most relevant pages for spec extraction. Exported for tests. */
export async function specPages(manualId, maxPages = 40) {
  const score = new Map();
  for (const qs of Object.values(TOPICS)) for (const q of qs) {
    const r = await searchManuals(q, null, manualId, 4);
    r.forEach((h, i) => score.set(h.page, (score.get(h.page) || 0) + (4 - i)));
  }
  return [...score.entries()].sort((a, b) => b[1] - a[1]).slice(0, maxPages).map(([p]) => p).sort((a, b) => a - b);
}

export async function buildSpecs(manualId, out) {
  const m = S.manuals.find(x => x.id === manualId), v = m && veh(m.vehicleId); if (!m || !v) return;
  out ||= $('#maOut'); if (!needKey(out)) return;
  out.innerHTML = thinking(`${ai.name()} is reading "${m.title}" for specs, fluids, bulbs, fuses and the maintenance schedule…`);
  try {
    const pages = await manPages(m.id), sel = await specPages(m.id);
    if (!sel.length) throw Error('No readable text was found in this manual, so specs cannot be extracted. It may be a scanned PDF.');
    const excerpt = sel.map(p => `=== Page ${p} ===\n${(pages[p - 1] || '').slice(0, 3500)}`).join('\n\n');
    out.innerHTML = thinking(`${ai.name()} is reading ${sel.length} key pages of "${m.title}"…`);
    const r = await ai.extract({
      system: 'You extract vehicle specifications from owner\'s manual pages, precisely and only from the text given. Never guess. Every item must carry the page number it came from (the === Page N === marker). Prefer US units, with metric in parentheses when the manual gives both. If the manual covers several engines, include the one matching the vehicle, or list each engine separately in the item name.',
      content: `Vehicle: ${vehLine(v)}\nManual: "${m.title}"\n\nPages:\n${excerpt}\n\nRecord: fluids and capacities (oil type/spec and capacity, coolant type and capacity, transmission fluid, brake fluid, power steering, A/C refrigerant, fuel tank, spark plug gap/part number), tire sizes and cold pressures, lug nut torque, bulb part numbers, notable fuses (number, amps, circuit; at most ~20 most useful, like cigar lighter/power point, wipers, fuel pump, horn, radio), battery, and the normal maintenance schedule as intervals.`,
      name: 'record_specs', description: 'Record the specifications found in the manual', schema: SPEC_SCHEMA, max_tokens: 8000,
    });
    const groups = {}; for (const [g, items] of Object.entries(r.groups || {})) if (Array.isArray(items) && items.length) groups[g] = items.filter(it => it?.name && it?.value);
    await db.put('specs', { id: v.id, manualId: m.id, built: today(), groups, summary: r.summary || '' });
    let added = 0, updated = 0;
    // A car with a built-in factory schedule (js/schedules.js) keeps it; the AI's reading of the manual doesn't add to it.
    const builtIn = S.reminders.some(x => x.vehicleId === v.id && x.source?.book);
    for (const it of builtIn ? [] : r.schedule || []) {
      if (!it?.item || (!it.everyMiles && !it.everyMonths)) continue;
      const ex = S.reminders.find(x => x.vehicleId === v.id && x.title.toLowerCase() === it.item.toLowerCase());
      if (ex) { await db.put('reminders', { ...ex, everyMiles: it.everyMiles ?? ex.everyMiles, everyMonths: it.everyMonths ?? ex.everyMonths, source: { manualId: m.id, page: it.page } }); updated++; }
      else { await db.put('reminders', { id: uid(), vehicleId: v.id, title: it.item, everyMiles: it.everyMiles ?? null, everyMonths: it.everyMonths ?? null, lastDate: null, lastMiles: null, source: { manualId: m.id, page: it.page }, note: it.note || '' }); added++; }
    }
    const patch = {}; if (!v.engine && r.vehicle?.engine) patch.engine = r.vehicle.engine; if (!v.oil && r.vehicle?.oil) patch.oil = r.vehicle.oil; if (!v.tire && r.vehicle?.tireSize) patch.tire = r.vehicle.tireSize;
    if (Object.keys(patch).length) await db.update('vehicles', v.id, patch);
    const n = Object.values(groups).reduce((a, g) => a + g.length, 0);
    out.innerHTML = `<div class="callout ai"><b>${esc(v.name)} is set up.</b> ${n} specs extracted${added ? `, ${added} maintenance reminders created` : ''}${updated ? `, ${updated} updated` : ''}, every one linked to its page. ${esc(r.summary || '')} <a href="#car-${esc(v.id)}" data-gospec="${esc(v.id)}">See the spec sheet</a></div>`;
    toast(`${v.name}: spec sheet built from the manual`);
  } catch (e) { out.innerHTML = `<span class="mute">${esc(aiErrText(e))}</span>`; }
}

/* ---------- viewer ---------- */
const MV = { m: null, pdf: null, loaded: null, page: 1, zoom: 1, task: null };
export async function openManual(id, page = 1) {
  const m = S.manuals.find(x => x.id === id); if (!m) return;
  MV.m = m; MV.page = page; $('#mvTitle').textContent = m.title; $('#mvEmpty').hidden = true; $('#mvHits').innerHTML = '';
  try {
    const L = await loadPdf();
    if (MV.loaded !== id) { $('#mvOf').textContent = 'loading…'; MV.pdf?.destroy(); const b = await db.getBlob(m.blobId); if (!b) throw Error(db.syncCode() ? 'it is still on its way from your other device' : 'missing'); MV.pdf = await L.getDocument({ data: new Uint8Array(await b.arrayBuffer()) }).promise; MV.loaded = id; }
    await drawPage();
  } catch (err) { $('#mvEmpty').hidden = false; $('#mvEmpty').textContent = 'The PDF could not be opened (' + (err.message || 'error') + ').'; }
}
async function drawPage() {
  if (!MV.pdf) return; const n = MV.pdf.numPages; MV.page = Math.min(n, Math.max(1, MV.page | 0 || 1));
  $('#mvPage').value = MV.page; $('#mvOf').textContent = 'of ' + n;
  const pg = await MV.pdf.getPage(MV.page), w = Math.max(200, $('#mvWrap').clientWidth - 4), vp1 = pg.getViewport({ scale: 1 }), sc = w / vp1.width * MV.zoom, dpr = devicePixelRatio || 1, vp = pg.getViewport({ scale: sc * dpr });
  const cv = $('#mvCanvas'); cv.width = vp.width; cv.height = vp.height; cv.style.width = (vp.width / dpr) + 'px'; cv.dataset.page = MV.page;
  MV.task?.cancel(); MV.task = pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }); MV.task.promise.catch(() => { });
}

async function askManual(e) {
  e.preventDefault(); const q = $('#maQ').value.trim(), m = MV.m, out = $('#maOut'); if (!q) return;
  if (!m) return out.textContent = 'Open a manual first.'; if (!m.indexed) return out.textContent = 'This manual is still being read.';
  if (!needKey(out)) return;
  out.innerHTML = thinking('Searching the manual…');
  try {
    const r = await ai.runAgent({
      system: `Answer questions from the owner's manual "${m.title}" (manual id ${m.id}). Use the search_manual tool (try 2-3 phrasings with the manual's own wording), and use only what the manual says. Cite each fact right after it as [[m:${m.id}:PAGE]]. Be concise; give steps as a numbered list. If the manual doesn't cover it, say so plainly.`,
      messages: [{ role: 'user', content: q }],
      tools: [{ name: 'search_manual', description: "Keyword search of this manual. Returns page excerpts with page numbers.", input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] }, run: async i => { out.innerHTML = thinking('Searching for “' + i.query + '”…'); const r = await searchManuals(String(i.query || ''), null, m.id); return r.length ? r.map(({ page, text }) => ({ page, text })) : 'No matches. Try other words.'; } }],
      onText: t => out.innerHTML = md(t),
    });
    out.innerHTML = md(r.text);
  } catch (err) { out.textContent = aiErrText(err); }
}

export function init() {
  $('#manForm').addEventListener('submit', upload);
  $('#packIn').addEventListener('change', async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const bar = $('#packBar'), msg = $('#packMsg'); $('#packProg').hidden = false; bar.style.width = '2%'; msg.textContent = 'Reading the pack…';
    try {
      const r = await db.importPack(await f.text(), p => { bar.style.width = (5 + 95 * p).toFixed(1) + '%'; msg.textContent = 'Adding manuals…'; });
      msg.textContent = db.packMessage(r); render(); enter();
    } catch (err) { msg.textContent = err?.message || 'Could not load that pack.'; }
    $('#packProg').hidden = true;
  });
  const armed = {};
  $('#manList').addEventListener('click', async e => {
    const sb = e.target.closest('[data-specman]'); if (sb) { openManual(sb.dataset.specman, 1); buildSpecs(sb.dataset.specman, $('#maOut')); return; }
    const b = e.target.closest('[data-delman]'); if (!b) return; const id = b.dataset.delman, m = S.manuals.find(x => x.id === id); if (!m) return;
    if (Date.now() - (armed[id] || 0) > 4000) { armed[id] = Date.now(); b.textContent = 'Tap again'; setTimeout(() => b.textContent = 'Delete', 4000); return; }
    await db.delPages(id); await db.delBlob(m.blobId); await db.del('manuals', id); pageCache.delete(id); if (MV.loaded === id) { MV.pdf?.destroy(); MV.pdf = null; MV.loaded = null; MV.m = null; $('#mvCanvas').height = 0; $('#mvEmpty').hidden = false; }
    toast('Manual deleted');
  });
  document.addEventListener('click', e => { const g = e.target.closest('[data-gospec]'); if (g) setTimeout(() => document.querySelector('#carTabs [data-tab="specs"]')?.click(), 50); });
  $('#mvPrev').onclick = () => { MV.page--; drawPage(); }; $('#mvNext').onclick = () => { MV.page++; drawPage(); };
  $('#mvPage').addEventListener('change', e => { MV.page = +e.target.value; drawPage(); });
  $('#mvZoom').onclick = () => { MV.zoom = MV.zoom >= 2 ? 1 : MV.zoom + .5; $('#mvZoom').textContent = MV.zoom > 1 ? 'Zoom ' + MV.zoom + '×' : 'Zoom'; drawPage(); };
  let findT;
  $('#mvFind').addEventListener('input', e => {
    clearTimeout(findT); findT = setTimeout(async () => {
      const q = e.target.value.trim().toLowerCase(); if (!MV.m || q.length < 3) { $('#mvHits').innerHTML = ''; return; }
      const pages = await manPages(MV.m.id), hits = []; pages.forEach((t, i) => { if (t && t.toLowerCase().includes(q)) hits.push(i + 1); });
      $('#mvHits').innerHTML = hits.length ? '<span class="mute">Found on:</span>' + hits.slice(0, 30).map(p => `<button class="ghost" data-pg="${p}" style="min-height:36px;padding:0 6px">${p}</button>`).join('') : '<span class="mute">Not found.</span>';
    }, 250);
  });
  $('#mvHits').addEventListener('click', e => { const b = e.target.closest('[data-pg]'); if (b) { MV.page = +b.dataset.pg; drawPage(); } });
  $('#maForm').addEventListener('submit', askManual);
  addEventListener('resize', () => { if (!$('#v-manuals').hidden && MV.pdf) { clearTimeout(MV.rt); MV.rt = setTimeout(drawPage, 200); } });
}
export { render };
export function enter() { if (!MV.m) { const first = S.manuals.find(m => m.indexed); if (first) openManual(first.id, 1); } }
