import { isIP } from 'node:net';

const MAX_REDIRECTS = 5;
export const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export class SourceError extends Error {}

/**
 * Accesso alla rete per una singola ricerca.
 * Le pagine si leggono solo dal sito della fonte e dagli host che dichiara; `media` apre i link dei video,
 * che stanno su host sempre diversi, ma solo in lettura e senza cookie.
 */
export class SourceClient {
  #transport;
  #signal;
  #hosts;

  constructor({ site, hosts = [], transport, signal }) {
    this.site = new URL(site).origin;
    this.#hosts = [new URL(site).hostname, ...hosts];
    this.#transport = transport;
    this.#signal = signal;
  }

  /** Testo della pagina, o null se non esiste. Ogni altro rifiuto è un errore. */
  async text(path, options = {}) {
    const response = await this.#follow(new URL(path, this.site), options, (host) => this.#declared(host));
    return this.#accept(response)?.text ?? null;
  }

  async json(path, options) {
    const text = await this.text(path, options);
    if (text === null) return null;
    try {
      return JSON.parse(text);
    } catch {
      throw new SourceError(`${new URL(path, this.site).hostname}: risposta non valida`);
    }
  }

  /** Legge una playlist, o con headOnly solo le intestazioni di un file. */
  async media(url, options = {}) {
    if (options.method || options.headers?.cookie) throw new SourceError('i video si aprono solo in lettura e senza cookie');
    return this.#accept(await this.#follow(new URL(url), options, () => true));
  }

  #declared(host) { return this.#hosts.some((rule) => (typeof rule === 'string' ? rule === host : rule.test(host))); }

  #accept(response) {
    if (response.status >= 200 && response.status < 300) return response;
    if (response.status === 404 || response.status === 410) return null;
    throw new SourceError(`${response.host}: HTTP ${response.status}`);
  }

  async #follow(url, { method, headers, body, headOnly }, allowed) {
    const sent = { 'user-agent': USER_AGENT, ...headers };
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
      const host = url.hostname;
      if (url.protocol !== 'https:' || url.port || url.username || isIP(host.replace(/^\[|\]$/g, ''))) throw new SourceError(`${host}: indirizzo non ammesso`);
      if (!allowed(host)) throw new SourceError(`${host}: host non previsto`);
      let response;
      try {
        response = await this.#transport.send({ url, method, headers: sent, body, headOnly, signal: this.#signal });
      } catch (error) {
        throw new SourceError(`${host}: ${error.code === 'ABORT_ERR' ? 'tempo scaduto' : error.code || error.message}`);
      }
      const { status, headers: { location } } = response;
      if (status < 300 || status >= 400 || !location) return { ...response, host, url: url.href };
      url = new URL(location, url);
      if (url.hostname !== host) delete sent.cookie;
      if (status !== 307 && status !== 308) { method = 'GET'; body = undefined; delete sent['content-type']; }
    }
    throw new SourceError(`${url.hostname}: troppi rimandi`);
  }
}
