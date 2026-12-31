import { TtlCache } from './lib/cache.js';
import { say, textOf } from './lib/i18n.js';

/** @returns {Promise<{state: 'up'|'down'|'unset', error?: Message}>} */
const outcome = async (check) => {
  if (!check) return { state: 'unset' };
  return check.then(() => ({ state: 'up' }), (error) => ({ state: 'down', error: textOf(error) }));
};

/** Stato del server. La parte pubblica ha solo conteggi ed esiti: nomi delle fonti, indirizzi ed errori li vede chi entra. */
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

  /** EasyProxy e TMDB rispondono e accettano le credenziali? Con il motivo, se no. */
  checks() {
    return this.#checks.share('all', async () => {
      const [easyproxy, tmdb] = await Promise.all([outcome(this.#search.checkEasyProxy()), outcome(this.#tmdb.hasKey && this.#tmdb.check())]);
      return { easyproxy, tmdb, checkedAt: new Date().toISOString() };
    });
  }

  /** Dopo un cambio di credenziali gli esiti di prima non valgono più. */
  refresh() { this.#checks.clear(); }

  async read() {
    const { easyproxy: { state: easyproxy }, tmdb: { state: tmdb }, checkedAt } = await this.checks();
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
