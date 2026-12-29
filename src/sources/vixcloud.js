import { decodeEntities, firstMatch, normalize, overlap } from '../lib/text.js';
import { SourceError } from '../net/client.js';

const COMMUNITY = 'https://streamingcommunityz.services';
const PLAYER = 'https://vixcloud.co/';
const MAX_TITLES = 4;

/** Host della strada di StreamingCommunity. Il sito cambia spesso finale, e rimanda da sé a quello nuovo. */
export const COMMUNITY_HOSTS = [/^streamingcommunity[a-z]*\.[a-z]{2,}$/, new URL(PLAYER).hostname];

const LUPIN = ['96677', 'tt2531336'];
/** VixSrc divide Lupin in quattro stagioni, TMDB in tre. */
export function vixEpisode({ id, season, episode }) {
  if (!LUPIN.includes(id)) return { season, episode };
  if (season === 1) return episode <= 5 ? { season: 1, episode } : { season: 2, episode: episode - 5 };
  return { season: season + 1, episode };
}

/** Indirizzo firmato della playlist, dalla configurazione del player comune a VixSrc e StreamingCommunity. */
export function signedPlaylist(html, site) {
  const start = html.indexOf('window.masterPlaylist');
  const script = html.slice(start, html.indexOf('</script>', start)).replaceAll('\\/', '/');
  const params = firstMatch(script, /params['"]?\s*:\s*\{([^}]*)\}/);
  const address = params && firstMatch(script.replace(params, ''), /\burl['"]?\s*:\s*['"]([^'"]+)/);
  if (start < 0 || !address) throw new SourceError('il player di VixSrc è cambiato');
  const url = new URL(address, site);
  if (!url.pathname.endsWith('.m3u8')) url.pathname = `${url.pathname.replace(/\/$/, '')}.m3u8`;
  for (const [, name, value] of params.matchAll(/(\w+)['"]?\s*:\s*['"]?([^'",\s]+)/g)) url.searchParams.set(name, value);
  if (!url.searchParams.has('token')) throw new SourceError('il player di VixSrc è cambiato');
  if (/canPlayFHD\s*=\s*true/.test(html)) url.searchParams.set('h', '1');
  return url.href;
}

/** Dati che StreamingCommunity inserisce nelle sue pagine, o null se la pagina non c'è. */
async function pageData(path, http) {
  const html = await http.text(COMMUNITY + path);
  if (html === null) return null;
  try {
    return JSON.parse(decodeEntities(firstMatch(html, /data-page="([^"]+)"/))).props;
  } catch {
    throw new SourceError('StreamingCommunity è cambiato');
  }
}

/** Titolo del sito con lo stesso identificativo TMDB o IMDb: il nome da solo non basta. */
async function findTitle(info, season, http) {
  const names = [info.name, info.original].map(normalize).filter(Boolean);
  const likeness = ({ name, slug }) => Math.max(...names.map((known) => overlap(normalize(name ?? slug), known)));
  for (const text of new Set(names)) {
    const found = (await pageData(`/it/search?q=${encodeURIComponent(text)}`, http))?.titles ?? [];
    for (const { id, slug } of found.toSorted((a, b) => likeness(b) - likeness(a)).slice(0, MAX_TITLES)) {
      const data = await pageData(`/it/titles/${id}-${slug}${season ? `/season-${season}` : ''}`, http);
      const { tmdb_id: tmdbId, imdb_id: imdbId } = data?.title ?? {};
      if ((tmdbId && String(tmdbId) === info.tmdbId) || (imdbId && imdbId === info.imdbId)) return { id, season: data.loadedSeason };
    }
  }
  return null;
}

/**
 * La playlist dello stesso video chiesta passando da StreamingCommunity, che può concedere il 1080p quando VixSrc non lo fa.
 * @returns {Promise<{url: string, referer: string}|null>} null se il titolo non c'è
 */
export async function communityPlaylist(query, { http, title }) {
  const info = await title();
  const { season, episode } = query.isTv ? vixEpisode(query) : {};
  const found = info && await findTitle(info, season, http);
  if (!found) return null;
  const wanted = query.isTv && found.season?.number === season && found.season.episodes?.find(({ number }) => number === episode);
  if (query.isTv && !wanted) return null;
  const frame = `${COMMUNITY}/it/iframe/${found.id}${wanted ? `?episode_id=${wanted.id}` : ''}`;
  const address = decodeEntities(firstMatch(await http.text(frame) ?? '', /<iframe[^>]*\ssrc="([^"]+)"/));
  if (!address.startsWith(PLAYER)) return null;
  const html = await http.text(address, { headers: { referer: frame } });
  if (html === null) return null;
  const url = new URL(signedPlaylist(html, PLAYER));
  const granted = new URL(address).searchParams;
  if (granted.get('canPlayFHD') === '1') url.searchParams.set('h', '1');
  for (const name of ['scz', 'lang']) if (granted.has(name)) url.searchParams.set(name, granted.get(name));
  return { url: url.href, referer: PLAYER };
}
