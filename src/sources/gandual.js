import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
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
/** Siti dei video. `main` è il server che risponde di solito: non fa parte dell'identità del file. */
const VIDEOS = [
  { id: 'movy', name: 'Movy', root: 'https://www.movy.sx', main: 'miami' },
  { id: 'cinejoy', name: 'Cinejoy', root: 'https://cinejoy.pk/watch' },
];
/** Un errore previsto diventa un dato; un difetto nostro resta un errore. */
const readable = (error) => { if (error instanceof SourceError) return { error }; throw error; };
const digest = (text, length) => createHash('sha1').update(text).digest('hex').slice(0, length);
const lines = ({ quality }) => Number.parseInt(quality, 10) || 0;
const resolutions = ({ variants }) => variants.map(({ width, height, codecs, bandwidth }) => `${width}x${height} ${codecs.join('/')} ${(bandwidth / 1e6).toFixed(1)} Mbps`).join(', ') || say`not declared`;
const lowered = (headers) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));
/** Formato dei pezzi: l'HEVC in MPEG-TS lo leggono meno player. */
async function pieces({ master: { variants: [best] }, headers }, http) {
  const answer = best && await http.media(best.url, { headers: lowered(headers) }).catch(readable);
  return answer?.text ? (answer.text.includes('#EXT-X-MAP') ? 'fMP4' : 'MPEG-TS') : say`not declared`;
}
const sounds = (master) => master.languages('AUDIO').join(', ') || say`no separate track`;
const describe = ({ quality, codecs, bandwidth }) => ({ container: 'hls', quality, codecs, bitrate: bandwidth });

/**
 * Video di Movy e Cinejoy, fino al 4K, con l'audio italiano di VixSrc. Li unisce EasyProxy, che ne misura lo sfasamento.
 * Compare solo se migliora VixSrc. Se l'audio italiano non c'è, resta il video con l'audio originale.
 */
export class GanDual {
  id = 'gandual';
  name = 'GanDual';
  description = say`Movies and series up to 4K, Italian audio`;
  site = 'https://www.movy.sx';
  siteFixed = true; // i siti li conoscono gli estrattori di EasyProxy
  needsEasyProxy = true;
  ipBound = true;
  videos = VIDEOS.map(({ id, name }) => ({ id, name })); // si ordinano e si spengono dalla pagina
  #patience;

  /** `patience`: quanto si aspettano, in millisecondi, il primo sito e gli altri, se intanto c'è già qualcosa da proporre. */
  constructor({ patience = { first: 14_000, others: 8000 } } = {}) { this.#patience = patience; }

  async find(query, context) {
    const [opened, italian] = await Promise.all([this.#openAll(query, context), GanDual.#italian(context)]);
    const offers = GanDual.#offers(opened, italian, context.choice.both);
    if (!offers.length) {
      // Qualità non dichiarata: senza altre versioni è meglio di niente.
      const [only] = opened.some(({ master }) => master.variants.length) || italian ? [] : opened;
      return only ? [{ from: only.site.name, container: 'hls', url: only.url, headers: only.headers, quality: '', ...GanDual.#tracks(only) }] : [];
    }
    const originals = offers.map(({ variant, ...video }) => ({
      from: video.site.name, ...describe(variant), playlist: video.master.only(variant), headers: video.headers, ...GanDual.#tracks(video) }));
    if (!italian) return originals;
    const [check, ...joined] = await Promise.all([
      context.checkAudio ? lostAudio(italian, context.http) : null, ...offers.map((offer) => GanDual.#join(offer, italian, context.easyproxy))]);
    if (check?.lost >= MIN_LOST) for (const { video } of joined) video.note = say`${video.note} · ${say`Italian audio incomplete: silent in places`}`;
    // Se una misura è già fallita si può riprovare, ma accanto serve qualcosa che si apra di sicuro.
    return [...joined.map(({ video }) => video), ...originals.filter((_, index) => joined[index].state === 'failed')];
  }

  /**
   * Le due qualità migliori, da 720p in su e, con l'italiano, superiori a quella di VixSrc.
   * Per ognuna vale il primo sito che ce l'ha, o con `both` tutti.
   */
  static #offers(opened, italian, both) {
    const all = opened.flatMap((video) => video.master.best(MAX_VARIANTS).map((variant) => ({ ...video, variant })))
      .filter(({ variant }) => lines(variant) >= MIN_LINES && (!italian || lines(variant) > lines(italian)));
    const best = [...new Set(all.map(({ variant }) => lines(variant)))].sort((a, b) => b - a).slice(0, MAX_VARIANTS);
    return best.flatMap((quality) => all.filter(({ variant }) => lines(variant) === quality).slice(0, both ? undefined : 1));
  }

  static #tracks({ master }) {
    const audio = master.languages('AUDIO');
    return { audio: audio.length ? audio : [say`original`], subtitles: master.languages('SUBTITLES') };
  }

  /** Per la prova di un titolo: cosa dichiara ogni sito, in quanto tempo, e se c'è l'audio italiano. */
  async inspect(query, context) {
    const [opened, italian] = await Promise.all([Promise.all(GanDual.#chosen(context).map(async (site) => {
      const started = performance.now();
      const video = await this.#open(site, query, context).catch(readable);
      const seconds = Math.round((performance.now() - started) / 1000);
      return { site, seconds, ...video, format: video?.master && await pieces(video, context.http) };
    })), GanDual.#italian(context)]);
    const started = performance.now();
    const check = italian && context.checkAudio ? await lostAudio(italian, context.http) : null;
    const ms = Math.round(performance.now() - started);
    const found = opened.filter(({ master }) => master);
    return [
      ...opened.flatMap(({ site: { name }, seconds, error, master, server, format }) => (master
        ? [say`${name} server: ${server ?? say`not declared`}, ${seconds} s`, say`${name} qualities: ${resolutions(master)}`, say`${name} segments: ${format}`, say`${name} audio: ${sounds(master)}`]
        : [say`${name}, after ${seconds} s: ${error?.text ?? say`Not found`}`])),
      italian ? say`VixSrc Italian audio: available, ${italian.quality || say`quality not declared`}` : say`VixSrc Italian audio: missing`,
      check && say`Italian audio check: ${check.lost} of ${check.total} parts missing, ${ms} ms`,
      found.length && italian && !GanDual.#offers(found, italian).length && say`Nothing better than VixSrc: no video offered`,
    ].filter(Boolean);
  }

  static #chosen({ choice }) { return choice.videos.filter(({ enabled }) => enabled).map(({ id }) => VIDEOS.find((site) => site.id === id)); }

  static async #join({ variant, site, page, link, server, language }, italian, easyproxy) {
    const { width, height } = variant;
    // Gli stessi valori che EasyProxy ricaverebbe da solo: così l'archivio delle sincronie è in comune con i suoi link.
    const identity = `${site.id}|${page}`;
    // Un altro server ha un altro file, forse con tempi diversi: gli serve una misura propria.
    const file = `video|${identity}${!server || server === site.main ? '' : `?server=${server}`}`;
    const pair = {
      video: { extractor: site.id, d: link, warp: 'off' },
      // Il link lo ha già trovato JanuSync: l'estrattore di EasyProxy su alcuni server è fermato da Cloudflare.
      audio: { url: italian.original ?? italian.url, headers: italian.headers, warp: 'off' }, audio_lang: 'ita',
      resolution: width >= 3800 || height >= 2144 ? 2160 : height, media_key: digest(identity, 24), video_fingerprint: digest(file, 20),
      // Accanto all'italiano EasyProxy offre solo la lingua originale, se la trova fra quelle del video.
      ...(language && { original_lang: language }),
    };
    const state = await easyproxy.syncState(pair);
    return { state, video: { from: site.name, ...describe(variant), pair, target: easyproxy.dual(pair), audio: ['ITA', ...(language === 'it' ? [] : [say`original`])], subtitles: italian.subtitles, note: STATES[state] } };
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

  /** I video dei siti accesi, nell'ordine scelto. Un sito lento o guasto non toglie quelli degli altri. */
  async #openAll(query, context) {
    const work = GanDual.#chosen(context).map((site) => this.#open(site, query, context).catch(readable));
    const { first, others } = this.#patience;
    const ready = (await Promise.all(work.map((video, index) => Promise.race([video, wait(index ? others : first, null, { ref: false })])))).filter((video) => video?.master);
    if (ready.length) return ready;
    const all = await Promise.all(work);
    if (all.every((video) => video?.error)) throw all[0].error;
    return all.filter((video) => video?.master);
  }

  /** Il link lo ricava l'estrattore di EasyProxy; qui si legge solo la playlist. */
  async #open(site, query, { http, title, easyproxy, signal }) {
    const info = await title().catch((error) => { if (error instanceof SourceError) return null; throw error; });
    const id = query.id.startsWith('tt') ? info?.tmdbId : query.id;
    if (!id) return null;
    const page = `${site.root}/${query.isTv ? `tv/${id}/${query.season}/${query.episode}` : `movie/${id}`}`;
    // Titolo, anno e ID IMDb servono solo ai server secondari di Movy.
    const link = new URL(page);
    if (site.id === 'movy') for (const [name, value] of [['title', info?.original || info?.name], ['year', info?.year], ['imdb', info?.imdbId]]) if (value) link.searchParams.set(name, value);
    const found = await easyproxy.extract(site.id, link.href, signal);
    if (!found) return null;

    const { url, headers, manifest } = found;
    const server = (found.page && new URL(found.page).searchParams.get('server')) || site.main;
    if (found.page && server) link.searchParams.set('server', server); // in riproduzione serve lo stesso file
    const text = manifest ?? (await http.media(url, { headers: lowered(headers) }))?.text;
    const master = MasterPlaylist.parse(text, url);
    if (!master) throw new SourceError(say`invalid ${site.name} playlist`);
    return { site, master, headers, url, page, link: link.href, server, language: info?.language };
  }
}
