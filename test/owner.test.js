import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { leaveRoot } from '../src/owner.js';

const system = (uid) => {
  const calls = [];
  const note = (name) => (value) => calls.push([name, value]);
  return { calls, getuid: () => uid, setgroups: note('setgroups'), setgid: note('setgid'), setuid: note('setuid') };
};

test('senza root, o fuori dall\'immagine Docker, non cambia nulla', () => {
  for (const [uid, user] of [[1000, '1000'], [0, undefined], [0, '']]) {
    const fake = system(uid);
    leaveRoot('/cartella/che/non/esiste', user, fake);
    assert.deepEqual(fake.calls, []);
  }
});

test('da root: la cartella cambia proprietario, poi si lasciano i privilegi', { skip: process.getuid?.() !== 0 && 'serve root' }, () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'janusync-'));
  try {
    writeFileSync(path.join(folder, 'config.json'), '{}');
    const fake = system(0);
    leaveRoot(folder, '1000', fake);
    assert.deepEqual([folder, path.join(folder, 'config.json')].map((file) => statSync(file).uid), [1000, 1000]);
    // Il gruppo prima dell'utente: dopo non sarebbe più permesso.
    assert.deepEqual(fake.calls, [['setgroups', []], ['setgid', 1000], ['setuid', 1000]]);
  } finally { rmSync(folder, { recursive: true }); }
});
