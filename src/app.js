import http from 'node:http';
import { readFileSync } from 'node:fs';
import { Admin } from './admin.js';
import { addonManifest, addonStream } from './formats/addon.js';
import { isOriginal } from './formats/label.js';
import { videoLink, videoName } from './formats/links.js';
import { pluginCode, pluginManifest, pluginStream } from './formats/nuvio.js';
import { Journal } from './journal.js';
import { localize, say } from './lib/i18n.js';
import { Query } from './query.js';
import { Status } from './status.js';

const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const ABOUT = { version, description: say`Movies and TV series in the best quality, with Italian audio.` };

const HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
// Solo per addon e plugin: le app li leggono da altri siti. La pagina di amministrazione no.
const OPEN = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' };
const LINK_KEY = /^[\da-f]{40}$/;
const HOST = /^(?:[\w.-]+|\[[\da-f:]+\])(?::\d{1,5})?$/i;

const json = (data, status = 200) => ({ status, type: 'application/json; charset=utf-8', data, headers: OPEN });
const text = (body, type) => ({ status: 200, type, body, headers: OPEN });
const NOT_FOUND = json({ error: say`not found` }, 404);

/** Risponde ad addon e plugin, con indirizzi che iniziano con una chiave personale. Il resto passa alla pagina di amministrazione. */
export class App {
  #config;
  #search;
  #publicUrl;
  #deadline;
  #journal;
  #admin;

  constructor({ config, search, tmdb, publicUrl = '', deadline = 12_000, journal = new Journal() }) {
    this.#config = config;
    this.#search = search;
    this.#publicUrl = publicUrl.replace(/\/+$/, '');
    this.#deadline = deadline;
    this.#journal = journal;
    this.#admin = new Admin({ config, journal, search, status: new Status({ config, search, tmdb, version }), tmdb });
    this.server = http.createServer((request, response) => this.#handle(request, response));
  }

  async #handle(request, response) {
    let answer;
    try {
      answer = await this.#answer(request);
    } catch (error) {
      this.#journal.error(`Internal error: ${error.stack}`);
      answer = json({ error: say`internal error` }, 500);
    }
    const body = answer.body ?? localize(answer.data, this.#config.language);
    response.writeHead(answer.status, { ...HEADERS, ...answer.headers, 'Content-Type': answer.type, 'Content-Length': Buffer.byteLength(body) });
    response.end(request.method === 'HEAD' ? undefined : body);
  }

  async #answer(request) {
    const { method, url, headers } = request;
    const path = url.split('?', 1)[0];
    const origin = this.#publicUrl || (HOST.test(headers.host) && `http://${headers.host}`);
    if (!origin) return json({ error: say`invalid Host header` }, 400);
    const page = await this.#admin.answer(request, path, origin);
    if (page) return page;

    if (method === 'OPTIONS') return json({});
    if (method !== 'GET' && method !== 'HEAD') return json({ error: say`method not allowed` }, 405);
    if (path === '/health') return json({ ok: true, version });

    const [key, area, ...rest] = App.#segments(path);
    const link = key ? this.#config.findKey(key)?.name : undefined;
    if (!link) {
      if (LINK_KEY.test(key)) this.#journal.warning('Refused a request with an unknown or revoked link');
      return NOT_FOUND;
    }
    const base = `${origin}/${key}`;
    const about = { ...ABOUT, name: this.#config.appName, logo: `${origin}/web/icon.png` };

    if (area === 'manifest.json' && !rest.length) return json(addonManifest(about));
    if (area === 'stream' && rest.length === 2) return this.#addonStreams(rest, base, link);
    if (area === 'nuvio') return this.#nuvio(rest, base, link, about);
    if (area === 'play') return this.#playlist(rest, link, headers['user-agent']);
    return NOT_FOUND;
  }

  static #segments(path) {
    try {
      return path.slice(1).split('/').map(decodeURIComponent);
    } catch {
      return [];
    }
  }

  async #addonStreams([type, file], base, link) {
    const query = Query.fromAddon(type, file.replace(/\.json$/, ''));
    const found = query ? await this.#search.all(query, this.#deadline, { via: 'addon', link }) : [];
    return json({ streams: found.flatMap(({ source, videos }) => this.#list(addonStream, source, videos, query, base)) });
  }

  async #nuvio([file = '', ...rest], base, link, about) {
    const active = this.#search.active();
    if (file === 'manifest.json' && !rest.length) return json(pluginManifest(about, active));
    const source = active.find(({ id }) => id === file.replace(/\.js$/, ''));
    if (!source) return rest.length ? json({ streams: [] }) : NOT_FOUND;
    if (!rest.length) return file.endsWith('.js') ? text(pluginCode(source, base), 'text/javascript; charset=utf-8') : NOT_FOUND;
    const query = Query.create(...rest.join('/').replace(/\.json$/, '').split('/'));
    const videos = query ? await this.#search.one(source.id, query, { via: 'plugin', link }) : [];
    return json({ streams: this.#list(pluginStream, source, videos, query, base) });
  }

  /** Playlist con una sola qualità. Non viene conservata: a ogni apertura contiene link appena rinnovati. */
  async #playlist([id, ...rest], link, player = 'unknown player') {
    const name = rest.pop()?.replace(/\.m3u8$/, '');
    const query = Query.create(...rest);
    const videos = query ? await this.#search.one(id, query) : [];
    const video = videos.find((candidate) => (candidate.target || candidate.playlist) && videoName(candidate) === name);
    const outcome = !video ? 'video no longer available' : video.target ? 'sent to EasyProxy' : 'playlist sent';
    this.#journal[video ? 'info' : 'warning'](`Play ${id} ${rest.join('/')} ${name}: ${outcome}. Link "${link}", ${player.slice(0, 80)}`);
    // Due fonti unite: la playlist la prepara EasyProxy, qui si manda a un suo link appena creato.
    if (video?.target) return { ...text('', 'text/plain; charset=utf-8'), status: 302, headers: { ...OPEN, Location: video.target } };
    return video ? text(video.playlist, 'application/vnd.apple.mpegurl') : NOT_FOUND;
  }

  #list(format, source, videos, query, base) {
    return videos.filter((video) => this.#config.showOriginal || !isOriginal(video))
      .map((video) => format(source, video, videoLink(base, source, query, video), this.#config.language));
  }
}
