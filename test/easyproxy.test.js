import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createHash } from 'node:crypto';
import { ENV, film, open, setup } from './helpers.js';

const BASE = 'https://casa.example/easy';
const PASSWORD = 'segreta-e-lunga';
const env = { ...ENV, JANUSYNC_EASYPROXY_URL: `${BASE}/`, JANUSYNC_EASYPROXY_PASSWORD: PASSWORD };

/** Come `open_state` in EasyProxy: 16 byte di nonce, 16 di controllo, poi il testo cifrato. */
function unseal(link) {
  const [address, token] = link.split('?sx=');
  assert.equal(address, `${BASE}/proxy/hls/manifest.m3u8`);
  const raw = Buffer.from(token, 'base64url');
  const key = createHash('sha256').update(`easyproxy-state-v1:proxy-url-v1:${PASSWORD}`).digest();
  const cipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 16)).setAuthTag(raw.subarray(16, 32));
  const { q, exp } = JSON.parse(Buffer.concat([cipher.update(raw.subarray(32)), cipher.final()]).toString('utf8'));
  return { ...Object.fromEntries(q), exp };
}

test('EasyProxy: la playlist di VixSrc contiene solo link cifrati e validi un giorno', async () => {
  const [{ playlist, headers, original, note, quality }] = await setup({ env }).search.one('vixsrc', film());
  assert.deepEqual([headers, original, note, quality], [undefined, undefined, 'Tramite EasyProxy', '1080p']);
  assert.doesNotMatch(playlist, new RegExp(`vixsrc|${PASSWORD}`));
  const links = playlist.match(/https:[^"\n]+/g).map(unseal);
  assert.equal(links.length, 5, 'video, due audio, due sottotitoli');
  const { exp, ...video } = links.at(-1);
  assert.deepEqual([video.d, video.direct_hls, video.warp, video.h_Referer], ['https://vixsrc.to/playlist/1?rendition=1080p', '1', 'off', 'https://vixsrc.to/']);
  assert.ok(Math.abs(exp - Date.now() / 1000 - 86_400) < 60);
});

test('EasyProxy: un link diretto resta un link, senza playlist', async () => {
  const master = { status: 200, headers: {}, text: '#EXTM3U\n#EXTINF:4,\n0.ts' };
  const page = { status: 200, headers: {}, text: "<script>window.masterPlaylist = { params: { 'token': 'abc' }, url: 'https://vixsrc.to/playlist/7' }</script>" };
  const vixsrc = ({ pathname }) => (pathname.startsWith('/api/') ? { ...page, text: '{"src":"/embed/7"}' } : pathname.startsWith('/embed') ? page : master);
  const [video] = await setup({ env, sites: { 'vixsrc.to': vixsrc } }).search.one('vixsrc', film());
  assert.equal(unseal(video.url).d, 'https://vixsrc.to/playlist/7.m3u8?token=abc');
  assert.equal('playlist' in video, false);
});

test('EasyProxy: nell\'addon cambiano solo VixSrc e GanDual', async () => {
  const app = await open({ env });
  const { streams } = await (await fetch(`${app.base}/stream/movie/tt1375666.json`)).json();
  assert.equal(streams[0].url, `${app.base}/play/vixsrc/movie/tt1375666/1080p.m3u8`);
  assert.equal(streams[0].behaviorHints.proxyHeaders, undefined, 'le intestazioni le aggiunge EasyProxy');
  assert.match(streams[0].description, /Tramite EasyProxy$/);
  const others = streams.slice(2).filter(({ name }) => !name.includes('GanDual'));
  assert.ok(others.length && others.every(({ url, description }) => !url.includes('sx=') && !description.includes('EasyProxy')));
  assert.match(await (await fetch(streams[0].url)).text(), /^https:\/\/casa\.example\/easy\/proxy\/hls\/manifest\.m3u8\?sx=/m);
  app.close();
});

test('EasyProxy: indirizzo e password vanno insieme', () => {
  assert.throws(() => setup({ env: { ...ENV, JANUSYNC_EASYPROXY_URL: BASE } }), /servono sia/);
});

test('GanDual: le due qualità migliori di Movy, tramite EasyProxy', async () => {
  const { search, log } = setup({ env });
  const videos = await search.one('gandual', film('tt1375666'));
  assert.deepEqual(videos.map(({ quality, audio, note }) => [quality, audio, note]), [['2160p', ['originale'], 'Tramite EasyProxy'], ['1080p', ['originale'], 'Tramite EasyProxy']]);
  const { d, h_Referer: referer } = unseal(videos[0].playlist.match(/^https:.+$/m)[0]);
  assert.deepEqual([d, referer], ['https://video.movy.example/27205/uhd.m3u8', 'https://www.movy.sx/']);
  assert.deepEqual((await search.test('gandual', film())).notes, ['Qualità di Movy: 3840x1600 H.264/AAC 16.0 Mbps, 1920x800 H.264/AAC 6.0 Mbps, 1280x534 H.264/AAC 3.0 Mbps']);
  assert.doesNotMatch(log.join(), new RegExp(PASSWORD));
});

test('GanDual: assente senza EasyProxy, e un errore dice cosa non va', async () => {
  assert.ok(!setup().search.active().some(({ id }) => id === 'gandual'));
  const failure = async (extractor, query = film()) => (await setup({ env, extractor }).search.test('gandual', query)).error;
  assert.equal(await failure(undefined, film('603')), 'EasyProxy, estrattore movy: HTTP 500 Movy: no playable playlist link');
  assert.equal(await failure(async () => new Response('', { status: 401 })), 'EasyProxy: password non valida');
  assert.equal(await failure(async () => new Response('<html>accesso', { status: 302 })), 'EasyProxy, estrattore movy: HTTP 302');
  assert.equal(await failure(async () => new Response('{"error": "titolo assente"}', { status: 404 })), 'EasyProxy, estrattore movy: HTTP 404 titolo assente');
  assert.equal(await failure(async () => new Response('<html>')), 'EasyProxy: risposta non valida');
  assert.equal(await failure(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }), 'EasyProxy non risponde: ECONNREFUSED');
});
