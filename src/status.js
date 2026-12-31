import { TtlCache } from './lib/cache.js';
import { say } from './lib/i18n.js';

const answers = (check) => (check ? check.then(() => 'up', () => 'down') : 'unset');

/** Stato per la pagina pubblica: solo conteggi ed esiti. Nomi delle fonti, indirizzi ed errori li vede chi entra. */
export class Status {
  #config;
  #search;
  #tmdb;
  #version;
  #checks = new TtlCache({ ttl: 60_000, max: 1 }); // chi ricarica la pagina non moltiplica le richieste agli altri servizi

  constructor({ config, search, tmdb, version }) {
    this.#config = config;
    this.#search = search;
    this.#tmdb = tmdb;
    this.#version = version;
  }

  async read() {
    const { easyproxy, tmdb, checkedAt } = await this.#checks.share('all', async () => {
      const [first, second] = await Promise.all([answers(this.#search.checkEasyProxy()), answers(this.#tmdb.hasKey && this.#tmdb.check())]);
      return { easyproxy: first, tmdb: second, checkedAt: new Date().toISOString() };
    });
    const active = this.#search.active().length;
    const problem = [
      !active && say`No source is active.`,
      tmdb !== 'up' && say`TMDB is not available: most sources cannot search.`,
      easyproxy === 'down' && say`EasyProxy is not responding: some videos may be missing.`,
    ].find(Boolean) || null;
    return {
      version: this.#version, uptime: Math.floor(process.uptime()),
      sources: { active, total: this.#config.sources.length }, easyproxy, tmdb, checkedAt, problem,
    };
  }
}
