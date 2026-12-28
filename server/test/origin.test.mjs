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
    assert.equal(createHash('sha256').update(await readFile(new URL(name, dir))).digest('hex'), sha256, `${name} è cambiato: aggiorna origin.json`);
  }
  for (const p of PROVIDERS) assert.ok(files[p.file], p.id);
});

test('nessuna credenziale nei file delle fonti', async () => {
  for (const p of PROVIDERS) {
    const source = await readFile(new URL(p.file, dir), 'utf8');
    assert.doesNotMatch(source, /['"][0-9a-f]{32}['"]/i, `${p.file}: chiave API`);
    assert.doesNotMatch(source, /['"][\w.]*(sid|session|token)=[\w%.-]{8,}/i, `${p.file}: cookie o token`);
  }
});
