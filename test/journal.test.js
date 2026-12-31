import test from 'node:test';
import assert from 'node:assert/strict';
import { Journal, logged } from '../src/journal.js';

const journalWith = (...secrets) => new Journal({ secrets: () => secrets, write: () => {} });
const texts = (journal) => journal.list().map(({ level, text }) => `${level} ${text}`);

test('log: degli indirizzi resta il server, i valori riservati si coprono ovunque', () => {
  const journal = journalWith('chiave-segreta', 'ab', undefined);
  journal.info('apro https://cdn.example/v/permesso/film.mp4?t=1#x, poi (http://nome:parola@casa.home:7860/a)');
  journal.error(new Error('rifiutata chiave-segreta e chiave-segreta').stack.split('\n')[0]);
  journal.warning('abaco');
  assert.deepEqual(texts(journal), ['info apro https://cdn.example/… poi (http://casa.home:7860/…)', 'error Error: rifiutata ••• e •••', 'warning abaco']);
});

test('log: numero e lunghezza delle righe hanno un limite', () => {
  const journal = journalWith();
  for (let i = 0; i < 1100; i++) journal.info(`${i} ${'x'.repeat(5000)}`);
  const lines = journal.list();
  assert.deepEqual([lines.length, lines[0].text.slice(0, 4), lines[0].text.length], [1000, '100 ', 2000]);
  assert.equal(journal.list(lines.at(-3).id).length, 2);
});

test('log: una riga per richiesta; il percorso solo per i siti conosciuti', async () => {
  const journal = journalWith();
  const answers = [{ status: 200 }, { status: 404 }, { status: 403 }];
  const transport = logged({ send: async () => answers.shift() ?? Promise.reject(Object.assign(new Error('x'), { code: 'ECONNRESET' })) }, journal);
  const url = new URL('https://sito.example/film/1?chiave=2');
  await transport.send({ url, named: true });
  await transport.send({ url });
  await transport.send({ url, method: 'POST' });
  await assert.rejects(transport.send({ url }), { code: 'ECONNRESET' });
  assert.deepEqual(texts(journal).map((text) => text.replace(/\d+ ms/, 'N ms')), [
    'info GET sito.example/film/1: HTTP 200, N ms', 'info GET sito.example: HTTP 404, N ms', 'warning POST sito.example: HTTP 403, N ms', 'warning GET sito.example: ECONNRESET, N ms',
  ]);
});
