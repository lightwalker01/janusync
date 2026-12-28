import { loadConfig } from './config.mjs';
import { createSearch } from './search.mjs';
import { createApp } from './app.mjs';
import { VERSION } from './manifests.mjs';

const dataDir = process.env.JANUSYNC_DATA || 'data';
const port = Number(process.env.JANUSYNC_PORT || 7979);
const config = await loadConfig(dataDir);
const server = createApp({ config, search: createSearch(config, { log: console.log }), publicUrl: process.env.JANUSYNC_URL });

server.listen(port, () => {
  console.log(`JanuSync ${VERSION} in ascolto sulla porta ${port}`);
  console.log('Link di installazione: node server/links.mjs');
  if (!config.tmdbKey) console.warn('Manca la chiave TMDB (TMDB_API_KEY): risponde solo VixSrc.');
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  });
}
