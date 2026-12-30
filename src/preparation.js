import { TtlCache } from './lib/cache.js';
import { SourceError } from './net/client.js';

const HOUR = 3_600_000;

/** Lavori lunghi seguiti dalla pagina: uno alla volta, un passo dopo l'altro, perché impegnano EasyProxy. */
export class Preparation {
  #jobs = new TtlCache({ ttl: HOUR, max: 20 });
  #busy = false;

  get(key) { return this.#jobs.get(key) ?? null; }

  /** Avvia il lavoro e restituisce subito il suo stato, che si aggiorna da solo. */
  start(key, steps) {
    const current = this.get(key);
    if (current?.running) return current;
    if (this.#busy) throw new SourceError('È già in corso la preparazione di un altro titolo.');
    if (!steps.length) throw new SourceError('Per questo titolo non c\'è nulla da preparare.');
    const job = { running: true, rows: steps.map(({ name }) => ({ name, state: 'waiting', text: 'in attesa' })) };
    this.#jobs.set(key, job);
    this.#busy = true;
    this.#run(job, steps).finally(() => { job.running = this.#busy = false; });
    return job;
  }

  async #run(job, steps) {
    for (const [index, { work }] of steps.entries()) {
      const row = job.rows[index];
      const started = performance.now();
      Object.assign(row, { state: 'running', text: 'misura in corso' });
      try {
        Object.assign(row, { state: 'ok', text: await work() });
      } catch (error) {
        if (!(error instanceof SourceError)) console.error('Errore interno:', error.stack);
        Object.assign(row, { state: 'error', text: error instanceof SourceError ? error.message : 'errore interno, i dettagli sono nel registro' });
      }
      row.seconds = Math.round((performance.now() - started) / 1000);
    }
  }
}
