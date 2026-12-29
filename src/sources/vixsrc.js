import { setTimeout as wait } from 'node:timers/promises';
import { MasterPlaylist } from '../lib/hls.js';
import { firstMatch } from '../lib/text.js';
import { SourceError, USER_AGENT } from '../net/client.js';
import { COMMUNITY_HOSTS, communityPlaylist, signedPlaylist, vixEpisode } from './vixcloud.js';

const MAX_VARIANTS = 2;
const FULL_HD = 1080;
const COMMUNITY_TIME = 6000;

const height = (video) => Number.parseInt(video?.quality, 10) || 0;
const sizes = ({ variants }) => variants.map((variant) => `${variant.width}x${variant.height}`).join(', ') || 'non dichiarate';

export class VixSrc {
  id = 'vixsrc';
  name = 'VixSrc';
  description = 'Film e serie, audio italiano';
  site = 'https://vixsrc.to';
  hosts = COMMUNITY_HOSTS;
  ipBound = true;

  async find(query, context) {
    const { http } = context;
    const html = await this.#page(query, context);
    if (html === null) return [];
    const videos = await this.#videos({ url: signedPlaylist(html, http.site), referer: `${http.site}/` }, http);
    if (height(videos[0]) >= FULL_HD) return videos;
    const others = await Promise.race([this.#community(query, context), wait(COMMUNITY_TIME, [], { ref: false })]);
    return height(others[0]) > height(videos[0]) ? others : videos;
  }

  /** Per la prova di un titolo: perché manca il 1080p. */
  async inspect(query, context) {
    const html = await this.#page(query, context);
    if (html === null) return [];
    const { http } = context;
    const referer = `${http.site}/`;
    const qualities = async (open) => {
      try {
        const playlist = await open();
        return playlist ? sizes(await this.#master(playlist, http)) : 'titolo non trovato';
      } catch (error) {
        if (error instanceof SourceError) return error.message;
        throw error;
      }
    };
    const asked = (fhd) => () => {
      const url = new URL(signedPlaylist(html, http.site));
      url.searchParams.delete('h');
      if (fhd) url.searchParams.set('h', '1');
      return { url: url.href, referer };
    };
    const [plain, full, community] = await Promise.all([asked(false), asked(true), () => communityPlaylist(query, context)].map(qualities));
    return [
      `Il player dichiara: ${firstMatch(html, /(canPlayFHD[^;,<\n]{0,40})/)?.trim() ?? 'canPlayFHD assente'}; qualità del file ${firstMatch(html, /"quality"\s*:\s*"?(\d+)/) ?? 'non indicata'}`,
      `Qualità senza h=1: ${plain}`, `Qualità con h=1: ${full}`, `Passando da StreamingCommunity: ${community}`,
    ];
  }

  /** È un di più: se questa strada non riesce restano i video di VixSrc. */
  async #community(query, context) {
    try {
      const playlist = await communityPlaylist(query, context);
      return playlist ? await this.#videos(playlist, context.http) : [];
    } catch (error) {
      if (error instanceof SourceError) return [];
      throw error;
    }
  }

  async #videos(playlist, http) {
    const master = await this.#master(playlist, http);
    const { url, referer } = playlist;
    const headers = { 'User-Agent': USER_AGENT, Referer: referer, Origin: new URL(referer).origin };
    const tracks = { audio: master.languages('AUDIO'), subtitles: master.languages('SUBTITLES') };
    if (!master.variants.length) return [{ container: 'hls', url, headers, quality: '', ...tracks }];
    const best = [...new Map(master.variants.toReversed().map((v) => [v.quality, v])).values()].reverse().slice(0, MAX_VARIANTS);
    return best.map((variant) => ({
      container: 'hls', playlist: master.only(variant), original: url, headers, ...tracks,
      quality: variant.quality, codecs: variant.codecs, bitrate: variant.bandwidth,
    }));
  }

  /** Pagina del player, o null se il titolo non c'è. */
  async #page(query, { http, title }) {
    const player = await this.#player(query, http) ?? await this.#player(await this.#otherId(query, title), http);
    return player ? http.text(player, { headers: { referer: `${http.site}/` } }) : null;
  }

  async #master({ url, referer }, http) {
    const master = MasterPlaylist.parse(await http.text(url, { headers: { referer, origin: new URL(referer).origin } }), url);
    if (!master) throw new SourceError('playlist di VixSrc non valida');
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
