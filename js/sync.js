// Keeps his phone and computer on one garage, through the family's own Cloudflare storage (relay/worker.js).
// Local first: everything is saved on the device straight away, and this sends it on when there's a connection.
// The latest edit of a record wins. Off entirely unless a setup link brought a sync code.
import * as db from './db.js';
import { S } from './db.js';
import { relayBase, relayCode } from './catalog.js';

const PIECE = 1.5e6, MAX_FILE = 60 * PIECE, MAX_RECORD = 9e5, BATCH_BYTES = 9e5, BATCH = 200;
export const timing = { settle: 3000, poll: 60e3, request: 30e3 };

/** What the Settings card shows. */
export const STATE = { on: false, busy: false, last: 0, waiting: 0, files: 0, error: '' };
const subs = new Set(); export const onSync = f => subs.add(f);
const tell = () => subs.forEach(f => { try { f(STATE); } catch { } });
let status = () => null, onFile = async () => { };
/** f() returns this device's health report; g(kind, id) runs when a file arrives. */
export const setHooks = (f, g) => { status = f; onFile = g; };

export const newCode = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(24)))).replace(/\+/g, '-').replace(/\//g, '_');

class SyncError extends Error { constructor(kind, status) { super(kind); this.kind = kind; this.status = status; } }
export async function call(path, { method = 'GET', body, code = db.syncCode() } = {}) {
  let r;
  try { r = await fetch(relayBase().replace(/\/$/, '') + path, { method, body, headers: { Authorization: `Bearer ${relayCode()}.${code}`, ...(body ? { 'Content-Type': typeof body === 'string' ? 'application/json' : 'application/octet-stream' } : {}) }, signal: AbortSignal.timeout?.(timing.request * (body instanceof Blob ? 4 : 1)) }); }
  catch { throw new SyncError('offline'); }
  if (!r.ok) throw new SyncError(r.status === 403 ? 'refused' : r.status === 413 ? 'big' : r.status === 507 ? 'full' : r.status === 404 ? 'missing' : 'server', r.status);
  return r;
}
/** When each of his devices was last used and whether things work there. For the giver's Settings. */
export const health = async code => (await call('/health', { code })).json();

const skip = new Set(); // files too big to sync, or gone from the server: not asked for again until the app reopens
async function fileOut(o) {
  const row = await db.get(o.s, o.k); if (!row) return { gone: true };
  const blob = o.s === 'blobs' ? row.blob : new Blob([JSON.stringify(row)]), n = Math.ceil(blob.size / PIECE);
  if (!blob.size || blob.size > MAX_FILE) return { gone: true };
  for (let i = 0; i < n; i++) await call(`/file/${o.s}.${o.k}/${i}`, { method: 'PUT', body: blob.slice(i * PIECE, (i + 1) * PIECE) });
  return { d: { n, size: blob.size, type: row.type || '', name: row.name || '' } };
}
async function fileIn(f) {
  const parts = []; for (let i = 0; i < f.n; i++) parts.push(await (await call(`/file/${f.s}.${f.k}/${i}`)).arrayBuffer());
  const blob = new Blob(parts, { type: f.type || '' }); if (blob.size !== f.size) throw new SyncError('missing');
  await db.putRaw(f.s, f.s === 'blobs' ? { id: f.k, blob, type: f.type, name: f.name, size: f.size } : JSON.parse(await blob.text()), { local: true });
}

/** One exchange after another until both sides match. */
async function exchange() {
  const meta = await db.syncMeta(); db.setClock({ seen: meta.seen }); let first = true;
  for (let round = 0; round < 500; round++) {
    // A garage this device has never read comes in before anything goes out.
    const box = meta.cursor || !first ? (await db.outbox()).sort((a, b) => a.t - b.t) : [], batch = [], changes = [], drop = []; let size = 0;
    for (const o of box) {
      if (batch.length >= BATCH || size > BATCH_BYTES) break;
      let d = null;
      if (!o.del) {
        if (db.FILES.includes(o.s)) { if (skip.has(o.id)) continue; const r = await fileOut(o); if (r.gone) { drop.push(o); continue; } d = r.d; }
        else { d = await db.get(o.s, o.k); if (!d) { drop.push(o); continue; } if (o.s === 'settings') d = db.sharedSettings(d); }
      }
      const len = d ? JSON.stringify(d).length : 0; if (len > MAX_RECORD) { drop.push(o); note('sync', `a ${o.s} record is too big to sync`); continue; }
      size += len; batch.push(o); changes.push({ s: o.s, k: o.k, t: o.t, d });
    }
    const st = first ? await status() : null;
    const r = await (await call('/sync', { method: 'POST', body: JSON.stringify({ since: meta.cursor, dev: meta.dev, changes, ...(st ? { status: st } : {}) }) })).json();
    db.setClock({ serverNow: r.now });
    for (const x of r.refused || []) note('sync', `a ${x.s} record was refused (${x.why})`);
    if (r.refused?.some(x => x.why === 'full')) throw new SyncError('full');
    await db.sent([...batch, ...drop]);
    meta.cursor = r.seq; const got = await db.applyRemote(r.changes || [], meta);
    if (got) channel?.postMessage('changed');
    if (r.reset) await db.queueAll(2);
    first = false;
    if (!r.more && !(await db.outbox()).some(o => !skip.has(o.id))) break;
  }
  await fetchFiles(meta);
}
async function fetchFiles(meta) {
  for (const f of [...(meta.need || [])]) {
    if (skip.has(f.s + '/' + f.k)) continue;
    STATE.files = meta.need.filter(x => !skip.has(x.s + '/' + x.k)).length; tell();
    try { await fileIn(f); }
    catch (e) { if (e.kind === 'missing') { skip.add(f.s + '/' + f.k); continue; } throw e; } // not there (yet): try again next time the app opens
    meta.need = meta.need.filter(x => x !== f); await db.saveSyncMeta(meta);
    db.refresh(); await onFile(f.s, f.k);
  }
  STATE.files = 0;
}

let running = null, again = false, timer = null, channel = null;
const online = () => navigator.onLine !== false;
/** Runs now, or right after the exchange in progress. Never throws. */
export function syncNow() {
  if (!STATE.on) return Promise.resolve(false);
  if (running) { again = true; return running; }
  clearTimeout(timer);
  running = (async () => {
    let ok = false;
    do {
      again = false; STATE.busy = true; tell();
      try {
        if (!online()) throw new SyncError('offline');
        // Two tabs share one database, so only one of them syncs at a time.
        if (navigator.locks) await navigator.locks.request('garage-sync-' + db.dbName(), exchange); else await exchange();
        STATE.error = ''; STATE.last = Date.now(); ok = true; try { localStorage.setItem('garage-sync-ok', String(STATE.last)); } catch { }
      } catch (e) { ok = false; STATE.error = e.kind || 'server'; if (!e.kind) { console.warn('sync', e); note('sync', e.message); } }
      STATE.waiting = (await db.outbox().catch(() => [])).length;
    } while (again && ok);
    STATE.busy = false; running = null; tell(); return ok;
  })();
  return running;
}

/* ---------- recent errors, for the health report ---------- */
const ERRS = 'garage-errors';
/** Error text can quote what he typed, so quoted parts, links and long strings come out. */
export const scrub = s => String(s || '').replace(/(["'“”`]).*(["'“”`])/gs, '"…"').replace(/https?:\S+/g, '(link)').replace(/[A-Za-z0-9_.-]{24,}/g, '…').slice(0, 140);
export const errors = () => { try { return JSON.parse(localStorage.getItem(ERRS)) || []; } catch { return []; } };
export function note(where, msg) {
  const text = scrub(msg), list = errors(), old = list.find(e => e.where === where && e.msg === text);
  if (old) { old.at = Date.now(); old.n = (old.n || 1) + 1; } else list.push({ at: Date.now(), where, msg: text });
  try { localStorage.setItem(ERRS, JSON.stringify(list.sort((a, b) => b.at - a.at).slice(0, 5))); } catch { }
}

/** Starts syncing if this browser has a code. Waits briefly for the first exchange on a device that has never synced. */
export async function start() {
  if (!db.syncCode() || !relayCode() || !S.ready) return;
  STATE.on = true; try { STATE.last = +localStorage.getItem('garage-sync-ok') || 0; } catch { }
  db.onQueued(() => { clearTimeout(timer); timer = setTimeout(syncNow, timing.settle); });
  if ('BroadcastChannel' in globalThis) { channel = new BroadcastChannel('garage-' + db.dbName()); channel.onmessage = () => db.load(); }
  document.addEventListener('visibilitychange', () => syncNow()); // coming back: fetch; leaving: send
  addEventListener('online', () => syncNow());
  setInterval(() => { if (!document.hidden) syncNow(); }, timing.poll);
  const fresh = !(await db.syncMeta()).cursor, run = syncNow();
  if (fresh) await Promise.race([run, new Promise(r => setTimeout(r, 6000))]);
}
