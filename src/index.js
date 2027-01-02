import { ABOUT, App } from './app.js';
import { Config } from './config.js';
import { installLinks } from './formats/links.js';
import { Journal, logged } from './journal.js';
import { say, translate } from './lib/i18n.js';
import { Transport } from './net/transport.js';
import { leaveRoot } from './owner.js';
import { Search } from './search.js';
import { SOURCES } from './sources/index.js';
import { Tmdb } from './tmdb.js';

const { JANUSYNC_DATA = 'data', JANUSYNC_PORT = '7979', JANUSYNC_URL = '', JANUSYNC_USER } = process.env;

leaveRoot(JANUSYNC_DATA, JANUSYNC_USER);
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
  const journal = new Journal({ secrets: () => config.secrets() });
  const network = new Transport();
  const transport = logged(network, journal);
  const tmdb = new Tmdb({ config, transport });
  const search = new Search({ sources: SOURCES, config, tmdb, transport, journal });
  const { server } = new App({ config, search, tmdb, journal, publicUrl: JANUSYNC_URL });
  process.on('warning', ({ stack }) => journal.warning(stack));

  server.listen(Number(JANUSYNC_PORT), () => {
    journal.info(`JanuSync ${ABOUT.version} listening on port ${JANUSYNC_PORT}, Node ${process.version}. Active sources: ${search.active().map(({ name }) => name).join(', ')}`);
    if (!tmdb.hasKey) journal.warning('The TMDB key is missing: add it from the page. Until then only VixSrc can answer.');
  });
  const stop = () => {
    network.close();
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}
