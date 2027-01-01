// Local-first storage in IndexedDB. Small collections are mirrored in memory (S) for fast rendering;
// large data (manual page text, PDFs, photos, full logs) is read on demand.
import { uid, blobToBase64, base64ToBlob } from './util.js';
import { OFFICIAL } from './catalog.js';

const VERSION = 3;
/** The code his devices share (from the setup link). Empty means this browser's garage isn't synced. */
export const syncCode = () => { try { return localStorage.getItem('garage-sync') || ''; } catch { return ''; } };
/** Each synced garage gets a database of its own, so joining one never mixes with (or erases) what this browser already had. */
export function dbName(code = syncCode()) {
  if (!code) return 'garage';
  let a = 0x811c9dc5, b = 5381; for (const c of code) { a = Math.imul(a ^ c.charCodeAt(0), 16777619); b = Math.imul(b, 33) ^ c.charCodeAt(0); }
  return 'garage-' + (a >>> 0).toString(36) + (b >>> 0).toString(36);
}
export const STORES = ['vehicles', 'services', 'reminders', 'manuals', 'tools', 'logs', 'sessions', 'specs', 'settings', 'pages', 'blobs', 'logdata', 'meta', 'chats', 'notes'];
export const MIRRORED = ['vehicles', 'services', 'reminders', 'manuals', 'tools', 'logs', 'sessions', 'specs', 'chats', 'notes'];
export const S = { vehicles: [], services: [], reminders: [], manuals: [], tools: [], logs: [], sessions: [], specs: [], chats: [], notes: [], settings: {}, ready: false };

let dbp = null;
export function openDb() {
  return dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open(dbName(), VERSION);
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) {
        const os = d.createObjectStore(s, { keyPath: 'id' });
        if (s === 'pages') os.createIndex('manualId', 'manualId');
      }
      // Sync's own bookkeeping: changes waiting to be sent, and how far this device has read. Not part of a backup.
      for (const s of ['outbox', 'syncmeta']) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' });
    };
    r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); res(r.result); };
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(Error('The database is open in another tab. Close other tabs of this app and reload.'));
  });
}
const tx = async (store, mode = 'readonly') => (await openDb()).transaction(store, mode).objectStore(store);
const req = r => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

/* ---------- what sync carries ---------- */
export const SYNCED = ['vehicles', 'services', 'reminders', 'tools', 'logs', 'sessions', 'specs', 'chats', 'notes', 'manuals', 'settings', 'blobs', 'logdata'];
/** Kept as pieces on the server rather than as one record. */
export const FILES = ['blobs', 'logdata'];
const OFFICIAL_URLS = new Set(OFFICIAL.map(e => e.url));
/** The official manuals download on each device by themselves, so they (and their PDFs) don't go through sync. */
export const isOfficial = m => !!m?.src && OFFICIAL_URLS.has(m.src);
/** Stays on this device: an official manual, or a shop manual zip he added here (too big, and his own copy). */
export const staysHere = m => isOfficial(m) || !!m?.local;
const LOCAL_SETTINGS = ['autoManuals', 'seedRev', 'seeded'];
export const sharedSettings = s => Object.fromEntries(Object.entries(s || {}).filter(([k]) => !LOCAL_SETTINGS.includes(k)));
let clock = 0, skew = 0, queued = () => { };
/** Time for a change: this device's clock corrected by the server's, and always later than any change seen so far. */
export const stamp = () => clock = Math.max(Math.round(Date.now() + skew), clock + 1);
export function setClock({ seen = 0, serverNow = 0 }) { if (serverNow) skew = serverNow - Date.now(); if (seen > clock) clock = seen; }
export const onQueued = f => { queued = f; };

/** Writes (or with obj null, deletes) one row and, in the same transaction, notes the change for sync. */
async function write(store, id, obj, track, t) {
  track = track && !!syncCode() && SYNCED.includes(store);
  const x = (await openDb()).transaction(track ? [store, 'outbox'] : store, 'readwrite');
  obj ? x.objectStore(store).put(obj) : x.objectStore(store).delete(id);
  if (track) x.objectStore('outbox').put({ id: store + '/' + id, s: store, k: id, t: t || stamp(), ...(obj ? {} : { del: 1 }) });
  await new Promise((res, rej) => { x.oncomplete = res; x.onerror = x.onabort = () => rej(x.error || Error('Could not save')); });
  if (track) queued();
}

const listeners = new Set();
export const onChange = f => listeners.add(f);
let pend = 0;
function changed(store) { if (!pend) pend = requestAnimationFrame(() => { pend = 0; listeners.forEach(f => f(store)); }); }

export async function all(store) { return req((await tx(store)).getAll()); }
export async function get(store, id) { return req((await tx(store)).get(id)); }
/** Saves a record. t is only for seed data: a fixed early time, so any real edit on another device beats it. */
export async function put(store, obj, { t } = {}) {
  if (!obj.id) obj.id = uid();
  const o = JSON.parse(JSON.stringify(obj)); // plain data only
  const track = store === 'manuals' ? !staysHere(o) : store === 'settings' ? o.id === 'main' && JSON.stringify(sharedSettings(o)) !== JSON.stringify(sharedSettings(S.settings)) : true;
  await write(store, o.id, o, track, t);
  if (MIRRORED.includes(store)) { const a = S[store], i = a.findIndex(x => x.id === o.id); i >= 0 ? a[i] = o : a.push(o); }
  if (store === 'settings' && o.id === 'main') S.settings = o;
  changed(store); return o;
}
export async function update(store, id, patch) { const cur = (await get(store, id)) || { id }; return put(store, { ...cur, ...patch, id }); }
export async function del(store, id) {
  await write(store, id, null, store !== 'manuals' || !staysHere(S.manuals.find(m => m.id === id)));
  if (MIRRORED.includes(store)) S[store] = S[store].filter(x => x.id !== id);
  changed(store);
}
export async function putRaw(store, obj, { local = false } = {}) { await write(store, obj.id, obj, !local); }
export async function pagesFor(manualId) {
  const os = await tx('pages'); const rows = await req(os.index('manualId').getAll(manualId));
  const out = []; for (const r of rows) out[r.page - 1] = r.text; return out;
}
/** A shop manual has thousands of short pages with gaps in the numbering, so they are kept in bundles: [[page, text], ...]. */
export async function putBundles(manualId, pages, size = 500) {
  const d = await openDb(), t = d.transaction('pages', 'readwrite'), os = t.objectStore('pages');
  for (let i = 0; i < pages.length; i += size) os.put({ id: manualId + ':b' + i, manualId, order: i, bundle: pages.slice(i, i + size) });
  await new Promise((res, rej) => { t.oncomplete = res; t.onerror = t.onabort = () => rej(t.error || Error('Could not save')); });
}
export async function bundlesFor(manualId) {
  const rows = await req((await tx('pages')).index('manualId').getAll(manualId));
  return rows.sort((a, b) => a.order - b.order).flatMap(r => r.bundle || []);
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
/** local: this device can fetch the file again by itself (an official manual), so sync leaves it alone. */
export async function putBlob(blob, name = '', { local = false } = {}) { const id = 'b' + uid(); await putRaw('blobs', { id, blob, type: blob.type, name, size: blob.size, ...(local ? { local: 1 } : {}) }, { local }); return id; }
/** A shop manual that came from another device is kept in the parts it arrived in (js/share.js), and read as one file. */
export async function getBlob(id, whole = false) {
  const r = await get('blobs', id); if (!r?.parts) return r?.blob || null;
  const ps = []; for (const p of r.parts) { const b = (await get('blobs', p))?.blob; if (!b) return null; ps.push(b); }
  const b = new Blob(ps, { type: r.type || '' }); return whole ? b : b.slice(0, r.size, r.type || '');
}
export async function blobUrl(id) {
  if (!id) return ''; if (urlCache.has(id)) return urlCache.get(id);
  const b = await getBlob(id); if (!b) return ''; const u = URL.createObjectURL(b); urlCache.set(id, u); return u;
}
export async function delBlob(id) { if (!id) return; urlCache.delete(id); const b = await get('blobs', id); await write('blobs', id, null, !!b && !b.local); for (const p of b?.parts || []) await write('blobs', p, null, false); }

/* ---------- sync's side of the database (js/sync.js) ---------- */
export const outbox = () => all('outbox');
export const syncMeta = async () => (await get('syncmeta', 'main')) || { id: 'main', cursor: 0, dev: uid() + uid(), need: [], seen: 0 };
export const saveSyncMeta = async m => req((await tx('syncmeta', 'readwrite')).put(m));
/** Drops sent changes from the outbox, except any that changed again while they were on the way. */
export async function sent(list) {
  const x = (await openDb()).transaction('outbox', 'readwrite'), os = x.objectStore('outbox');
  for (const o of list) { const r = os.get(o.id); r.onsuccess = () => { if (r.result?.t === o.t) os.delete(o.id); }; }
  await new Promise((res, rej) => { x.oncomplete = res; x.onerror = () => rej(x.error); });
}
/** Puts everything here into the outbox (first join, restore from backup, or the server lost its copy). */
export async function queueAll(t = 0, gone = []) {
  const rows = [];
  for (const s of SYNCED) for (const r of await all(s)) {
    if (s === 'settings' ? r.id !== 'main' : s === 'manuals' ? staysHere(r) : s === 'blobs' ? r.local : false) continue;
    rows.push({ s, k: r.id });
  }
  const x = (await openDb()).transaction('outbox', 'readwrite'), os = x.objectStore('outbox');
  for (const r of rows) os.put({ id: r.s + '/' + r.k, ...r, t: t || stamp() });
  const here = new Set(rows.map(r => r.s + '/' + r.k));
  for (const g of gone) if (!here.has(g.s + '/' + g.k)) os.put({ id: g.s + '/' + g.k, ...g, t: t || stamp(), del: 1 });
  await new Promise((res, rej) => { x.oncomplete = res; x.onerror = () => rej(x.error); });
  queued();
}
/**
 * Applies changes from the other device, and moves the cursor in the same transaction, so a change is never half
 * taken. An edit made here that hasn't been sent yet wins if it is newer. Files are only listed in meta.need.
 */
export async function applyRemote(changes, meta) {
  const d = await openDb(), x = d.transaction([...SYNCED, 'outbox', 'syncmeta', 'pages'], 'readwrite'), out = x.objectStore('outbox'), touched = [];
  const need = new Map((meta.need || []).map(n => [n.s + '/' + n.k, n]));
  for (const c of changes) {
    if (!SYNCED.includes(c.s)) continue;
    const key = c.s + '/' + c.k, r = out.get(key);
    r.onsuccess = () => {
      if (r.result && r.result.t >= c.t) return;
      if (r.result) out.delete(key);
      const os = x.objectStore(c.s);
      if (FILES.includes(c.s)) {
        if (c.d) { const g = os.getKey(c.k); g.onsuccess = () => { if (g.result === undefined) need.set(key, { s: c.s, k: c.k, ...c.d }); }; }
        else { need.delete(key); os.delete(c.k); urlCache.delete(c.k); }
        return;
      }
      touched.push(c);
      if (c.s === 'settings') { const g = os.get('main'); g.onsuccess = () => { c.d = { ...Object.fromEntries(LOCAL_SETTINGS.filter(k => g.result?.[k] !== undefined).map(k => [k, g.result[k]])), ...sharedSettings(c.d), id: 'main' }; os.put(c.d); }; }
      else if (c.d) os.put(c.d);
      else { os.delete(c.k); if (c.s === 'manuals') { const g = x.objectStore('pages').index('manualId').getAllKeys(c.k); g.onsuccess = () => g.result.forEach(k => x.objectStore('pages').delete(k)); } }
    };
    if ((c.t || 0) > meta.seen) meta.seen = c.t;
  }
  // Runs after every read above has queued its writes.
  out.count().onsuccess = () => { out.count().onsuccess = () => { meta.need = [...need.values()]; x.objectStore('syncmeta').put(meta); }; };
  await new Promise((res, rej) => { x.oncomplete = res; x.onerror = x.onabort = () => rej(x.error || Error('Could not save')); });
  for (const c of touched) {
    if (c.s === 'settings') { S.settings = c.d; continue; }
    const a = S[c.s], i = a.findIndex(o => o.id === c.k);
    if (!c.d) { if (i >= 0) a.splice(i, 1); } else if (i >= 0) a[i] = c.d; else a.push(c.d);
  }
  setClock({ seen: meta.seen });
  if (touched.length) changed('*');
  return touched.length;
}
export const refresh = () => changed('*');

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
  // A shop manual zip is hundreds of MB and he has the original file, so it stays out of the backup.
  const zips = S.manuals.filter(m => m.local), zid = new Set(zips.map(m => m.id)), zblob = new Set(zips.map(m => m.blobId));
  out.stores.manuals = out.stores.manuals.filter(m => !zid.has(m.id)); out.stores.pages = out.stores.pages.filter(p => !zid.has(p.manualId));
  const blobs = (await all('blobs')).filter(b => !zblob.has(b.id) && !b.part && !b.parts); let i = 0;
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
    if (m.local || (manualIds && !manualIds.includes(m.id))) continue;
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
  // In a synced garage the restore has to reach the other device too, including what the backup doesn't have.
  const before = []; if (syncCode()) for (const s of SYNCED) if (s !== 'settings') for (const r of await all(s)) if (!(s === 'manuals' ? staysHere(r) : r.local)) before.push({ s, k: r.id });
  await wipe();
  const d = await openDb();
  for (const [s, rows] of Object.entries(data.stores)) {
    if (!STORES.includes(s) || !Array.isArray(rows)) continue;
    await new Promise((res, rej) => { const t = d.transaction(s, 'readwrite'); const os = t.objectStore(s); rows.forEach(r => os.put(r)); t.oncomplete = res; t.onerror = () => rej(t.error); });
  }
  const localBlobs = new Set((data.stores.manuals || []).filter(isOfficial).map(m => m.blobId));
  for (const b of data.blobs || []) { const blob = base64ToBlob(b.data, b.type), local = localBlobs.has(b.id); await putRaw('blobs', { id: b.id, type: b.type, name: b.name, blob, size: blob.size, ...(local ? { local: 1 } : {}) }, { local: true }); }
  await load();
  if (syncCode()) await queueAll(0, before);
  return { vehicles: S.vehicles.length, services: S.services.length, manuals: S.manuals.length, blobs: (data.blobs || []).length };
}

export async function storageInfo() {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const persisted = await navigator.storage?.persisted?.().catch(() => false);
  return { usage: est?.usage || 0, quota: est?.quota || 0, persisted: !!persisted };
}
