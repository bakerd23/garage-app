// Local-first storage in IndexedDB. Small collections are mirrored in memory (S) for fast rendering;
// large data (manual page text, PDFs, photos, full logs) is read on demand.
import { uid, blobToBase64, base64ToBlob } from './util.js';

const NAME = 'garage', VERSION = 1;
export const STORES = ['vehicles', 'services', 'reminders', 'manuals', 'tools', 'logs', 'sessions', 'specs', 'settings', 'pages', 'blobs', 'logdata', 'meta'];
export const MIRRORED = ['vehicles', 'services', 'reminders', 'manuals', 'tools', 'logs', 'sessions', 'specs'];
export const S = { vehicles: [], services: [], reminders: [], manuals: [], tools: [], logs: [], sessions: [], specs: [], settings: {}, ready: false };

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
export async function importBackup(text) {
  let data; try { data = JSON.parse(text); } catch { throw Error('That file is not a garage backup (it is not valid JSON).'); }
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
