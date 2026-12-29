import { decodeEntities, firstMatch, normalize, overlap } from '../lib/text.js';
import { SourceError } from '../net/client.js';

const COMMUNITY = 'https://streamingcommunityz.services';
const PLAYER = /^vixcloud\.[a-z]{2,}$/;
const MAX_TITLES = 4;

/** Host della strada di StreamingCommunity. Sito e player cambiano spesso finale. */
export const COMMUNITY_HOSTS = [/^streamingcommunity[a-z]*\.[a-z]{2,}$/, PLAYER];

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
    throw new SourceError('le pagine del sito sono cambiate');
  }
}

/** Titolo del sito con lo stesso identificativo TMDB o IMDb: il nome da solo non basta. */
async function findTitle(info, season, http) {
  const known = [info.name, info.original].filter(Boolean);
  const likeness = ({ name, slug }) => Math.max(...known.map((title) => overlap(normalize(name ?? slug), normalize(title))));
  const seen = new Map();
  for (const text of new Set(known)) {
    const props = await pageData(`/it/search?q=${encodeURIComponent(text)}`, http);
    const found = props?.titles?.data ?? props?.titles;
    if (!Array.isArray(found)) throw new SourceError(props ? `ricerca cambiata, contiene ${Object.keys(props).join(', ')}` : 'pagina di ricerca assente');
    for (const { id, slug } of found.toSorted((a, b) => likeness(b) - likeness(a)).slice(0, MAX_TITLES)) {
      if (seen.has(id)) continue;
      const data = await pageData(`/it/titles/${id}-${slug}${season ? `/season-${season}` : ''}`, http);
      const { tmdb_id: tmdbId, imdb_id: imdbId } = data?.title ?? {};
      if ((tmdbId && String(tmdbId) === info.tmdbId) || (imdbId && imdbId === info.imdbId)) return { id, season: data.loadedSeason };
      seen.set(id, `${slug} (${tmdbId || imdbId || 'senza ID'})`);
    }
  }
  throw new SourceError(seen.size ? `titolo non trovato fra ${[...seen.values()].join(', ')}` : 'nessun risultato');
}

/**
 * La playlist dello stesso video chiesta passando da StreamingCommunity, che può concedere il 1080p quando VixSrc non lo fa.
 * @returns {Promise<{url: string, referer: string}>}
 * @throws {SourceError} con il passaggio che non è riuscito
 */
export async function communityPlaylist(query, { http, title }) {
  const info = await title();
  if (!info) throw new SourceError('titolo sconosciuto a TMDB');
  const { season, episode } = query.isTv ? vixEpisode(query) : {};
  const found = await findTitle(info, season, http);
  const wanted = query.isTv && found.season?.number === season && found.season.episodes?.find(({ number }) => number === episode);
  if (query.isTv && !wanted) throw new SourceError('episodio non trovato');
  const frame = `${COMMUNITY}/it/iframe/${found.id}${wanted ? `?episode_id=${wanted.id}` : ''}`;
  const address = decodeEntities(firstMatch(await http.text(frame) ?? '', /<iframe[^>]*\ssrc="([^"]+)"/));
  if (!URL.canParse(address)) throw new SourceError('player assente');
  const player = new URL(address);
  if (!PLAYER.test(player.hostname)) throw new SourceError(`player non riconosciuto: ${player.hostname}`);
  const html = await http.text(address, { headers: { referer: frame } });
  if (html === null) throw new SourceError('pagina del player assente');
  const url = new URL(signedPlaylist(html, player.origin));
  const granted = player.searchParams;
  if (granted.get('canPlayFHD') === '1') url.searchParams.set('h', '1');
  for (const name of ['scz', 'lang']) if (granted.has(name)) url.searchParams.set(name, granted.get(name));
  return { url: url.href, referer: `${player.origin}/` };
}
