import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const VERSION = 2;
const newKey = (name) => ({ id: randomBytes(4).toString('hex'), name, value: randomBytes(20).toString('hex') });
// Password facile da leggere e da scrivere sul telefono: niente i, l, o, 0 e 1.
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789';
const newPassword = () => Array.from({ length: 12 }, () => LETTERS[randomInt(LETTERS.length)]).join('').replace(/(.{4})(?=.)/g, '$1-');
const digest = (text) => createHash('sha256').update(String(text)).digest();

/** Impostazioni salvate in <cartella dati>/config.json. Le credenziali passate come variabili d'ambiente non vengono salvate. */
export class Config {
  #file;
  #password;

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

  constructor(file, { keys = [newKey('Predefinita')], sources: saved = [], showOriginal = true, password = newPassword(), version = VERSION }, sources, env) {
    this.#file = file;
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

  /** Scrive un file nuovo e poi lo scambia: un'interruzione non lascia impostazioni a metà. */
  async save() {
    const { keys, sources, showOriginal } = this;
    const temporary = `${this.#file}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(temporary, `${JSON.stringify({ version: VERSION, password: this.#password, keys, sources, showOriginal }, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.#file);
  }

  hasPassword(value) { return timingSafeEqual(digest(value), digest(this.password)); }

  hasKey(value) {
    const wanted = digest(value);
    return this.keys.reduce((found, key) => timingSafeEqual(digest(key.value), wanted) || found, false);
  }
}
