import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';

const VERSION = 2;
const MAX_KEYS = 20;
const MAX_NAME = 40;
const newKey = (name) => ({ id: randomBytes(4).toString('hex'), name, value: randomBytes(20).toString('hex') });
// Password facile da leggere e da scrivere sul telefono: niente i, l, o, 0 e 1.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newPassword = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
const digest = (text) => createHash('sha256').update(String(text)).digest();

/** Impostazione rifiutata: il messaggio è per chi la sta cambiando. */
export class SettingsError extends Error {}

/** Sito scelto dall'utente, o undefined se è quello predefinito. */
function siteOf(value, { name, site, siteFixed }) {
  const text = String(value ?? '').trim();
  if (!text || siteFixed) return undefined;
  const address = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  const url = URL.canParse(address) ? new URL(address) : {};
  const host = url.hostname ?? '';
  if (url.protocol !== 'https:' || url.port || url.username || !host.includes('.') || isIP(host)) throw new SettingsError(`${name}: serve un indirizzo come ${new URL(site).hostname}`);
  return url.origin === new URL(site).origin ? undefined : url.origin;
}

/** Impostazioni salvate in <cartella dati>/config.json. Le credenziali passate come variabili d'ambiente non vengono salvate. */
export class Config {
  #file;
  #password;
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
      if (error.code !== 'ENOENT') throw new Error(`${file} non è leggibile: ${error.message}`);
    }
    const config = new Config(file, saved ?? {}, sources, env);
    if (!saved?.password) await config.save();
    return config;
  }

  constructor(file, { keys = [newKey('Principale')], sources: saved = [], showOriginal = true, password = newPassword(), version = VERSION }, sources, env) {
    this.#file = file;
    this.#known = sources;
    this.keys = keys;
    this.showOriginal = showOriginal;
    this.#password = password;
    this.password = env.JANUSYNC_PASSWORD || password;
    this.tmdbKey = env.TMDB_API_KEY ?? '';
    const { JANUSYNC_EASYPROXY_URL: url, JANUSYNC_EASYPROXY_PASSWORD: secret, JANUSYNC_EASYPROXY_INTERNAL_URL: internal } = env;
    if (Boolean(url) !== Boolean(secret)) throw new Error('per usare EasyProxy servono sia JANUSYNC_EASYPROXY_URL sia JANUSYNC_EASYPROXY_PASSWORD');
    this.easyproxy = url ? { url, internal: internal || url, password: secret } : null;
    this.cookies = { altadefinizione: env.JANUSYNC_ADS_COOKIE ?? '' };
    // Ordine scelto dall'utente; le fonti nuove entrano nella loro posizione predefinita.
    this.sources = saved.filter(({ id }) => sources.some((source) => source.id === id));
    // La versione 1 salvava l'ordine predefinito di allora, che nessuno aveva scelto.
    if (version < 2) this.sources.sort((a, b) => sources.findIndex(({ id }) => id === a.id) - sources.findIndex(({ id }) => id === b.id));
    for (const [position, { id }] of sources.entries()) {
      if (!this.sources.some((entry) => entry.id === id)) this.sources.splice(position, 0, { id, enabled: true });
    }
  }

  save() { return this.#change(() => ({})); }

  /**
   * Fonti, nell'ordine ricevuto, e versioni originali. Ogni fonte: `id`, `enabled`, `site` facoltativo,
   * `direct` se il link legato all'IP non deve passare da EasyProxy.
   */
  update({ sources, showOriginal }) {
    return this.#change(() => {
      const wanted = Array.isArray(sources) ? sources : [];
      const complete = wanted.length === this.#known.length && this.#known.every(({ id }) => wanted.some((entry) => entry?.id === id));
      if (!complete) throw new SettingsError('elenco delle fonti non valido: ricarica la pagina');
      return {
        showOriginal: showOriginal !== false,
        sources: wanted.map(({ id, enabled, site, direct }) => {
          const chosen = siteOf(site, this.#known.find((source) => source.id === id));
          return { id, enabled: enabled === true, ...(chosen && { site: chosen }), ...(direct === true && { direct }) };
        }),
      };
    });
  }

  addKey(name) {
    return this.#change(({ keys }) => {
      const clean = String(name ?? '').replace(/\p{C}/gu, '').trim().slice(0, MAX_NAME);
      if (!clean) throw new SettingsError('scrivi un nome, per esempio il dispositivo');
      if (keys.some((key) => key.name.toLowerCase() === clean.toLowerCase())) throw new SettingsError(`esiste già un link per ${clean}`);
      if (keys.length >= MAX_KEYS) throw new SettingsError(`si possono avere al massimo ${MAX_KEYS} link`);
      return { keys: [...keys, newKey(clean)] };
    });
  }

  /** Da subito i link con questa chiave non rispondono più. */
  removeKey(id) {
    return this.#change(({ keys }) => {
      const left = keys.filter((key) => key.id !== id);
      if (left.length === keys.length) throw new SettingsError('link già revocato');
      if (!left.length) throw new SettingsError('almeno un link deve restare: creane prima un altro');
      return { keys: left };
    });
  }

  /** Una modifica alla volta, e in memoria solo dopo averla scritta: file e server non si separano mai. */
  #change(decide) {
    const work = this.#queue.then(async () => {
      const { keys, sources, showOriginal } = this;
      const next = { keys, sources, showOriginal, ...decide(this) };
      await this.#write(next);
      Object.assign(this, next);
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

  hasKey(value) {
    const wanted = digest(value);
    return this.keys.reduce((found, key) => timingSafeEqual(digest(key.value), wanted) || found, false);
  }
}
