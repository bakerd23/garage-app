// The sync service: who may use it, which edit wins, deletes, files, paging, limits, and what the health report holds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeCloud } from '../cloud.js';
import { LIMITS } from '../../relay/worker.js';

const A = 'A'.repeat(32), B = 'B'.repeat(32), APP = 'https://bakerd23.github.io';
const client = (cloud, garage = A, code = 'family-code') => async (path, { method = 'GET', body, origin = APP, auth = `Bearer ${code}.${garage}` } = {}) => {
  const r = await cloud.fetch(new Request('https://r.example' + path, { method, headers: { ...(origin ? { Origin: origin } : {}), ...(auth ? { Authorization: auth } : {}) }, body: body && !(body instanceof Uint8Array) ? JSON.stringify(body) : body }));
  return { status: r.status, headers: r.headers, json: async () => r.json(), buf: async () => new Uint8Array(await r.arrayBuffer()) };
};
const sync = async (c, since, dev, changes = [], status) => (await c('/sync', { method: 'POST', body: { since, dev, changes, status } })).json();
const rec = (k, t, d, s = 'tools') => ({ s, k, t, d });

test('nothing happens without the family code and a proper sync code', async () => {
  const cloud = makeCloud(), body = { since: 0, dev: 'x', changes: [] };
  for (const auth of ['', 'Bearer ', 'Bearer ' + A, `Bearer wrong.${A}`, `Bearer .${A}`, 'Bearer family-code.', 'Bearer family-code.short', `Bearer family-code.${A}!`])
    assert.equal((await client(cloud)('/sync', { method: 'POST', body, auth })).status, 403, auth);
  assert.equal(cloud.garages.size, 0, 'no storage was touched');
  assert.equal((await client(cloud)('/sync', { method: 'POST', body, origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null);
  const pre = await client(cloud)('/sync', { method: 'OPTIONS', auth: '' });
  assert.equal(pre.status, 204); assert.match(pre.headers.get('access-control-allow-headers'), /authorization/);
  assert.equal((await client(cloud)('/garage', { method: 'DELETE' })).status, 403, 'a real garage cannot be erased from outside');
});

test('edits reach the other device, the latest wins, and garages are separate', async () => {
  const cloud = makeCloud(), a = client(cloud), now = Date.now();
  const r1 = await sync(a, 0, 'phone', [rec('t1', now - 100, { id: 't1', name: 'Meter' })]);
  assert.deepEqual(r1.changes.map(c => c.k), ['t1']);
  const r2 = await sync(a, 0, 'pc'); assert.equal(r2.changes[0].d.name, 'Meter');
  // An older edit from the PC loses, and the PC is told what won.
  const r3 = await sync(a, r2.seq, 'pc', [rec('t1', now - 200, { id: 't1', name: 'Old' })]);
  assert.equal(r3.changes[0].d.name, 'Meter'); assert.equal((await sync(a, r1.seq, 'phone')).changes.length, 0);
  // A newer one wins, the phone hears of it, and the PC doesn't get its own edit back.
  const r4 = await sync(a, r3.seq, 'pc', [rec('t1', now - 50, { id: 't1', name: 'New' })]); assert.equal(r4.changes.length, 0);
  assert.equal((await sync(a, r1.seq, 'phone')).changes[0].d.name, 'New');
  const gone = await sync(a, r4.seq, 'pc', [rec('t1', now, null)]);
  assert.deepEqual((await sync(a, r4.seq, 'phone')).changes, [{ s: 'tools', k: 't1', t: now, d: null }]); assert.ok(gone.seq > r4.seq);
  assert.deepEqual((await sync(client(cloud, B), 0, 'x')).changes, []);
});

test('a clock set far ahead cannot win for good; bad and oversized records are refused, the rest go through', async () => {
  const cloud = makeCloud(), a = client(cloud), now = Date.now();
  await sync(a, 0, 'phone', [rec('t1', now + 4e10, { n: 1 })]);
  assert.ok((await sync(a, 0, 'pc')).changes[0].t <= Date.now() + 3e5);
  const r = await sync(a, 0, 'pc', [rec('big', now, { x: 'x'.repeat(LIMITS.record) }), rec('', now, {}), { s: 'DROP TABLE', k: 'a', t: 1, d: {} }, null, rec('ok', now, { n: 2 })]);
  assert.deepEqual(r.refused.map(x => x.why), ['big', 'bad', 'bad', 'bad']); assert.ok(r.changes.some(c => c.k === 'ok'));
  assert.equal((await a('/sync', { method: 'POST', body: { since: 0, dev: 'pc', changes: Array(LIMITS.changes + 1).fill(rec('x', 1, {})) } })).status, 400);
  assert.equal((await a('/sync', { method: 'POST', body: new Uint8Array(LIMITS.body + 1) })).status, 413);
});

test('a big garage comes down in pages, each change once; a lost garage asks for everything again', async () => {
  const cloud = makeCloud(), a = client(cloud), now = Date.now(), pad = 'x'.repeat(5e4);
  for (let b = 0; b < 3; b++) await sync(a, 0, 'phone', [...Array(20)].map((_, i) => rec(`r${b}-${i}`, now, { pad })));
  let since = 0, more = true, seen = [], pages = 0; while (more) { const r = await sync(a, since, 'pc'); seen.push(...r.changes.map(c => c.k)); since = r.seq; more = r.more; pages++; }
  assert.equal(seen.length, 60); assert.equal(new Set(seen).size, 60); assert.ok(pages > 2);
  assert.equal((await sync(client(cloud, B), 999, 'pc')).reset, true);
});

test('files are stored in pieces, refused when too big, and go when their record is deleted', async () => {
  const cloud = makeCloud(), a = client(cloud), p = new Uint8Array(1e5).map((_, i) => i % 251);
  assert.equal((await a('/file/blobs.b1/0', { method: 'PUT', body: p })).status, 200);
  assert.deepEqual(await (await a('/file/blobs.b1/0')).buf(), p);
  assert.equal((await client(cloud, B)('/file/blobs.b1/0')).status, 404, 'another garage cannot read it');
  assert.equal((await a('/file/blobs.b1/0', { method: 'PUT', body: new Uint8Array(LIMITS.piece + 1) })).status, 413);
  assert.equal((await a('/file/blobs.b1/' + LIMITS.pieces, { method: 'PUT', body: p })).status, 413);
  await sync(a, 0, 'phone', [rec('b1', Date.now() - 5, { n: 1 }, 'blobs')]); await sync(a, 0, 'phone', [rec('b1', Date.now(), null, 'blobs')]);
  assert.equal((await a('/file/blobs.b1/0')).status, 404);
});

test('health lists devices and their status; test garages can be erased', async () => {
  const cloud = makeCloud(), t = client(cloud, 'test-' + A);
  await sync(t, 0, 'phone', [rec('t1', 5, { secret: 'my car' })], { kind: 'iPhone' });
  await sync(t, 0, 'pc', [], { pad: 'x'.repeat(LIMITS.status) }); // too long: ignored
  const h = await (await t('/health')).json();
  assert.deepEqual(h.devices.map(d => [d.id, d.status]), [['phone', { kind: 'iPhone' }]]); assert.equal(h.records, 1); assert.ok(!JSON.stringify(h).includes('my car'));
  assert.equal((await t('/garage', { method: 'DELETE' })).status, 200); assert.equal((await (await t('/health')).json()).records, 0);
});
