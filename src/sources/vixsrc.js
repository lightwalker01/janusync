import { MasterPlaylist } from '../lib/hls.js';
import { say } from '../lib/i18n.js';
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
  if (start < 0 || !address) throw new SourceError(say`the VixSrc player has changed`);
  const url = new URL(address, site);
  if (!url.pathname.endsWith('.m3u8')) url.pathname = `${url.pathname.replace(/\/$/, '')}.m3u8`;
  for (const [, name, value] of params.matchAll(/(\w+)['"]?\s*:\s*['"]?([^'",\s]+)/g)) url.searchParams.set(name, value);
  if (!url.searchParams.has('token')) throw new SourceError(say`the VixSrc player has changed`);
  if (/canPlayFHD\s*=\s*true/.test(html)) url.searchParams.set('h', '1');
  return url.href;
}

export class VixSrc {
  id = 'vixsrc';
  name = 'VixSrc';
  description = say`Movies and series, Italian audio`;
  site = 'https://vixsrc.to';
  ipBound = true;

  async find(query, { http, title }) {
    const html = await this.#page(query, { http, title });
    if (html === null) return [];
    const url = signedPlaylist(html, http.site);
    const headers = { 'User-Agent': USER_AGENT, Referer: `${http.site}/`, Origin: http.site };
    const master = await this.#master(url, http);

    const tracks = { audio: master.languages('AUDIO'), subtitles: master.languages('SUBTITLES') };
    if (!master.variants.length) return [{ container: 'hls', url, headers, quality: '', ...tracks }];
    return master.best(MAX_VARIANTS).map((variant) => ({
      container: 'hls', playlist: master.only(variant), original: url, headers, ...tracks,
      quality: variant.quality, codecs: variant.codecs, bitrate: variant.bandwidth,
    }));
  }

  /** Per la prova di un titolo: cosa dichiara il player sul 1080p e cosa cambia chiedendolo comunque. */
  async inspect(query, context) {
    const html = await this.#page(query, context);
    if (html === null) return [];
    const { http } = context;
    const qualities = async (fhd) => {
      const url = new URL(signedPlaylist(html, http.site));
      url.searchParams.delete('h');
      if (fhd) url.searchParams.set('h', '1');
      try {
        const { variants } = await this.#master(url.href, http);
        return variants.map(({ width, height }) => `${width}x${height}`).join(', ') || say`not declared`;
      } catch (error) {
        if (error instanceof SourceError) return error.text;
        throw error;
      }
    };
    const [without, asked] = await Promise.all([qualities(false), qualities(true)]);
    return [
      say`The player declares: ${firstMatch(html, /(canPlayFHD[^;,<\n]{0,40})/)?.trim() ?? say`no canPlayFHD`}`,
      say`Qualities without h=1: ${without}`, say`Qualities with h=1: ${asked}`,
    ];
  }

  /** Pagina del player, o null se il titolo non c'è. */
  async #page(query, { http, title }) {
    const player = await this.#player(query, http) ?? await this.#player(await this.#otherId(query, title), http);
    return player ? http.text(player, { headers: { referer: `${http.site}/` } }) : null;
  }

  async #master(url, http) {
    const master = MasterPlaylist.parse(await http.text(url, { headers: { referer: `${http.site}/`, origin: http.site } }), url);
    if (!master) throw new SourceError(say`invalid ${'VixSrc'} playlist`);
    return master;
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
