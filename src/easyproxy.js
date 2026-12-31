import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { elapsed, Journal } from './journal.js';
import { mapUrls } from './lib/hls.js';
import { say } from './lib/i18n.js';
import { SourceError } from './net/client.js';

const VALIDITY_S = 24 * 3600;
const PURPOSE = 'easyproxy-state-v1:proxy-url-v1:';
const STATE_TIME = 4000;
const CHECK_TIME = 5000;
const MEASURE_TIME = 180_000;

const trim = (url) => new URL(url).href.replace(/\/+$/, '');
const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

/** EasyProxy dell'utente: fa passare i video che valgono solo per l'IP del server e trova i link con i suoi estrattori. */
export class EasyProxy {
  #base;
  #internal;
  #key;
  #password;
  #fetch;
  #journal;

  /**
   * Gli indirizzi li sceglie l'utente: possono essere nella rete di casa. `fetch` si cambia solo nei test.
   * @param {object} options `url` finisce nei link per i player, `internal` serve alle richieste di questo server
   */
  constructor({ url, internal = url, password, fetch = globalThis.fetch, journal = new Journal() }) {
    this.#base = trim(url);
    this.#internal = trim(internal);
    this.#password = password;
    this.#fetch = fetch;
    this.#journal = journal;
    this.#key = createHash('sha256').update(PURPOSE + password).digest();
  }

  /** Lo stesso video tramite EasyProxy, che aggiunge da sé le intestazioni della fonte. */
  relay({ url, playlist, headers, original, ...video }) {
    const link = (target) => this.#link(target, headers);
    return { ...video, note: say`Through EasyProxy`, ...(url && { url: link(url) }), ...(playlist && { playlist: mapUrls(playlist, link) }) };
  }

  /**
   * Link del video di una pagina, chiesto dallo stesso IP che poi lo aprirà.
   * @returns {Promise<object|null>} `url`, `headers` e, se l'estrattore li dà, `page` (pagina con il server che ha risposto) e `manifest`
   */
  async extract(host, page, signal) {
    const answer = await this.#ask(`/extractor/video?${new URLSearchParams({ host, d: page, warp: 'off' })}`, say`${host} extractor`, { signal, missing: /not available on any server/ });
    if (!answer) return null;
    const { destination_url: url, request_headers: headers = {}, source_page: source, manifest } = answer;
    if (!URL.canParse(url)) throw new SourceError(say`${'EasyProxy'}: invalid response`);
    return { url, headers, page: source, manifest };
  }

  /** Link che unisce il video di una fonte e l'audio di un'altra (DUAL). La prima apertura può dover misurare lo sfasamento. */
  dual(pair) { return this.#sealed('/dual/manifest.m3u8', [['d', encode(pair)]]); }

  /**
   * Lo sfasamento della coppia è già in archivio? Tempo massimo breve: è solo un'informazione in più.
   * @returns {Promise<'ready'|'missing'|'failed'|'unknown'>}
   */
  async syncState(pair) {
    try {
      // EasyProxy ricorda la risposta per 30 secondi: `at` la rende sempre nuova.
      const { offset, exact } = await this.#ask('/dual/cache/status', say`sync`, { signal: AbortSignal.timeout(STATE_TIME), body: { d: encode({ ...pair, at: Date.now() }) } });
      if (!exact) return 'unknown';
      if (offset.cached) return 'ready';
      return offset.status ? 'failed' : 'missing';
    } catch (error) {
      if (error instanceof SourceError) return 'unknown';
      throw error;
    }
  }

  /** Risponde e accetta la password? @throws {SourceError} */
  async check() { await this.#ask('/api/info', say`status`, { signal: AbortSignal.timeout(CHECK_TIME) }); }

  /** Misura lo sfasamento senza riprodurre nulla. @returns {Promise<{known: boolean}>} `known` se era già in archivio */
  async measure(pair) {
    const { sync } = await this.#ask('/dual/sync/links', say`measurement`, { signal: AbortSignal.timeout(MEASURE_TIME), body: pair });
    return { known: Boolean(sync?.cached) };
  }

  /**
   * @returns {Promise<object|null>} null se il motivo del rifiuto corrisponde a `missing`
   * @throws {SourceError} con un messaggio leggibile, che non contiene la password
   */
  async #ask(path, what, { signal, body, missing }) {
    const started = performance.now();
    const report = (level, outcome) => this.#journal[level](`EasyProxy, ${what}: ${outcome}, ${elapsed(started)}`);
    let response;
    let answer;
    try {
      response = await this.#fetch(this.#internal + path, {
        redirect: 'manual', signal, headers: { 'x-api-password': this.#password, ...(body && { 'content-type': 'application/json' }) },
        ...(body && { method: 'POST', body: JSON.stringify(body) }),
      });
      answer = await response.text();
    } catch (error) {
      const reason = signal.aborted ? say`timed out` : error.cause?.code || error.message;
      report('warning', reason);
      throw new SourceError(say`EasyProxy is not responding: ${reason}`);
    }
    report(response.status === 200 ? 'info' : 'warning', `HTTP ${[response.status, response.status !== 200 && EasyProxy.#reason(answer)].filter(Boolean).join(' ')}`);
    if (response.status === 401) throw new SourceError(say`EasyProxy: wrong password`);
    if (response.status === 404 && missing?.test(answer)) return null;
    if (response.status !== 200) {
      const reason = [response.status, EasyProxy.#reason(answer)].filter(Boolean).join(' ');
      const error = new SourceError(say`EasyProxy, ${what}: HTTP ${reason}`);
      error.passing = response.status > 500; // una fonte non ha risposto: può andare meglio fra poco
      throw error;
    }
    try {
      return JSON.parse(answer);
    } catch {
      throw new SourceError(say`${'EasyProxy'}: invalid response`);
    }
  }

  /** Motivo di un errore, senza riportare intere pagine. */
  static #reason(answer) {
    if (/^\s*</.test(answer)) return '';
    const text = /"(?:error|detail)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(answer)?.[1] ?? answer;
    return text.replace(/https?:\/\/\S+/g, 'link').replace(/\s+/g, ' ').slice(0, 200);
  }

  /** Il link è già quello finale (`direct_hls`), chiesto da questo stesso IP: WARP lo cambierebbe. */
  #link(target, headers = {}) {
    const query = [['d', target], ['direct_hls', '1'], ['warp', 'off'], ...Object.entries(headers).map(([name, value]) => [`h_${name}`, value])];
    return this.#sealed('/proxy/hls/manifest.m3u8', query);
  }

  #sealed(path, query) { return `${this.#base}${path}?sx=${this.#seal(query)}`; }

  /** Formato di `services/sealed_urls.py`: il link non mostra né la password né la fonte e apre solo quel video. */
  #seal(query) {
    const nonce = randomBytes(16);
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonce);
    const text = JSON.stringify({ q: query, exp: Math.floor(Date.now() / 1000) + VALIDITY_S });
    const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString('base64url');
  }
}
