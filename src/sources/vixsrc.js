import { MasterPlaylist } from '../lib/hls.js';
import { firstMatch } from '../lib/text.js';
import { SourceError, USER_AGENT } from '../net/client.js';

const MAX_VARIANTS = 2;
const LUPIN = ['96677', 'tt2531336'];

/** VixSrc divide Lupin in quattro stagioni, TMDB in tre. */
export function vixEpisode({ id, season, episode }) {
  if (!LUPIN.includes(id)) return { season, episode };
  if (season === 1) return episode <= 5 ? { season: 1, episode } : { season: 2, episode: episode - 5 };
  return { season: season + 1, episode };
}

/** Indirizzo firmato della playlist, dalla configurazione del player. */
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

export class VixSrc {
  id = 'vixsrc';
  name = 'VixSrc';
  description = 'Film e serie, audio italiano';
  site = 'https://vixsrc.to';

  async find(query, { http, title }) {
    const player = await this.#player(query, http) ?? await this.#player(await this.#otherId(query, title), http);
    if (!player) return [];
    const html = await http.text(player, { headers: { referer: `${http.site}/` } });
    if (html === null) return [];
    const url = signedPlaylist(html, http.site);
    const headers = { 'User-Agent': USER_AGENT, Referer: `${http.site}/`, Origin: http.site };
    const master = MasterPlaylist.parse(await http.text(url, { headers: { referer: headers.Referer, origin: headers.Origin } }), url);
    if (!master) throw new SourceError('playlist di VixSrc non valida');

    const tracks = { audio: master.languages('AUDIO'), subtitles: master.languages('SUBTITLES') };
    if (!master.variants.length) return [{ container: 'hls', url, headers, quality: '', ...tracks }];
    const best = [...new Map(master.variants.toReversed().map((v) => [v.quality, v])).values()].reverse().slice(0, MAX_VARIANTS);
    return best.map((variant) => ({
      container: 'hls', playlist: master.only(variant), headers, ...tracks,
      quality: variant.quality, codecs: variant.codecs, bitrate: variant.bandwidth,
    }));
  }

  async #player(query, http) {
    if (!query) return null;
    const { season, episode } = vixEpisode(query);
    const path = query.isTv ? `tv/${query.id}/${season}/${episode}` : `movie/${query.id}`;
    return (await http.json(`/api/${path}?lang=it`, { headers: { referer: `${http.site}/`, 'accept-language': 'it-IT,it;q=0.9' } }))?.src;
  }

  /** Alcuni titoli rispondono solo a uno dei due identificativi. Senza TMDB ci si ferma al primo. */
  async #otherId(query, title) {
    const info = await title().catch(() => null);
    const id = query.id.startsWith('tt') ? info?.tmdbId : info?.imdbId;
    return id ? { ...query, id } : null;
  }
}
