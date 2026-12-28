import test from 'node:test';
import assert from 'node:assert/strict';
import { createGuard, httpsTransport, isPublicAddress } from '../guard.mjs';
import { providerById } from '../registry.mjs';
import { fakeInternet } from './fixtures/sites.mjs';

const domains = { vixsrc: 'https://vixsrc.to', altadefinizione: 'https://altastreaming.duckdns.org', guardoserie: 'https://guardoseries.autos', raiplay: 'https://www.raiplay.it' };
const guardFor = (id, extra = {}, net = fakeInternet()) => ({ ...createGuard(providerById(id), { domains, tmdbKey: '0123456789abcdef0123456789abcdef', transport: net.transport, ...extra }), net });

test('riconosce gli indirizzi non pubblici', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.10', '172.20.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1', '::ffff:192.168.1.1', '2002:c0a8:101::1', 'x']) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
  for (const ip of ['1.1.1.1', '104.16.0.1', '2606:4700::1111']) assert.equal(isPublicAddress(ip), true, ip);
});

test('rifiuta il collegamento se il nome porta alla rete locale', async () => {
  await assert.rejects(httpsTransport({ url: new URL('https://localhost/'), method: 'GET', headers: {}, timeoutMs: 2000 }), /non pubblico/);
});

test('ferma host imprevisti, server esclusi, IP diretti e porte insolite', async () => {
  const g = guardFor('vixsrc');
  for (const url of ['https://example.com/', 'https://autosync.stremio-italia.eu/x', 'https://a.workers.dev/', 'https://130.110.69.25/', 'https://[::1]/', 'https://vixsrc.to:8443/', 'https://u:p@vixsrc.to/', 'file:///etc/passwd']) {
    await assert.rejects(g.fetch(url), undefined, url);
  }
  assert.deepEqual(g.net.calls, []);
  assert.equal(g.report.blocked.get('autosync.stremio-italia.eu'), 'server di terzi escluso');
});

test('i server esclusi restano tali anche come host dei video', async () => {
  const g = guardFor('guardoserie');
  await g.fetch('https://uqload.vc/dl', { method: 'POST', body: 'x' });
  await assert.rejects(g.fetch('https://x.workers.dev/v.m3u8'), /escluso/);
});

test('controlla anche i rimandi', async () => {
  const g = guardFor('vixsrc', {}, fakeInternet({ 'vixsrc.to': () => ({ status: 302, headers: { location: 'https://altrove.example/' }, text: '' }) }));
  await assert.rejects(g.fetch('https://vixsrc.to/'), /non previsto/);
  assert.deepEqual(g.net.hosts(), ['vixsrc.to']);
});

test('TMDB solo con la chiave dell\'utente', async () => {
  const g = guardFor('vixsrc');
  await assert.rejects(g.fetch('https://api.themoviedb.org/3/movie/27205?api_key=altrui'), /chiave TMDB/);
  assert.equal((await g.fetch('https://api.themoviedb.org/3/movie/27205?api_key=0123456789abcdef0123456789abcdef')).status, 200);
});

test('le liste domini altrui sono sostituite senza uscire in rete', async () => {
  const g = guardFor('guardoserie');
  const [list] = Object.keys(providerById('guardoserie').lists);
  assert.deepEqual(JSON.parse((await g.fetch(`${list}?_=1`)).text), { guardoserie: 'guardoseries.autos' });
  assert.deepEqual(g.net.calls, []);
});

test('passa solo il cookie dell\'utente, e solo al sito', async () => {
  const g = guardFor('altadefinizione', { cookie: 'sid=mio' });
  await assert.rejects(g.fetch('https://altastreaming.duckdns.org/a', { headers: { Cookie: 'sid=altrui' } }), /cookie/);
  await g.fetch('https://altastreaming.duckdns.org/a', { headers: { Cookie: 'sid=mio' } });
  await assert.rejects(g.fetch('https://edge-1.example.com/v.mp4', { headers: { Cookie: 'sid=mio' } }), /cookie/);
});

test('gli host dei video valgono solo dopo che una risposta li ha citati', async () => {
  const g = guardFor('altadefinizione', { cookie: 'sid=mio' });
  await assert.rejects(g.fetch('https://edge-1.example.com/v.mp4'), /non previsto/);
  await g.fetch('https://altastreaming.duckdns.org/a');
  assert.equal((await g.fetch('https://edge-1.example.com/v.mp4')).status, 206);
  await assert.rejects(g.fetch('https://edge-1.example.com/v.mp4', { method: 'POST' }), /non previsto/);
});
