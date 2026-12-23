// The manuals relay hands out stored PDFs only with the secret code, and the app asks it only when it has the code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../../relay/worker.js';
import { fetchUrl, OFFICIAL, carFor } from '../../js/catalog.js';

const files = new Map([['Arnold-2018-Ford-Flex-Owners-Manual.pdf', '%PDF-1.4 flex']]);
const asked = [];
const env = {
  CODE: 'family-code-123',
  MANUALS: { async getWithMetadata(k) { asked.push(k); const v = files.get(k); return v ? { value: new Blob([v]).stream(), metadata: { size: v.length } } : { value: null, metadata: null }; } },
};
const APP = 'https://bakerd23.github.io';
const get = (path, { origin = APP, method = 'GET', e = env } = {}) => worker.fetch(new Request('https://garage-relay.example.workers.dev' + path, { method, headers: origin ? { Origin: origin } : {} }), e);

test('hands a stored manual to the app with the right code', async () => {
  const r = await get('/m/Arnold-2018-Ford-Flex-Owners-Manual.pdf?t=family-code-123');
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('access-control-allow-origin'), APP);
  assert.equal(r.headers.get('content-type'), 'application/pdf');
  assert.equal(r.headers.get('content-length'), '13');
  assert.equal(await r.text(), '%PDF-1.4 flex');
  assert.equal((await get('/m/nope.pdf?t=family-code-123')).status, 404);
});

test('refuses a wrong or missing code, odd paths and other methods, without reading storage', async () => {
  asked.length = 0;
  for (const q of ['', '?t=', '?t=family-code-12', '?t=family-code-1234', '?t=FAMILY-CODE-123'])
    assert.equal((await get('/m/Arnold-2018-Ford-Flex-Owners-Manual.pdf' + q)).status, 403, q);
  assert.equal((await get('/m/Arnold-2018-Ford-Flex-Owners-Manual.pdf?t=x', { e: { ...env, CODE: '' } })).status, 403);
  for (const p of ['/m/../secret.pdf?t=family-code-123', '/m/x.html?t=family-code-123', '/other/x.pdf?t=family-code-123', '/m/a%2Fb.pdf?t=family-code-123'])
    assert.equal((await get(p)).status, 404, p);
  assert.equal((await get('/m/x.pdf?t=family-code-123', { method: 'POST' })).status, 405);
  assert.equal((await get('/m/x.pdf', { method: 'OPTIONS' })).status, 204);
  assert.equal(asked.length, 0);
  // Other web pages get no permission to read the answer.
  assert.equal((await get('/m/Arnold-2018-Ford-Flex-Owners-Manual.pdf?t=family-code-123', { origin: 'https://evil.example' })).headers.get('access-control-allow-origin'), null);
});

test('the app uses the relay only when it has the code; every manual has a stored file name; cars match by year, make and model', () => {
  const flex = OFFICIAL.find(e => /Flex/.test(e.title));
  assert.equal(fetchUrl(flex, 'https://r.example/', 'c o/de'), 'https://r.example/m/Arnold-2018-Ford-Flex-Owners-Manual.pdf?t=c%20o%2Fde');
  assert.equal(fetchUrl(flex, 'https://r.example', ''), flex.url);
  for (const e of OFFICIAL) assert.match(e.file, /^[A-Za-z0-9._-]+\.pdf$/);
  assert.equal(new Set(OFFICIAL.map(e => e.file)).size, OFFICIAL.length);
  const cars = [{ id: 'a', name: 'Arnold', year: 2018, make: 'Ford', model: 'Flex' }, { id: 't', name: 'Englewood', year: 2011, make: 'Ford', model: 'Taurus' }];
  assert.equal(carFor(OFFICIAL.find(e => /Taurus/.test(e.title)), cars).id, 't');
  assert.equal(carFor(OFFICIAL.find(e => /Edge/.test(e.title)), cars), null);
});
