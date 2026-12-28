import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { PROVIDERS } from '../registry.mjs';

const dir = new URL('../../providers/', import.meta.url);

test('le fonti riprese da PriSynx corrispondono a origin.json', async () => {
  const { files } = JSON.parse(await readFile(new URL('origin.json', dir), 'utf8'));
  assert.deepEqual((await readdir(dir)).filter((f) => f.endsWith('.js')).sort(), Object.keys(files).sort());
  for (const [name, { sha256 }] of Object.entries(files)) {
    assert.equal(createHash('sha256').update(await readFile(new URL(name, dir))).digest('hex'), sha256, `${name} è stato modificato`);
  }
  for (const p of PROVIDERS) assert.ok(files[p.file], p.id);
});
