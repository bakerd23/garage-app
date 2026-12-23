// Local-first storage in IndexedDB. Small collections are mirrored in memory (S) for fast rendering;
// large data (manual page text, PDFs, photos, full logs) is read on demand.
import { uid, blobToBase64, base64ToBlob } from './util.js';

const NAME = 'garage', VERSION = 2;
export const STORES = ['vehicles', 'services', 'reminders', 'manuals', 'tools', 'logs', 'sessions', 'specs', 'settings', 'pages', 'blobs', 'logdata', 'meta', 'chats', 'notes'];
export const MIRRORED = ['vehicles', 'services', 'reminders', 'manuals', 'tools', 'logs', 'sessions', 'specs', 'chats', 'notes'];
export const S = { vehicles: [], services: [], reminders: [], manuals: [], tools: [], logs: [], sessions: [], specs: [], chats: [], notes: [], settings: {}, ready: false };

let dbp = null;
export function openDb() {
  return dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) {
        const os = d.createObjectStore(s, { keyPath: 'id' });
        if (s === 'pages') os.createIndex('manualId', 'manualId');
      }
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(Error('The database is open in another tab. Close other tabs of this app and reload.'));
  });
}
const tx = async (store, mode = 'readonly') => (await openDb()).transaction(store, mode).objectStore(store);
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

const listeners = new Set();
export const onChange = f => listeners.add(f);
let pend = 0;
function changed(store) { if (!pend) pend = requestAnimationFrame(() => { pend = 0; listeners.forEach(f => f(store)); }); }

export async function all(store) { return req((await tx(store)).getAll()); }
export async function get(store, id) { return req((await tx(store)).get(id)); }
export async function put(store, obj) {
  if (!obj.id) obj.id = uid();
  const o = JSON.parse(JSON.stringify(obj)); // plain data only
  await req((await tx(store, 'readwrite')).put(o));
  if (MIRRORED.includes(store)) { const a = S[store], i = a.findIndex(x => x.id === o.id); i >= 0 ? a[i] = o : a.push(o); }
  if (store === 'settings' && o.id === 'main') S.settings = o;
  changed(store); return o;
}
export async function update(store, id, patch) { const cur = (await get(store, id)) || { id }; return put(store, { ...cur, ...patch, id }); }
export async function del(store, id) {
  await req((await tx(store, 'readwrite')).delete(id));
  if (MIRRORED.includes(store)) S[store] = S[store].filter(x => x.id !== id);
  changed(store);
}
export async function putRaw(store, obj) { await req((await tx(store, 'readwrite')).put(obj)); }
export async function pagesFor(manualId) {
  const os = await tx('pages'); const rows = await req(os.index('manualId').getAll(manualId));
  const out = []; for (const r of rows) out[r.page - 1] = r.text; return out;
}
export async function putPages(manualId, texts) {
  const d = await openDb(); const t = d.transaction('pages', 'readwrite'), os = t.objectStore('pages');
  texts.forEach((text, i) => os.put({ id: manualId + ':' + (i + 1), manualId, page: i + 1, text }));
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
}
export async function delPages(manualId) {
  const d = await openDb(); const t = d.transaction('pages', 'readwrite'), os = t.objectStore('pages');
  const keys = await req(os.index('manualId').getAllKeys(manualId)); keys.forEach(k => os.delete(k));
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = () => rej(t.error); });
}

/* blobs (PDFs, photos, audio) */
const urlCache = new Map();
export async function putBlob(blob, name = '') { const id = 'b' + uid(); await putRaw('blobs', { id, blob, type: blob.type, name, size: blob.size }); return id; }
export async function getBlob(id) { return (await get('blobs', id))?.blob || null; }
export async function blobUrl(id) {
  if (!id) return ''; if (urlCache.has(id)) return urlCache.get(id);
  const b = await getBlob(id); if (!b) return ''; const u = URL.createObjectURL(b); urlCache.set(id, u); return u;
}
export async function delBlob(id) { if (!id) return; urlCache.delete(id); await req((await tx('blobs', 'readwrite')).delete(id)); }

/** Load mirrored collections and settings into memory. */
export async function load() {
  for (const s of MIRRORED) S[s] = await all(s);
  S.settings = (await get('settings', 'main')) || {};
  S.ready = true; changed('*');
}

export async function wipe() {
  const d = await openDb();
  await Promise.all(STORES.map(s => new Promise((res, rej) => { const t = d.transaction(s, 'readwrite'); t.objectStore(s).clear(); t.oncomplete = res; t.onerror = () => rej(t.error); })));
  urlCache.clear();
}

/** Full backup as one JSON string (blobs base64-encoded). */
export async function exportBackup(onProgress = () => { }) {
  const out = { app: 'garage', version: 1, exported: new Date().toISOString(), stores: {}, blobs: [] };
  for (const s of STORES) { if (s === 'blobs') continue; out.stores[s] = await all(s); }
  const blobs = await all('blobs'); let i = 0;
  for (const b of blobs) { onProgress(++i / blobs.length); out.blobs.push({ id: b.id, type: b.type, name: b.name || '', data: await blobToBase64(b.blob) }); }
  return JSON.stringify(out);
}
/* ---------- manuals pack: manuals (PDF + page text + spec sheet) that add to a garage instead of replacing it ---------- */
const norm = s => String(s || '').trim().toLowerCase();
const carKey = v => v ? { name: v.name || '', year: v.year || '', make: v.make || '', model: v.model || '' } : null;

/** One file with the chosen manuals (all by default), each tagged with its car by name, year, make and model. */
export async function exportPack(manualIds = null) {
  const out = { app: 'garage', kind: 'manuals-pack', version: 1, exported: new Date().toISOString(), manuals: [] };
  for (const m of S.manuals) {
    if (manualIds && !manualIds.includes(m.id)) continue;
    const b = m.blobId && await get('blobs', m.blobId); if (!b) continue;
    const v = S.vehicles.find(x => x.id === m.vehicleId), sp = S.specs.find(s => s.manualId === m.id);
    out.manuals.push({
      car: carKey(v), title: m.title, size: m.size, fileName: b.name || '', pages: await pagesFor(m.id),
      pdf: await blobToBase64(b.blob), specs: sp ? { built: sp.built, groups: sp.groups, summary: sp.summary || '' } : null,
    });
  }
  return JSON.stringify(out);
}

/** Old names a car went by, so a pack made before a rename still finds it. */
const AKA = { englewood: 'inglewood' };
function findCar(c) {
  if (!c) return null;
  const n = norm(c.name), want = AKA[n] || n;
  return S.vehicles.find(v => norm(v.name) === want) || S.vehicles.find(v => AKA[norm(v.name)] === n)
    || (c.make && c.model && c.year ? S.vehicles.find(v => norm(v.make) === norm(c.make) && norm(v.model) === norm(c.model) && String(v.year) === String(c.year)) : null);
}

export const isPack = data => data?.app === 'garage' && data.kind === 'manuals-pack' && Array.isArray(data.manuals);

/** Adds a pack's manuals to this garage. Nothing already here is changed; a manual that is already here is skipped. */
export async function importPack(data, onProgress = () => { }) {
  if (typeof data === 'string') { try { data = JSON.parse(data); } catch { throw Error('That file is not a manuals pack (it is not valid JSON).'); } }
  if (!isPack(data)) throw Error('That file is not a manuals pack.');
  const r = { added: [], skipped: [], noCar: [] }; let i = 0;
  for (const p of data.manuals) {
    onProgress(i++ / data.manuals.length);
    const v = findCar(p.car);
    if (!v) { r.noCar.push(p.title); continue; }
    if (S.manuals.some(m => m.vehicleId === v.id && norm(m.title) === norm(p.title))) { r.skipped.push(p.title); continue; }
    const blob = base64ToBlob(p.pdf, 'application/pdf'), blobId = await putBlob(blob, p.fileName || p.title + '.pdf'), id = uid();
    const pages = Array.isArray(p.pages) ? p.pages.map(t => String(t ?? '')) : [];
    if (pages.length) await putPages(id, pages);
    await put('manuals', { id, vehicleId: v.id, title: p.title, blobId, size: blob.size, created: Date.now(), pages: pages.length, indexed: pages.length > 0, via: 'pack' });
    if (p.specs?.groups && !S.specs.some(s => s.id === v.id)) await put('specs', { id: v.id, manualId: id, built: p.specs.built || '', groups: p.specs.groups, summary: p.specs.summary || '' });
    r.added.push(`${p.title} (${v.name})`);
  }
  onProgress(1);
  return r;
}

export function packMessage(r) {
  const parts = [];
  if (r.added.length) parts.push(`Added ${r.added.length} manual${r.added.length === 1 ? '' : 's'}: ${r.added.join(', ')}.`);
  if (r.skipped.length) parts.push(`${r.skipped.length} ${r.skipped.length === 1 ? 'was' : 'were'} already here.`);
  if (r.noCar.length) parts.push(`No matching car for: ${r.noCar.join(', ')}. Add the car first, then load the pack again.`);
  return parts.join(' ') || 'The pack was empty.';
}

export async function importBackup(text) {
  let data; try { data = JSON.parse(text); } catch { throw Error('That file is not a garage backup (it is not valid JSON).'); }
  if (isPack(data)) return { pack: await importPack(data) };
  if (data?.app !== 'garage' || !data.stores) throw Error('That file is not a garage backup.');
  await wipe();
  const d = await openDb();
  for (const [s, rows] of Object.entries(data.stores)) {
    if (!STORES.includes(s) || !Array.isArray(rows)) continue;
    await new Promise((res, rej) => { const t = d.transaction(s, 'readwrite'); const os = t.objectStore(s); rows.forEach(r => os.put(r)); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }
  for (const b of data.blobs || []) await putRaw('blobs', { id: b.id, type: b.type, name: b.name, blob: base64ToBlob(b.data, b.type), size: 0 });
  await load();
  return { vehicles: S.vehicles.length, services: S.services.length, manuals: S.manuals.length, blobs: (data.blobs || []).length };
}

export async function storageInfo() {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  return { usage: est?.usage || 0, quota: est?.quota || 0, persisted: !!persisted };
}
