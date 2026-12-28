import test from 'node:test';
import assert from 'node:assert/strict';
import { providerById } from '../registry.mjs';
import { runProvider } from '../run.mjs';
import { fakeInternet } from './fixtures/sites.mjs';

const domains = { vixsrc: 'https://vixsrc.to', altadefinizione: 'https://altastreaming.duckdns.org', guardoserie: 'https://guardoseries.autos', raiplay: 'https://www.raiplay.it' };
const film = { id: '27205', type: 'movie', season: null, episode: null };
const episode = { id: '1396', type: 'tv', season: 1, episode: 1 };

async function run(id, query, extra = {}, net = fakeInternet()) {
  const result = await runProvider(providerById(id), query, { domains, tmdbKey: '0123456789abcdef0123456789abcdef', transport: net.transport, ...extra });
  return { ...result, net };
}

for (const [id, query, hosts, url, extra] of [
  ['vixsrc', film, ['api.themoviedb.org', 'vixsrc.to'], /^data:application/],
  ['vixsrc', episode, ['api.themoviedb.org', 'vixsrc.to'], /^data:application/],
  ['altadefinizione', film, ['altastreaming.duckdns.org', 'api.themoviedb.org', 'edge-1.example.com'], /^https:\/\/edge-1/, { cookie: 'sid=mio' }],
  ['guardoserie', episode, ['api.themoviedb.org', 'guardoseries.autos', 's7.video-cdn.example.org', 'uqload.vc'], /^https:\/\/s7\.video/],
  ['raiplay', film, ['api.themoviedb.org', 'mediapolis.rai.it', 'streamcdn-rai.example.net', 'www.raiplay.it'], /^https:\/\/streamcdn/],
]) {
  test(`${id}, ${query.type}: trova il video e contatta solo gli host previsti`, async () => {
    const r = await run(id, query, extra);
    assert.equal(r.outcome, 'found', JSON.stringify([r.error, r.log, r.blocked]));
    assert.match(r.streams[0].url, url);
    assert.deepEqual(r.net.hosts(), hosts);
    assert.deepEqual(r.contacted.sort(), hosts);
    assert.deepEqual(r.blocked, {});
  });
}

test('Matrix (TMDB 603) non viene scambiato per il test di Nuvio', async () => {
  const r = await run('altadefinizione', { ...film, id: '603' }, { cookie: 'sid=mio' });
  assert.match(r.streams[0].title, /Matrix/);
  assert.doesNotMatch(r.streams[0].title, /Test Nuvio/);
});

test('il cookie di PriSynx non esce mai', async () => {
  const r = await run('altadefinizione', film, { cookie: 'sid=mio' }, fakeInternet({ 'altastreaming.duckdns.org': () => ({ status: 401, headers: {}, text: '' }) }));
  const cookies = r.net.calls.map((c) => c.headers.cookie).filter(Boolean);
  assert.deepEqual([...new Set(cookies)], ['sid=mio']);
});

test('senza chiave TMDB VixSrc funziona e la chiave di PriSynx non esce', async () => {
  const r = await run('vixsrc', film, { tmdbKey: '' });
  assert.equal(r.outcome, 'found');
  assert.deepEqual(r.net.hosts(), ['vixsrc.to']);
});

test('un sito irraggiungibile non fa cadere la ricerca', async () => {
  const r = await run('vixsrc', film, {}, fakeInternet({ 'vixsrc.to': () => { throw new Error('ECONNREFUSED'); } }));
  assert.deepEqual([r.outcome, r.error, r.streams], ['error', 'vixsrc.to: ECONNREFUSED', []]);
});

test('sito che rifiuta e titolo assente sono esiti diversi', async () => {
  const answer = (status) => fakeInternet({ 'vixsrc.to': () => ({ status, headers: {}, text: '' }) });
  assert.equal((await run('vixsrc', film, {}, answer(403))).error, 'vixsrc.to: HTTP 403');
  assert.equal((await run('vixsrc', film, {}, answer(404))).outcome, 'empty');
});

const fixture = (file) => ({ ...providerById('vixsrc'), file: `../server/test/fixtures/${file}` });
const settings = { domains, tmdbKey: '', transport: fakeInternet().transport };

test('il codice del provider non raggiunge Node', async () => {
  const r = await runProvider(fixture('escape.js'), film, settings);
  assert.equal(r.streams[0]?.name, 'chiuso', JSON.stringify(r));
});

test('un provider bloccato viene fermato', async () => {
  const r = await runProvider(fixture('loop.js'), film, settings, { timeoutMs: 400 });
  assert.equal(r.outcome, 'timeout');
  assert.ok(r.ms < 2000);
});
