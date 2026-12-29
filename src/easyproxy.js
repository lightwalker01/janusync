import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { mapUrls } from './lib/hls.js';

const VALIDITY_S = 24 * 3600;
const PURPOSE = 'easyproxy-state-v1:proxy-url-v1:';

/** Fa passare i video da EasyProxy. Serve quando un link vale solo per l'IP del server che lo ha chiesto. */
export class EasyProxy {
  #base;
  #key;

  constructor({ url, password }) {
    this.#base = new URL(url).href.replace(/\/+$/, '');
    this.#key = createHash('sha256').update(PURPOSE + password).digest();
  }

  /** Lo stesso video tramite EasyProxy, che aggiunge da sé le intestazioni della fonte. */
  relay({ url, playlist, headers, original, ...video }) {
    const link = (target) => this.#link(target, headers);
    return { ...video, note: 'Tramite EasyProxy', ...(url && { url: link(url) }), ...(playlist && { playlist: mapUrls(playlist, link) }) };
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
