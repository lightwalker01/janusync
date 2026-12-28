import { providerById } from './registry.mjs';
import { runProvider } from './run.mjs';

const CACHE_MS = 60_000;
const CACHE_MAX = 500;
const OUTCOMES = { found: 'trovato', empty: 'non trovato', error: 'errore', timeout: 'tempo scaduto' };

/** Ricerche condivise: due richieste uguali non interrogano due volte il sito. */
export function createSearch(config, { run = runProvider, transport, log = () => {} } = {}) {
  const cache = new Map();

  function settingsFor(id) {
    return {
      domains: config.domains, tmdbKey: config.tmdbKey, transport,
      cookie: id === 'altadefinizione' ? config.altadefinizioneCookie : '',
    };
  }

  function one(id, query) {
    const provider = providerById(id);
    if (!provider.types.includes(query.type)) return Promise.resolve({ provider: id, outcome: 'empty', streams: [], ms: 0 });
    if (provider.needsCookie && !config.altadefinizioneCookie) {
      return Promise.resolve({ provider: id, outcome: 'error', streams: [], ms: 0, error: 'manca il tuo cookie di accesso' });
    }
    const key = JSON.stringify([id, query.type, query.id, query.season, query.episode]);
    const hit = cache.get(key);
    if (hit && (!hit.at || Date.now() - hit.at < CACHE_MS)) return hit.promise;

    const entry = { promise: null, at: 0 };
    entry.promise = run(provider, query, settingsFor(id)).then((r) => {
      // Gli errori non restano in memoria: al tentativo successivo si riprova.
      if (r.outcome === 'error' || r.outcome === 'timeout') cache.delete(key);
      else entry.at = Date.now();
      log(`${id}, ${query.type} ${query.id}${query.type === 'tv' ? ` ${query.season}x${query.episode}` : ''}: ${OUTCOMES[r.outcome]} in ${r.ms} ms`
        + `${r.outcome === 'found' ? `, ${r.streams.length} flussi` : ''}${r.error ? ` (${r.error})` : ''}`);
      return r;
    });
    cache.delete(key);
    cache.set(key, entry);
    while (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    return entry.promise;
  }

  const enabled = () => config.providers.filter((p) => p.enabled).map((p) => p.id);

  /** Tutti i provider attivi, nell'ordine scelto. Allo scadere del tempo risponde con quelli pronti; gli altri finiscono in memoria. */
  async function all(query, deadlineMs) {
    let timer;
    const late = new Promise((r) => { timer = setTimeout(r, deadlineMs, null); });
    const results = await Promise.all(enabled().map((id) => Promise.race([one(id, query), late])));
    clearTimeout(timer);
    return { results: results.filter(Boolean), late: results.filter((r) => !r).length };
  }

  return { one, all, enabled };
}
