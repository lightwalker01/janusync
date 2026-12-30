import { createHash } from 'node:crypto';
import { MasterPlaylist } from '../lib/hls.js';
import { SourceError } from '../net/client.js';
import { vixEpisode } from './vixsrc.js';

const MAX_VARIANTS = 2;
const AUDIO_SITE = 'https://vixsrc.to';
const STATES = {
  ready: 'Sincronia pronta', missing: 'Sincronia da misurare: primo avvio lento',
  failed: 'Sincronia non riuscita: riprova da Prepara questo titolo', unknown: 'Sincronia non verificata',
};
const digest = (text, length) => createHash('sha1').update(text).digest('hex').slice(0, length);
const describe = ({ quality, codecs, bandwidth }) => ({ container: 'hls', quality, codecs, bitrate: bandwidth });
const pageOf = (site, isTv, id, { season, episode }) => `${site}/${isTv ? `tv/${id}/${season}/${episode}` : `movie/${id}`}`;

/**
 * Video di Movy, fino al 4K, con l'audio italiano di VixSrc. Li unisce EasyProxy, che ne misura lo sfasamento.
 * Se l'audio italiano non c'è, resta il video con l'audio originale.
 */
export class GanDual {
  id = 'gandual';
  name = 'GanDual Movy';
  description = 'Film e serie fino al 4K, audio italiano';
  site = 'https://www.movy.sx';
  needsEasyProxy = true;
  ipBound = true;

  async find(query, context) {
    const [opened, italian] = await Promise.all([this.#open(query, context), GanDual.#italian(context)]);
    if (!opened) return [];
    const { master, headers, url, id, page } = opened;
    const languages = master.languages('AUDIO');
    const tracks = { audio: languages.length ? languages : ['originale'], subtitles: master.languages('SUBTITLES') };
    const best = master.best(MAX_VARIANTS);
    if (!best.length) return [{ container: 'hls', url, headers, quality: '', ...tracks }];

    const originals = best.map((variant) => ({ ...describe(variant), playlist: master.only(variant), headers, ...tracks }));
    if (!italian) return originals;
    const audioPage = pageOf(AUDIO_SITE, query.isTv, id, vixEpisode({ ...query, id }));
    const joined = await Promise.all(best.map((variant) => GanDual.#join(variant, page, audioPage, italian, context.easyproxy)));
    // Se una misura è già fallita si può riprovare, ma accanto serve qualcosa che si apra di sicuro.
    return [...joined.map(({ video }) => video), ...originals.filter((_, index) => joined[index].state === 'failed')];
  }

  /** Per la prova di un titolo: tutto ciò che la playlist dichiara, e se c'è l'audio italiano. */
  async inspect(query, context) {
    const [opened, italian] = await Promise.all([this.#open(query, context), GanDual.#italian(context)]);
    if (!opened) return [];
    const variants = opened.master.variants.map(({ width, height, codecs, bandwidth }) => `${width}x${height} ${codecs.join('/')} ${(bandwidth / 1e6).toFixed(1)} Mbps`);
    return [`Qualità di Movy: ${variants.join(', ') || 'non dichiarate'}`, `Audio italiano di VixSrc: ${italian ? 'presente' : 'assente'}`];
  }

  static async #join(variant, page, audioPage, { subtitles }, easyproxy) {
    const { width, height } = variant;
    // Gli stessi valori che EasyProxy ricaverebbe da solo: così l'archivio delle sincronie è in comune con i suoi link.
    const identity = `movy|${page}`;
    const pair = {
      video: { extractor: 'movy', d: page, warp: 'off' }, audio: { extractor: 'vixsrc', d: audioPage, warp: 'off' }, audio_lang: 'ita',
      resolution: width >= 3800 || height >= 2144 ? 2160 : height, media_key: digest(identity, 24), video_fingerprint: digest(`video|${identity}`, 20),
    };
    const state = await easyproxy.syncState(pair);
    return { state, video: { ...describe(variant), pair, url: easyproxy.dual(pair), audio: ['ITA'], subtitles, note: STATES[state] } };
  }

  /** @returns {Promise<object|null>} un video di VixSrc con l'audio italiano */
  static async #italian({ other }) {
    try {
      return (await other('vixsrc')).find(({ audio }) => audio.includes('ITA')) ?? null;
    } catch (error) {
      if (error instanceof SourceError) return null;
      throw error;
    }
  }

  /** Il link lo ricava l'estrattore di EasyProxy; qui si legge solo la playlist. */
  async #open(query, { http, title, easyproxy, signal }) {
    const id = query.id.startsWith('tt') ? (await title())?.tmdbId : query.id;
    if (!id) return null;
    const page = pageOf(this.site, query.isTv, id, query);
    const { url, headers } = await easyproxy.extract('movy', page, signal);
    const text = (await http.media(url, { headers: Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value])) }))?.text;
    const master = MasterPlaylist.parse(text, url);
    if (!master) throw new SourceError('playlist di Movy non valida');
    return { master, headers, url, id, page };
  }
}
