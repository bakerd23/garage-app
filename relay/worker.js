// Cloudflare Worker behind the garage app. Two jobs, both for one family and both behind secrets:
//
// 1. Owner's manuals. The PDFs are the automakers' free official manuals, kept in this account's private KV
//    storage (Ford's server doesn't let web apps download them). A file is handed out only with the family code.
//      GET /m/<file>.pdf?t=<code>
//
// 2. Sync. His phone and computer keep one garage in step, and this copy is the backup. Each garage is one
//    Durable Object with its own SQLite database, found by the hash of its sync code.
//      Authorization: Bearer <code>.<sync code>
//      POST /sync                {since, dev, changes: [{s, k, t, d}], status?} -> {seq, more, changes, now}
//      PUT|GET /file/<id>/<n>    one piece of a photo, PDF or saved log
//      GET /health               when each device was last seen and whether things work there (never any content)
//      DELETE /garage            only for codes that start with "test-"
//    A change is a whole record. The latest edit (t) wins; d null means deleted, and is kept so other devices hear of it.
//
// Bindings: MANUALS (KV namespace), GARAGE (Durable Object), CODE (secret). A sync code is made in the app and
// lives only in the setup link and on his devices; it is never logged here.

const APP_ORIGINS = ['https://bakerd23.github.io'];
const allowed = o => APP_ORIGINS.includes(o) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(o || '');

export const LIMITS = {
  body: 4e6,          // one sync request
  record: 1e6,        // one record
  changes: 500,       // records per request
  page: 1e6,          // bytes of records sent back per request
  piece: 1.6e6,       // one piece of a file (a SQLite row holds at most 2 MB)
  pieces: 64,         // so a file is at most about 100 MB
  total: 900e6,       // one garage; the free plan allows 1 GB per object
  status: 4000,
  devices: 20,
};

/** Compares two strings in time that doesn't depend on where they differ. */
function same(a, b) {
  a = String(a || ''); b = String(b || '');
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0 && a.length > 0;
}

export default {
  async fetch(req, env) {
    const origin = req.headers.get('Origin');
    const cors = allowed(origin) ? { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin' } : {};
    const say = (text, status) => new Response(text, { status, headers: cors });
    const url = new URL(req.url), sync = /^\/(sync|health|garage|file\/[A-Za-z]+\.[A-Za-z0-9_-]{1,80}\/\d{1,3})$/.test(url.pathname);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': sync ? 'GET, POST, PUT, DELETE' : 'GET', ...(sync ? { 'Access-Control-Allow-Headers': 'authorization, content-type' } : {}), 'Access-Control-Max-Age': '86400' } });
    if (sync) return syncRequest(req, env, url, cors, say);
    if (req.method !== 'GET') return say('Only GET', 405);
    if (url.pathname === '/') return say('Garage manuals. Nothing to see here.', 200);
    const m = url.pathname.match(/^\/m\/([A-Za-z0-9._-]+\.pdf)$/);
    if (!m) return say('Not found', 404);
    if (!env.CODE || !same(url.searchParams.get('t'), env.CODE)) return say('Not allowed', 403);
    const { value, metadata } = await env.MANUALS.getWithMetadata(m[1], { type: 'stream' });
    if (!value) return say('Not found', 404);
    const h = new Headers(cors);
    h.set('Content-Type', 'application/pdf');
    if (metadata?.size) h.set('Content-Length', String(metadata.size));
    h.set('Cache-Control', 'private, max-age=86400');
    return new Response(value, { status: 200, headers: h });
  },
};

async function syncRequest(req, env, url, cors, say) {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer /, ''), dot = token.lastIndexOf('.');
  const code = token.slice(0, Math.max(0, dot)), garage = token.slice(dot + 1);
  // The family code is checked first, so nobody else can create a garage or even reach the storage.
  if (dot < 0 || !env.CODE || !same(code, env.CODE) || !/^[A-Za-z0-9_-]{22,64}$/.test(garage)) return say('Not allowed', 403);
  if (+(req.headers.get('Content-Length') || 0) > LIMITS.body) return say('Too big', 413);
  if (url.pathname === '/garage' && !garage.startsWith('test-')) return say('Not allowed', 403);
  const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('garage:' + garage)))].map(b => b.toString(16).padStart(2, '0')).join('');
  const body = req.method === 'GET' || req.method === 'DELETE' ? undefined : await req.arrayBuffer();
  if (body && body.byteLength > LIMITS.body) return say('Too big', 413);
  const r = await env.GARAGE.get(env.GARAGE.idFromName(hash)).fetch('https://garage' + url.pathname, { method: req.method, body });
  const h = new Headers(cors); h.set('Content-Type', r.headers.get('Content-Type') || 'text/plain'); h.set('Cache-Control', 'no-store');
  return new Response(r.body, { status: r.status, headers: h });
}

/** One garage: its records, its files in pieces, and the last status from each device. */
export class Garage {
  constructor(ctx) {
    this.ctx = ctx; this.sql = ctx.storage.sql; this.setup();
  }
  setup() {
    this.sql.exec('CREATE TABLE IF NOT EXISTS rec (s TEXT NOT NULL, k TEXT NOT NULL, t INTEGER NOT NULL, q INTEGER NOT NULL, dev TEXT, d TEXT, PRIMARY KEY (s, k))');
    this.sql.exec('CREATE UNIQUE INDEX IF NOT EXISTS rec_q ON rec (q)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS piece (f TEXT NOT NULL, n INTEGER NOT NULL, b BLOB NOT NULL, PRIMARY KEY (f, n))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS dev (id TEXT PRIMARY KEY, first INTEGER, seen INTEGER, st TEXT)');
  }
  rows(q, ...a) { return [...this.sql.exec(q, ...a)]; }
  async fetch(req) {
    const path = new URL(req.url).pathname, json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json' } });
    try {
      if (path === '/sync' && req.method === 'POST') { let b; try { b = await req.json(); } catch { return json({ error: 'bad json' }, 400); } return this.sync(b, json); }
      if (path === '/health' && req.method === 'GET') return json({ now: Date.now(), devices: this.rows('SELECT id, first, seen, st FROM dev ORDER BY seen DESC').map(d => ({ id: d.id, first: d.first, seen: d.seen, status: d.st ? JSON.parse(d.st) : null })), records: this.rows('SELECT COUNT(*) AS n FROM rec WHERE d IS NOT NULL')[0].n, bytes: this.sql.databaseSize });
      if (path === '/garage' && req.method === 'DELETE') { for (const t of ['rec', 'piece', 'dev']) this.sql.exec('DELETE FROM ' + t); return json({ ok: true }); }
      const m = path.match(/^\/file\/([^/]+)\/(\d+)$/);
      if (m) {
        const n = +m[2];
        if (req.method === 'GET') { const r = this.rows('SELECT b FROM piece WHERE f = ? AND n = ?', m[1], n)[0]; return r ? new Response(r.b, { headers: { 'Content-Type': 'application/octet-stream' } }) : json({ error: 'not here' }, 404); }
        if (req.method === 'PUT') {
          const b = await req.arrayBuffer();
          if (n >= LIMITS.pieces || !b.byteLength || b.byteLength > LIMITS.piece) return json({ error: 'too big' }, 413);
          if (this.sql.databaseSize + b.byteLength > LIMITS.total) return json({ error: 'full' }, 507);
          this.sql.exec('INSERT INTO piece (f, n, b) VALUES (?, ?, ?) ON CONFLICT (f, n) DO UPDATE SET b = excluded.b', m[1], n, b);
          return json({ ok: true });
        }
      }
      return json({ error: 'no such thing' }, 405);
    } catch (e) { return json({ error: 'storage' }, 500); }
  }
  sync(b, json) {
    const now = Date.now(), dev = String(b?.dev || '').slice(0, 40), changes = Array.isArray(b?.changes) ? b.changes : [];
    if (!dev || changes.length > LIMITS.changes) return json({ error: 'bad request' }, 400);
    const refused = [], out = [];
    let since = Math.max(0, Math.floor(+b.since) || 0), reset = false, more = false;
    this.ctx.storage.transactionSync(() => {
      let q = this.rows('SELECT MAX(q) AS q FROM rec')[0].q || 0;
      // A device that has seen more than this garage holds: the storage was lost, so ask it for everything it has.
      if (since > q) { since = 0; reset = true; }
      const full = this.sql.databaseSize > LIMITS.total;
      for (const c of changes) {
        const s = String(c?.s || ''), k = String(c?.k || ''), d = c?.d == null ? null : JSON.stringify(c.d), bad = !/^[a-z]{2,20}$/.test(s) || !k || k.length > 100;
        if (bad || (d && (d.length > LIMITS.record || full))) { refused.push({ s, k, why: bad ? 'bad' : full ? 'full' : 'big' }); continue; }
        const t = Math.min(Math.max(1, Math.floor(+c.t) || 1), now + 3e5); // a clock set to next year can't win forever
        const cur = this.rows('SELECT t, dev FROM rec WHERE s = ? AND k = ?', s, k)[0];
        // Newer here: keep it, and send it back so the device that lost sees the winner.
        if (cur && cur.t >= t) { if (cur.dev !== dev || cur.t > t) { const r = this.rows('SELECT s, k, t, d FROM rec WHERE s = ? AND k = ?', s, k)[0]; out.push({ ...r, d: r.d == null ? null : JSON.parse(r.d) }); } continue; }
        this.sql.exec('INSERT INTO rec (s, k, t, q, dev, d) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (s, k) DO UPDATE SET t = excluded.t, q = excluded.q, dev = excluded.dev, d = excluded.d', s, k, t, ++q, dev, d);
        if (d == null) this.sql.exec('DELETE FROM piece WHERE f = ?', s + '.' + k);
      }
      const d = this.rows('SELECT seen, st FROM dev WHERE id = ?', dev)[0], st = b.status ? JSON.stringify(b.status) : null;
      if (st && st.length <= LIMITS.status && (!d || d.st !== st)) {
        this.sql.exec('INSERT INTO dev (id, first, seen, st) VALUES (?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET seen = excluded.seen, st = excluded.st', dev, now, now, st);
        this.sql.exec('DELETE FROM dev WHERE id NOT IN (SELECT id FROM dev ORDER BY seen DESC LIMIT ?)', LIMITS.devices);
      } else if (d && now - d.seen > 3e5) this.sql.exec('UPDATE dev SET seen = ? WHERE id = ?', now, dev);
    });
    // Everything newer than the device has seen, except its own changes coming back (a new or wiped device starts from 0 and gets all).
    let seq = since, size = 0;
    for (const r of this.sql.exec('SELECT s, k, t, q, dev, d FROM rec WHERE q > ? ORDER BY q', since)) {
      if (size > LIMITS.page) { more = true; break; }
      seq = r.q; if (since && r.dev === dev) continue;
      size += (r.d?.length || 0) + 80; out.push({ s: r.s, k: r.k, t: r.t, d: r.d == null ? null : JSON.parse(r.d) });
    }
    return json({ seq, more, changes: out, refused, now, ...(reset ? { reset: true } : {}) });
  }
}
