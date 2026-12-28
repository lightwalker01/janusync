import { readFileSync } from 'node:fs';
import { PROVIDERS, providerById } from './registry.mjs';

export const VERSION = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
const DESCRIPTION = 'Film e serie TV alla massima qualità, con audio italiano.';

export function addonManifest() {
  return {
    id: 'lightwalker01.janusync', version: VERSION, name: 'JanuSync', description: DESCRIPTION,
    resources: ['stream'], types: ['movie', 'series'], idPrefixes: ['tt', 'tmdb:'], catalogs: [],
    behaviorHints: { configurable: false, configurationRequired: false },
  };
}

export function pluginManifest(enabledIds) {
  return {
    name: 'JanuSync', version: VERSION, description: DESCRIPTION, author: 'lightwalker01',
    scrapers: enabledIds.map(providerById).map((p) => ({
      id: `janusync-${p.id}`, name: p.name, description: p.description, version: VERSION, author: 'lightwalker01',
      filename: `${p.id}.js`, supportedTypes: p.types, enabled: true, contentLanguage: ['it'],
      formats: ['m3u8', 'mp4'], limited: false, supportsExternalPlayer: false,
    })),
  };
}

/** Il plugin non cerca nulla da solo: chiede a JanuSync. Senza async/await, che i motori di Nuvio non garantiscono. */
export function pluginCode(providerId, base) {
  if (!PROVIDERS.some((p) => p.id === providerId)) return null;
  return `// JanuSync ${VERSION}, ${providerId}. File generato: contiene la tua chiave, non condividerlo.
var BASE = ${JSON.stringify(`${base}/nuvio/streams/${providerId}`)};

function getStreams(id, type, season, episode) {
  var series = type === 'tv' || type === 'series';
  var path = '/' + (series ? 'tv' : 'movie') + '/' + encodeURIComponent(String(id).replace(/^tmdb:/, ''));
  if (series) path += '/' + Number(season) + '/' + Number(episode);
  return fetch(BASE + path + '.json').then(function (r) {
    if (!r.ok) throw new Error('JanuSync ha risposto ' + r.status);
    return r.text();
  }).then(function (t) {
    return JSON.parse(t).streams || [];
  }).catch(function (e) {
    console.error('[JanuSync] ' + e.message);
    return [];
  });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
else globalThis.getStreams = getStreams;
`;
}
