import { setTimeout as wait } from 'node:timers/promises';
import { TtlCache } from './lib/cache.js';
import { SourceClient, SourceError } from './net/client.js';

const REUSE = { ttl: 60_000, max: 100 };

/** Interroga le fonti attive. Ricerche uguali e vicine nel tempo condividono lo stesso risultato. */
export class Search {
  #sources;
  #config;
  #tmdb;
  #transport;
  #timeout;
  #log;
  #recent = new TtlCache(REUSE);

  constructor({ sources, config, tmdb, transport, timeout = 20_000, log = () => {} }) {
    this.#sources = new Map(sources.map((source) => [source.id, source]));
    this.#config = config;
    this.#tmdb = tmdb;
    this.#transport = transport;
    this.#timeout = timeout;
    this.#log = log;
  }

  /** Fonti accese e con le credenziali che servono, nell'ordine scelto. */
  active() {
    return this.#config.sources.filter(({ enabled }) => enabled).map(({ id }) => this.#sources.get(id))
      .filter(({ id, needsCookie }) => !needsCookie || this.#config.cookies[id]);
  }

  /** @returns {Promise<object[]>} i video della fonte; un elenco vuoto anche se la ricerca non riesce */
  async one(id, query) {
    const source = this.active().find((candidate) => candidate.id === id);
    if (!source) return [];
    try {
      return await this.#recent.share(`${id}/${query.path}`, () => this.#run(source, query));
    } catch {
      return [];
    }
  }

  /** Interroga tutte le fonti insieme e alla scadenza restituisce quelle pronte. Le altre finiscono per la richiesta dopo. */
  async all(query, deadline) {
    const active = this.active();
    const ready = new Map();
    const work = active.map(async (source) => ready.set(source.id, await this.one(source.id, query)));
    const timer = new AbortController();
    await Promise.race([Promise.all(work), wait(deadline, null, { signal: timer.signal }).catch(() => {})]);
    timer.abort();
    return active.filter(({ id }) => ready.has(id)).map((source) => ({ source, videos: ready.get(source.id) }));
  }

  async #run(source, query) {
    const started = performance.now();
    const report = (outcome) => this.#log(`${source.name} ${query.path}: ${outcome} (${Math.round(performance.now() - started)} ms)`);
    const signal = AbortSignal.timeout(this.#timeout);
    const site = this.#config.sources.find(({ id }) => id === source.id).site || source.site;
    const http = new SourceClient({ site, hosts: source.hosts, transport: this.#transport, signal });
    try {
      const videos = await source.find(query, { http, title: () => this.#tmdb.title(query), cookie: this.#config.cookies[source.id] });
      report(videos.length ? `${videos.length} video` : 'non trovato');
      return videos;
    } catch (error) {
      // Gli altri errori sono difetti nostri: serve sapere dove.
      if (signal.aborted) report('tempo scaduto');
      else report(error instanceof SourceError ? error.message : `errore interno, ${error.stack}`);
      throw error;
    }
  }
}
