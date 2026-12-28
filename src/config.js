import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const newKey = (name) => ({ id: randomBytes(4).toString('hex'), name, value: randomBytes(20).toString('hex') });
const digest = (text) => createHash('sha256').update(String(text)).digest();

/** Impostazioni salvate in <cartella dati>/config.json. Le credenziali passate come variabili d'ambiente non vengono salvate. */
export class Config {
  #file;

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
    if (!saved) await config.save();
    return config;
  }

  constructor(file, { keys = [newKey('Predefinita')], sources: saved = [], showOriginal = true }, sources, env) {
    this.#file = file;
    this.keys = keys;
    this.showOriginal = showOriginal;
    this.tmdbKey = env.TMDB_API_KEY ?? '';
    this.cookies = { altadefinizione: env.JANUSYNC_ADS_COOKIE ?? '' };
    // Ordine scelto dall'utente; le fonti nuove si aggiungono in fondo.
    const known = saved.filter(({ id }) => sources.some((source) => source.id === id));
    const added = sources.filter(({ id }) => !known.some((entry) => entry.id === id)).map(({ id }) => ({ id, enabled: true }));
    this.sources = [...known, ...added];
  }

  /** Scrive un file nuovo e poi lo scambia: un'interruzione non lascia impostazioni a metà. */
  async save() {
    const { keys, sources, showOriginal } = this;
    const temporary = `${this.#file}.${randomBytes(4).toString('hex')}.tmp`;
    await writeFile(temporary, `${JSON.stringify({ version: 1, keys, sources, showOriginal }, null, 2)}\n`, { mode: 0o600 });
    await rename(temporary, this.#file);
  }

  hasKey(value) {
    const wanted = digest(value);
    return this.keys.reduce((found, key) => timingSafeEqual(digest(key.value), wanted) || found, false);
  }
}
