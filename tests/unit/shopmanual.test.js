// Shop manual zips (js/shopmanual.js) and the check of answers against opened pages (js/verify.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeZip, SHOP_FILES } from '../zip.js';
import { readZipPages, openZip, rankPages, excerpt } from '../../js/shopmanual.js';
import { verify, challenges } from '../../js/verify.js';

const blob = new Blob([makeZip(SHOP_FILES)]);
test('reads pages, keeps table rows and links, skips copies', async () => {
  const p = await readZipPages(blob); assert.deepEqual(p.map(x => x[0]), [10, 20, 30]);
  assert.match(p[0][1], /TORQUE SPECIFICATIONS \[page 30\]/); assert.match(p[2][1], /Crankshaft Gizmo Damper & Hub \| 61 \| 45 \| -/); assert.doesNotMatch(p[0][1], /__ran|foot/);
  assert.ok((await openZip(blob)).has('images/fig.png'));
});
test('bad files are refused in plain words', async () => {
  await assert.rejects(readZipPages(new Blob(['not a zip at all, just text'])), /not a complete zip/);
  await assert.rejects(readZipPages(new Blob([makeZip({ 'a/b.txt': 'x' })])), /No manual pages/);
});
test('search puts the right page first', async () => {
  const p = await readZipPages(blob);
  assert.equal(rankPages(p, 'camshaft widget cap torque')[0].page, 30); assert.equal(rankPages(p, 'remove gizmo damper')[0].page, 10); assert.deepEqual(rankPages(p, 'the and'), []);
  const long = 'T\nP\n' + 'filler line\n'.repeat(900) + 'Widget cap | 7.5\n'; assert.match(excerpt(long, 'widget cap', 800), /Widget cap \| 7\.5/); assert.ok(excerpt(long, 'widget cap', 800).length < 950);
});
test('figures are checked by value, unit and subject', async () => {
  const p = (await readZipPages(blob)).map(([page, text]) => ({ manualId: 'z', page, text, shop: true })), un = t => verify(t, p).unverified.map(x => x.label);
  assert.deepEqual(un('Camshaft widget cap: **66 in-lbs (7.5 N·m)**'), []);
  assert.deepEqual(un('Crankshaft damper: 45 ft-lb'), []);
  assert.deepEqual(un('Crankshaft damper: 22 ft-lb'), ['22 ft-lb']);
  assert.deepEqual(un('Crankshaft damper: 45 in-lbs'), ['45 in-lbs'], 'right number, wrong unit');
  assert.deepEqual(un('Camshaft widget cap: 45 ft-lb'), ['45 ft-lb'], 'right number, wrong part');
  assert.deepEqual(un('The crankshaft bolt takes a **24mm** socket'), ['24mm']);
  assert.deepEqual(un('Use special tool 12345-1 on the damper.'), []); assert.deepEqual(un('Use special tool 12345-2 on the damper.'), ['12345-2']);
  assert.match(verify('| Damper | 22 ft-lb |', p).text, /22 ft-lb \[\[unverified\]\] \|$/);
});
test('citations to unopened pages come out, and uncalled-for credit is noticed', () => {
  const p = [{ manualId: 'z', page: 30, text: 'x', shop: false }];
  const r = verify('A [[m:z:30]] B [[m:z:31]] C [[m:z:5]]', p, { known: new Set(['z:5']) }); assert.equal(r.text, 'A [[m:z:30]] B C [[m:z:5]]'); assert.equal(r.badCites, 1);
  assert.equal(verify('That size comes from the Factory Service Manual (FSM).', p).credit, true);
  assert.equal(verify('I do not have the factory service manual.', p).credit, false);
  assert.equal(verify('The service manual gives it.', [{ ...p[0], shop: true }]).credit, false);
});
test('doubts are recognised', () => {
  for (const q of ['What is your source for this socket size?', 'Please confirm. Other sources say 27mm.', 'So you have access to the service manual?', 'It was too small for the crankshaft.', 'That is wrong']) assert.ok(challenges(q), q);
  for (const q of ['What oil does it take?', 'Is the left bank harder?', 'Plan a brake job']) assert.ok(!challenges(q), q);
});
