import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { Config } from '../src/config.js';
import { SOURCES } from '../src/sources/index.js';
import { ENV, KEY, open } from './helpers.js';

const read = async (url) => (await fetch(url)).json();

let app;
before(async () => { app = await open(); });
after(() => app.close());

test('senza la chiave giusta non risponde nulla', async () => {
  for (const url of ['/manifest.json', '/sbagliata/manifest.json', '/sbagliata/stream/movie/tt1375666.json', '/%E0%A4%A/x', `/${KEY}`, `/${KEY}/altro`, `/${KEY}/nuvio`]) {
    assert.equal((await fetch(app.root + url)).status, 404, url);
  }
  assert.equal((await fetch(`${app.base}/manifest.json`, { method: 'POST' })).status, 405);
  assert.equal((await read(`${app.root}/health`)).ok, true);
  assert.equal(app.net.calls.length, 0);
});

test('addon: manifest e permesso per gli altri siti', async () => {
  const response = await fetch(`${app.base}/manifest.json`);
  assert.equal(response.headers.get('access-control-allow-origin'), '*');
  const { types, name, logo } = await response.json();
  assert.deepEqual([types, name, logo], [['movie', 'series'], 'JanuSync', `${app.root}/web/icon.png`]);
  const image = await fetch(logo);
  assert.deepEqual([image.status, image.headers.get('content-type')], [200, 'image/png']);
});

test('addon: un film da più fonti, nell\'ordine scelto', async () => {
  const { streams } = await read(`${app.base}/stream/movie/tt1375666.json`);
  assert.deepEqual(streams.map(({ name }) => name), ['VixSrc 1080p', 'VixSrc 720p', 'Altadefinizione 1080p', 'Guardoserie 1080p', 'RaiPlay 1080p'].map((name) => `JanuSync\n${name}`));
  assert.equal(streams[0].description, 'H.264 / AAC · 4,5 Mbps\nAudio ITA, ENG, FRA · Sottotitoli ITA');
  assert.equal(streams[0].behaviorHints.proxyHeaders.request.Referer, 'https://vixsrc.to/');
  assert.equal(streams[2].description, '2,0 Mbps · 1,8 GB\nAudio ITA');
  assert.equal(streams[2].behaviorHints.notWebReady, undefined);
});

test('la playlist di una qualità si apre dal link e si rinnova da sola', async () => {
  const { streams: [{ url }] } = await read(`${app.base}/stream/movie/tt1375666.json`);
  assert.equal(url, `${app.base}/play/vixsrc/movie/tt1375666/1080p.m3u8`);
  const other = await open(); // un server appena riavviato, senza nulla in memoria
  const response = await fetch(url.replace(app.root, other.root));
  assert.match(response.headers.get('content-type'), /mpegurl/);
  assert.match(await response.text(), /^#EXTM3U\n[\s\S]*rendition=1080p\n$/);
  assert.equal((await fetch(`${other.base}/play/vixsrc/movie/tt1375666/999p.m3u8`)).status, 404);
  other.close();
});

test('addon: episodi con ID IMDb e TMDB, e versione originale segnalata', async () => {
  for (const id of ['tt0903747:1:1', 'tmdb:1396:1:1', encodeURIComponent('tt0903747:1:1')]) {
    const names = (await read(`${app.base}/stream/series/${id}.json`)).streams.map(({ name }) => name);
    assert.ok(names.includes('JanuSync\nGuardoserie 720p') && names.includes('JanuSync\nGuardoserie (originale)'), id);
  }
});

test('la versione originale si può nascondere', async () => {
  const hidden = await open({ saved: { showOriginal: false } });
  const { streams } = await read(`${hidden.base}/stream/series/tt0903747:1:1.json`);
  assert.ok(streams.length && !streams.some(({ name }) => name.includes('originale')));
  hidden.close();
});

test('richieste malformate danno un elenco vuoto senza cercare', async () => {
  const count = app.net.calls.length;
  for (const url of ['stream/movie/kitsu:1.json', 'stream/series/tt0903747.json', 'stream/movie/..%2Fx.json', 'nuvio/vixsrc/tv/1.json', 'nuvio/altro/movie/1.json']) {
    assert.deepEqual(await read(`${app.base}/${url}`), { streams: [] }, url);
  }
  assert.equal(app.net.calls.length, count);
});

test('plugin: Nuvio legge il manifest, esegue i file e ottiene i risultati', async () => {
  const manifestUrl = `${app.base}/nuvio/manifest.json`;
  const { scrapers } = await read(manifestUrl);
  assert.equal(scrapers.length, 4);
  for (const { filename } of scrapers) {
    // Come NuvioTV: la base è tutto ciò che precede l'ultimo "/".
    const code = await (await fetch(`${manifestUrl.slice(0, manifestUrl.lastIndexOf('/'))}/${filename}`)).text();
    assert.doesNotMatch(code, /async|await|=>|`|\bconst\b/);
    const context = vm.createContext({ fetch, console });
    vm.runInContext(code, context);
    const [first] = await context.getStreams('27205', 'movie');
    assert.ok(first.name && first.title && first.url && first.quality, filename);
    assert.ok(Array.isArray(await context.getStreams('tmdb:1396', 'tv', 1, 1)));
  }
});

test('plugin: una fonte spenta sparisce', async () => {
  const other = await open({ saved: { sources: [{ id: 'raiplay', enabled: false }] } });
  assert.equal((await read(`${other.base}/nuvio/manifest.json`)).scrapers.length, 3);
  assert.equal((await fetch(`${other.base}/nuvio/raiplay.js`)).status, 404);
  other.close();
});

test('impostazioni: l\'ordine salvato dalla versione 1 non era una scelta', () => {
  const saved = [{ id: 'raiplay', enabled: false }, { id: 'vixsrc', enabled: true }, { id: 'gandual', enabled: true }];
  const order = (version) => new Config('/non/usato', { version, sources: saved }, SOURCES, {}).sources.map(({ id, enabled }) => (enabled ? id : `-${id}`));
  assert.deepEqual(order(1), ['gandual', 'vixsrc', 'altadefinizione', 'guardoserie', '-raiplay']);
  assert.deepEqual(order(2), ['-raiplay', 'vixsrc', 'altadefinizione', 'guardoserie', 'gandual']);
});

test('indirizzo pubblico e intestazione Host falsa', async () => {
  const other = await open({}, { publicUrl: 'https://casa.example/' });
  assert.match(await (await fetch(`${other.base}/nuvio/vixsrc.js`)).text(), new RegExp(`"https://casa\\.example/${KEY}/nuvio/vixsrc"`));
  other.close();
  const status = await new Promise((resolve) => http.get(`${app.base}/nuvio/vixsrc.js`, { headers: { Host: 'x";alert(1)//' } }, (response) => resolve(response.resume().statusCode)));
  assert.equal(status, 400);
});

test('impostazioni: chiave casuale stabile, file riservato, niente credenziali, mai sovrascritto se rovinato', async () => {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'janusync-'));
  const file = path.join(folder, 'config.json');
  const { keys: [{ value }] } = await Config.load(folder, SOURCES, ENV);
  assert.match(value, /^[0-9a-f]{40}$/);
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.doesNotMatch(await readFile(file, 'utf8'), /sid=|0123456789abcdef/);
  const { password } = await Config.load(folder, SOURCES, {});
  assert.match(password, /^\w{4}-\w{4}-\w{4}$/);
  assert.equal((await Config.load(folder, SOURCES, { JANUSYNC_PASSWORD: 'scelta' })).password, 'scelta');
  const again = await Config.load(folder, SOURCES, {});
  assert.equal(again.password, password, 'quella scelta non sostituisce quella salvata');
  assert.ok(again.findKey(value).name === 'Main' && !again.findKey('altro') && !again.findKey(undefined));
  await writeFile(file, '{rotto');
  await assert.rejects(Config.load(folder, SOURCES, {}), /cannot be read/);
  assert.equal(await readFile(file, 'utf8'), '{rotto');
  await rm(folder, { recursive: true });
});

test('sottotitoli in file separati: stesso formato per addon e plugin', async () => {
  const expected = [{ id: 'janusync-1', lang: 'ita', url: 'https://www.raiplay.it/sottotitoli/film.srt' }];
  const { streams } = await (await fetch(`${app.base}/stream/movie/tt1375666.json`)).json();
  assert.deepEqual(streams.filter(({ subtitles }) => subtitles).map(({ subtitles }) => subtitles), [expected]);
  assert.deepEqual((await (await fetch(`${app.base}/nuvio/raiplay/movie/27205.json`)).json()).streams[0].subtitles, expected);
});
