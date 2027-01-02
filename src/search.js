import { setTimeout as wait } from 'node:timers/promises';
import { EasyProxy } from './easyproxy.js';
import { History } from './history.js';
import { TtlCache } from './lib/cache.js';
import { elapsed, Journal } from './journal.js';
import { say } from './lib/i18n.js';
import { Preparation } from './preparation.js';
import { SourceClient, SourceError } from './net/client.js';
import { probe } from './probe.js';

const NOTES_TIME = 60_000; // le note di una prova possono aspettare fonti lente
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
  #journal;
  #recent = new TtlCache(REUSE);
  #finished = new WeakSet(); // ricerche già concluse: chi le riceve ha un risultato dalla memoria
  #preparation;
  history = new History();

  constructor({ sources, config, tmdb, transport, connect = (options) => new EasyProxy(options), timeout = 20_000, saveTime = 2000, journal = new Journal() }) {
    this.#sources = new Map(sources.map((source) => [source.id, source]));
    this.#config = config;
    this.#tmdb = tmdb;
    this.#transport = transport;
    this.#timeout = timeout;
    this.#saveTime = saveTime;
    this.#journal = journal;
    this.#preparation = new Preparation(journal);
    this.#connect = connect;
    this.refresh();
  }

  /** Fonti accese e con ciò che serve per usarle, nell'ordine scelto. */
  active() { return this.sources().filter(({ enabled, missing }) => enabled && !missing).map(({ source }) => source); }

  /**
   * Tutte le fonti nell'ordine scelto, con ciò che manca per usarle.
   * `videos` e `both` sono i siti video di GanDual, `direct` è la scelta di non passare da EasyProxy, `canRelay` dice se oggi si può fare.
   */
  sources() {
    return this.#config.sources.map(({ id, enabled, site, direct = false, videos, both }) => {
      const source = this.#sources.get(id);
      const missing = source.needsCookie && !this.#config.credential(id) ? 'cookie' : source.needsEasyProxy && !this.#easyproxy ? 'easyproxy' : undefined;
      const canRelay = Boolean(this.#easyproxy && source.ipBound && !source.needsEasyProxy);
      return { source, enabled, missing, site: site || source.site, direct, canRelay, videos, both };
    });
  }

  /** EasyProxy risponde? @returns {Promise<void>|null} null se non è configurato */
  checkEasyProxy() { return this.#easyproxy?.check() ?? null; }

  /** Dopo un cambio di impostazioni i risultati di prima non valgono più, e EasyProxy può essere un altro. */
  refresh() {
    const options = this.#config.credential('easyproxy');
    this.#easyproxy = options && this.#connect({ ...options, journal: this.#journal });
    this.#recent.clear();
  }

  /**
   * @param {object} [origin] chi lo chiede, per le ultime ricerche: vedi `History`
   * @returns {Promise<object[]>} i video della fonte; un elenco vuoto anche se la ricerca non riesce
   */
  async one(id, query, origin) {
    try {
      const videos = await this.#recorded(id, query, origin);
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
    return this.#preparation.start(key, videos.filter(({ pair }) => pair).map(({ pair, from, quality }) => ({
      name: [from, quality].filter(Boolean).join(' '),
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
  async test(id, query, origin) {
    const started = performance.now();
    let videos = [];
    let error;
    try {
      videos = await this.#recorded(id, query, origin);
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
      return await source.inspect?.(query, this.#context(source, query, this.#client(source, NOTES_TIME))) ?? [];
    } catch (error) {
      if (error instanceof SourceError) return [say`Check failed: ${error.text}`];
      throw error;
    }
  }

  /** Interroga tutte le fonti insieme e alla scadenza restituisce quelle pronte. Le altre finiscono per la richiesta dopo. */
  async all(query, deadline, origin) {
    const started = performance.now();
    const active = this.active();
    const ready = new Map();
    const work = active.map(async (source) => ready.set(source.id, await this.one(source.id, query, origin)));
    const timer = new AbortController();
    await Promise.race([Promise.all(work), wait(deadline, null, { signal: timer.signal }).catch(() => {})]);
    timer.abort();
    const found = active.filter(({ id }) => ready.has(id)).map((source) => ({ source, videos: ready.get(source.id) }));
    const late = active.filter(({ id }) => !ready.has(id)).map(({ name }) => name);
    const total = found.reduce((sum, { videos }) => sum + videos.length, 0);
    this.#journal[late.length ? 'warning' : 'info'](`Search ${query.path}: ${total} videos from ${found.length} sources, ${elapsed(started)}${late.length ? `. Not ready in time: ${late.join(', ')}` : ''}`);
    return found;
  }

  /** Come `#find`, e annota l'esito fra le ultime ricerche. */
  async #recorded(id, query, origin) {
    if (!origin) return this.#find(id, query);
    const { entry, step } = this.history.begin(query, origin, this.#sources.get(id).name);
    step.cached = this.#finished.has(this.#recent.get(`${id}/${query.path}`));
    const started = performance.now();
    try {
      const videos = await this.#find(id, query);
      step.videos = videos.map(({ from, quality, player, codecs, bitrate, size, audio, subtitles, note, pair }) => (
        { from, quality, player, codecs, bitrate, size, audio, subtitles, note: this.#relayed(id) && !pair ? say`Through EasyProxy` : note }));
      return videos;
    } catch (error) {
      step.error = error.text;
      throw error;
    } finally {
      step.ms = Math.round(performance.now() - started);
      this.#tmdb.known(query)?.then((title) => { entry.title ??= title?.name || null; }, () => {});
    }
  }

  async #find(id, query) {
    const source = this.active().find((candidate) => candidate.id === id);
    return source ? this.#shared(source, query) : [];
  }

  #shared(source, query) {
    const work = this.#recent.share(`${source.id}/${query.path}`, () => this.#run(source, query));
    work.then(() => this.#finished.add(work), () => {});
    return work;
  }

  #client({ id, site, hosts }, timeout = this.#timeout) {
    const signal = AbortSignal.timeout(timeout);
    const chosen = this.#config.sources.find((entry) => entry.id === id).site || site;
    return { signal, http: new SourceClient({ site: chosen, hosts, transport: this.#transport, signal }) };
  }

  /** Ciò che una fonte può usare durante una ricerca. */
  #context({ id }, query, { http, signal }) {
    return { http, signal, choice: this.#config.sources.find((entry) => entry.id === id), title: () => this.#tmdb.title(query), cookie: this.#config.credential(id), easyproxy: this.#easyproxy, checkAudio: this.#config.checkAudio,
      // Un'altra fonte per lo stesso titolo, anche se spenta nell'elenco.
      other: (name) => this.#shared(this.#sources.get(name), query) };
  }

  /** @throws {SourceError} con un messaggio leggibile */
  async #run(source, query) {
    const started = performance.now();
    const report = (level, outcome) => this.#journal[level](`${source.name} ${query.path}: ${outcome}, ${elapsed(started)}`);
    const client = this.#client(source);
    try {
      const videos = await source.find(query, this.#context(source, query, client));
      report('info', videos.length ? `${videos.length} videos` : 'not found');
      return videos;
    } catch (error) {
      const known = client.signal.aborted ? say`timed out` : error instanceof SourceError && error.text;
      if (known) report('warning', known);
      else report('error', error.stack); // un difetto nostro: serve sapere dove
      throw new SourceError(known || say`internal error, details are in the technical log`);
    }
  }
}
