import { MasterPlaylist } from '../lib/hls.js';
import { SourceError } from '../net/client.js';

const MAX_VARIANTS = 2;

/** Video di Movy, fino al 4K. Per ora con il solo audio originale: serve a misurarne la qualità reale. */
export class GanDual {
  id = 'gandual';
  name = 'GanDual Movy';
  description = 'Film e serie fino al 4K';
  site = 'https://www.movy.sx';
  needsEasyProxy = true;
  ipBound = true;

  async find(query, context) {
    const opened = await this.#open(query, context);
    if (!opened) return [];
    const { master, headers, url } = opened;
    const languages = master.languages('AUDIO');
    const tracks = { audio: languages.length ? languages : ['originale'], subtitles: master.languages('SUBTITLES') };
    if (!master.variants.length) return [{ container: 'hls', url, headers, quality: '', ...tracks }];
    return master.best(MAX_VARIANTS).map((variant) => ({
      container: 'hls', playlist: master.only(variant), headers, ...tracks,
      quality: variant.quality, codecs: variant.codecs, bitrate: variant.bandwidth,
    }));
  }

  /** Per la prova di un titolo: tutto ciò che la playlist dichiara. */
  async inspect(query, context) {
    const { master } = await this.#open(query, context) ?? {};
    if (!master) return [];
    const variants = master.variants.map(({ width, height, codecs, bandwidth }) => `${width}x${height} ${codecs.join('/')} ${(bandwidth / 1e6).toFixed(1)} Mbps`);
    return [`Qualità di Movy: ${variants.join(', ') || 'non dichiarate'}`];
  }

  /** Il link lo ricava l'estrattore di EasyProxy; qui si legge solo la playlist. */
  async #open(query, { http, title, easyproxy, signal }) {
    const id = query.id.startsWith('tt') ? (await title())?.tmdbId : query.id;
    if (!id) return null;
    const page = `${this.site}/${query.isTv ? `tv/${id}/${query.season}/${query.episode}` : `movie/${id}`}`;
    const { url, headers } = await easyproxy.extract('movy', page, signal);
    const text = (await http.media(url, { headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])) }))?.text;
    const master = MasterPlaylist.parse(text, url);
    if (!master) throw new SourceError('playlist di Movy non valida');
    return { master, headers, url };
  }
}
