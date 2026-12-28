// Stampa i link di installazione. Contengono una chiave: per questo non compaiono nel registro del server.
import { loadConfig } from './config.mjs';

const config = await loadConfig(process.env.JANUSYNC_DATA || 'data');
const base = (process.argv[2] || process.env.JANUSYNC_URL || `http://localhost:${process.env.JANUSYNC_PORT || 7979}`).replace(/\/+$/, '');
for (const key of config.keys) {
  console.log(`${key.name}\n  Addon (Stremio, Nuvio):  ${base}/${key.value}/manifest.json\n  Plugin (Nuvio completo): ${base}/${key.value}/nuvio/manifest.json`);
}
