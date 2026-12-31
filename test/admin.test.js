import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { easyProxy, json, limitedVixsrc } from './fixtures/sites.js';
import { ENV, KEY, film, open } from './helpers.js';

const PASSWORD = 'prova-password';
let app;
let cookie;
const login = (password, { root } = app) => fetch(`${root}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) });
const api = async (path, context = app, session = cookie) => {
  const response = await fetch(`${context.root}/api/${path}`, { headers: { cookie: session ?? '' } });
  return { status: response.status, data: await response.json() };
};
const sessionOf = (response) => response.headers.get('set-cookie').split(';')[0];

before(async () => {
  app = await open({ saved: { password: PASSWORD } });
  cookie = sessionOf(await login(PASSWORD));
});
after(() => app.close());

test('la pagina e i suoi file si aprono senza permessi per gli altri siti', async () => {
  for (const [path, type] of [['', 'text/html'], ['web/page.js', 'text/javascript'], ['web/dom.js', 'text/javascript'], ['web/device.js', 'text/javascript'], ['web/prepare.js', 'text/javascript'], ['web/settings.js', 'text/javascript'], ['web/links.js', 'text/javascript'], ['web/api.js', 'text/javascript'], ['web/status.js', 'text/javascript'], ['web/title.js', 'text/javascript'], ['web/i18n.js', 'text/javascript'], ['web/it.js', 'text/javascript'], ['web/logo-large.svg', 'image/svg'], ['web/hls.js', 'text/javascript'], ['web/style.css', 'text/css'], ['web/logo.svg', 'image/svg'], ['web/fonts/text.woff2', 'font/woff2']]) {
    const response = await fetch(`${app.root}/${path}`);
    assert.ok(response.ok && response.headers.get('content-type').startsWith(type), path);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    if (!path) assert.match(response.headers.get('content-security-policy'), /default-src 'none'; script-src 'self';.*frame-ancestors 'none'/);
  }
  assert.equal((await fetch(`${app.root}/web/../config.js`)).status, 404);
});

test('stato: aperto a tutti, senza nulla di riservato', async () => {
  const env = { ...ENV, JANUSYNC_EASYPROXY_URL: 'https://casa.example', JANUSYNC_EASYPROXY_PASSWORD: 'segreta-e-lunga' };
  let running = true;
  const extractor = async (...request) => { if (!running) throw new Error('spento'); return easyProxy()(...request); };
  const read = async (options) => {
    const other = await open(options);
    const { status, data } = await api('status', other, '');
    await api('status', other, '');
    const asked = other.net.calls.filter(({ host }) => host === 'api.themoviedb.org').length;
    other.close();
    assert.equal(status, 200);
    return { ...data, asked };
  };
  const { version, uptime, checkedAt, ...rest } = await read({ env, extractor });
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.ok(uptime >= 0 && Date.parse(checkedAt));
  assert.deepEqual(rest, { sources: { active: 5, total: 5 }, easyproxy: 'up', tmdb: 'up', problem: null, asked: 1 }, 'chi ricarica la pagina non moltiplica le richieste');
  running = false;
  assert.deepEqual(await read({ env, extractor }).then(({ easyproxy, problem }) => [easyproxy, problem]), ['down', 'EasyProxy non risponde: alcuni video potrebbero mancare.']);
  assert.deepEqual(await read({ env: {} }).then(({ easyproxy, tmdb }) => [easyproxy, tmdb]), ['unset', 'unset']);
  const refused = await read({ sites: { 'api.themoviedb.org': () => ({ status: 401, headers: {}, text: '' }) } });
  assert.deepEqual([refused.tmdb, refused.problem], ['down', 'TMDB non è disponibile: la maggior parte delle fonti non può cercare.']);
});

test('lingua: inglese all\'inizio, poi quella scelta, ovunque e anche dopo un riavvio', async () => {
  const other = await editable({ saved: { password: PASSWORD, language: undefined } });
  const film = async () => (await (await fetch(`${other.base}/stream/movie/tt1375666.json`)).json()).streams[0].description;
  assert.deepEqual((await api('language', other, '')).data, { language: 'en' });
  assert.equal((await api('state', other, '')).data.error, 'please log in');
  assert.equal(await film(), 'H.264 / AAC · 4.5 Mbps\nAudio ITA, ENG, FRA · Subtitles ITA');
  assert.equal((await other.send('PUT', 'language', { language: 'constructor' })).status, 400);
  const { data } = await other.send('PUT', 'language', { language: 'it' });
  assert.deepEqual([data.language, data.languages.it, data.sources[1].description], ['it', 'Italiano', 'Film e serie, audio italiano']);
  assert.equal(await film(), 'H.264 / AAC · 4,5 Mbps\nAudio ITA, ENG, FRA · Sottotitoli ITA');
  await other.send('PUT', 'settings', { sources: other.wanted });
  assert.equal((await other.saved()).language, 'it', 'le altre modifiche non la cancellano');
  await other.end();
});

test('senza accesso non si vede nulla, neanche con la chiave dei link', async () => {
  for (const path of ['state', 'titles?q=a', 'test/vixsrc/movie/27205', 'altro']) {
    for (const session of ['', 'janusync=', `janusync=${'0'.repeat(64)}`, `janusync=${KEY}`]) {
      const { status, data } = await api(path, app, session);
      assert.deepEqual([status, data], [401, { error: 'accesso richiesto' }], path);
    }
  }
});

test('accesso: cookie protetto, uscita e richieste di altri siti', async () => {
  const other = await open({ saved: { password: PASSWORD } }, { publicUrl: 'https://casa.example' });
  const response = await login(PASSWORD, other);
  assert.match(response.headers.get('set-cookie'), /^janusync=[0-9a-f]{64}; Path=\/; Max-Age=43200; HttpOnly; SameSite=Strict; Secure$/);
  const session = sessionOf(response);
  assert.equal((await api('state', other, session)).status, 200);
  await fetch(`${other.root}/api/logout`, { method: 'POST', headers: { cookie: session } });
  assert.equal((await api('state', other, session)).status, 401);
  const form = await fetch(`${other.root}/api/login`, { method: 'POST', body: new URLSearchParams({ password: PASSWORD }) });
  assert.equal(form.status, 400);
  other.close();
});

test('accesso: dopo dieci errori si ferma', async () => {
  const other = await open({ saved: { password: PASSWORD } });
  for (let i = 0; i < 10; i++) assert.equal((await login(i % 2 ? 'sbagliata' : 'x'.repeat(5000), other)).status, 401);
  assert.equal((await login(PASSWORD, other)).status, 429);
  other.close();
});

test('fonti attive e link di installazione', async () => {
  const { data } = await api('state');
  assert.deepEqual(data.sources.map(({ id, active, missing }) => [id, active, missing]), [
    ['gandual', false, 'Serve EasyProxy'], ['vixsrc', true, undefined], ['altadefinizione', true, undefined], ['guardoserie', true, undefined], ['raiplay', true, undefined]]);
  assert.equal(data.keys.length, 1);
  assert.deepEqual(data.keys[0].links, { addon: `${app.root}/${KEY}/manifest.json`, plugin: `${app.root}/${KEY}/nuvio/manifest.json` });
});

test('ricerca di un titolo per nome', async () => {
  assert.deepEqual((await api('titles?q=inception')).data, { titles: [{ type: 'movie', id: '27205', name: 'Inception', year: 2010 }] });
  assert.deepEqual((await api('titles?q=')).data, { titles: [] });
  const other = await open({ saved: { password: PASSWORD }, env: {} });
  assert.deepEqual(await api('titles?q=x', other, sessionOf(await login(PASSWORD, other))), { status: 502, data: { error: 'manca la chiave TMDB' } });
  other.close();
});

test('prova: distingue chi può aprire il video e dice dove si ferma', async () => {
  const { data: { videos, error, notes } } = await api('test/vixsrc/movie/27205');
  assert.equal(error, undefined);
  assert.equal(videos.length, 2);
  assert.match(videos[0].details, /Sottotitoli ITA$/, 'i sottotitoli forzati non sono una lingua a parte');
  assert.equal(videos[0].url, `${app.root}/${KEY}/play/vixsrc/movie/27205/1080p.m3u8`);
  assert.deepEqual(videos[0].checks.map(({ ok, reason }) => reason ?? ok), [true, 'playlist video: vixsrc.to: HTTP 403', 'playlist video: vixsrc.to: HTTP 403']);
  assert.ok(app.net.calls.some(({ url }) => url.endsWith('rendition=ita')), 'prova anche l\'audio italiano');
  assert.match(videos[0].original, /^https:\/\/vixsrc\.to\/playlist\/.*token=abc/, 'la playlist originale serve alla prova sul dispositivo');
  assert.deepEqual([videos[0].hls, notes], [true, ['Il player dichiara: canPlayFHD = true', 'Qualità senza h=1: 1280x720, 854x480', 'Qualità con h=1: 1920x800, 1280x720, 854x480']]);
});

test('prova: file MP4 e permesso per gli altri siti', async () => {
  const { data: { videos: [{ checks, hls, original }], notes } } = await api('test/altadefinizione/movie/27205');
  assert.deepEqual([hls, original, notes], [false, undefined, []]);
  assert.deepEqual(checks.map(({ ok }) => ok), [true, true, false]);
  assert.match(checks[2].reason, /CORS/);
});

test('prova: titolo assente, fonte in errore, richiesta non valida', async () => {
  assert.deepEqual((await api('test/raiplay/movie/603')).data.videos, []);
  const other = await open({ saved: { password: PASSWORD }, sites: { 'mediapolis.rai.it': () => json({ video: ['https://x.rai.it/video_no_available.mp4'] }) } });
  const { data } = await api('test/raiplay/movie/27205', other, sessionOf(await login(PASSWORD, other)));
  assert.equal(data.error, 'RaiPlay: video non disponibile da questo paese');
  other.close();
  for (const path of ['test/altro/movie/1', 'test/vixsrc/movie/x', 'test/vixsrc/tv/1']) assert.equal((await api(path)).status, 400, path);
});

/** JanuSync con una cartella vera e una sessione aperta. */
async function editable(options) {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'janusync-'));
  const file = path.join(folder, 'config.json');
  const context = await open({ saved: { password: PASSWORD }, file, ...options });
  const session = sessionOf(await login(PASSWORD, context));
  const send = async (method, address, body, headers = { 'content-type': 'application/json' }) => {
    const response = await fetch(`${context.root}/api/${address}`, { method, headers: { cookie: session, ...headers }, ...(body && { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() };
  };
  const { data } = await send('GET', 'state');
  const wanted = data.sources.map(({ id, enabled }) => ({ id, enabled }));
  return { ...context, folder, send, wanted, saved: async () => JSON.parse(await readFile(file, 'utf8')), end: async () => { context.close(); await rm(folder, { recursive: true, force: true }); } };
}

test('impostazioni: ordine, fonti spente e siti valgono subito e restano nel file', async () => {
  const other = await editable({ sites: { 'vix.example': () => ({ status: 404, headers: {}, text: '' }) } });
  await other.search.one('vixsrc', film());
  const wanted = other.wanted.toReversed().map((source) => ({ ...source, enabled: source.id !== 'guardoserie', ...(source.id === 'vixsrc' && { site: ' vix.example/pagina ' }) }));
  const { status, data } = await other.send('PUT', 'settings', { sources: wanted, showOriginal: false });
  assert.equal(status, 200);
  assert.deepEqual(data.sources.filter(({ active }) => active).map(({ id }) => id), ['raiplay', 'altadefinizione', 'vixsrc']);
  assert.deepEqual([data.sources[3].site, data.sources[3].usual, data.showOriginal], ['https://vix.example', 'https://vixsrc.to', false]);
  await other.search.one('vixsrc', film());
  assert.ok(other.net.calls.some(({ host }) => host === 'vix.example'), 'i risultati di prima non valgono più');
  const { sources, showOriginal, version, password } = await other.saved();
  assert.deepEqual([sources[3], showOriginal, version, password], [{ id: 'vixsrc', enabled: true, site: 'https://vix.example' }, false, 2, PASSWORD]);
  assert.deepEqual(await readdir(other.folder), ['config.json'], 'nessun file temporaneo');
  await other.end();
});

test('impostazioni: valori sbagliati rifiutati senza cambiare nulla', async () => {
  const other = await editable();
  const site = (value) => ({ sources: other.wanted.map((source) => (source.id === 'vixsrc' ? { ...source, site: value } : source)) });
  for (const value of ['http://vix.example', 'https://10.0.0.1', '[::1]', 'https://vix.example:8443', 'https://a:b@vix.example', 'localhost', 'due parole', 'javascript:alert(1)']) {
    const { status, data } = await other.send('PUT', 'settings', site(value));
    assert.deepEqual([status, data.error], [400, 'VixSrc: serve un indirizzo come vixsrc.to'], value);
  }
  for (const sources of [undefined, 'x', other.wanted.slice(1), [...other.wanted.slice(1), other.wanted[1]], [...other.wanted, { id: 'altro' }]]) {
    assert.equal((await other.send('PUT', 'settings', { sources })).status, 400);
  }
  const fixed = other.wanted.map((source) => ({ ...source, ...(source.id === 'gandual' && { site: 'https://altro.example' }) }));
  assert.equal((await other.send('PUT', 'settings', { sources: fixed })).data.sources[0].site, 'https://www.movy.sx', 'quello di GanDual non si cambia');
  await other.end();
});

test('impostazioni: una fonte legata all\'IP può non passare da EasyProxy', async () => {
  const env = { ...ENV, JANUSYNC_EASYPROXY_URL: 'https://casa.example', JANUSYNC_EASYPROXY_PASSWORD: 'segreta-e-lunga' };
  const other = await editable({ env, sites: { 'vixsrc.to': limitedVixsrc }, extractor: easyProxy() });
  const { data: { sources } } = await other.send('GET', 'state');
  assert.deepEqual(sources.map(({ canRelay }) => canRelay), [false, true, false, false, false], 'solo VixSrc può scegliere');
  assert.equal((await other.search.one('vixsrc', film()))[0].note.toString(), 'Through EasyProxy');
  const { data } = await other.send('PUT', 'settings', { sources: other.wanted.map((source) => ({ ...source, direct: true })) });
  assert.equal(data.sources[1].direct, true);
  assert.equal((await other.search.one('vixsrc', film()))[0].note, undefined);
  assert.equal((await other.search.one('gandual', film())).length, 2, 'GanDual funziona solo con EasyProxy');
  await other.end();
});

test('impostazioni: la scelta del link diretto resta visibile anche senza EasyProxy', async () => {
  const other = await editable({ saved: { password: PASSWORD, version: 2, sources: [{ id: 'vixsrc', enabled: true, direct: true }] } });
  const { data: { sources } } = await other.send('GET', 'state');
  const { direct, canRelay } = sources.find(({ id }) => id === 'vixsrc');
  assert.deepEqual([direct, canRelay], [true, false], 'la pagina la rimanda indietro a ogni modifica: nasconderla la cancellerebbe');
  await other.end();
});

test('link: se ne creano altri, e uno revocato smette subito di funzionare', async () => {
  const other = await editable();
  const [{ id: first }] = (await other.send('GET', 'state')).data.keys;
  assert.equal((await other.send('DELETE', `keys/${first}`)).status, 400, 'l\'ultimo resta');
  const { data } = await other.send('POST', 'keys', { name: '  TV del\u0000 salotto  ' });
  assert.deepEqual(data.keys.map(({ name }) => name), ['Prova', 'TV del salotto']);
  assert.equal((await fetch(data.keys[1].links.addon)).status, 200);
  for (const [name, reason] of [['', /scrivi un nome/], ['tv DEL salotto', /esiste già/]]) {
    const refused = await other.send('POST', 'keys', { name });
    assert.equal(refused.status, 400);
    assert.match(refused.data.error, reason);
  }
  const left = await other.send('DELETE', `keys/${first}`);
  assert.deepEqual(left.data.keys.map(({ name }) => name), ['TV del salotto']);
  assert.equal((await fetch(`${other.base}/manifest.json`)).status, 404);
  assert.equal((await fetch(data.keys[1].links.addon)).status, 200);
  assert.deepEqual((await other.saved()).keys.map(({ name }) => name), ['TV del salotto']);
  await other.end();
});

test('impostazioni: modifiche insieme, altre pagine e cartella non scrivibile', async () => {
  const other = await editable();
  const results = await Promise.all(Array.from({ length: 8 }, (_, index) => other.send('POST', 'keys', { name: `App ${index}` })));
  assert.ok(results.every(({ status }) => status === 200));
  assert.equal((await other.saved()).keys.length, 9, 'nessuna modifica si perde');
  assert.equal((await other.send('POST', 'keys', { name: 'altra pagina' }, { 'content-type': 'text/plain' })).status, 400);
  assert.equal((await fetch(`${other.root}/api/keys`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' })).status, 401);
  await rm(other.folder, { recursive: true });
  const { status, data } = await other.send('POST', 'keys', { name: 'TV' });
  assert.deepEqual([status, data.error], [500, 'Impostazioni non salvate: la cartella dei dati non è scrivibile.']);
  assert.equal((await other.send('GET', 'state')).data.keys.length, 9, 'in memoria resta ciò che è salvato');
  await other.end();
});
