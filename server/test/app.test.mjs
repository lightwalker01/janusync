import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { createApp } from '../app.mjs';
import { loadConfig } from '../config.mjs';
import { createSearch } from '../search.mjs';
import { fakeInternet } from './fixtures/sites.mjs';

let dir, config, server, base, net;
const get = (p) => fetch(base + p);

before(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'janusync-'));
  config = await loadConfig(dir, { TMDB_API_KEY: '0123456789abcdef0123456789abcdef', JANUSYNC_ADS_COOKIE: 'sid=mio' });
  net = fakeInternet();
  server = createApp({ config, search: createSearch(config, { transport: net.transport }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); server.closeAllConnections(); await rm(dir, { recursive: true }); });
const k = () => `/${config.keys[0].value}`;

test('la configurazione nasce con una chiave casuale e resta la stessa', async () => {
  assert.match(config.keys[0].value, /^[0-9a-f]{40}$/);
  assert.equal((await stat(path.join(dir, 'config.json'))).mode & 0o777, 0o600);
  assert.equal((await loadConfig(dir, {})).keys[0].value, config.keys[0].value);
  assert.doesNotMatch(await readFile(path.join(dir, 'config.json'), 'utf8'), /sid=mio|0123456789abcdef/);
});

test('una configurazione rovinata non viene sovrascritta', async () => {
  const other = await mkdtemp(path.join(os.tmpdir(), 'janusync-'));
  await writeFile(path.join(other, 'config.json'), '{rotto');
  await assert.rejects(loadConfig(other, {}), /non è leggibile/);
  assert.equal(await readFile(path.join(other, 'config.json'), 'utf8'), '{rotto');
  await rm(other, { recursive: true });
});

test('senza la chiave giusta non risponde nulla', async () => {
  for (const p of ['/', '/manifest.json', '/sbagliata/manifest.json', '/sbagliata/stream/movie/tt1375666.json', '/%E0%A4%A/x', `${k()}/altro`]) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal((await fetch(base + k() + '/manifest.json', { method: 'POST' })).status, 405);
  assert.equal((await get('/health')).status, 200);
  assert.deepEqual(net.calls, []);
});

test('addon: manifest con CORS', async () => {
  const r = await get(`${k()}/manifest.json`);
  assert.equal(r.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual((await r.json()).resources, ['stream']);
});

test('addon: un film da più provider, nell\'ordine scelto', async () => {
  const { streams } = await (await get(`${k()}/stream/movie/tt1375666.json`)).json();
  assert.deepEqual([...new Set(streams.map((s) => s.name.split('\n')[1].split(' ')[0]))], ['VixSrc', 'Altadefinizione', 'RaiPlay']);
  assert.ok(streams.every((s) => /^https?:/.test(s.url)));
  assert.doesNotMatch(JSON.stringify(streams), /[\u200B-\u200D\u2060-\u2064]/);
  const vix = streams[0];
  assert.equal(vix.behaviorHints.proxyHeaders.request.Referer, 'https://vixsrc.to/');
  const playlist = await fetch(vix.url);
  assert.match(playlist.headers.get('content-type'), /mpegurl/);
  assert.match(await playlist.text(), /^#EXTM3U\n[\s\S]*LANGUAGE="ita"[\s\S]*1080p/);
});

test('addon: episodio con ID IMDb e TMDB', async () => {
  for (const id of ['tt0903747:1:1', 'tmdb:1396:1:1', encodeURIComponent('tt0903747:1:1')]) {
    const { streams } = await (await get(`${k()}/stream/series/${id}.json`)).json();
    assert.ok(streams.some((s) => s.name.includes('Guardoserie')), id);
  }
});

test('addon: richieste malformate danno un elenco vuoto', async () => {
  const before = net.calls.length;
  for (const p of ['movie/kitsu:1', 'movie/tt1375666:1:1', 'series/tt0903747', 'series/tt0903747:a:1', 'movie/..%2F..%2Fx']) {
    assert.deepEqual(await (await get(`${k()}/stream/${p}.json`)).json(), { streams: [] }, p);
  }
  assert.equal(net.calls.length, before);
});

test('due ricerche uguali interrogano i siti una volta sola', async () => {
  const s = createSearch(config, { transport: net.transport });
  const q = { type: 'movie', id: '27205', season: null, episode: null };
  const before = net.calls.length;
  const [a, b] = await Promise.all([s.one('vixsrc', q), s.one('vixsrc', q)]);
  const once = net.calls.length - before;
  assert.equal(a, b);
  await s.one('vixsrc', q);
  assert.equal(net.calls.length - before, once);
});

test('un provider lento non blocca gli altri', async () => {
  const run = (p) => new Promise((r) => setTimeout(r, p.id === 'raiplay' ? 600 : 5, { provider: p.id, outcome: 'found', streams: [] }));
  const { results, late } = await createSearch(config, { run }).all({ type: 'movie', id: '1' }, 150);
  assert.equal(late, 1);
  assert.equal(results.length, 3);
});

test('gli errori non restano in memoria', async () => {
  let n = 0;
  const s = createSearch(config, { run: async () => ({ outcome: ++n === 1 ? 'error' : 'found', streams: [] }) });
  const q = { type: 'movie', id: '1' };
  await s.one('vixsrc', q);
  assert.equal((await s.one('vixsrc', q)).outcome, 'found');
});

test('versione originale: etichettata, oppure nascosta', async () => {
  const stream = { name: 'X 🇬🇧', url: 'https://v.example/a.m3u8', quality: '1080p' };
  const run = async (p) => ({ provider: p.id, outcome: 'found', streams: [stream] });
  for (const [showOriginal, expected] of [[true, 4], [false, 0]]) {
    const c = { ...config, showOriginal };
    const app = createApp({ config: c, search: createSearch(c, { run }) });
    await new Promise((r) => app.listen(0, '127.0.0.1', r));
    const { streams } = await (await fetch(`http://127.0.0.1:${app.address().port}${k()}/stream/movie/tt1375666.json`)).json();
    assert.equal(streams.length, expected);
    assert.ok(streams.every((s) => s.name.endsWith('(originale)')));
    app.close(); app.closeAllConnections();
  }
});

test('plugin: Nuvio scarica il manifest, esegue il file e ottiene i flussi', async () => {
  const manifestUrl = `${base}${k()}/nuvio/manifest.json`;
  const manifest = await (await fetch(manifestUrl)).json();
  assert.equal(manifest.scrapers.length, 4);
  for (const scraper of manifest.scrapers.filter((s) => s.id !== 'janusync-guardoserie')) {
    // Come NuvioTV: la base è tutto ciò che precede l'ultimo "/".
    const code = await (await fetch(`${manifestUrl.slice(0, manifestUrl.lastIndexOf('/'))}/${scraper.filename}`)).text();
    const context = vm.createContext({ fetch, console, encodeURIComponent });
    vm.runInContext(code, context);
    const streams = await context.getStreams('27205', 'movie', undefined, undefined);
    assert.ok(streams.length, scraper.id);
    assert.ok(streams[0].name && streams[0].url && streams[0].title);
  }
});

test('plugin: un provider spento sparisce', async () => {
  const c = { ...config, providers: config.providers.map((p) => ({ ...p, enabled: p.id !== 'raiplay' })) };
  const app = createApp({ config: c, search: createSearch(c, { transport: net.transport }) });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const b = `http://127.0.0.1:${app.address().port}${k()}/nuvio`;
  assert.equal((await (await fetch(`${b}/manifest.json`)).json()).scrapers.length, 3);
  assert.equal((await fetch(`${b}/raiplay.js`)).status, 404);
  assert.deepEqual(await (await fetch(`${b}/streams/raiplay/movie/27205.json`)).json(), { streams: [] });
  app.close(); app.closeAllConnections();
});

test('un\'intestazione Host falsa non entra nei file generati', async () => {
  const http = await import('node:http');
  const status = await new Promise((r) => http.get(`${base}${k()}/nuvio/vixsrc.js`, { headers: { Host: 'x";alert(1)//' } }, (res) => { res.resume(); r(res.statusCode); }));
  assert.equal(status, 400);
});
