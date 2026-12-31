const MAX_ENTRIES = 200;

/** Ultime ricerche, solo in memoria: si perdono al riavvio e non contengono link né credenziali. */
export class History {
  #entries = [];

  /**
   * @param {object} search `source`, `path`, `ms`, `videos` (quanti) ed `error`, se non è riuscita
   * @param {Promise<object|null>} [title] dati TMDB già chiesti da una fonte: danno il nome da mostrare
   */
  add({ season, episode, ...search }, title) {
    const entry = { at: new Date().toISOString(), title: null, ...(season !== undefined && { season, episode }), ...search };
    title?.then((known) => { entry.title = known?.name || null; }, () => {});
    this.#entries.push(entry);
    if (this.#entries.length > MAX_ENTRIES) this.#entries.shift();
  }

  /** Dalla più recente. */
  list() { return this.#entries.toReversed(); }
}
