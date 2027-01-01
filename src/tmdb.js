import { TtlCache } from './lib/cache.js';
import { say, textOf } from './lib/i18n.js';
import { SourceError } from './net/client.js';

const HOUR = 3_600_000;
const TIMEOUT = 10_000;

/** Dati del titolo da TMDB, letti una volta sola per tutte le fonti. */
export class Tmdb {
  #config;
  #transport;
  #titles = new TtlCache({ ttl: 6 * HOUR, max: 200 });

  constructor({ config, transport }) {
    this.#config = config;
    this.#transport = transport;
  }

  /** @returns {Promise<object|null>} null se TMDB non conosce il titolo */
  title({ type, id, season, isTv }) {
    return this.#titles.share(`${type}/${id}/${season ?? ''}`, async () => {
      const tmdbId = id.startsWith('tt') ? await this.#fromImdb(id, isTv) : id;
      if (!tmdbId) return null;
      const extra = isTv ? `external_ids,season/${season}` : '';
      const data = await this.#get(`${type}/${tmdbId}`, { language: 'it-IT', ...(extra && { append_to_response: extra }) });
      return data && Tmdb.#summary(data, data[`season/${season}`]);
    });
  }

  /** Film e serie che corrispondono a un testo libero. */
  async search(text) {
    const found = await this.#get('search/multi', { query: text, language: 'it-IT' });
    return (found?.results ?? []).filter(({ media_type: type }) => type === 'movie' || type === 'tv').slice(0, 8)
      .map((item) => ({ type: item.media_type, id: String(item.id), name: item.title || item.name, year: Number.parseInt(item.release_date || item.first_air_date, 10) || null }));
  }

  /** Risponde e accetta la chiave? @throws {SourceError} */
  async check() { await this.#get('configuration', {}); }

  get hasKey() { return Boolean(this.#key); }

  get #key() { return this.#config.credential('tmdb') ?? ''; }

  /** Titolo già chiesto da una fonte. Non fa richieste. @returns {Promise<object|null>|undefined} */
  known({ type, id, season }) { return this.#titles.get(`${type}/${id}/${season ?? ''}`); }

  async #fromImdb(id, isTv) {
    const found = await this.#get(`find/${id}`, { external_source: 'imdb_id' });
    return found?.[isTv ? 'tv_results' : 'movie_results']?.[0]?.id;
  }

  static #summary(data, season) {
    return {
      tmdbId: String(data.id),
      imdbId: data.imdb_id || data.external_ids?.imdb_id || null,
      name: data.title || data.name || '',
      original: data.original_title || data.original_name || '',
      language: data.original_language || '',
      year: Number.parseInt(data.release_date || data.first_air_date, 10) || 0,
      poster: data.poster_path || '',
      runtime: data.runtime || data.episode_run_time?.[0] || 0,
      seasonDate: season?.air_date || '',
      episodes: (season?.episodes ?? []).map((e) => ({ number: e.episode_number, name: e.name || '', date: e.air_date || '', runtime: e.runtime || 0 })),
    };
  }

  async #get(path, parameters) {
    if (!this.#key) throw new SourceError(say`TMDB key missing`);
    const url = new URL(`https://api.themoviedb.org/3/${path}`);
    for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value);
    // Le chiavi "v4" sono lunghe e viaggiano nell'intestazione, quelle "v3" nell'indirizzo.
    const headers = {};
    if (this.#key.length > 40) headers.authorization = `Bearer ${this.#key}`;
    else url.searchParams.set('api_key', this.#key);
    let response;
    try {
      response = await this.#transport.send({ url, headers, named: true, signal: AbortSignal.timeout(TIMEOUT) });
    } catch (error) {
      throw new SourceError(say`TMDB: ${error.code || textOf(error)}`);
    }
    if (response.status === 404) return null;
    if (response.status !== 200) throw new SourceError(response.status === 401 ? say`TMDB key not valid` : `TMDB: HTTP ${response.status}`);
    return JSON.parse(response.text);
  }
}
