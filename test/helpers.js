import { readdirSync, readFileSync } from 'node:fs';
import { App } from '../src/app.js';
import { Config } from '../src/config.js';
import { EasyProxy } from '../src/easyproxy.js';
import { Journal, logged } from '../src/journal.js';
import { localize } from '../src/lib/i18n.js';
import { Query } from '../src/query.js';
import { Search } from '../src/search.js';
import { SOURCES } from '../src/sources/index.js';
import { Tmdb } from '../src/tmdb.js';
import { easyProxy, fakeInternet } from './fixtures/sites.js';

export const KEY = 'a'.repeat(40);
export const ENV = { TMDB_API_KEY: '0123456789abcdef0123456789abcdef', JANUSYNC_ADS_COOKIE: 'sid=mio' };
export const film = (id = '27205') => Query.create('movie', id);
export const episode = (id, season, number) => Query.create('tv', id, String(season), String(number));

/** Gli stessi dati con le frasi in italiano, come li riceve la pagina. */
export const italian = (data) => (data === undefined ? data : JSON.parse(localize(data, 'it')));

/** JanuSync completo tranne il server, collegato ai siti simulati. */
export function setup({ sites, env = ENV, file = '/non/usato', saved = {}, sources = SOURCES, extractor = easyProxy(), ...options } = {}) {
  const net = fakeInternet(sites);
  const config = new Config(file, { keys: [{ id: 'prova', name: 'Prova', value: KEY }], language: 'it', ...saved }, sources, env);
  const log = []; // senza le righe delle singole richieste: quelle si leggono in `journal`
  const journal = new Journal({ secrets: () => config.secrets(), write: ({ text }) => { if (!/^(?:GET|POST) |^EasyProxy, /.test(text)) log.push(text); } });
  const transport = logged(net, journal);
  const tmdb = new Tmdb({ config, transport });
  const search = new Search({ connect: (options) => new EasyProxy({ ...options, fetch: extractor }), sources, config, tmdb, transport, journal, ...options });
  return { net, config, tmdb, search, journal, log };
}

/** JanuSync completo, in ascolto su una porta libera. */
export const open = async (options, more) => {
  const context = setup(options);
  const { server } = new App({ ...context, ...more });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const root = `http://127.0.0.1:${server.address().port}`;
  return { ...context, root, base: `${root}/${KEY}`, close: () => { server.close(); server.closeAllConnections(); } };
};

const SRC = new URL('../src/', import.meta.url);
/** Tutte le frasi da tradurre: quelle `say` del codice e i testi della pagina. */
export function usedTexts() {
  const texts = new Set();
  const html = readFileSync(new URL('web/index.html', SRC), 'utf8').replace(/<!--.*?-->/gs, '');
  for (const [, text, attribute] of html.matchAll(/>([^<>]+)<|(?:placeholder|aria-label)="([^"]+)"/g)) texts.add((text ?? attribute).trim());
  for (const file of readdirSync(SRC, { recursive: true }).filter((name) => name.endsWith('.js'))) {
    const code = readFileSync(new URL(file, SRC), 'utf8').replace(/^\s*(?:\/\/|\/?\*).*$/gm, '');
    for (const { index } of code.matchAll(/\bsay`/g)) texts.add(textAt(code, index + 4));
  }
  return [...texts].filter((text) => /[a-z]{2}/i.test(text));
}

/** La frase che inizia qui, con {0}, {1}… al posto dei valori, che possono contenerne altre. */
function textAt(code, start) {
  let text = '';
  let depth = 0;
  let count = 0;
  for (let i = start; depth || code[i] !== '`'; i++) {
    if (code.startsWith('${', i) && !depth) text += `{${count++}}`;
    if (code[i] === '{') depth++;
    else if (code[i] === '}') depth--;
    else if (!depth && code[i] !== '$') text += code[i];
  }
  return text;
}
