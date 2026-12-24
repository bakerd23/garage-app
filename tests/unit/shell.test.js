// The app shell is served from the phone's own copy, so a changed file only reaches him if sw.js changes too.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const read = f => readFileSync(new URL('../../' + f, import.meta.url));
const sw = read('sw.js').toString(), list = [...sw.match(/const SHELL = \[([\s\S]*?)\];/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);

test('every app file is in the offline shell, and the version was bumped with it', () => {
  for (const f of readdirSync(new URL('../../js/', import.meta.url))) assert.ok(list.includes('js/' + f), 'js/' + f + ' is missing from SHELL in sw.js');
  const h = createHash('sha256'); for (const f of list.filter(f => f !== './')) { h.update(f); h.update(/\.(png)$/.test(f) ? read(f) : read(f).toString().replace(/\r\n/g, '\n')); }
  const hash = h.digest('hex').slice(0, 12), have = /SHELL_HASH = '(\w*)'/.exec(sw)[1];
  assert.equal(have, hash, `App files changed. In sw.js set SHELL_HASH = '${hash}', and if the current VERSION is already live, bump it (and APP_VERSION in js/app.js).`);
  assert.equal(/VERSION = 'garage-v(\d+)'/.exec(sw)[1], /APP_VERSION = (\d+)/.exec(read('js/app.js').toString())[1]);
});
