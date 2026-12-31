import { ABOUT, App } from './app.js';
import { Config } from './config.js';
import { installLinks } from './formats/links.js';
import { say, translate } from './lib/i18n.js';
import { Transport } from './net/transport.js';
import { Search } from './search.js';
import { SOURCES } from './sources/index.js';
import { Tmdb } from './tmdb.js';

const { JANUSYNC_DATA = 'data', JANUSYNC_PORT = '7979', JANUSYNC_URL = '' } = process.env;

const config = await Config.load(JANUSYNC_DATA, SOURCES);
const tell = (text) => translate(text, config.language);

if (process.argv[2] === 'links') {
  // Password e link si stampano solo a richiesta, mai nel registro del server.
  const base = (process.argv[3] || JANUSYNC_URL || `http://localhost:${JANUSYNC_PORT}`).replace(/\/+$/, '');
  for (const { name, value } of config.keys) {
    const { addon, plugin } = installLinks(`${base}/${value}`);
    console.log(`${name}\n  Addon (Stremio, Nuvio): ${addon}\n  Plugin (${tell(say`full Nuvio`)}): ${plugin}`);
  }
  console.log(`\n${tell(say`Administration page`)}: ${base}/\n  Password: ${config.password}`);
} else {
  const transport = new Transport();
  const tmdb = new Tmdb({ config, transport });
  const search = new Search({ sources: SOURCES, config, tmdb, transport, log: console.log });
  const { server } = new App({ config, search, tmdb, publicUrl: JANUSYNC_URL });

  server.listen(Number(JANUSYNC_PORT), () => {
    console.log(tell(say`JanuSync ${ABOUT.version} listening on port ${JANUSYNC_PORT}. Active sources: ${search.active().map(({ name }) => name).join(', ')}`));
    if (!tmdb.hasKey) console.warn(tell(say`The TMDB key is missing: add it from the page. Until then only VixSrc can answer.`));
  });
  const stop = () => {
    transport.close();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
