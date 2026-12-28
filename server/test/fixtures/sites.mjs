// Siti simulati: risposte inventate nella forma che i provider si aspettano. Nessuna richiesta esce in rete.
const m3u8 = (...lines) => ['#EXTM3U', ...lines].join('\n');
const json = (data) => ({ status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(data) });
const text = (body) => ({ status: 200, headers: {}, text: body });
const missing = { status: 404, headers: {}, text: '' };

const MOVIES = { 27205: ['Inception', 'tt1375666', '2010-07-15'], 603: ['Matrix', 'tt0133093', '1999-03-31'] };
const SHOW = { id: 1396, name: 'Breaking Bad', original_name: 'Breaking Bad', first_air_date: '2008-01-20', poster_path: '/p.jpg',
  external_ids: { imdb_id: 'tt0903747' }, 'season/1': { episodes: [{ episode_number: 1, runtime: 58, name: 'Pilot' }] } };

function tmdb(url) {
  const p = url.pathname.replace('/3/', '');
  if (p.startsWith('find/')) {
    const imdb = p.slice(5);
    const movie = Object.entries(MOVIES).find(([, m]) => m[1] === imdb);
    return json({
      movie_results: movie ? [{ id: Number(movie[0]), title: movie[1][0], release_date: movie[1][2] }] : [],
      tv_results: imdb === 'tt0903747' ? [SHOW] : [],
    });
  }
  if (/^tv\/1396\/season/.test(p)) return json({ air_date: '2008-01-20', episodes: [{ episode_number: 1, name: 'Pilot', air_date: '2008-01-20' }] });
  if (p === 'tv/1396') return json(SHOW);
  const m = MOVIES[p.replace('movie/', '')];
  return m ? json({ id: Number(p.slice(6)), title: m[0], original_title: m[0], imdb_id: m[1], release_date: m[2], runtime: 148 }) : missing;
}

function vixsrc(url) {
  if (url.pathname.startsWith('/api/')) return json({ src: `/embed/1?of=${encodeURIComponent(url.pathname)}` });
  if (url.pathname.startsWith('/embed/')) {
    return text(`<script>window.masterPlaylist = { params: { 'token': 'abc', 'expires': '1999999999' }, url: 'https://vixsrc.to/playlist/1' };
      window.canPlayFHD = true</script>`);
  }
  return text(m3u8(
    '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Italian",LANGUAGE="ita",DEFAULT=YES,URI="https://vixsrc.to/playlist/1?type=audio"',
    '#EXT-X-STREAM-INF:BANDWIDTH=4500000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x1080,AUDIO="audio"', 'https://vixsrc.to/playlist/1?rendition=1080p',
    '#EXT-X-STREAM-INF:BANDWIDTH=1800000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1280x720,AUDIO="audio"', 'https://vixsrc.to/playlist/1?rendition=720p'));
}

function guardoserie(url) {
  if (url.search.startsWith('?s=')) {
    return text(`<a href="https://guardoseries.autos/serie/breaking-bad/" class="ml-mask" title="Breaking Bad"><img src="/p.jpg" alt="Breaking Bad"><h2>Breaking Bad</h2></a>`);
  }
  if (/stagione-1-episodio-1/.test(url.pathname)) return text('<div id="player2"><iframe src="https://uqload.vc/embed-abc123.html"></iframe></div>');
  return missing;
}

const RAI = 'https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=1';
function raiplay(url) {
  if (url.pathname.includes('msearch')) return json({ agg: { titoli: { cards: [{ titolo: 'Inception', path_id: '/programmi/inception.json' }] } } });
  if (url.pathname === '/programmi/inception.json') return json({ name: 'Inception', program_info: { typology: 'Film', year: '2010' }, first_item_path: '/video/1.json' });
  if (url.pathname === '/video/1.json') return json({ video: { content_url: RAI } });
  return missing;
}

/** Registra ogni richiesta in `calls` e risponde come i siti veri. */
export function fakeInternet(overrides = {}) {
  const calls = [];
  const sites = {
    'api.themoviedb.org': tmdb, 'vixsrc.to': vixsrc, 'guardoseries.autos': guardoserie, 'www.raiplay.it': raiplay,
    'mediapolis.rai.it': () => json({ ct: 'm3u8', video: ['https://streamcdn-rai.example.net/master.m3u8?hdnea=x'] }),
    'streamcdn-rai.example.net': () => text(m3u8('#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080', 'v.m3u8')),
    'uqload.vc': () => text("sources: [{file:\"https://s7.video-cdn.example.org/v/master.m3u8\"}]"),
    's7.video-cdn.example.org': () => text(m3u8('#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080', 'v.m3u8')),
    'altastreaming.duckdns.org': () => json({ sources: [{ provider: 'cdn', url: 'https://edge-1.example.com/v.mp4', quality: '720p', priority: 1, region: 'milan-1g' }] }),
    'edge-1.example.com': () => ({ status: 206, headers: { 'content-range': 'bytes 0-0/1500000000' }, text: '' }),
    ...overrides,
  };
  async function transport({ url, method, headers, body }) {
    calls.push({ host: url.hostname, url: url.href, method, headers: { ...headers }, body });
    const site = sites[url.hostname];
    if (!site) throw new Error(`richiesta inattesa verso ${url.hostname}`);
    return site(url, { method, headers, body });
  }
  return { transport, calls, hosts: () => [...new Set(calls.map((c) => c.host))].sort() };
}
