import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { Credentials, SettingsError } from './credentials.js';
import { LANGUAGES, say } from './lib/i18n.js';

const VERSION = 2;
const MAX_KEYS = 20;
const MAX_NAME = 40;
const APP_NAME = 'JanuSync';
/** Nome scritto dall'utente, senza caratteri invisibili. */
const cleanName = (name) => String(name ?? '').replace(/\p{C}/gu, '').trim().slice(0, MAX_NAME);
const newKey = (name) => ({ id: randomBytes(4).toString('hex'), name, value: randomBytes(20).toString('hex') });
// Password facile da leggere e da scrivere sul telefono: niente i, l, o, 0 e 1.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newPassword = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
const digest = (text) => createHash('sha256').update(String(text)).digest();

/** Sito scelto dall'utente, o undefined se è quello predefinito. */
function siteOf(value, { name, site, siteFixed }) {
  const text = String(value ?? '').trim();
  if (!text || siteFixed) return undefined;
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  const url = URL.canParse(address) ? new URL(address) : {};
  const host = url.hostname ?? '';
  if (url.protocol !== 'https:' || url.port || url.username || !host.includes('.') || isIP(host)) throw new SettingsError(say`${name}: enter an address like ${new URL(site).hostname}`);
  return url.origin === new URL(site).origin ? undefined : url.origin;
}

/** Siti video di una fonte, nell'ordine scelto. Quelli nuovi entrano in fondo, accesi. */
function videosOf(saved, known) {
  const chosen = (Array.isArray(saved) ? saved : []).filter((entry, index, all) => known.some(({ id }) => id === entry?.id) && all.findIndex((other) => other?.id === entry.id) === index);
  return [...chosen, ...known.filter(({ id }) => !chosen.some((entry) => entry.id === id))].map(({ id, enabled = true }) => ({ id, enabled: enabled === true }));
}

/** Impostazioni salvate in <cartella dati>/config.json, leggibile solo da JanuSync: contiene anche le credenziali inserite dalla pagina. */
export class Config {
  #file;
  #password;
  #credentials;
  #known;
  #queue = Promise.resolve();

  static async load(folder, sources, env = process.env) {
    const file = path.join(folder, 'config.json');
    await mkdir(folder, { recursive: true });
    let saved = null;
    try {
      saved = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      // Un file rovinato non va sovrascritto: contiene le chiavi dei dispositivi già collegati.
      if (error.code !== 'ENOENT') throw new Error(`${file} cannot be read: ${error.message}`);
    }
    const config = new Config(file, saved ?? {}, sources, env);
    if (!saved?.password) await config.save();
    return config;
  }

  constructor(file, { keys = [newKey('Main')], sources: saved = [], showOriginal = true, checkAudio = true, language = 'en', appName = APP_NAME, password = newPassword(), credentials = {}, version = VERSION }, sources, env) {
    this.#file = file;
    this.#known = sources;
    this.keys = keys;
    this.showOriginal = showOriginal;
    this.checkAudio = checkAudio;
    this.language = Object.hasOwn(LANGUAGES, language) ? language : 'en';
    this.appName = appName;
    this.#password = password;
    this.password = env.JANUSYNC_PASSWORD || password;
    this.#credentials = new Credentials(credentials, env);
    // Ordine scelto dall'utente; le fonti nuove entrano nella loro posizione predefinita.
    this.sources = saved.filter(({ id }) => sources.some((source) => source.id === id));
    // La versione 1 salvava l'ordine predefinito di allora, che nessuno aveva scelto.
    if (version < 2) this.sources.sort((a, b) => sources.findIndex(({ id }) => id === a.id) - sources.findIndex(({ id }) => id === b.id));
    for (const [position, { id }] of sources.entries()) {
      if (!this.sources.some((entry) => entry.id === id)) this.sources.splice(position, 0, { id, enabled: true });
    }
    this.sources = this.sources.map((entry) => {
      const { videos } = sources.find(({ id }) => id === entry.id);
      return videos ? { ...entry, videos: videosOf(entry.videos, videos) } : entry;
    });
  }

  /** @param {'easyproxy'|'tmdb'|'altadefinizione'} id @returns {object|string|null} */
  credential(id) { return this.#credentials.get(id); }

  /** Per la pagina: cosa è impostato e da dove, senza i valori riservati. */
  credentialSummary() { return this.#credentials.summary(); }

  /** Salva una credenziale, o la toglie se manca `values`. */
  setCredential(id, values) { return this.#change(() => ({ credentials: this.#credentials.changed(id, values) })); }

  /** Tutto ciò che non deve comparire nel log tecnico. */
  secrets() { return [this.password, this.#password, ...this.keys.map(({ value }) => value), ...this.#credentials.secrets()]; }

  save() { return this.#change(() => ({})); }

  /**
   * Fonti, nell'ordine ricevuto, versioni originali e controllo dell'audio italiano. Ogni fonte: `id`, `enabled`, `site` facoltativo,
   * `direct` se il link legato all'IP non deve passare da EasyProxy,
   * `videos` i suoi siti video e `both` se alla stessa qualità si mostrano tutti.
   */
  update({ sources, showOriginal, checkAudio }) {
    return this.#change(() => {
      const wanted = Array.isArray(sources) ? sources : [];
      const complete = wanted.length === this.#known.length && this.#known.every(({ id }) => wanted.some((entry) => entry?.id === id));
      if (!complete) throw new SettingsError(say`invalid list of sources: reload the page`);
      return {
        showOriginal: showOriginal !== false,
        checkAudio: checkAudio !== false,
        sources: wanted.map(({ id, enabled, site, direct, videos, both }) => {
          const source = this.#known.find((candidate) => candidate.id === id);
          const chosen = siteOf(site, source);
          const list = source.videos && videosOf(videos, source.videos);
          if (list && !list.some((entry) => entry.enabled)) throw new SettingsError(say`${source.name}: leave at least one video site on`);
          return { id, enabled: enabled === true, ...(chosen && { site: chosen }), ...(direct === true && { direct }), ...(list && { videos: list, both: both === true }) };
        }),
      };
    });
  }

  /** Lingua della pagina, dei risultati nelle app e dei messaggi. */
  speak(language) {
    return this.#change(() => {
      if (!Object.hasOwn(LANGUAGES, language)) throw new SettingsError(say`language not available`);
      return { language };
    });
  }

  /** Nome di addon e plugin nelle app. Vuoto: quello predefinito. */
  rename(name) { return this.#change(() => ({ appName: cleanName(name) || APP_NAME })); }

  addKey(name) {
    return this.#change(({ keys }) => {
      const clean = cleanName(name);
      if (!clean) throw new SettingsError(say`enter a name, for example the device`);
      if (keys.some((key) => key.name.toLowerCase() === clean.toLowerCase())) throw new SettingsError(say`there is already a link for ${clean}`);
      if (keys.length >= MAX_KEYS) throw new SettingsError(say`you can have at most ${MAX_KEYS} links`);
      return { keys: [...keys, newKey(clean)] };
    });
  }

  /** Da subito i link con questa chiave non rispondono più. */
  removeKey(id) {
    return this.#change(({ keys }) => {
      const left = keys.filter((key) => key.id !== id);
      if (left.length === keys.length) throw new SettingsError(say`link already revoked`);
      if (!left.length) throw new SettingsError(say`at least one link must remain: create another one first`);
      return { keys: left };
    });
  }

  /** Una modifica alla volta, e in memoria solo dopo averla scritta: file e server non si separano mai. */
  #change(decide) {
    const work = this.#queue.then(async () => {
      const { keys, sources, showOriginal, checkAudio, language, appName } = this;
      const { credentials, ...next } = { keys, sources, showOriginal, checkAudio, language, appName, credentials: this.#credentials.saved, ...decide(this) };
      await this.#write({ ...next, credentials });
      Object.assign(this, next);
      this.#credentials.saved = credentials;
    });
    this.#queue = work.catch(() => {});
    return work;
  }

  /** Scrive un file nuovo e poi lo scambia: un'interruzione non lascia impostazioni a metà. */
  async #write(settings) {
    const temporary = `${this.#file}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(temporary, `${JSON.stringify({ version: VERSION, password: this.#password, ...settings }, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.#file);
  }

  hasPassword(value) { return timingSafeEqual(digest(value), digest(this.password)); }

  /** @returns {object|null} il link personale con questa chiave */
  findKey(value) {
    const wanted = digest(value);
    return this.keys.reduce((found, key) => (timingSafeEqual(digest(key.value), wanted) ? key : found), null);
  }
}
