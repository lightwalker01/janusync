import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mapUrls } from './lib/hls.js';
import { SourceError } from './net/client.js';

const VALIDITY_S = 24 * 3600;
const PURPOSE = 'easyproxy-state-v1:proxy-url-v1:';

/** EasyProxy dell'utente: fa passare i video che valgono solo per l'IP del server e trova i link con i suoi estrattori. */
export class EasyProxy {
  #base;
  #key;
  #password;
  #fetch;

  /** @param {object} options `fetch` si cambia solo nei test. L'indirizzo lo sceglie l'utente: può essere nella rete di casa */
  constructor({ url, password, fetch = globalThis.fetch }) {
    this.#base = new URL(url).href.replace(/\/+$/, '');
    this.#password = password;
    this.#fetch = fetch;
    this.#key = createHash('sha256').update(PURPOSE + password).digest();
  }

  /** Lo stesso video tramite EasyProxy, che aggiunge da sé le intestazioni della fonte. */
  relay({ url, playlist, headers, original, ...video }) {
    const link = (target) => this.#link(target, headers);
    return { ...video, note: 'Tramite EasyProxy', ...(url && { url: link(url) }), ...(playlist && { playlist: mapUrls(playlist, link) }) };
  }

  /** Link del video di una pagina, chiesto dallo stesso IP che poi lo aprirà. @returns {Promise<{url: string, headers: object}>} */
  async extract(host, page, signal) {
    const address = `${this.#base}/extractor/video?${new URLSearchParams({ host, d: page, warp: 'off' })}`;
    let response;
    let answer;
    try {
      response = await this.#fetch(address, { headers: { 'x-api-password': this.#password }, redirect: 'manual', signal });
      answer = await response.text();
    } catch (error) {
      throw new SourceError(`EasyProxy non risponde: ${signal?.aborted ? 'tempo scaduto' : error.cause?.code || error.message}`);
    }
    if (response.status === 401) throw new SourceError('EasyProxy: password non valida');
    if (response.status !== 200) throw new SourceError(`EasyProxy, estrattore ${host}: HTTP ${response.status} ${EasyProxy.#reason(answer)}`.trim());
    try {
      const { destination_url: url, request_headers: headers = {} } = JSON.parse(answer);
      return { url: new URL(url).href, headers };
    } catch {
      throw new SourceError('EasyProxy: risposta non valida');
    }
  }

  /** Motivo di un errore, senza riportare intere pagine. */
  static #reason(answer) {
    if (/^\s*</.test(answer)) return '';
    const text = /^\s*\{\s*"(?:error|detail)"\s*:\s*"((?:[^"\\]|\\.)*)/.exec(answer)?.[1] ?? answer;
    return text.replace(/https?:\/\/\S+/g, 'link').replace(/\s+/g, ' ').slice(0, 120);
  }

  /** Il link è già quello finale (`direct_hls`), chiesto da questo stesso IP: WARP lo cambierebbe. */
  #link(target, headers = {}) {
    const query = [['d', target], ['direct_hls', '1'], ['warp', 'off'], ...Object.entries(headers).map(([name, value]) => [`h_${name}`, value])];
    return `${this.#base}/proxy/hls/manifest.m3u8?sx=${this.#seal(query)}`;
  }

  /** Formato di `services/sealed_urls.py`: il link non mostra né la password né la fonte e apre solo quel video. */
  #seal(query) {
    const nonce = randomBytes(16);
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonce);
    const text = JSON.stringify({ q: query, exp: Math.floor(Date.now() / 1000) + VALIDITY_S });
    const sealed = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
    return Buffer.concat([nonce, cipher.getAuthTag(), sealed]).toString('base64url');
  }
}
