import test from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { easyProxy, limitedVixsrc } from './fixtures/sites.js';
import { ENV, episode, film, italian, open, setup } from './helpers.js';
import { lostAudio } from '../src/probe.js';
import { GanDual } from '../src/sources/gandual.js';
import { SOURCES } from '../src/sources/index.js';

const BASE = 'https://casa.example/easy';
const PASSWORD = 'segreta-e-lunga';
const env = { ...ENV, JANUSYNC_EASYPROXY_URL: `${BASE}/`, JANUSYNC_EASYPROXY_PASSWORD: PASSWORD };

/** Come `open_state` in EasyProxy: 16 byte di nonce, 16 di controllo, poi il testo cifrato. */
function unseal(link, path = '/proxy/hls/manifest.m3u8') {
  const [address, token] = link.split('?sx=');
  assert.equal(address, BASE + path);
  const raw = Buffer.from(token, 'base64url');
  const key = createHash('sha256').update(`easyproxy-state-v1:proxy-url-v1:${PASSWORD}`).digest();
  const cipher = createDecipheriv('aes-256-gcm', key, raw.subarray(0, 16)).setAuthTag(raw.subarray(16, 32));
  const { q, exp } = JSON.parse(Buffer.concat([cipher.update(raw.subarray(32)), cipher.final()]).toString('utf8'));
  return { ...Object.fromEntries(q), exp };
}

test('EasyProxy: la playlist di VixSrc contiene solo link cifrati e validi un giorno', async () => {
  const [{ playlist, headers, original, note, quality }] = await setup({ env }).search.one('vixsrc', film());
  assert.deepEqual([headers, original, italian(note), quality], [undefined, undefined, 'Tramite EasyProxy', '1080p']);
  assert.doesNotMatch(playlist, new RegExp(`vixsrc|${PASSWORD}`));
  const links = playlist.match(/https:[^"\n]+/g).map((link) => unseal(link));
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
  const all = (await (await fetch(`${app.base}/stream/movie/tt1375666.json`)).json()).streams;
  const streams = all.filter(({ name }) => !name.includes('GanDual'));
  assert.deepEqual(all.slice(0, 2).map(({ name }) => name), ['JanuSync\nGanDual Movy 2160p', 'JanuSync\nVixSrc 1080p'], 'GanDual per primo, solo dove migliora VixSrc');
  const play = await fetch(all[0].url, { redirect: 'manual' });
  assert.equal(all[0].url, `${app.base}/play/gandual/movie/tt1375666/2160p-movy-ita.m3u8`);
  assert.deepEqual([play.status, play.headers.get('access-control-allow-origin')], [302, '*']);
  assert.ok(unseal(play.headers.get('location'), '/dual/manifest.m3u8').d);
  assert.equal(streams[0].url, `${app.base}/play/vixsrc/movie/tt1375666/1080p.m3u8`);
  assert.equal(streams[0].behaviorHints.proxyHeaders, undefined, 'le intestazioni le aggiunge EasyProxy');
  assert.match(streams[0].description, /Tramite EasyProxy$/);
  const others = streams.slice(2);
  assert.ok(others.length && others.every(({ url, description }) => !url.includes('sx=') && !description.includes('EasyProxy')));
  assert.match(await (await fetch(streams[0].url)).text(), /^https:\/\/casa\.example\/easy\/proxy\/hls\/manifest\.m3u8\?sx=/m);
  app.close();
});

test('EasyProxy: indirizzo e password vanno insieme', () => {
  assert.throws(() => setup({ env: { ...ENV, JANUSYNC_EASYPROXY_URL: BASE } }), /needs both/);
});

/** VixSrc fino a 720p: GanDual ha da offrire sia il 4K sia il 1080p. */
const limited = { 'vixsrc.to': limitedVixsrc };
/** VixSrc senza il titolo, quindi senza audio italiano. */
const noItalian = { 'vixsrc.to': () => ({ status: 404, headers: {}, text: '' }) };
const PREPARED = /^(pronta|era già pronta)$/;

/** Aspetta la fine di una preparazione. */
async function finished(search, query = film()) {
  for (let turn = 0; turn < 100; turn++) {
    const job = search.prepared('gandual', query);
    if (!job.running) return italian(job.rows.map(({ name, state, text }) => [name, state, text]));
    await wait(10);
  }
  throw new Error('la preparazione non finisce');
}

test('GanDual: 4K e 1080p con l\'audio italiano, in un link che apre solo quella coppia', async () => {
  const { search, log } = setup({ env, sites: limited, extractor: easyProxy({ archive: new Map([[2160, 'ok']]) }) });
  const videos = await search.one('gandual', film('tt1375666'));
  assert.deepEqual(italian(videos.map(({ quality, audio, note }) => [quality, audio, note])), [
    ['2160p', ['ITA', 'originale'], 'Sincronia pronta'], ['1080p', ['ITA', 'originale'], 'Sincronia da misurare: primo avvio lento']]);
  const { exp, d } = unseal(videos[1].target, '/dual/manifest.m3u8');
  // Valori calcolati come `_stable_spec_id` di EasyProxy: se cambiano, le sincronie già misurate non si ritrovano.
  const { audio, ...pair } = JSON.parse(Buffer.from(d, 'base64url'));
  assert.match(audio.url, /^https:\/\/vixsrc\.to\/playlist\/.+token=/, 'link già firmato, senza l\'estrattore di EasyProxy');
  assert.deepEqual([audio.headers.Referer, audio.warp, audio.extractor], ['https://vixsrc.to/', 'off', undefined]);
  assert.deepEqual(pair, {
    video: { extractor: 'movy', d: 'https://www.movy.sx/movie/27205?title=Inception&year=2010&imdb=tt1375666&server=miami', warp: 'off' },
    audio_lang: 'ita', resolution: 800, media_key: 'b1c043bc8444b8a632cbe80a', video_fingerprint: 'c47ae101319660dd6478',
    original_lang: 'en',
  });
  assert.ok(Math.abs(exp - Date.now() / 1000 - 86_400) < 60);
  assert.doesNotMatch(log.join(), new RegExp(PASSWORD));
});

test('GanDual: senza audio italiano, o se la misura è già fallita, c\'è la versione originale', async () => {
  const { search } = setup({ env, sites: noItalian });
  const videos = await search.one('gandual', film());
  assert.deepEqual(italian(videos.map(({ quality, audio, note }) => [quality, audio, note])), [['2160p', ['originale'], 'Tramite EasyProxy'], ['1080p', ['originale'], 'Tramite EasyProxy']]);
  const { d, h_Referer: referer } = unseal(videos[0].playlist.match(/^https:.+$/m)[0]);
  assert.deepEqual([d, referer], ['https://video.movy.example/27205/uhd.m3u8', 'https://www.movy.sx/']);
  await assert.rejects(search.prepare('gandual', film()), /nothing to prepare/);

  const failed = await setup({ env, sites: limited, extractor: easyProxy({ archive: new Map([[2160, 'incompatible']]) }) }).search.one('gandual', film());
  assert.deepEqual(failed.map(({ quality, audio }) => [quality, String(audio[0])]), [['2160p', 'ITA'], ['1080p', 'ITA'], ['2160p', 'original']]);
});

test('GanDual: dopo una misura fallita, versione italiana e originale hanno link diversi', async () => {
  const app = await open({ env, extractor: easyProxy({ archive: new Map([[2160, 'incompatible']]) }) });
  const { streams } = await (await fetch(`${app.base}/stream/movie/tt1375666.json`)).json();
  const [italian, original] = streams;
  assert.deepEqual([italian.name, original.name], ['JanuSync\nGanDual Movy 2160p', 'JanuSync\nGanDual Movy 2160p (originale)']);
  assert.notEqual(italian.behaviorHints.bingeGroup, original.behaviorHints.bingeGroup);
  assert.equal((await fetch(italian.url, { redirect: 'manual' })).status, 302);
  const played = await fetch(original.url, { redirect: 'manual' });
  assert.equal(played.status, 200);
  assert.match(await played.text(), /RESOLUTION=3840x1600/);
  app.close();
});

test('GanDual: prova di un titolo', async () => {
  const { notes, videos } = await setup({ env, sites: limited, extractor: easyProxy({ cinejoy: true }) }).search.test('gandual', film());
  assert.deepEqual(italian(notes).map((note) => note.replace(/\d+ ms/, 'N ms')), ['Server di Movy: miami, 0 s', 'Qualità di Movy: 3840x1600 H.264/AAC 16.0 Mbps, 1920x800 H.264/AAC 6.0 Mbps, 1280x534 H.264/AAC 3.0 Mbps', 'Pezzi di Movy: MPEG-TS', 'Audio di Movy: nessuna traccia separata',
    'Server di Cinejoy: Light, 0 s', 'Qualità di Cinejoy: 3840x2160 H.264/AAC 20.0 Mbps, 1920x1080 H.264/AAC 6.0 Mbps', 'Pezzi di Cinejoy: fMP4', 'Audio di Cinejoy: ENG',
    'Audio italiano di VixSrc: presente, 720p', 'Controllo dell\'audio italiano: pezzi mancanti 0 su 10, N ms']);
  assert.deepEqual(videos.map(({ checks }) => checks), [[], []], 'il video unito esiste solo in EasyProxy');
  const relayed = await setup({ env }).search.test('vixsrc', film());
  assert.deepEqual(relayed.videos[0].checks.map(({ name, ok }) => [italian(name), ok]), [['Dal server', true]]);
});

const brief = (videos) => italian(videos.map(({ from, quality, audio }) => [from, quality, audio])).map(([from, quality, audio]) => `${from} ${quality} ${audio}`);
const fhd = { manifest: '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080\n1080.m3u8\n' };
/** Ricerca con Cinejoy disponibile e le scelte della pagina: `videos` sono i siti in ordine, con "-" quelli spenti. */
const mixed = async ({ videos = ['movy', 'cinejoy'], both, found, cinejoy = true, sites = limited, id, patience }) => {
  const choice = { id: 'gandual', enabled: true, both, videos: videos.map((name) => ({ id: name.replace('-', ''), enabled: !name.startsWith('-') })) };
  const sources = SOURCES.map((source) => (source.id === 'gandual' && patience ? new GanDual({ patience }) : source));
  return setup({ env, sites, sources, saved: { sources: [choice] }, extractor: easyProxy({ found, cinejoy }) }).search.one('gandual', film(id));
};

test('GanDual: Cinejoy aggiunge ciò che manca a Movy, con una misura propria', async () => {
  const videos = await mixed({ found: fhd });
  assert.deepEqual(brief(videos), ['Cinejoy 2160p ITA,originale', 'Movy 1080p ITA,originale']);
  const { video, media_key: title, video_fingerprint: file, resolution } = videos[0].pair;
  assert.deepEqual([video, resolution], [{ extractor: 'cinejoy', d: 'https://cinejoy.pk/watch/movie/27205?server=Light', warp: 'off' }, 2160]);
  const digest = (text, length) => createHash('sha1').update(text).digest('hex').slice(0, length);
  const page = 'cinejoy|https://cinejoy.pk/watch/movie/27205';
  assert.deepEqual([title, file], [digest(page, 24), digest(`video|${page}?server=Light`, 20)]);
  assert.deepEqual(brief(await mixed({ id: '555' })), ['Cinejoy 2160p ITA,originale', 'Cinejoy 1080p ITA,originale'], 'Movy non ha il titolo');
  assert.deepEqual(brief(await mixed({ id: '555', sites: noItalian })), ['Cinejoy 2160p ENG', 'Cinejoy 1080p ENG'], 'senza italiano resta l\'originale');
});

test('GanDual: ordine e scelta dei siti video', async () => {
  const names = async (options) => brief(await mixed(options)).map((text) => text.split(' ITA')[0]);
  assert.deepEqual(await names({}), ['Movy 2160p', 'Movy 1080p']);
  assert.deepEqual(await names({ videos: ['cinejoy', 'movy'] }), ['Cinejoy 2160p', 'Cinejoy 1080p']);
  assert.deepEqual(await names({ videos: ['movy', '-cinejoy'], found: fhd }), ['Movy 1080p']);
  assert.deepEqual(await names({ videos: ['-movy', 'cinejoy'] }), ['Cinejoy 2160p', 'Cinejoy 1080p']);
  assert.deepEqual(await names({ both: true }), ['Movy 2160p', 'Cinejoy 2160p', 'Movy 1080p', 'Cinejoy 1080p']);
});

test('GanDual: un sito lento o guasto non toglie i video dell\'altro', async () => {
  const slow = async () => { await wait(300); return new Response('', { status: 500 }); };
  const started = performance.now();
  assert.equal((await mixed({ cinejoy: slow, patience: { first: 200, others: 50 } })).length, 2);
  assert.ok(performance.now() - started < 250, 'non si aspetta chi è in ritardo');
  const late = async () => { await wait(100); return easyProxy({ cinejoy: true })('http://x/extractor/video?host=cinejoy&d=https://cinejoy.pk/watch/movie/1', { headers: { 'x-api-password': PASSWORD } }); };
  assert.equal((await mixed({ id: '555', cinejoy: late, patience: { first: 20, others: 20 } })).length, 2, 'se è l\'unico si aspetta');
  const { search } = setup({ env });
  assert.equal((await search.test('gandual', film('1'))).error.toString().includes('movy'), true, 'se falliscono tutti si legge il primo motivo');
});

test('GanDual: la prova chiede solo i siti accesi, e dice perché uno non risponde', async () => {
  const notes = async (videos) => italian((await setup({ env, sites: noItalian, saved: { sources: [{ id: 'gandual', enabled: true, videos }] } }).search.test('gandual', film('555'))).notes);
  const italianLine = 'Audio italiano di VixSrc: assente';
  assert.deepEqual(await notes(), ['Movy, dopo 0 s: Non trovato', 'Cinejoy, dopo 0 s: EasyProxy, estrattore cinejoy: HTTP 500 All Cinejoy servers failed to return a valid stream', italianLine]);
  assert.deepEqual(await notes([{ id: 'cinejoy', enabled: false }]), ['Movy, dopo 0 s: Non trovato', italianLine]);
  const asked = [];
  const extractor = (url, options) => { asked.push(new URL(url).searchParams.get('d')); return easyProxy()(url, options); };
  await setup({ env, extractor }).search.one('gandual', episode('1396', 2, 3));
  assert.ok(asked.includes('https://cinejoy.pk/watch/tv/1396/2/3'));
});

test('GanDual: un avviso se il server ha perso parte dell\'audio italiano, e si può spegnere', async () => {
  const run = async (answer, saved) => {
    const { net, search } = setup({ env, saved, sites: { ...limited, 'sc-u1-01.vix-content.example': ({ pathname }) => answer(Number(/\d+/.exec(pathname)[0])) } });
    const videos = await search.one('gandual', film());
    return [italian(videos.map(({ note }) => note)), net.calls.filter(({ host }) => host.includes('vix-content')).length];
  };
  const reply = (status) => ({ status, headers: {}, text: '' });
  const sync = 'Sincronia da misurare: primo avvio lento';
  const warned = `${sync} · Audio italiano incompleto: a tratti manca`;
  assert.deepEqual(await run((n) => reply(n % 8 ? 200 : 500)), [[warned, warned], 10], 'pezzi sparsi in tutto il film');
  assert.deepEqual(await run((n) => reply(n ? 200 : 500)), [[sync, sync], 10], 'un errore solo può essere passeggero');
  assert.deepEqual(await run(() => reply(403)), [[sync, sync], 10], 'un rifiuto non vuol dire che il pezzo manca');
  assert.deepEqual(await run(() => reply(500), { checkAudio: false }), [[sync, sync], 0], 'spento non chiede nulla');
});

test('audio incompleto: oltre il tempo massimo conta solo chi ha risposto', async () => {
  const playlist = '#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="ita",URI="a.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1,AUDIO="a"\nv.m3u8\n';
  const media = (parts) => async (url) => (url.endsWith('.m3u8') ? { text: '0.ts\n1.ts\n2.ts' } : parts(url));
  const video = { playlist, original: 'https://x.example/m.m3u8' };
  assert.deepEqual(await lostAudio(video, { media: media((url) => (url.endsWith('2.ts') ? wait(5000, null, { ref: false }) : null)) }, 50), { lost: 2, total: 2 });
  assert.equal(await lostAudio(video, { media: () => wait(5000, null, { ref: false }) }, 50), null);
  assert.equal(await lostAudio({ url: 'https://x.example/v.mp4' }, {}), null);
});

test('GanDual: un altro server di Movy ha una misura propria', async () => {
  const manifest = '#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=1920x1080\nhttps://video.movy.example/altro/1080.m3u8\n';
  const found = { source_page: 'https://www.movy.sx/movie/27205?server=boise', manifest };
  const [video, ...others] = await setup({ env, sites: limited, extractor: easyProxy({ found }) }).search.one('gandual', film());
  assert.deepEqual([video.quality, video.pair.resolution, others.length], ['1080p', 1080, 0], 'dalla playlist preparata da EasyProxy');
  assert.match(video.pair.video.d, /server=boise$/);
  assert.equal(video.pair.media_key, 'b1c043bc8444b8a632cbe80a');
  assert.equal(video.pair.video_fingerprint, '763977b73762513bf35c');
});

test('GanDual: compare solo se migliora VixSrc', async () => {
  const offers = async (options) => (await setup({ env, ...options }).search.one('gandual', film())).map(({ quality }) => quality);
  const only = (size) => ({ found: { manifest: size ? `#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=${size}\na.m3u8\n` : '#EXTM3U\n#EXTINF:4,\n0.ts\n' } });
  assert.deepEqual(await offers(), ['2160p'], 'VixSrc ha già il 1080p');
  assert.deepEqual(await offers({ sites: limited, extractor: easyProxy(only('1280x690')) }), [], 'stessa qualità');
  assert.deepEqual(await offers({ sites: limited, extractor: easyProxy(only()) }), [], 'qualità ignota');
  assert.deepEqual(await offers({ sites: noItalian, extractor: easyProxy(only()) }), [''], 'senza italiano è meglio di niente');
  assert.deepEqual(await offers({ sites: noItalian, extractor: easyProxy(only('640x360')) }), [], 'sotto i 720p mai');
  const { error, videos, notes } = await setup({ env, sites: limited, extractor: easyProxy(only('1280x690')) }).search.test('gandual', film());
  assert.deepEqual([error, videos.length, italian(notes).includes('Niente di meglio di VixSrc: nessun video proposto')], [undefined, 0, true]);
});

test('GanDual: funziona anche con un EasyProxy che non indica il server', async () => {
  const [video] = await setup({ env, sites: limited, extractor: easyProxy({ found: { source_page: undefined } }) }).search.one('gandual', film());
  assert.equal(video.pair.video_fingerprint, 'c47ae101319660dd6478');
  assert.doesNotMatch(video.pair.video.d, /server=/);
});

test('GanDual: la preparazione misura ogni qualità, una volta sola', async () => {
  const asked = [];
  const archive = new Map([[2160, 'ok']]);
  const { search } = setup({ env, sites: limited, saveTime: 0, extractor: easyProxy({ archive, asked }) });
  assert.equal(search.prepared('gandual', film()), null);
  const [first, again] = await Promise.all([search.prepare('gandual', film()), search.prepare('gandual', film())]);
  assert.equal(first, again, 'due richieste uguali seguono lo stesso lavoro');
  assert.deepEqual(await finished(search), [['Movy 2160p', 'ok', 'era già pronta'], ['Movy 1080p', 'ok', 'pronta']]);
  assert.deepEqual(asked.map(({ resolution }) => resolution), [2160, 800]);
  assert.ok((await search.one('gandual', film())).every(({ note }) => italian(note) === 'Sincronia pronta'), 'il risultato di prima non resta in memoria');
});

test('GanDual: una qualità che non si sincronizza non ferma le altre', async () => {
  const measure = ({ resolution }) => (resolution === 2160 ? { status: 'error', detail: 'DUAL sync failed' } : { status: 'ok', sync: { status: 'ok' } });
  const { search } = setup({ env, sites: limited, saveTime: 0, extractor: easyProxy({ measure }) });
  await search.prepare('gandual', film());
  const rows = await finished(search);
  assert.deepEqual(rows[0], ['Movy 2160p', 'error', 'EasyProxy, misura: HTTP 409 DUAL sync failed']);
  assert.match(rows[1][2], PREPARED);
});

test('GanDual: un errore passeggero della fonte si riprova una volta', async () => {
  const outcome = async (options) => {
    const asked = [];
    const { search } = setup({ env, saveTime: 0, extractor: easyProxy({ asked, ...options }) }); // solo il 4K
    await search.prepare('gandual', film());
    return [(await finished(search))[0].slice(1), asked.length];
  };
  const down = { status: 'error', detail: 'source returned HTTP 503', code: 502 };
  let calls = 0;
  assert.deepEqual(await outcome({ measure: () => (++calls === 1 ? down : { status: 'ok', sync: { status: 'ok' } }) }), [['ok', 'pronta'], 2]);
  assert.deepEqual(await outcome({ measure: () => ({ ...down, saved: true }), broken: true }), [['ok', 'pronta'], 2], 'la misura c\'è: falliscono i passaggi dopo');
  assert.deepEqual(await outcome({ measure: () => ({ ...down, saved: true }) }), [['ok', 'pronta'], 2], 'al secondo tentativo la misura è già in archivio');
  assert.deepEqual(await outcome({ measure: () => down }), [['error', 'EasyProxy, misura: HTTP 502 source returned HTTP 503'], 2]);
  assert.deepEqual(await outcome({ measure: () => ({ status: 'error', detail: 'DUAL sync failed' }) }), [['error', 'EasyProxy, misura: HTTP 409 DUAL sync failed'], 1], 'una misura non riuscita non si ripete');
});

test('GanDual: preparazione dalla pagina', async () => {
  const app = await open({ env, sites: limited, saveTime: 0, saved: { password: 'abcd-efgh-jkmn' } });
  const address = `${app.root}/api/prepare/gandual/movie/27205`;
  assert.equal((await fetch(address, { method: 'POST' })).status, 401);
  const login = await fetch(`${app.root}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"password":"abcd-efgh-jkmn"}' });
  const headers = { cookie: login.headers.get('set-cookie').split(';')[0] };
  assert.deepEqual(await (await fetch(address, { headers })).json(), { running: false, rows: [] });
  const job = await (await fetch(address, { method: 'POST', headers })).json();
  assert.deepEqual([job.running, job.rows.map(({ name }) => name)], [true, ['Movy 2160p', 'Movy 1080p']]);
  await finished(app.search);
  assert.equal((await (await fetch(address, { headers })).json()).running, false);
  assert.equal((await fetch(`${app.root}/api/prepare/gandual/movie/x`, { method: 'POST', headers })).status, 400);
  const missing = await fetch(`${app.root}/api/prepare/vixsrc/movie/27205`, { method: 'POST', headers });
  assert.deepEqual([missing.status, (await missing.json()).error], [409, 'Per questo titolo non c\'è nulla da preparare.']);
  app.close();
});

test('EasyProxy: le richieste del server usano l\'indirizzo interno, i link quello pubblico', async () => {
  const addresses = [];
  const extractor = (address, options) => { addresses.push(address); return easyProxy()(address, options); };
  const [video] = await setup({ env: { ...env, JANUSYNC_EASYPROXY_INTERNAL_URL: 'http://easyproxy:7860' }, extractor }).search.one('gandual', film());
  assert.ok(addresses.length === 3 && addresses.every((address) => address.startsWith('http://easyproxy:7860/')));
  assert.ok(video.target.startsWith(`${BASE}/dual/`));
});

test('GanDual: assente senza EasyProxy, e un errore dice cosa non va', async () => {
  assert.ok(!setup().search.active().some(({ id }) => id === 'gandual'));
  const failure = async (extractor, query = film()) => italian((await setup({ env, sites: limited, extractor }).search.test('gandual', query)).error);
  assert.equal(await failure(undefined, film('555')), undefined, 'titolo che Movy non ha: non è un errore');
  assert.equal(await failure(undefined, film('603')), 'EasyProxy, estrattore movy: HTTP 500 Movy: no playable playlist link');
  assert.equal(await failure(async () => new Response('', { status: 401 })), 'EasyProxy: password non valida');
  assert.equal(await failure(async () => new Response('<html>accesso', { status: 302 })), 'EasyProxy, estrattore movy: HTTP 302');
  assert.equal(await failure(async () => new Response('{"error": "titolo assente"}', { status: 404 })), 'EasyProxy, estrattore movy: HTTP 404 titolo assente');
  assert.equal(await failure(async () => new Response('<html>')), 'EasyProxy: risposta non valida');
  assert.equal(await failure(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } }); }), 'EasyProxy non risponde: ECONNREFUSED');
});
