import test from 'node:test';
import assert from 'node:assert/strict';
import { film, setup } from './helpers.js';

const MB = 1024 * 1024;
const heap = async () => {
  for (let i = 0; i < 3; i++) { await new Promise(setImmediate); globalThis.gc(); }
  return process.memoryUsage().heapUsed;
};

test('migliaia di ricerche non fanno crescere la memoria', { skip: !globalThis.gc && 'serve --expose-gc' }, async (t) => {
  const { search, net, log } = setup();
  const run = async (from, count) => {
    for (let id = from; id < from + count; id++) await search.all(film(String(id)), 5000);
    net.calls.length = log.length = 0;
  };
  await run(1000, 500);
  const before = await heap();
  await run(10_000, 3000);
  const growth = (await heap()) - before;
  t.diagnostic(`crescita: ${(growth / MB).toFixed(2)} MB`);
  assert.ok(growth < 2 * MB, `cresciuta di ${(growth / MB).toFixed(1)} MB`);
});
