import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { json } from './fixtures/sites.js';
import { KEY, open } from './helpers.js';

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
  for (const [path, type] of [['', 'text/html'], ['web/page.js', 'text/javascript'], ['web/dom.js', 'text/javascript'], ['web/device.js', 'text/javascript'], ['web/hls.js', 'text/javascript'], ['web/style.css', 'text/css'], ['web/logo.svg', 'image/svg'], ['web/fonts/text.woff2', 'font/woff2']]) {
    const response = await fetch(`${app.root}/${path}`);
    assert.ok(response.ok && response.headers.get('content-type').startsWith(type), path);
    assert.equal(response.headers.get('access-control-allow-origin'), null);
    if (!path) assert.match(response.headers.get('content-security-policy'), /default-src 'none'; script-src 'self';.*frame-ancestors 'none'/);
  }
  assert.equal((await fetch(`${app.root}/web/../config.js`)).status, 404);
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
  assert.equal(data.sources.length, 4);
  assert.deepEqual(data.links, { addon: `${app.root}/${KEY}/manifest.json`, plugin: `${app.root}/${KEY}/nuvio/manifest.json` });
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
  assert.deepEqual([videos[0].hls, notes], [true, [
    'Il player dichiara: canPlayFHD = true; qualità del file non indicata', 'Qualità senza h=1: 1280x720, 854x480',
    'Qualità con h=1: 1920x800, 1280x720, 854x480', 'Passando da StreamingCommunity: 1920x1080, 1280x720',
  ]]);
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
