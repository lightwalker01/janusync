import test from 'node:test';
import assert from 'node:assert/strict';
import { TtlCache } from '../src/lib/cache.js';
import { Query } from '../src/query.js';
import { episode, film, setup } from './helpers.js';

const source = (id, find) => ({ id, name: id, site: 'https://sito.example', find });

test('ricerche uguali interrogano i siti una volta sola, e il titolo si legge una volta per tutte le fonti', async () => {
  const { search, net } = setup();
  await Promise.all([search.all(episode('4242', 1, 1), 5000), search.all(episode('4242', 1, 1), 5000)]);
  assert.equal(net.calls.filter(({ host }) => host === 'api.themoviedb.org').length, 1);
  const before = net.calls.length;
  await search.all(episode('4242', 1, 1), 5000);
  assert.equal(net.calls.length, before);
});

test('una fonte lenta non blocca le altre e resta pronta per dopo', async () => {
  let calls = 0;
  const slow = source('lenta', () => { calls++; return new Promise((resolve) => setTimeout(resolve, 80, [{ quality: '1080p' }])); });
  const { search } = setup({ sources: [slow, source('rapida', async () => [])] });
  assert.deepEqual((await search.all(film(), 20)).map((r) => r.source.id), ['rapida']);
  assert.deepEqual((await search.all(film(), 500)).map((r) => r.videos.length), [1, 0]);
  assert.equal(calls, 1);
});

test('gli errori non restano in memoria e dicono dove cercare', async () => {
  let calls = 0;
  const { search, log } = setup({ sources: [source('x', async () => { if (++calls === 1) throw new TypeError('difetto'); return [{}]; })] });
  assert.deepEqual(await search.one('x', film()), []);
  assert.equal((await search.one('x', film())).length, 1);
  assert.match(log[0], /TypeError: difetto[\s\S]*search\.test\.js/);
});

test('una ricerca troppo lunga viene interrotta', async () => {
  const stuck = source('x', (_, { http }) => http.text('/'));
  const { search, log } = setup({ sources: [stuck], timeout: 30, sites: { 'sito.example': () => new Promise((_, reject) => setTimeout(reject, 60, new Error('interrotta'))) } });
  assert.deepEqual(await search.one('x', film()), []);
  assert.match(log[0], /timed out/);
});

test('fonti spente, senza accesso o in altro ordine', () => {
  const ids = (options) => setup(options).search.active().map(({ id }) => id);
  assert.deepEqual(ids({ env: {} }), ['vixsrc', 'guardoserie', 'raiplay']);
  assert.deepEqual(ids({ saved: { version: 2, sources: [{ id: 'raiplay', enabled: true }, { id: 'vixsrc', enabled: false }, { id: 'sparita', enabled: true }] } }), ['raiplay', 'altadefinizione', 'guardoserie']);
});

test('il sito di una fonte si può cambiare dalle impostazioni', async () => {
  const { search, net } = setup({ saved: { sources: [{ id: 'vixsrc', enabled: true, site: 'https://vix.example' }] }, sites: { 'vix.example': () => ({ status: 404, headers: {}, text: '' }) } });
  await search.one('vixsrc', film());
  assert.ok(net.calls.some(({ host }) => host === 'vix.example') && !net.calls.some(({ host }) => host === 'vixsrc.to'));
});

test('il log non contiene chiavi, cookie o link', async () => {
  const { search, journal, log } = setup({ sites: { 'altadefinizionestreaming.org': () => { throw new Error('giù'); } } });
  await search.all(film(), 5000);
  assert.equal(log.length, 5, 'quattro fonti e il totale');
  assert.doesNotMatch(journal.list().map(({ text }) => text).join('\n'), /0123456789abcdef|sid=|https?:|token/);
});

test('identificativi: forme valide e non valide', () => {
  assert.equal(Query.fromAddon('series', 'tt0903747:1:2').path, 'tv/tt0903747/1/2');
  assert.equal(Query.fromAddon('series', 'tmdb:1396:1:2').path, 'tv/1396/1/2');
  assert.equal(Query.fromAddon('movie', 'tmdb:27205').path, 'movie/27205');
  for (const [type, id] of [['movie', 'kitsu:1'], ['movie', 'tt1375666:1:1'], ['series', 'tt0903747'], ['series', 'tt0903747:a:1'], ['series', 'tt0903747:1:2:3'], ['movie', '../x'], ['altro', '1']]) {
    assert.equal(Query.fromAddon(type, id), null, `${type} ${id}`);
  }
});

test('la memoria a tempo scade e non supera il massimo', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const cache = new TtlCache({ ttl: 100, max: 3 });
  for (const key of 'abcd') cache.set(key, key);
  assert.deepEqual([cache.size, cache.get('a'), cache.get('d')], [3, undefined, 'd']);
  t.mock.timers.tick(101);
  assert.equal(cache.get('d'), undefined);
  cache.set('e', 'e');
  assert.equal(cache.size, 1, 'le voci scadute vengono tolte');
});
