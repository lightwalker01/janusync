import test from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { isPublicAddress, publicLookup } from '../src/net/address.js';
import { SourceClient } from '../src/net/client.js';

const client = (answer, hosts) => {
  const calls = [];
  const transport = { send: async (request) => { calls.push({ ...request, url: request.url.href, headers: { ...request.headers } }); return answer(request.url, calls.length); } };
  return { calls, http: new SourceClient({ site: 'https://sito.example', hosts, transport }) };
};
const ok = { status: 200, headers: {}, text: 'ciao' };
const to = (location, status = 302) => ({ status, headers: { location }, text: '' });

test('indirizzi pubblici e privati', () => {
  for (const address of ['8.8.8.8', '2606:4700::1111']) assert.ok(isPublicAddress(address), address);
  for (const address of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1',
    '::ffff:192.168.1.1', '64:ff9b::a00:1', '2002:a00:1::', 'testo']) assert.ok(!isPublicAddress(address), address);
});

test('un nome che porta nella rete locale viene rifiutato', async (t) => {
  let answer = [{ address: '192.168.1.10', family: 4 }];
  t.mock.method(dns, 'lookup', (host, options, callback) => callback(null, answer));
  const lookup = (options) => new Promise((resolve) => publicLookup('x.example', options, (error, ...found) => resolve(error?.message ?? found)));
  assert.equal(await lookup({}), 'indirizzo non pubblico');
  answer = [...answer, { address: '8.8.8.8', family: 4 }];
  assert.deepEqual(await lookup({}), ['8.8.8.8', 4]);
  assert.deepEqual(await lookup({ all: true }), [[answer[1]]]);
});

test('le pagine si leggono solo dagli host previsti, anche dopo un rimando', async () => {
  const { http, calls } = client((url) => (url.pathname === '/via' ? to('https://altrove.example/') : ok), [/\.cdn\.example$/]);
  assert.equal(await http.text('/pagina'), 'ciao');
  assert.equal(await http.text('https://a.cdn.example/x'), 'ciao');
  await assert.rejects(http.text('/via'), /altrove\.example: host non previsto/);
  for (const url of ['https://10.0.0.1/', 'https://[::1]/', 'https://sito.example:8443/', 'https://u:p@sito.example/', 'ftp://sito.example/']) await assert.rejects(http.text(url), /non ammesso/, url);
  assert.equal(calls.length, 3);
});

test('il cookie non segue i rimandi verso altri host e http diventa https', async () => {
  const { http, calls } = client((url) => (url.hostname === 'sito.example' ? to('http://b.example/fine') : ok), ['b.example']);
  await http.text('/', { method: 'POST', body: 'a=1', headers: { cookie: 'sid=1', 'content-type': 'x' } });
  assert.equal(calls[0].headers.cookie, 'sid=1');
  assert.deepEqual([calls[1].url, calls[1].method, calls[1].body, calls[1].headers.cookie], ['https://b.example/fine', 'GET', undefined, undefined]);
});

test('i video si aprono ovunque, ma solo in lettura e senza cookie', async () => {
  const { http } = client(() => ok);
  assert.equal((await http.media('https://qualsiasi.example/v')).text, 'ciao');
  await assert.rejects(http.media('https://x.example/', { headers: { cookie: 'a' } }), /senza cookie/);
  await assert.rejects(http.media('https://x.example/', { method: 'POST' }), /solo in lettura/);
});

test('rimandi infiniti, rifiuti e risposte non valide', async () => {
  await assert.rejects(client(() => to('/ancora')).http.text('/'), /troppi rimandi/);
  await assert.rejects(client(() => ({ ...ok, status: 403 })).http.text('/'), /sito\.example: HTTP 403/);
  await assert.rejects(client(() => ok).http.json('/'), /risposta non valida/);
  assert.equal(await client(() => ({ ...ok, status: 404 })).http.json('/'), null);
});
