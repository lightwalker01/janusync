import { TtlCache } from './lib/cache.js';
import { say } from './lib/i18n.js';
import { SourceError } from './net/client.js';

const HOUR = 3_600_000;

/** Lavori lunghi seguiti dalla pagina: uno alla volta, un passo dopo l'altro, perché impegnano EasyProxy. */
export class Preparation {
  #jobs = new TtlCache({ ttl: HOUR, max: 20 });
  #busy = false;
  #journal;

  constructor(journal) { this.#journal = journal; }

  get(key) { return this.#jobs.get(key) ?? null; }

  /** Avvia il lavoro e restituisce subito il suo stato, che si aggiorna da solo. */
  start(key, steps) {
    const current = this.get(key);
    if (current?.running) return current;
    if (this.#busy) throw new SourceError(say`Another title is already being prepared.`);
    if (!steps.length) throw new SourceError(say`There is nothing to prepare for this title.`);
    const job = { running: true, rows: steps.map(({ name }) => ({ name, state: 'waiting', text: say`waiting` })) };
    this.#jobs.set(key, job);
    this.#busy = true;
    this.#run(key, job, steps).finally(() => { job.running = this.#busy = false; });
    return job;
  }

  async #run(key, job, steps) {
    for (const [index, { work }] of steps.entries()) {
      const row = job.rows[index];
      const started = performance.now();
      Object.assign(row, { state: 'running', text: say`measuring` });
      try {
        Object.assign(row, { state: 'ok', text: await work() });
      } catch (error) {
        Object.assign(row, { state: 'error', text: error instanceof SourceError ? error.text : say`internal error, details are in the technical log` });
        if (!(error instanceof SourceError)) this.#journal.error(`Internal error: ${error.stack}`);
      }
      row.seconds = Math.round((performance.now() - started) / 1000);
      this.#journal[row.state === 'ok' ? 'info' : 'warning'](`Prepare ${key} ${row.name}: ${row.text}, ${row.seconds} s`);
    }
  }
}
