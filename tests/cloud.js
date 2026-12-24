// Runs the real relay/worker.js in Node: node:sqlite stands in for a Durable Object's database.
import { DatabaseSync } from 'node:sqlite';
import worker, { Garage } from '../relay/worker.js';

export function makeCloud(CODE = 'family-code') {
  const garages = new Map(), log = [];
  const open = name => {
    if (!garages.has(name)) {
      const db = new DatabaseSync(':memory:');
      const sql = {
        exec(q, ...a) { const s = db.prepare(q); const args = a.map(x => x instanceof ArrayBuffer ? new Uint8Array(x) : x === undefined ? null : x); return /^\s*SELECT/i.test(q) ? s.all(...args) : (s.run(...args), []); },
        get databaseSize() { return db.prepare('PRAGMA page_count').get().page_count * 4096; },
      };
      const g = new Garage({ storage: { sql, transactionSync(f) { db.exec('BEGIN'); try { const r = f(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } } } });
      garages.set(name, { g, db });
    }
    return garages.get(name);
  };
  const env = { CODE, MANUALS: { async getWithMetadata() { return { value: null }; } }, GARAGE: { idFromName: n => n, get: n => ({ fetch: (u, i) => open(n).g.fetch(new Request(u, i)) }) } };
  return { env, garages, log, fetch: async req => { log.push(req.method + ' ' + new URL(req.url).pathname); return worker.fetch(req, env); } };
}
/** Sends a browser context's requests to the relay's address into the cloud above. */
export async function hostCloud(target, cloud) {
  await target.route(/workers\.dev\/(sync|health|garage|file)/, async route => {
    const r = route.request(), res = await cloud.fetch(new Request(r.url(), { method: r.method(), headers: r.headers(), body: ['GET', 'OPTIONS', 'DELETE'].includes(r.method()) ? undefined : r.postDataBuffer() }));
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
}
