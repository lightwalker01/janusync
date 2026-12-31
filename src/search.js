import { setTimeout as wait } from 'node:timers/promises';
import { EasyProxy } from './easyproxy.js';
import { History } from './history.js';
import { TtlCache } from './lib/cache.js';
import { say, translate } from './lib/i18n.js';
import { Preparation } from './preparation.js';
import { SourceClient, SourceError } from './net/client.js';
import { probe } from './probe.js';

const REUSE = { ttl: 60_000, max: 100 };

/** Interroga le fonti attive. Ricerche uguali e vicine nel tempo condividono lo stesso risultato. */
export class Search {
  #sources;
  #config;
  #tmdb;
  #transport;
  #timeout;
  #saveTime; // perché EasyProxy archivi una misura appena fatta
  #connect;
  #easyproxy;
  #log;
  #recent = new TtlCache(REUSE);
  #preparation = new Preparation();
  history = new History();

  constructor({ sources, config, tmdb, transport, connect = (options) => new EasyProxy(options), timeout = 20_000, saveTime = 2000, log = () => {} }) {
    this.#sources = new Map(sources.map((source) => [source.id, source]));
    this.#config = config;
    this.#tmdb = tmdb;
    this.#transport = transport;
    this.#timeout = timeout;
    this.#saveTime = saveTime;
    this.#log = log;
    this.#connect = connect;
    this.refresh();
  }

  /** Fonti accese e con ciò che serve per usarle, nell'ordine scelto. */
  active() { return this.sources().filter(({ enabled, missing }) => enabled && !missing).map(({ source }) => source); }

  /**
   * Tutte le fonti nell'ordine scelto, con ciò che manca per usarle.
   * `direct` è la scelta di non passare da EasyProxy, `canRelay` dice se oggi si può fare.
   */
  sources() {
    return this.#config.sources.map(({ id, enabled, site, direct = false }) => {
      const source = this.#sources.get(id);
      const missing = source.needsCookie && !this.#config.credential(id) ? 'cookie' : source.needsEasyProxy && !this.#easyproxy ? 'easyproxy' : undefined;
      const canRelay = Boolean(this.#easyproxy && source.ipBound && !source.needsEasyProxy);
      return { source, enabled, missing, site: site || source.site, direct, canRelay };
    });
  }

  /** EasyProxy risponde? @returns {Promise<void>|null} null se non è configurato */
  checkEasyProxy() { return this.#easyproxy?.check() ?? null; }

  /** Dopo un cambio di impostazioni i risultati di prima non valgono più, e EasyProxy può essere un altro. */
  refresh() {
    const options = this.#config.credential('easyproxy');
    this.#easyproxy = options && this.#connect(options);
    this.#recent.clear();
  }

  /** @returns {Promise<object[]>} i video della fonte; un elenco vuoto anche se la ricerca non riesce */
  async one(id, query) {
    try {
      const videos = await this.#find(id, query);
      return videos.map((video) => this.#reachable(id, video));
    } catch {
      return [];
    }
  }

  /** I link legati all'IP di questo server passano da EasyProxy, se è configurato. */
  #reachable(id, video) { return this.#relayed(id) && !video.pair ? this.#easyproxy.relay(video) : video; }

  #relayed(id) {
    const { ipBound, needsEasyProxy } = this.#sources.get(id);
    return Boolean(this.#easyproxy && ipBound && (needsEasyProxy || !this.#config.sources.find((entry) => entry.id === id).direct));
  }

  /**
   * Misura in anticipo la sincronia di ogni qualità, così il primo avvio è rapido. Il lavoro prosegue da solo.
   * @returns {Promise<object>} avanzamento, da rileggere con `prepared`
   */
  async prepare(id, query) {
    const key = `${id}/${query.path}`;
    const videos = await this.#find(id, query);
    return this.#preparation.start(key, videos.filter(({ pair }) => pair).map(({ pair, quality }) => ({
      name: quality,
      work: async () => {
        const { known } = await this.#measure(pair);
        this.#recent.delete(key);
        if (known) return say`was already ready`;
        await wait(this.#saveTime);
        return await this.#easyproxy.syncState(pair) === 'ready' ? say`ready` : say`measured, but not found in the archive: the next start may measure it again`;
      },
    })));
  }

  /** Un secondo tentativo se una fonte non ha risposto. Se poi la misura è in archivio, l'errore riguardava solo i passaggi dopo. */
  async #measure(pair) {
    for (let last = false; ; last = true) {
      try {
        const { known } = await this.#easyproxy.measure(pair);
        return { known: known && !last };
      } catch (error) {
        if (!error.passing) throw error;
        await wait(this.#saveTime);
        if (!last) continue;
        if (await this.#easyproxy.syncState(pair) === 'ready') return { known: false };
        throw error;
      }
    }
  }

  prepared(id, query) { return this.#preparation.get(`${id}/${query.path}`); }

  /** Come `one`, ma racconta cosa è successo, prova ad aprire ogni video e riporta le note della fonte. */
  async test(id, query) {
    const started = performance.now();
    let videos = [];
    let error;
    try {
      videos = await this.#find(id, query);
    } catch (failure) {
      error = failure.text;
    }
    const ms = Math.round(performance.now() - started);
    const source = this.#sources.get(id);
    const { http } = this.#client(source);
    const [notes, tested] = await Promise.all([
      error ? [] : this.#notes(source, query),
      // Un video con l'audio di un'altra fonte esiste solo dentro EasyProxy: si prova dal dispositivo.
      Promise.all(videos.map(async (video) => ({ video: this.#reachable(id, video), checks: video.pair ? [] : await probe(video, http, this.#relayed(id)) }))),
    ]);
    return { ms, error, notes, videos: tested };
  }

  async #notes(source, query) {
    try {
      return await source.inspect?.(query, this.#context(source, query, this.#client(source))) ?? [];
    } catch (error) {
      if (error instanceof SourceError) return [say`Check failed: ${error.text}`];
      throw error;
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

  async #find(id, query) {
    const source = this.active().find((candidate) => candidate.id === id);
    return source ? this.#shared(source, query) : [];
  }

  #shared(source, query) { return this.#recent.share(`${source.id}/${query.path}`, () => this.#run(source, query)); }

  #client({ id, site, hosts }) {
    const signal = AbortSignal.timeout(this.#timeout);
    const chosen = this.#config.sources.find((entry) => entry.id === id).site || site;
    return { signal, http: new SourceClient({ site: chosen, hosts, transport: this.#transport, signal }) };
  }

  /** Ciò che una fonte può usare durante una ricerca. */
  #context({ id }, query, { http, signal }) {
    return { http, signal, title: () => this.#tmdb.title(query), cookie: this.#config.credential(id), easyproxy: this.#easyproxy,
      // Un'altra fonte per lo stesso titolo, anche se spenta nell'elenco.
      other: (name) => this.#shared(this.#sources.get(name), query) };
  }

  /** @throws {SourceError} con un messaggio leggibile */
  async #run(source, query) {
    const started = performance.now();
    const { path, season, episode } = query;
    const report = (outcome, result) => {
      const ms = Math.round(performance.now() - started);
      this.#log(translate(say`${source.name} ${path}: ${outcome} (${ms} ms)`, this.#config.language));
      this.history.add({ source: source.name, path, season, episode, ms, ...result }, this.#tmdb.known(query));
    };
    const client = this.#client(source);
    try {
      const videos = await source.find(query, this.#context(source, query, client));
      report(videos.length ? say`videos: ${videos.length}` : say`not found`, { videos: videos.length });
      return videos;
    } catch (error) {
      const known = client.signal.aborted ? say`timed out` : error instanceof SourceError && error.text;
      // Gli altri errori sono difetti nostri: nel registro serve sapere dove.
      const reason = known || say`internal error, details are in the server log`;
      report(known || say`internal error, ${error.stack}`, { videos: 0, error: reason });
      throw new SourceError(reason);
    }
  }
}
