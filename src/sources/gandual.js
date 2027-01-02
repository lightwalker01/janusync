import { createHash } from 'node:crypto';
import { MasterPlaylist } from '../lib/hls.js';
import { say } from '../lib/i18n.js';
import { SourceError } from '../net/client.js';
import { lostAudio } from '../probe.js';

const MAX_VARIANTS = 2;
const MIN_LINES = 720;
const STATES = {
  ready: say`Sync ready`, missing: say`Sync not measured yet: slow first start`,
  failed: say`Sync failed: try again with Prepare this title`, unknown: say`Sync not checked`,
};
const MIN_LOST = 2; // un errore solo può essere passeggero
const MAIN_SERVER = 'miami';
/** Dati del titolo, o null se TMDB non risponde. */
const known = (title) => title().catch((error) => { if (error instanceof SourceError) return null; throw error; });
const digest = (text, length) => createHash('sha1').update(text).digest('hex').slice(0, length);
const lines = ({ quality }) => Number.parseInt(quality, 10) || 0;
const resolutions = ({ variants }) => variants.map(({ width, height, codecs, bandwidth }) => `${width}x${height} ${codecs.join('/')} ${(bandwidth / 1e6).toFixed(1)} Mbps`).join(', ') || say`not declared`;
const sounds = (master) => master.languages('AUDIO').join(', ') || say`no separate track`;
const describe = ({ quality, codecs, bandwidth }) => ({ container: 'hls', quality, codecs, bitrate: bandwidth });

/**
 * Video di Movy, fino al 4K, con l'audio italiano di VixSrc. Li unisce EasyProxy, che ne misura lo sfasamento.
 * Compare solo se migliora VixSrc. Se l'audio italiano non c'è, resta il video con l'audio originale.
 */
export class GanDual {
  id = 'gandual';
  name = 'GanDual Movy';
  description = say`Movies and series up to 4K, Italian audio`;
  site = 'https://www.movy.sx';
  siteFixed = true; // lo conosce l'estrattore di EasyProxy
  needsEasyProxy = true;
  ipBound = true;

  async find(query, context) {
    const [opened, italian] = await Promise.all([this.#open(query, context), GanDual.#italian(context)]);
    if (!opened) return [];
    const { master, headers, url, source } = opened;
    const languages = master.languages('AUDIO');
    const tracks = { audio: languages.length ? languages : [say`original`], subtitles: master.languages('SUBTITLES') };
    // Qualità non dichiarata: senza altre versioni è meglio di niente.
    if (!master.variants.length) return italian ? [] : [{ container: 'hls', url, headers, quality: '', ...tracks }];
    const best = GanDual.#useful(master, italian);

    const originals = best.map((variant) => ({ ...describe(variant), playlist: master.only(variant), headers, ...tracks }));
    if (!italian) return originals;
    const [check, ...joined] = await Promise.all([
      best.length && context.checkAudio ? lostAudio(italian, context.http) : null,
      ...best.map((variant) => GanDual.#join(variant, source, italian, context.easyproxy)),
    ]);
    if (check?.lost >= MIN_LOST) for (const { video } of joined) video.note = say`${video.note} · ${say`Italian audio incomplete: silent in places`}`;
    // Se una misura è già fallita si può riprovare, ma accanto serve qualcosa che si apra di sicuro.
    return [...joined.map(({ video }) => video), ...originals.filter((_, index) => joined[index].state === 'failed')];
  }

  /** Le qualità che vale la pena proporre: da 720p in su e, con l'italiano, superiori a quella di VixSrc. */
  static #useful(master, italian) {
    return master.best(MAX_VARIANTS).filter((variant) => lines(variant) >= MIN_LINES && (!italian || lines(variant) > lines(italian)));
  }

  /** Per la prova di un titolo. */
  async inspect(query, context) { return (await Promise.all([this.#inspectMovy(query, context), GanDual.#inspectCinejoy(query, context)])).flat(); }

  /** Cosa offre Cinejoy, che non è ancora fra i video proposti. Può impiegare più di mezzo minuto. */
  static async #inspectCinejoy(query, { http, title, easyproxy, signal }) {
    const started = performance.now();
    const seconds = () => Math.round((performance.now() - started) / 1000);
    try {
      const id = await GanDual.#tmdbId(query, title);
      if (!id) return [];
      const page = `https://cinejoy.pk/watch/${query.isTv ? `tv/${id}/${query.season}/${query.episode}` : `movie/${id}`}`;
      const found = await easyproxy.extract('cinejoy', page, signal);
      if (!found) return [say`Cinejoy, after ${seconds()} s: ${say`Not found`}`];
      const { master, server } = await GanDual.#playlist('Cinejoy', found, http);
      return [say`Cinejoy server: ${server ?? say`not declared`}, ${seconds()} s`, say`Cinejoy qualities: ${resolutions(master)}`, say`Cinejoy audio: ${sounds(master)}`];
    } catch (error) {
      if (error instanceof SourceError) return [say`Cinejoy, after ${seconds()} s: ${error.text}`];
      throw error;
    }
  }

  /** Tutto ciò che la playlist di Movy dichiara, e se c'è l'audio italiano. */
  async #inspectMovy(query, context) {
    const [opened, italian] = await Promise.all([this.#open(query, context), GanDual.#italian(context)]);
    if (!opened) return [];
    const started = performance.now();
    const check = italian && context.checkAudio ? await lostAudio(italian, context.http) : null;
    const ms = Math.round(performance.now() - started);
    return [
      say`Movy server: ${opened.source.server}`, say`Movy qualities: ${resolutions(opened.master)}`, say`Movy audio: ${sounds(opened.master)}`,
      italian ? say`VixSrc Italian audio: available, ${italian.quality || say`quality not declared`}` : say`VixSrc Italian audio: missing`,
      check && say`Italian audio check: ${check.lost} of ${check.total} parts missing, ${ms} ms`,
      italian && !GanDual.#useful(opened.master, italian).length && say`Movy is no better than VixSrc: no video offered`,
    ].filter(Boolean);
  }

  static async #join(variant, { page, link, server, language }, italian, easyproxy) {
    const { width, height } = variant;
    // Gli stessi valori che EasyProxy ricaverebbe da solo: così l'archivio delle sincronie è in comune con i suoi link.
    const identity = `movy|${page}`;
    // Un altro server ha un altro file, forse con tempi diversi: gli serve una misura propria.
    const file = `video|${identity}${server === MAIN_SERVER ? '' : `?server=${server}`}`;
    const pair = {
      video: { extractor: 'movy', d: link, warp: 'off' },
      // Il link lo ha già trovato JanuSync: l'estrattore di EasyProxy su alcuni server è fermato da Cloudflare.
      audio: { url: italian.original ?? italian.url, headers: italian.headers, warp: 'off' }, audio_lang: 'ita',
      resolution: width >= 3800 || height >= 2144 ? 2160 : height, media_key: digest(identity, 24), video_fingerprint: digest(file, 20),
      // Accanto all'italiano EasyProxy offre solo la lingua originale, se la trova fra quelle del video.
      ...(language && { original_lang: language }),
    };
    const state = await easyproxy.syncState(pair);
    return { state, video: { ...describe(variant), pair, target: easyproxy.dual(pair), audio: ['ITA'], subtitles: italian.subtitles, note: STATES[state] } };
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
    const id = await GanDual.#tmdbId(query, title);
    if (!id) return null;
    const info = await known(title);
    const page = `${this.site}/${query.isTv ? `tv/${id}/${query.season}/${query.episode}` : `movie/${id}`}`;
    // Titolo, anno e ID IMDb servono solo ai server secondari di Movy.
    const link = new URL(page);
    for (const [name, value] of [['title', info?.original || info?.name], ['year', info?.year], ['imdb', info?.imdbId]]) if (value) link.searchParams.set(name, value);
    const found = await easyproxy.extract('movy', link.href, signal);
    if (!found) return null;

    const { master, server = MAIN_SERVER } = await GanDual.#playlist('Movy', found, http);
    if (found.page) link.searchParams.set('server', server); // in riproduzione serve lo stesso file
    return { master, headers: found.headers, url: found.url, source: { page, link: link.href, server, language: info?.language } };
  }

  static async #tmdbId({ id }, title) { return id.startsWith('tt') ? (await known(title))?.tmdbId : id; }

  /** Playlist di un video trovato da un estrattore, e il server che ha risposto, se EasyProxy lo indica. */
  static async #playlist(name, { url, headers, page, manifest }, http) {
    const text = manifest ?? (await http.media(url, { headers: Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])) }))?.text;
    const master = MasterPlaylist.parse(text, url);
    if (!master) throw new SourceError(say`invalid ${name} playlist`);
    return { master, server: (page && new URL(page).searchParams.get('server')) || undefined };
  }
}
