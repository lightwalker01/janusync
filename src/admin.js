import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { SettingsError } from './credentials.js';
import { details, heading } from './formats/label.js';
import { installLinks, videoLink } from './formats/links.js';
import { TtlCache } from './lib/cache.js';
import { LANGUAGES, say } from './lib/i18n.js';
import { SourceError } from './net/client.js';
import { Query } from './query.js';

const HOUR = 3_600_000;
const MAX_BODY = 8192;
const MAX_FAILURES = 10;
const FAILURES_WINDOW = 10 * 60_000;
const COOKIE = 'janusync';
const MISSING = { cookie: say`The cookie of your account is missing`, easyproxy: say`EasyProxy is needed` };
// Video e dati anche da altri siti: servono alla prova sul dispositivo, e in casa EasyProxy è in HTTP. Il codice solo da qui.
const PAGE_HEADERS = {
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self' http: https:; media-src 'self' http: https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cache-Control': 'no-cache',
};

// I file della pagina sono pochi e piccoli: si leggono una volta all'avvio.
const file = (name, type) => ({ status: 200, type, body: readFileSync(new URL(`web/${name}`, import.meta.url)), headers: PAGE_HEADERS });
const font = (name) => ({ ...file(`fonts/${name}.woff2`, 'font/woff2'), headers: { 'Cache-Control': 'max-age=604800' } });
const FILES = new Map([
  ['/', file('index.html', 'text/html; charset=utf-8')],
  ...['page', 'api', 'dom', 'status', 'title', 'device', 'prepare', 'settings', 'links', 'credentials', 'searches', 'log', 'copy'].map((name) => [`/web/${name}.js`, file(`${name}.js`, 'text/javascript; charset=utf-8')]),
  // Lo stesso codice del server.
  ...['hls', 'i18n', 'it'].map((name) => [`/web/${name}.js`, file(`../lib/${name}.js`, 'text/javascript; charset=utf-8')]),
  ['/web/style.css', file('style.css', 'text/css; charset=utf-8')],
  ['/web/logo-large.svg', file('logo-large.svg', 'image/svg+xml')],
  ['/web/logo.svg', file('logo.svg', 'image/svg+xml')],
  ['/web/icon.svg', file('icon.svg', 'image/svg+xml')],
  ['/web/icon.png', file('icon.png', 'image/png')], // per le app, che non leggono SVG
  ...['display', 'text', 'mono'].map((name) => [`/web/fonts/${name}.woff2`, font(name)]),
]);

const json = (data, status = 200, headers = {}) => ({ status, type: 'application/json; charset=utf-8', data, headers });

/** Pagina di stato, aperta a tutti, e amministrazione con password: prova di un titolo, fonti, link, credenziali, ultime ricerche e log. */
export class Admin {
  #config;
  #journal;
  #search;
  #status;
  #tmdb;
  #sessions = new TtlCache({ ttl: 12 * HOUR, max: 20 });
  #failures = { count: 0, until: 0 };

  constructor({ config, journal, search, status, tmdb }) {
    this.#config = config;
    this.#journal = journal;
    this.#search = search;
    this.#status = status;
    this.#tmdb = tmdb;
  }

  /** @returns {Promise<object|null>} null se l'indirizzo non riguarda la pagina */
  async answer(request, path, origin) {
    const { method, headers, url } = request;
    if (FILES.has(path)) return method === 'GET' || method === 'HEAD' ? FILES.get(path) : json({ error: say`method not allowed` }, 405);
    if (!path.startsWith('/api/')) return null;
    if (path === '/api/login') return method === 'POST' ? this.#login(request, origin) : json({ error: say`method not allowed` }, 405);
    if (path === '/api/status' && method === 'GET') return json(await this.#status.read());
    if (path === '/api/language' && method === 'GET') return json({ language: this.#config.language });
    if (!this.#sessions.get(Admin.#token(headers))) return json({ error: say`please log in` }, 401);
    if (path === '/api/logout' && method === 'POST') return this.#logout(headers);
    if (path.startsWith('/api/prepare/') && (method === 'GET' || method === 'POST')) return this.#prepare(path.split('/').slice(3), method === 'POST');
    if (method === 'PUT' && path === '/api/settings') return this.#change(request, origin, (body) => this.#config.update(body), () => `sources, active now: ${this.#search.active().map(({ name }) => name).join(', ') || 'none'}`);
    if (method === 'PUT' && path === '/api/language') return this.#change(request, origin, ({ language }) => this.#config.speak(language), () => `language ${this.#config.language}`);
    if (method === 'PUT' && path === '/api/name') return this.#change(request, origin, ({ name }) => this.#config.rename(name), () => `name in the apps "${this.#config.appName}"`);
    if (method === 'POST' && path === '/api/keys') return this.#change(request, origin, ({ name }) => this.#config.addKey(name), () => `new link "${this.#config.keys.at(-1).name}"`);
    if (method === 'DELETE' && path.startsWith('/api/keys/')) {
      const id = path.slice('/api/keys/'.length);
      const name = this.#config.keys.find((key) => key.id === id)?.name;
      return this.#change(request, origin, () => this.#config.removeKey(id), () => `link "${name}" revoked`);
    }
    if (path.startsWith('/api/credentials/') && (method === 'PUT' || method === 'DELETE')) {
      const id = path.slice('/api/credentials/'.length);
      return this.#change(request, origin, (body) => this.#config.setCredential(id, method === 'PUT' ? body : undefined), () => `${id} credentials ${method === 'PUT' ? 'saved' : 'removed'}`);
    }
    if (method !== 'GET') return json({ error: say`method not allowed` }, 405);

    const base = `${origin}/${this.#config.keys[0].value}`;
    if (path === '/api/state') return json(this.#state(origin));
    if (path === '/api/checks') return json(await this.#status.checks());
    if (path === '/api/searches') return json({ searches: this.#searches() });
    if (path === '/api/log') return json({ lines: this.#journal.list(Number(new URL(url, 'http://x').searchParams.get('after')) || 0) });
    if (path === '/api/titles') return this.#titles(new URL(url, 'http://x').searchParams.get('q')?.trim());
    if (path.startsWith('/api/test/')) return this.#test(path.split('/').slice(3), base);
    return json({ error: say`not found` }, 404);
  }

  /** Un'altra pagina, anche della stessa rete, non può inviare JSON senza permesso. */
  static #isJson({ headers }) { return Boolean(headers['content-type']?.startsWith('application/json')); }

  static #token({ cookie = '' }) { return new RegExp(`(?:^|; )${COOKIE}=([0-9a-f]{64})(?:;|$)`).exec(cookie)?.[1]; }

  async #login(request, origin) {
    const now = Date.now();
    if (this.#failures.until < now) this.#failures = { count: 0, until: now + FAILURES_WINDOW };
    if (this.#failures.count >= MAX_FAILURES) return json({ error: say`Too many attempts. Try again in 10 minutes.` }, 429);
    if (!Admin.#isJson(request)) return json({ error: say`invalid request` }, 400);
    const { password } = await Admin.#body(request);
    if (!this.#config.hasPassword(password)) {
      this.#failures.count++;
      this.#journal.warning(`Login refused: wrong password, from ${request.socket.remoteAddress}${this.#failures.count === MAX_FAILURES ? '. Too many attempts: logins paused' : ''}`);
      return json({ error: say`Wrong password.` }, 401);
    }
    this.#failures.count = 0;
    this.#journal.info(`Login from ${request.socket.remoteAddress}`);
    const token = randomBytes(32).toString('hex');
    this.#sessions.set(token, true);
    const secure = origin.startsWith('https:') ? '; Secure' : '';
    return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=${token}; Path=/; Max-Age=${(12 * HOUR) / 1000}; HttpOnly; SameSite=Strict${secure}` });
  }

  /** Dati JSON della richiesta, o un oggetto vuoto se mancano o non sono validi. */
  static async #body(request) {
    let body = '';
    for await (const chunk of request) {
      body += chunk;
      if (body.length > MAX_BODY) return {};
    }
    try {
      return Object(JSON.parse(body));
    } catch {
      return {};
    }
  }

  /** Tutto ciò che la pagina mostra all'avvio e dopo ogni modifica. */
  #state(origin) {
    return {
      sources: this.#search.sources().map(({ source: { id, name, description, site: usual, siteFixed = false, videos: sites }, enabled, missing, site, direct, canRelay, videos, both }) => ({
        id, name, description, enabled, active: enabled && !missing, missing: missing && MISSING[missing], site, usual, siteFixed, direct, canRelay, both,
        videos: videos?.map((entry) => ({ ...entry, name: sites.find(({ id: known }) => known === entry.id).name })),
      })),
      showOriginal: this.#config.showOriginal,
      checkAudio: this.#config.checkAudio,
      language: this.#config.language,
      appName: this.#config.appName,
      languages: LANGUAGES,
      credentials: this.#config.credentialSummary(),
      keys: this.#config.keys.map(({ id, name, value }) => ({ id, name, links: installLinks(`${origin}/${value}`) })),
    };
  }

  /** Ultime ricerche, con i video descritti come nelle app. */
  #searches() {
    const { language } = this.#config;
    return this.#search.history.list().map(({ sources, ...search }) => ({
      ...search, sources: sources.map(({ videos, ...step }) => ({ ...step, videos: videos.map((video) => ({ name: heading({}, video, language), details: details(video, language) })) })),
    }));
  }

  /** @param {() => string} describe cosa è cambiato, per il log */
  async #change(request, origin, change, describe) {
    if (request.method !== 'DELETE' && !Admin.#isJson(request)) return json({ error: say`invalid request` }, 400);
    try {
      await change(await Admin.#body(request));
    } catch (error) {
      if (error instanceof SettingsError) return json({ error: error.text }, 400);
      this.#journal.error(`Settings not saved: ${error.message}`);
      return json({ error: say`Settings not saved: the data folder is not writable.` }, 500);
    }
    this.#search.refresh();
    this.#status.refresh();
    this.#journal.info(`Settings: ${describe()}`);
    return json(this.#state(origin));
  }

  #logout(headers) {
    this.#sessions.delete(Admin.#token(headers));
    return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE}=; Path=/; Max-Age=0` });
  }

  async #titles(text) {
    if (!text) return json({ titles: [] });
    try {
      return json({ titles: await this.#tmdb.search(text.slice(0, 100)) });
    } catch (error) {
      if (error instanceof SourceError) return json({ error: error.text }, 502);
      throw error;
    }
  }

  #requested([id, ...parts]) {
    const query = Query.create(...parts);
    const source = this.#search.active().find((candidate) => candidate.id === id);
    return query && source ? { query, source, id } : null;
  }

  /** Con `start` avvia la misura della sincronia, altrimenti dice a che punto è. */
  async #prepare(parts, start) {
    const asked = this.#requested(parts);
    if (!asked) return json({ error: say`invalid request` }, 400);
    try {
      const job = start ? await this.#search.prepare(asked.id, asked.query) : this.#search.prepared(asked.id, asked.query);
      return json(job ?? { running: false, rows: [] });
    } catch (error) {
      if (error instanceof SourceError) return json({ error: error.text }, 409);
      throw error;
    }
  }

  async #test(parts, base) {
    const asked = this.#requested(parts);
    if (!asked) return json({ error: say`invalid request` }, 400);
    const { id, query, source } = asked;
    const { ms, error, notes, videos } = await this.#search.test(id, query, { via: 'test' });
    return json({
      ms, error, notes,
      videos: videos.map(({ video, checks }) => ({
        name: heading(source, video, this.#config.language), details: details(video, this.#config.language), hls: video.container === 'hls',
        url: videoLink(base, source, query, video), original: video.original, checks, dual: Boolean(video.pair),
      })),
    });
  }
}
