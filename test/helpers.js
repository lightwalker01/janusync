import { App } from '../src/app.js';
import { Config } from '../src/config.js';
import { EasyProxy } from '../src/easyproxy.js';
import { Query } from '../src/query.js';
import { Search } from '../src/search.js';
import { SOURCES } from '../src/sources/index.js';
import { Tmdb } from '../src/tmdb.js';
import { easyProxy, fakeInternet } from './fixtures/sites.js';

export const KEY = 'a'.repeat(40);
export const ENV = { TMDB_API_KEY: '0123456789abcdef0123456789abcdef', JANUSYNC_ADS_COOKIE: 'sid=mio' };
export const film = (id = '27205') => Query.create('movie', id);
export const episode = (id, season, number) => Query.create('tv', id, String(season), String(number));

/** JanuSync completo tranne il server, collegato ai siti simulati. */
export function setup({ sites, env = ENV, file = '/non/usato', saved = {}, sources = SOURCES, extractor = easyProxy(), ...options } = {}) {
  const net = fakeInternet(sites);
  const config = new Config(file, { keys: [{ id: 'prova', name: 'Prova', value: KEY }], ...saved }, sources, env);
  const tmdb = new Tmdb({ key: config.tmdbKey, transport: net });
  const log = [];
  const easyproxy = config.easyproxy && new EasyProxy({ ...config.easyproxy, fetch: extractor });
  const search = new Search({ easyproxy, sources, config, tmdb, transport: net, log: (line) => log.push(line), ...options });
  return { net, config, tmdb, search, log };
}

/** JanuSync completo, in ascolto su una porta libera. */
export const open = async (options, more) => {
  const context = setup(options);
  const { server } = new App({ ...context, ...more });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  return { ...context, root, base: `${root}/${KEY}`, close: () => { server.close(); server.closeAllConnections(); } };
};
