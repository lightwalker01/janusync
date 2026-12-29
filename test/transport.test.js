import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { MAX_BYTES, Transport } from '../src/net/transport.js';

// Certificato di prova creato al volo: nel repository non ci sono chiavi, neanche finte.
const pem = execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '1',
  '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost', '-keyout', '-', '-out', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
let server, base, connections = 0;
const transport = new Transport({ ca: pem, lookup: (host, options, done) => (options.all ? done(null, [{ address: '127.0.0.1', family: 4 }]) : done(null, '127.0.0.1', 4)) });
const send = (path, options) => transport.send({ url: new URL(path, base), ...options });

before(async () => {
  const pages = {
    '/gzip': (_, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync('perché')),
    '/br': (_, res) => res.writeHead(200, { 'content-encoding': 'br' }).end(zlib.brotliCompressSync('perché')),
    '/rotto': (_, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end('non è gzip'),
    '/bomba': (_, res) => res.writeHead(200, { 'content-encoding': 'gzip' }).end(zlib.gzipSync(Buffer.alloc(MAX_BYTES * 4))),
    '/tronco': (_, res) => { res.writeHead(200, { 'content-length': 100 }).write('a'); setTimeout(() => res.destroy(), 20); },
    '/fermo': () => {},
    '/enorme': (_, res) => { res.writeHead(206, { 'content-range': 'bytes 0-0/9' }); res.write(Buffer.alloc(1000)); },
    '/eco': (req, res) => { let body = ''; req.on('data', (chunk) => { body += chunk; }).on('end', () => res.end(`${req.method} ${body}`)); },
  };
  server = https.createServer({ key: pem, cert: pem }, (req, res) => pages[req.url](req, res)).on('secureConnection', () => { connections++; });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `https://localhost:${server.address().port}`;
});
after(() => { transport.close(); server.close(); server.closeAllConnections(); });

test('legge risposte compresse e riusa la connessione', async () => {
  for (const path of ['/gzip', '/br', '/gzip']) assert.equal((await send(path)).text, 'perché');
  assert.equal((await send('/eco', { method: 'POST', body: 'è' })).text, 'POST è');
  assert.equal(connections, 1);
});

test('con headOnly non scarica il file', async () => {
  const { status, headers, text } = await send('/enorme', { headOnly: true });
  assert.deepEqual([status, headers['content-range'], text], [206, 'bytes 0-0/9', '']);
});

test('risposte rovinate, troncate, troppo grandi o ferme sono errori', async () => {
  await assert.rejects(send('/rotto'), /header/);
  await assert.rejects(send('/bomba'), /troppo grande/);
  await assert.rejects(send('/tronco'), /aborted|hang up/);
  await assert.rejects(send('/fermo', { signal: AbortSignal.timeout(50) }), /abort/i);
});
