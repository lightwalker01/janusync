const MAX_ENTRIES = 100;
const SAME_SEARCH = 15_000;

/** Ultime ricerche, solo in memoria: si perdono al riavvio e non contengono link né credenziali. */
export class History {
  #entries = [];

  /**
   * Apre la voce di una fonte. Plugin e Prova titolo chiedono una fonte alla volta: le richieste vicine
   * per lo stesso titolo stanno nella stessa ricerca, finché una fonte non si ripete.
   * @param {object} origin `via` ('addon', 'plugin' o 'test') e `link`, il nome del link personale
   * @returns {{entry: object, step: object}} da completare quando la fonte risponde
   */
  begin({ path, season, episode }, { via, link }, source) {
    const now = Date.now();
    let entry = this.#entries.findLast((known) => known.path === path && known.via === via && known.link === link
      && now - Date.parse(known.at) < SAME_SEARCH && !known.sources.some((step) => step.source === source));
    if (!entry) {
      entry = { at: new Date(now).toISOString(), title: null, path, season, episode, via, link, sources: [] };
      this.#entries.push(entry);
      if (this.#entries.length > MAX_ENTRIES) this.#entries.shift();
    }
    const step = { source, videos: [] };
    entry.sources.push(step);
    return { entry, step };
  }

  /** Dalla più recente. */
  list() { return this.#entries.toReversed(); }
}
