const MAX_LINES = 1000;
const MAX_LENGTH = 2000;
const MIN_SECRET = 4; // più corto comparirebbe per caso in ogni riga

const print = ({ at, level, text }) => (level === 'info' ? console.log : console.error)(`${at} ${level} ${text}`);
const hostOnly = (text) => text.replace(/\b(https?:\/\/)(?:[^\s/@"']*@)?([^\s/?#"'<>]+)[^\s"'<>)]*/gi, '$1$2/…');

/**
 * Log tecnico, in inglese: ogni riga va sul terminale e resta in memoria per la pagina, fino al riavvio.
 * Di ogni indirizzo conserva solo il server; i valori riservati si coprono comunque, anche se arrivano dentro un errore.
 */
export class Journal {
  #lines = [];
  #last = Date.now(); // i numeri crescono anche dopo un riavvio: la pagina chiede solo le righe nuove
  #write;
  #secrets;

  /** @param {object} options `secrets` dà i valori riservati in uso, `write` si cambia solo nei test */
  constructor({ secrets = () => [], write = print } = {}) {
    this.#secrets = secrets;
    this.#write = write;
  }

  info(text) { this.#add('info', text); }

  warning(text) { this.#add('warning', text); }

  error(text) { this.#add('error', text); }

  /** Righe dopo quella indicata, dalla più vecchia. */
  list(after = 0) { return this.#lines.filter(({ id }) => id > after); }

  #add(level, text) {
    const covered = this.#secrets().filter((secret) => secret?.length >= MIN_SECRET).reduce((line, secret) => line.replaceAll(secret, '•••'), String(text));
    const line = { id: ++this.#last, at: new Date().toISOString(), level, text: hostOnly(covered).slice(0, MAX_LENGTH) };
    this.#lines.push(line);
    if (this.#lines.length > MAX_LINES) this.#lines.shift();
    this.#write(line);
  }
}

export const elapsed = (started) => `${Math.round(performance.now() - started)} ms`;

/** Lo stesso trasporto, con una riga di log per ogni richiesta. Il percorso compare solo con `named`: quello di un video può contenere un permesso. */
export const logged = (transport, journal) => ({
  async send(request) {
    const { url, method = 'GET', named } = request;
    const started = performance.now();
    const what = `${method} ${url.hostname}${named ? url.pathname : ''}`;
    try {
      const response = await transport.send(request);
      const refused = response.status >= 400 && response.status !== 404;
      journal[refused ? 'warning' : 'info'](`${what}: HTTP ${response.status}, ${elapsed(started)}`);
      return response;
    } catch (error) {
      journal.warning(`${what}: ${error.code || error.message}, ${elapsed(started)}`);
      throw error;
    }
  },
});
