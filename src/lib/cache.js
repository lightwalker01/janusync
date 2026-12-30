/** Memoria a tempo con numero massimo di voci. Le voci scadute si tolgono a ogni inserimento. */
export class TtlCache {
  #entries = new Map();
  #ttl;
  #max;

  constructor({ ttl, max }) {
    this.#ttl = ttl;
    this.#max = max;
  }

  get size() { return this.#entries.size; }

  get(key) {
    const entry = this.#entries.get(key);
    return entry && entry.until > Date.now() ? entry.value : undefined;
  }

  set(key, value) {
    const now = Date.now();
    this.#entries.delete(key);
    // La durata è uguale per tutte: la prima voce è sempre la più vecchia.
    for (const [oldest, { until }] of this.#entries) {
      if (until > now && this.#entries.size < this.#max) break;
      this.#entries.delete(oldest);
    }
    this.#entries.set(key, { value, until: now + this.#ttl });
  }

  delete(key) { this.#entries.delete(key); }

  clear() { this.#entries.clear(); }

  /** Un solo lavoro per chiave, anche con richieste contemporanee. Gli errori non restano in memoria. */
  share(key, work) {
    const known = this.get(key);
    if (known) return known;
    const promise = work();
    this.set(key, promise);
    promise.catch(() => { if (this.get(key) === promise) this.delete(key); });
    return promise;
  }
}
