import test from 'node:test';
import assert from 'node:assert/strict';
import { MasterPlaylist } from '../src/lib/hls.js';
import { linkByPosition, parsePlayers, score } from '../src/sources/guardoserie.js';
import { pickEpisode, seasonSets, subtitleFiles, yearsOf } from '../src/sources/raiplay.js';
import { signedPlaylist, vixEpisode } from '../src/sources/vixcloud.js';
import { json, limitedVixsrc, missing, page, streamingcommunity } from './fixtures/sites.js';
import { episode, film, setup } from './helpers.js';

const find = async (id, query, options) => {
  const context = setup(options);
  return { videos: await context.search.one(id, query), ...context };
};

test('VixSrc: le due qualità migliori, ognuna con la sua playlist', async () => {
  const { videos } = await find('vixsrc', film());
  assert.deepEqual(videos.map((v) => v.quality), ['1080p', '720p']);
  const [{ playlist, audio, subtitles, codecs, headers }] = videos;
  assert.deepEqual([audio, subtitles, codecs], [['ITA', 'ENG', 'FRA'], ['ITA'], ['H.264', 'AAC']]);
  assert.equal(headers.Referer, 'https://vixsrc.to/');
  assert.equal(playlist.match(/STREAM-INF/g).length, 1);
  assert.match(playlist, /URI="https:\/\/vixsrc\.to\/playlist\/1\?type=audio&rendition=ita"/);
  assert.doesNotMatch(playlist, /French|rendition=720p/, 'solo le tracce della qualità scelta');
});

test('VixSrc: se un identificativo non basta prova l\'altro', async () => {
  const { videos, net } = await find('vixsrc', film('637'));
  assert.equal(videos.length, 2);
  assert.ok(net.calls.some(({ url }) => url.includes('/api/movie/tt0118799')));
});

test('VixSrc: senza chiave TMDB risponde comunque', async () => {
  assert.equal((await find('vixsrc', film(), { env: {} })).videos.length, 2);
});

const limited = { 'vixsrc.to': limitedVixsrc };
const communityCalls = ({ calls }) => calls.filter(({ host }) => host.startsWith('streamingcommunity'));

test('VixSrc: se nega il 1080p lo chiede passando da StreamingCommunity', async () => {
  for (const query of [film(), episode('1396', 1, 2)]) {
    const { videos, net } = await find('vixsrc', query, { sites: limited });
    assert.deepEqual(videos.map(({ quality, audio }) => [quality, audio]), [['1080p', ['ITA']], ['720p', ['ITA']]]);
    assert.equal(videos[0].headers.Referer, 'https://vixcloud.cc/');
    assert.match(videos[0].playlist, /https:\/\/vixcloud\.cc\/playlist\/1\?rendition=1080p/);
    assert.ok(communityCalls(net).length <= 5);
  }
  assert.equal(communityCalls((await find('vixsrc', film())).net).length, 0, 'se il 1080p c\'è già non serve');
});

test('VixSrc: se l\'altra strada non riesce restano i suoi video', async () => {
  const refuse = () => ({ status: 403, headers: {}, text: '' });
  const cases = [
    [film('603')], [episode('1396', 1, 1), { 'vixcloud.cc': refuse }], [film(), { 'streamingcommunityz.services': refuse }],
    [film(), { 'streamingcommunityz.services': () => page('<h1>nuovo sito</h1>') }],
  ];
  for (const [query, sites] of cases) {
    const { videos, log } = await find('vixsrc', query, { sites: { ...limited, ...sites } });
    assert.deepEqual(videos.map((v) => v.quality), ['720p', '480p']);
    assert.doesNotMatch(log.join(), /interno/);
  }
});

test('VixSrc: la prova spiega perché manca il 1080p', async () => {
  const { search } = setup({ sites: limited });
  assert.deepEqual((await search.test('vixsrc', film())).notes, [
    'Il player dichiara: canPlayFHD = false', 'Qualità senza h=1: 1280x720, 854x480',
    'Qualità con h=1: vixsrc.to: HTTP 403', 'Passando da StreamingCommunity: 1920x1080, 1280x720',
  ]);
  const strange = setup({ sites: { ...limited, 'streamingcommunityz.services': (url) => (url.pathname.includes('/iframe/') ? page('<iframe src="https://altro.example/e"></iframe>') : streamingcommunity(url)) } });
  assert.equal((await strange.search.test('vixsrc', film())).notes.at(-1), 'Passando da StreamingCommunity: player non riconosciuto: altro.example');
  assert.equal((await search.test('vixsrc', film('603'))).notes.at(-1), 'Passando da StreamingCommunity: nessun risultato');
  assert.equal((await search.test('vixsrc', film('555'))).notes.at(-1), 'Passando da StreamingCommunity: titolo non trovato fra lamica (senza ID)');
});

test('VixSrc: indirizzo firmato e player cambiato', () => {
  const html = "<script>window.masterPlaylist = { params: { 'token': 'abc', 'expires': '9', 'asn': '' }, url: 'https:\\/\\/vixsrc.to\\/playlist\\/7?b=1' }</script>";
  assert.equal(signedPlaylist(html, 'https://vixsrc.to'), 'https://vixsrc.to/playlist/7.m3u8?b=1&token=abc&expires=9');
  assert.throws(() => signedPlaylist('<script></script>', 'https://vixsrc.to'), /è cambiato/);
});

test('VixSrc: le stagioni di Lupin seguono la numerazione del sito', () => {
  const at = (season, number) => Object.values(vixEpisode({ id: '96677', season, episode: number }));
  assert.deepEqual([at(1, 5), at(1, 6), at(2, 1), at(3, 7)], [[1, 5], [2, 1], [3, 1], [4, 7]]);
});

test('Altadefinizione: un file per server, solo se risponde, con dimensione e bitrate', async () => {
  const { videos, net } = await find('altadefinizione', film());
  assert.deepEqual(videos.map(({ url, quality, size, bitrate }) => [url, quality, size, bitrate]), [['https://edge-2.example.com/v.mp4', '1080p', 1.8e9, 2e6]]);
  const cookies = net.calls.filter(({ headers }) => headers.cookie).map(({ host }) => host);
  assert.deepEqual(cookies, ['altastreaming.duckdns.org'], 'il cookie va solo al suo sito');
});

test('Altadefinizione: accesso scaduto o verifica richiesta sono errori, non elenchi vuoti', async () => {
  for (const [answer, expected] of [[{ status: 401, headers: {}, text: '' }, /HTTP 401/], [json({ gate: 'captcha' }), /chiede una verifica/]]) {
    const { videos, log } = await find('altadefinizione', film(), { sites: { 'altastreaming.duckdns.org': () => answer } });
    assert.deepEqual(videos, []);
    assert.match(log[0], expected);
  }
});

test('Guardoserie: episodio con audio italiano prima dei sottotitoli', async () => {
  const { videos } = await find('guardoserie', episode('1396', 1, 1));
  assert.deepEqual(videos.map(({ container, audio, subtitles }) => [container, audio, subtitles]), [['hls', ['ITA'], []], ['mp4', ['VO'], ['ITA']]]);
});

test('Guardoserie: film da Loadm; video rimosso; titolo assente', async () => {
  assert.equal((await find('guardoserie', film())).videos[0].url, 'https://s9.loadm-cdn.example.net/film/master.m3u8');
  for (const query of [episode('1396', 1, 2), film('637')]) {
    const { videos, log } = await find('guardoserie', query);
    assert.deepEqual(videos, []);
    assert.match(log[0], /non trovato/);
  }
});

test('Guardoserie: nella ricerca l\'apostrofo separa le parole', async () => {
  assert.equal((await find('guardoserie', film('555'))).videos.length, 1);
});

test('Guardoserie: i suggerimenti come riserva, con l\'anno controllato sulla pagina', async () => {
  const { videos, net } = await find('guardoserie', film('603'));
  assert.equal(videos.length, 1);
  assert.ok(net.calls.some(({ url }) => url.endsWith('/matrix-1973/')), 'il titolo uguale del 1973 è scartato');
});

test('Guardoserie: episodio per posizione solo se l\'indirizzo non ha i numeri', () => {
  const list = (...links) => `<div class="les-content">${links.map((link) => `<a href="https://g.example/episodio/${link}/">x</a>`).join('')}</div>`;
  const html = list('uno', 'due') + list('serie-stagione-2-episodio-3', 'finale');
  const at = (season, number) => linkByPosition(html, season, number)?.split('/').at(-2);
  assert.deepEqual([at(1, 2), at(2, 1), at(2, 2), at(1, 3), at(3, 1)], ['due', undefined, 'finale', undefined, undefined]);
});

test('Guardoserie: scelta della scheda', () => {
  const info = { name: 'Dune - Parte due', original: 'Dune: Part Two', year: 2024, poster: '/abc123.jpg' };
  const points = (name, year, poster) => score({ name, year, poster }, info);
  assert.ok(points('Dune &#8211; Parte due', 2024) >= 5);
  assert.ok(points('Titolo diverso', 2024, 'abc123') >= 5, 'basta la locandina');
  assert.ok(points('Dune', 2021) < 5);
  assert.ok(points('Dune: Part Two', 1984) < 5);
});

test('Guardoserie: player senza schede e senza doppioni', () => {
  const frame = '<iframe src="//uqload.vc/e/a1"></iframe>';
  assert.deepEqual(parsePlayers(frame + frame).map(({ url }) => url.href), ['https://uqload.vc/e/a1']);
});

test('RaiPlay: film alla qualità più alta', async () => {
  const { videos, net } = await find('raiplay', film());
  assert.equal(videos[0].quality, '1080p');
  const relinker = net.calls.find(({ host }) => host === 'mediapolis.rai.it');
  assert.match(relinker.url, /output=62/);
  assert.equal(relinker.headers['user-agent'], videos[0].headers['User-Agent']);
});

test('RaiPlay: sottotitoli ufficiali, solo dai siti Rai', async () => {
  const [video] = (await find('raiplay', film())).videos;
  assert.deepEqual([video.subtitles, video.subtitleFiles], [['ITA'], [{ language: 'ITA', url: 'https://www.raiplay.it/sottotitoli/film.srt' }]]);
  assert.deepEqual(subtitleFiles(undefined, 'https://www.raiplay.it'), []);
});

test('RaiPlay: il blocco fuori dall\'Italia è riconosciuto', async () => {
  const blocked = () => json({ video: ['https://mediapolis.rai.it/video_no_available.mp4'] });
  assert.match((await find('raiplay', film(), { sites: { 'mediapolis.rai.it': blocked } })).log[0], /non disponibile da questo paese/);
});

test('RaiPlay: episodio per numero, titolo, data e ordine; mai quelli protetti', async () => {
  const cases = [[1, 2, 's1e2'], [2, 1, 's2e1'], [2, 2, 's2e2'], [3, 1, 's3e1'], [3, 2, null], [1, 9, null]];
  for (const [season, number, expected] of cases) {
    const { videos } = await find('raiplay', episode('4242', season, number));
    assert.equal(videos[0] && new URL(videos[0].url).pathname.split('/')[1], expected ?? undefined, `${season}x${number}`);
  }
});

test('RaiPlay: gruppi di una stagione, anche per anno', () => {
  assert.deepEqual(yearsOf('St 2014/15'), { from: 2014, to: 2015 });
  assert.equal(yearsOf('Stagione 3'), null);
  const program = (...names) => ({ blocks: [{ name: 'Episodi', sets: names.map((name) => ({ name, path_id: name })) }, { name: 'Extra', sets: [{ name: 'Stagione 1', path_id: 'extra' }] }] });
  assert.deepEqual(seasonSets(program('Stagione 1', 'Stagione 11'), 1), [{ path: 'Stagione 1', ordered: true }, { path: 'Stagione 11', ordered: false }]);
  assert.equal(seasonSets(program('Stagione 2014-2015', 'Stagione 2015-2016'), 9, '2016-01-10')[0].path, 'Stagione 2015-2016');
});

test('RaiPlay: due episodi nello stesso giorno non si indovinano', () => {
  const episodes = [{ number: 1, name: 'Uno', date: '2020-01-01' }, { number: 2, name: 'Due', date: '2020-01-01' }];
  assert.equal(pickEpisode([{ name: 'Puntata del 01/01/2020', path_id: 'x' }], { season: 1, episode: 2 }, episodes, false), undefined);
});

test('nessuna fonte contatta server diversi dai propri', async () => {
  for (const id of ['vixsrc', 'altadefinizione', 'guardoserie', 'raiplay']) {
    for (const query of [film(), film('999'), episode('1396', 1, 1), episode('4242', 2, 1)]) {
      const { net, log } = await find(id, query); // il sito simulato rifiuta gli host sconosciuti
      assert.doesNotMatch(log.join(), /inattesa|interno/);
      assert.ok(net.calls.length <= 10, `${id} ${query.path}: ${net.calls.length} richieste`);
    }
  }
});

test('un sito irraggiungibile è un errore, una pagina assente no', async () => {
  const down = () => { throw Object.assign(new Error('x'), { code: 'ECONNREFUSED' }); };
  for (const [id, host] of [['vixsrc', 'vixsrc.to'], ['guardoserie', 'guardoseries.autos'], ['raiplay', 'www.raiplay.it']]) {
    assert.match((await find(id, film(), { sites: { [host]: down } })).log[0], /ECONNREFUSED/);
    assert.match((await find(id, film(), { sites: { [host]: () => missing } })).log[0], /non trovato/);
  }
});

test('playlist: qualità anche per film panoramici e in 4:3', () => {
  const quality = (size) => MasterPlaylist.parse(`#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1,RESOLUTION=${size}\nv.m3u8`, 'https://a.example/m.m3u8').variants[0].quality;
  assert.deepEqual(['3840x1600', '1920x800', '1440x1080', '1280x536', '640x360'].map(quality), ['2160p', '1080p', '1080p', '720p', '360p']);
  assert.equal(MasterPlaylist.parse('<html>', 'https://a.example/'), null);
});
