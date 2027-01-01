import { say, TextError } from './i18n.js'; // nella pagina è /web/i18n.js

const CODECS = [
  [/^avc[13]/, 'H.264'], [/^(hev1|hvc1)/, 'HEVC'], [/^av01/, 'AV1'], [/^vp09/, 'VP9'],
  [/^mp4a/, 'AAC'], [/^ec-3/, 'E-AC-3'], [/^ac-3/, 'AC-3'], [/^opus/, 'Opus'],
];
const HEIGHTS = [[3800, 2000, '2160p'], [1900, 1000, '1080p'], [1200, 700, '720p'], [800, 460, '480p']];
const LANGUAGES = { it: 'ITA', en: 'ENG' };

/** Dalla larghezza o dall'altezza: un film panoramico a 1080p misura 1920x800, uno in 4:3 1440x1080. */
export const qualityOf = (width, height) => (width || height
  ? HEIGHTS.find(([w, h]) => width >= w || height >= h)?.[2] ?? '360p' : '');

/** Lingua di una traccia. "forced-ita", cioè sottotitoli forzati, è italiano. */
export function languageCode({ LANGUAGE = '', NAME = '' }) {
  const text = (LANGUAGE || NAME).toLowerCase().replace(/^(?:forced|cc|sdh)[-_ ]+/, '');
  return LANGUAGES[text.slice(0, 2)] ?? text.replace(/[^a-z]/g, '').slice(0, 3).toUpperCase();
}

const codecNames = (codecs = '') => [...new Set(codecs.toLowerCase().split(',')
  .map((codec) => CODECS.find(([pattern]) => pattern.test(codec.trim()))?.[1]).filter(Boolean))];

function attributes(line) {
  const found = {};
  for (const [, name, quoted, plain] of line.matchAll(/([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g)) found[name] = quoted ?? plain;
  return found;
}

/** Indirizzi dei pezzi nella playlist di una singola traccia. */
export const segmentsOf = (text, url) => text.split(/\r?\n/).filter((line) => line.trim() && !line.startsWith('#')).map((line) => new URL(line.trim(), url).href);

/** Chiave e primo pezzo della playlist di una singola traccia. */
export function firstParts(text, url) {
  if (!text.trimStart().startsWith('#EXTM3U')) return {};
  const key = /#EXT-X-KEY:[^\n]*URI="([^"]+)"/.exec(text)?.[1];
  return { key: key && new URL(key, url).href, segment: segmentsOf(text, url)[0] };
}

/** Cambia ogni indirizzo di una playlist, nelle righe e negli attributi URI. */
export const mapUrls = (playlist, change) => playlist.split('\n').map((line) => (line.startsWith('#')
  ? line.replace(/URI="([^"]+)"/, (_, uri) => `URI="${change(uri)}"`) : line && change(line))).join('\n');

/** La playlist non porta a nessun video. */
export class PlaylistError extends TextError {}

/**
 * Percorre uno stream fino al primo pezzo di video e audio. Lo usano sia il server sia la pagina.
 * @param {(step: Message, url: string, headOnly?: boolean) => Promise<string>} read apre un passaggio, o lancia un errore
 */
export async function walk({ url, playlist }, read) {
  const main = playlist ?? await read(say`playlist`, url);
  const master = MasterPlaylist.parse(main, url);
  const [variant] = master?.variants ?? [];
  const tracks = variant ? [['video', variant.url], ['audio', master.audioUrl(variant)]] : [['video', url, main]];
  for (const [kind, address, known] of tracks) {
    if (!address) continue;
    const { key, segment } = firstParts(known ?? await read(say`${kind} playlist`, address), address);
    if (!segment) throw new PlaylistError(say`${kind} playlist: empty or not valid`);
    if (key) await read(say`${kind} key`, key);
    await read(say`first ${kind} segment`, segment, true);
  }
}

/** Playlist principale HLS: qualità disponibili, tracce audio e sottotitoli. */
export class MasterPlaylist {
  variants = [];
  #media = [];
  #common = [];
  #url;

  static parse(text, url) { return text?.trimStart().startsWith('#EXTM3U') ? new MasterPlaylist(text, url) : null; }

  constructor(text, url) {
    this.#url = url;
    let info = null;
    for (const line of text.split(/\r?\n/).map((raw) => raw.trim())) {
      if (line.startsWith('#EXT-X-STREAM-INF:')) info = line;
      else if (line.startsWith('#EXT-X-MEDIA:')) this.#media.push({ line, ...attributes(line) });
      else if (info && line && !line.startsWith('#')) {
        this.#addVariant(info, line);
        info = null;
      } else if (/^#EXT-X-(VERSION|INDEPENDENT-SEGMENTS|START|DEFINE|SESSION-KEY|CONTENT-STEERING)/.test(line)) this.#common.push(line);
    }
    this.variants.sort((a, b) => b.width - a.width || b.height - a.height || b.bandwidth - a.bandwidth);
  }

  #addVariant(line, uri) {
    const info = attributes(line);
    const [width = 0, height = 0] = (info.RESOLUTION ?? '').split('x').filter(Boolean).map(Number);
    this.variants.push({
      line, info, width, height, url: this.#absolute(uri), quality: qualityOf(width, height),
      codecs: codecNames(info.CODECS), bandwidth: Number(info['AVERAGE-BANDWIDTH'] || info.BANDWIDTH) || 0,
    });
  }

  #absolute(uri) { return new URL(uri, this.#url).href; }

  /** Le qualità migliori, una variante per ognuna: quella con più dettaglio. */
  best(max) {
    return [...new Map(this.variants.toReversed().map((variant) => [variant.quality, variant])).values()].reverse().slice(0, max);
  }

  /** Lingue delle tracce, con italiano e inglese in testa. */
  languages(type) {
    const found = new Set(this.#media.filter((track) => track.TYPE === type).map(languageCode).filter(Boolean));
    return [...new Set([...['ITA', 'ENG'].filter((code) => found.has(code)), ...found])];
  }

  names(type) { return this.#media.filter((track) => track.TYPE === type).map((track) => track.NAME ?? ''); }

  /** Traccia audio separata: quella italiana, se c'è. */
  audioUrl(variant) {
    const tracks = this.#media.filter((track) => track.TYPE === 'AUDIO' && track.URI && track['GROUP-ID'] === variant.info.AUDIO);
    const track = tracks.find((candidate) => languageCode(candidate) === 'ITA') ?? tracks[0];
    return track && this.#absolute(track.URI);
  }

  /** Playlist con una sola qualità e le sue tracce, con indirizzi completi. */
  only(variant) {
    const tracks = this.#media.filter((track) => variant.info[track.TYPE] === track['GROUP-ID'])
      .map(({ line, URI }) => (URI ? line.replace(/URI="[^"]*"/, () => `URI="${this.#absolute(URI)}"`) : line));
    return ['#EXTM3U', ...this.#common, ...tracks, variant.line, variant.url, ''].join('\n');
  }
}
