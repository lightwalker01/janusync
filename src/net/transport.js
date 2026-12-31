import https from 'node:https';
import zlib from 'node:zlib';
import { publicLookup } from './address.js';
import { say, TextError } from '../lib/i18n.js';

export const MAX_BYTES = 2 * 1024 * 1024;
const IDLE_MS = 10_000;
const DECODERS = { gzip: zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress };

/** Richieste HTTPS verso Internet, con connessioni riusate e risposte limitate. Non segue i rimandi. */
export class Transport {
  #agent;

  /** @param {object} options opzioni dell'agente, usate dai test per il server locale */
  constructor(options = {}) {
    this.#agent = new https.Agent({ keepAlive: true, maxSockets: 8, maxFreeSockets: 4, timeout: IDLE_MS, lookup: publicLookup, ...options });
  }

  /** @returns {Promise<{status: number, headers: object, text: string}>} con headOnly il corpo non viene letto */
  send({ url, method = 'GET', headers = {}, body, signal, headOnly = false }) {
    return new Promise((resolve, reject) => {
      const request = https.request(url, {
        method, signal, agent: this.#agent, timeout: IDLE_MS,
        headers: { 'accept-encoding': 'gzip, deflate, br', ...headers, ...(body && { 'content-length': Buffer.byteLength(body) }) },
      });
      const fail = (error) => { request.destroy(); reject(error); };
      request.on('timeout', () => fail(new TextError(say`timed out`)));
      request.on('error', reject);
      request.on('response', (response) => {
        const { statusCode: status, headers: received } = response;
        response.on('error', fail);
        if (headOnly) {
          resolve({ status, headers: received, text: '' });
          return request.destroy();
        }
        const decoder = DECODERS[received['content-encoding']]?.();
        const stream = decoder ? response.pipe(decoder).on('error', fail) : response;
        const chunks = [];
        let size = 0;
        stream.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_BYTES) fail(new TextError(say`response too large`));
          else chunks.push(chunk);
        });
        stream.on('end', () => resolve({ status, headers: received, text: Buffer.concat(chunks, size).toString('utf8') }));
      });
      request.end(body);
    });
  }

  close() { this.#agent.destroy(); }
}
