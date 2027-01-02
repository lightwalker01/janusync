import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

test('changelog: la versione in package.json è la prima, con titolo e note', () => {
  const root = new URL('../', import.meta.url);
  const { version } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
  const first = readFileSync(new URL('CHANGELOG.md', root), 'utf8').match(/^## .+$/m)[0];
  assert.match(first, new RegExp(`^## v${version.replaceAll('.', '\\.')}: \\S`));
  const [title, ...notes] = execFileSync(fileURLToPath(new URL('.github/scripts/note.sh', root)), { cwd: root, encoding: 'utf8' }).split('\n');
  assert.equal(`## ${title}`, first);
  assert.ok(notes.join('').trim());
});
