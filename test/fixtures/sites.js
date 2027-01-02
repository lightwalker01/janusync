// Siti simulati: risposte inventate con la struttura di quelle vere. Nessuna richiesta esce in rete.
export const json = (data) => ({ status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(data) });
export const page = (text) => ({ status: 200, headers: {}, text });
export const missing = { status: 404, headers: {}, text: '' };
const m3u8 = (...lines) => page(['#EXTM3U', ...lines].join('\n'));
const variant = (width, height, bandwidth, uri, extra = '') => [`#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},CODECS="avc1.640028,mp4a.40.2",RESOLUTION=${width}x${height}${extra}`, uri];

const movie = (id, imdb_id, title, original_title, release_date) => ({ id, imdb_id, title, original_title, original_language: 'en', release_date, runtime: 120, poster_path: `/poster${id}.jpg` });
const MOVIES = [
  movie(27205, 'tt1375666', 'Inception', 'Inception', '2010-07-15'),
  movie(603, 'tt0133093', 'Matrix', 'The Matrix', '1999-03-31'),
  movie(555, 'tt0000555', "L'amica", "L'amica", '2005-01-01'),
  movie(637, 'tt0118799', 'La vita è bella', 'La vita è bella', '1997-12-20'),
];
const show = (id, imdb_id, name, seasons) => ({ id, name, original_name: name, first_air_date: seasons[1].air_date, poster_path: `/poster${id}.jpg`, external_ids: { imdb_id }, seasons });
const season = (air_date, ...names) => ({
  air_date,
  episodes: names.map((name, i) => ({ episode_number: i + 1, name, runtime: 50, air_date: `${air_date.slice(0, 8)}${String(Number(air_date.slice(8)) + i * 7).padStart(2, '0')}` })),
});
const SHOWS = [
  show(1396, 'tt0903747', 'Breaking Bad', { 1: season('2008-01-20', 'Pilot', 'Il gatto è nel sacco') }),
  show(96677, 'tt2531336', 'Lupin', { 1: season('2021-01-08', 'Capitolo 1'), 3: season('2023-10-05', 'Capitolo 1') }),
  show(4242, 'tt0424242', 'Il commissario', {
    1: season('1999-05-06', 'Il ladro', 'La voce'), 2: season('2000-05-09', 'La luna', 'Il cane'), 3: season('2001-10-01', 'La gita', 'Il senso'),
  }),
];

function tmdb({ pathname, searchParams }) {
  const [kind, id, , number] = pathname.replace('/3/', '').split('/');
  if (kind === 'search') {
    const match = ({ title, name }) => (title ?? name).toLowerCase().includes(searchParams.get('query').toLowerCase());
    return json({ results: [{ media_type: 'person', name: 'Attore' }, ...MOVIES.filter(match).map((m) => ({ ...m, media_type: 'movie' })), ...SHOWS.filter(match).map((s) => ({ ...s, media_type: 'tv' }))] });
  }
  if (kind === 'find') {
    return json({ movie_results: MOVIES.filter((m) => m.imdb_id === id), tv_results: SHOWS.filter((s) => s.external_ids.imdb_id === id) });
  }
  const found = (kind === 'movie' ? MOVIES : SHOWS).find((entry) => String(entry.id) === id);
  if (!found) return missing;
  if (number) return found.seasons[number] ? json(found.seasons[number]) : missing;
  const { seasons, ...data } = found;
  for (const part of (searchParams.get('append_to_response') ?? '').split(',')) {
    if (part.startsWith('season/') && seasons[part.slice(7)]) data[part] = seasons[part.slice(7)];
  }
  return json(data);
}

// Come il sito vero: video solo con il Referer giusto, e nessun permesso per gli altri siti.
function vixsrc({ pathname, search, searchParams }, { headers }) {
  if (pathname === '/api/movie/637') return missing; // questo titolo risponde solo all'ID IMDb
  if (pathname.startsWith('/api/')) return json({ src: `/embed${pathname}` });
  if (pathname.startsWith('/embed/')) {
    return page(`<script>window.video = { id: '1' }; window.masterPlaylist = {
      params: { 'token': 'abc', 'expires': '1999999999', 'asn': '' }, url: 'https://vixsrc.to/playlist${pathname.replace('/embed/api', '')}?b=1',
    }; window.canPlayFHD = true</script>`);
  }
  if (/^\?(rendition|type)=/.test(search)) {
    if (headers.referer !== 'https://vixsrc.to/') return { status: 403, headers: {}, text: '' };
    return m3u8('#EXT-X-KEY:METHOD=AES-128,URI="/storage/enc.key",IV=0x1', ...Array.from({ length: 40 }, (_, n) => ['#EXTINF:4,', `https://sc-u1-01.vix-content.example/${String(n).padStart(4, '0')}.ts`]).flat());
  }
  if (pathname === '/storage/enc.key') return page('chiave');
  return m3u8(
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="eng",URI="/playlist/1?type=audio&rendition=eng"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Italian",LANGUAGE="ita",DEFAULT=YES,URI="/playlist/1?type=audio&rendition=ita"',
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="altro",NAME="French",LANGUAGE="fra",URI="/playlist/1?type=audio&rendition=fra"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian",LANGUAGE="ita",URI="/playlist/1?type=subtitle"',
    '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="Italian [Forced]",LANGUAGE="forced-ita",URI="/playlist/1?type=subtitle&f=1"',
    ...variant(1280, 720, 1800000, '/playlist/1?rendition=720p', ',AUDIO="audio",SUBTITLES="subs"'),
    ...(searchParams.get('h') === '1' ? variant(1920, 800, 4500000, '/playlist/1?rendition=1080p', ',AUDIO="audio",SUBTITLES="subs"') : []),
    ...variant(854, 480, 900000, '/playlist/1?rendition=480p', ',AUDIO="audio",SUBTITLES="subs"'),
  );
}

/** VixSrc che nega il 1080p, come ai server cloud. */
export const limitedVixsrc = (url, request) => {
  if (url.searchParams.get('h') === '1') return { status: 403, headers: {}, text: '' };
  const answer = vixsrc(url, request);
  return { ...answer, text: answer.text.replace('canPlayFHD = true', 'canPlayFHD = false') };
};

const card = (path, name, poster, year) => `<div data-movie-id="1" class="ml-item">
  <a href="https://guardoseries.autos/${path}/" data-url="" class="ml-mask jt" oldtitle="${name}" title=""><img data-original="https://image.tmdb.org/t/p/w185/${poster}.jpg" class="lazy" alt="${name}"/><span class="mli-info"><h2>${name}</h2></span></a>
  <div class="jt-info"><a href="https://guardoseries.autos/release-year/${year}/" rel="tag">${year}</a></div></div>`;

function guardoserie({ pathname, searchParams }, { body }) {
  const text = searchParams.get('s');
  if (text === 'breaking bad') return page(card('serie/breaking-bad-altro', 'Breaking Bad - Dietro le quinte', 'x1', 2013) + card('serie/breaking-bad-streaming', 'Breaking Bad', 'poster1396', 2008));
  if (text === 'inception') return page(card('inception-2', 'Inception &#8211; Origini', 'x2', 2022) + card('inception', 'Inception', 'poster27205', 2010));
  if (text === 'l amica') return page(card('l-amica', 'L&#8217;amica', 'poster555', 2005));
  if (text) return page('<h1>Nessun risultato</h1>');
  if (pathname === '/wp-admin/admin-ajax.php') {
    if (new URLSearchParams(body).get('swpquery') !== 'matrix') return { status: 400, headers: {}, text: '0' };
    return page('<a href="https://guardoseries.autos/matrix-1973/" class="ss-title">Matrix</a><a class="ss-title" href="https://guardoseries.autos/matrix/">Matrix</a>');
  }
  const detail = { '/matrix-1973/': 1973, '/matrix/': 1999 }[pathname];
  if (detail) return page(`<meta property="og:title" content="Matrix - Guardaserie"/><a href="/release-year/${detail}/">${detail}</a><div id="player2"><iframe src="https://loadm.cam/#matrix"></iframe></div>`);
  if (pathname === '/episodio/breaking-bad-streaming-stagione-1-episodio-1/') {
    return page(`<div id="player2"><ul class="idTabs"><li><a href="#tab1">Italiano</a></li><li><a href="#tab2">SUB ITA</a></li></ul>
      <div id="tab1"><iframe data-src="https://uqload.vc/e/abc123" src="about:blank"></iframe></div>
      <div id="tab2"><iframe src="https://uqload.vc/embed-sub456.html"></iframe></div></div>`);
  }
  if (pathname === '/serie/breaking-bad-streaming/') return page('<div id="seasons"><a href="https://guardoseries.autos/episodio/bb-stagione-1-episodio-2/">2</a></div>');
  if (pathname === '/episodio/bb-stagione-1-episodio-2/') return page('<div id="player2"><iframe src="https://uqload.vc/embed-tolto9.html"></iframe></div>');
  if (pathname === '/inception/' || pathname === '/l-amica/') return page('<div id="player2"><div id="tab1"><iframe src="https://loadm.cam/#film1"></iframe></div></div>');
  return missing;
}

// Lo stesso formato compresso che usano i player: parole numerate in base 36.
const PACKED = "eval(function(p,a,c,k,e,d){return p}('0 1=\\'2\\';3({4:\"5://6/7/8.9\"})',36,10,'var|x|y|setup|file|https|s7.video-cdn.example.org|v|master|m3u8'.split('|'),0,{}))";
function uqload(url, { body }) {
  const code = new URLSearchParams(body).get('file_code');
  return page({ abc123: PACKED, sub456: 'sources: [{file:"https://s7.video-cdn.example.org/v/sub.mp4"}]', tolto9: 'file:"https://uqload.vc/static/removed.mp4"' }[code] ?? '');
}

const item = (path_id, name, more = {}) => ({ path_id, name, ...more });
const RAI = {
  '/programmi/inception.json': { name: 'Inception', program_info: { typology: 'Film', year: '2010' }, first_item_path: '/video/film.json' },
  '/video/film.json': { video: {
    content_url: 'https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=film',
    subtitlesArray: [{ language: 'it', url: '/sottotitoli/film.srt' }, { language: 'en', url: 'https://altrove.example/film.srt' }],
  } },
  '/programmi/ilcommissario.json': {
    name: 'Il commissario', program_info: { typology: 'Fiction', year: '1999' },
    blocks: [
      { name: 'Clip', sets: [{ name: 'Stagione 1', path_id: '/set/clip.json' }] },
      { name: 'Episodi', sets: [
        { name: 'Stagione 1', path_id: '/set/s1.json' }, { name: 'St 2000/01 - Puntate intere', path_id: '/set/s2.json' }, { name: 'Stagione 3', path_id: '/set/s3.json' },
      ] },
    ],
  },
  '/set/s1.json': { items: [item('/video/s1e1.json', 'Il commissario S1E1', { season: '1', episode: '1' }), item('/video/s1e2.json', 'Il commissario S1E2', { season: '1', episode: '2' })] },
  '/set/s2.json': { items: [item('/video/s2e2.json', 'Il cane - 16/05/2000'), item('/video/s2e1.json', 'Senza titolo - Puntata del 09/05/2000')] },
  '/set/s3.json': { items: [item('/video/s3e1.json', 'Prima parte'), item('/video/s3e2.json', 'Seconda parte')] },
  '/video/s3e2.json': { video: { content_url: 'https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=s3e2' }, rights_management: { rights: { drm: { VOD: true } } } },
};
function raiplay({ pathname }, { body }) {
  if (pathname.endsWith('/msearch')) {
    const text = JSON.parse(body).params.param;
    const cards = [{ titolo: 'Inception', path_id: '/programmi/inception.json' }, { titolo: 'Il commissario', path_id: '/programmi/ilcommissario.json' }];
    return json({ agg: { titoli: { cards: cards.filter(({ titolo }) => titolo.toLowerCase() === text) } } });
  }
  if (RAI[pathname]) return json(RAI[pathname]);
  const code = /^\/video\/(s\de\d)\.json$/.exec(pathname)?.[1];
  return code ? json({ video: { content_url: `https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=${code}` } }) : missing;
}

const MOVY = 'https://video.movy.example/27205/master.m3u8';
const CINEJOY = 'https://video.cinejoy.example/master.m3u8';
function movy({ pathname }) {
  if (pathname !== '/27205/master.m3u8') return m3u8('#EXTINF:4,', '/pezzo.ts');
  return m3u8(...variant(3840, 1600, 16000000, 'uhd.m3u8'), ...variant(1920, 800, 6000000, 'fhd.m3u8'), ...variant(1280, 534, 3000000, 'hd.m3u8'));
}

/**
 * EasyProxy: controlla la password, conosce un solo film su Movy e ricorda le sincronie misurate.
 * `measure` decide l'esito di una misura, `asked` raccoglie le coppie ricevute, `found` cambia la risposta dell'estrattore.
 * Con `broken` una misura salvata non evita gli errori dei passaggi successivi.
 */
export function easyProxy({ archive = new Map(), measure = () => ({ status: 'ok', sync: { status: 'ok' } }), asked = [], found = {}, cinejoy, broken = false } = {}) {
  return async (address, { headers, method = 'GET', body }) => {
    const { pathname, searchParams } = new URL(address);
    if (headers['x-api-password'] !== 'segreta-e-lunga') return new Response('{}', { status: 401 });
    if (pathname.endsWith('/api/info')) return Response.json({ proxy: 'EasyProxy' });
    if (method === 'POST' && pathname.endsWith('/dual/cache/status')) {
      const { resolution } = JSON.parse(Buffer.from(JSON.parse(body).d, 'base64url'));
      const status = archive.get(resolution) ?? null;
      return Response.json({ offset: { cached: status === 'ok', status, updated_at: null }, exact: true });
    }
    if (method === 'POST' && pathname.endsWith('/dual/sync/links')) {
      const pair = JSON.parse(body);
      asked.push(pair);
      const known = archive.get(pair.resolution) === 'ok';
      const result = known && !broken ? { status: 'ok', sync: { status: 'ok', cached: true } } : await measure(pair);
      if (result.saved) archive.set(pair.resolution, 'ok');
      if (result.status !== 'ok') return Response.json({ status: 'error', detail: result.detail }, { status: result.code ?? 409 });
      archive.set(pair.resolution, 'ok');
      return Response.json(result);
    }
    if (!pathname.endsWith('/extractor/video')) return new Response('', { status: 404 });
    const page = searchParams.get('d').split('?')[0];
    if (searchParams.get('host') === 'cinejoy') {
      if (!cinejoy) return Response.json({ error: 'All Cinejoy servers failed to return a valid stream' }, { status: 500 });
      if (cinejoy === true) return Response.json({ destination_url: CINEJOY, request_headers: {}, source_page: `${page}?server=Light` });
      return cinejoy();
    }
    if (page === 'https://www.movy.sx/movie/555' || page.includes('/tv/')) return Response.json({ error: 'Movy: title not available on any server' }, { status: 404 });
    if (page !== 'https://www.movy.sx/movie/27205') return new Response('Movy: no playable playlist https://api.example/x?seed=1', { status: 500 });
    return Response.json({ destination_url: MOVY, request_headers: { 'User-Agent': 'movy', Referer: 'https://www.movy.sx/' }, source_page: `${page}?server=miami`, ...found });
  };
}

/** Risponde come i siti veri e annota ogni richiesta in `calls`. */
export function fakeInternet(overrides = {}) {
  const calls = [];
  const sites = {
    'api.themoviedb.org': tmdb, 'vixsrc.to': vixsrc, 'video.movy.example': movy,
    'video.cinejoy.example': ({ pathname }) => (pathname.endsWith('hd.m3u8') ? m3u8('#EXT-X-MAP:URI="init.mp4"', 'a.m4s') : m3u8('#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",LANGUAGE="en",NAME="English",URI="en.m3u8"', ...variant(3840, 2160, 20000000, 'uhd.m3u8'), ...variant(1920, 1080, 6000000, 'fhd.m3u8'))),
    'guardoseries.autos': guardoserie, 'uqload.vc': uqload, 'www.raiplay.it': raiplay,
    'loadm.cam': () => json({ url: 'https://s9.loadm-cdn.example.net/film/master.m3u8' }),
    's7.video-cdn.example.org': () => m3u8(...variant(1280, 720, 3000000, 'v.m3u8')),
    's9.loadm-cdn.example.net': () => m3u8(...variant(1920, 1080, 6000000, 'v.m3u8')),
    'mediapolis.rai.it': ({ searchParams }) => json({ ct: 'm3u8', video: [`https://streamcdn-rai.example.net/${searchParams.get('cont')}/master.m3u8?hdnea=x`] }),
    'streamcdn-rai.example.net': () => m3u8(...variant(1920, 1080, 5000000, 'v.m3u8')),
    'altadefinizionestreaming.org': () => json({ sources: [
      { provider: 'cdn', url: 'https://edge-1.example.com/v.mp4', quality: '720p', priority: 2 },
      { provider: 'cdn', url: 'https://edge-2.example.com/v.mp4', quality: 'm1080p', priority: 1 },
      { provider: 'cdn', url: 'https://edge-2.example.com/copia.mp4', quality: '720p', priority: 3 },
      { provider: 'embed', url: 'https://player.example.com/e', priority: 0 },
    ] }),
    'sc-u1-01.vix-content.example': () => ({ status: 200, headers: { 'content-type': 'video/mp2t' }, text: '' }),
    'edge-1.example.com': () => ({ status: 503, headers: {}, text: '' }),
    'edge-2.example.com': () => ({ status: 206, headers: { 'content-range': 'bytes 0-0/1800000000' }, text: '' }),
    ...overrides,
  };
  return {
    calls,
    async send({ url, method = 'GET', headers, body }) {
      calls.push({ host: url.hostname, url: url.href, method, headers: { ...headers }, body });
      const site = sites[url.hostname];
      if (!site) throw new Error(`richiesta inattesa verso ${url.hostname}`);
      return site(url, { method, headers, body });
    },
  };
}
