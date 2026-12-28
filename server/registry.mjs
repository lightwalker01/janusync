// Provider caricati da JanuSync. I file in providers/ restano quelli di PriSynx: qui si dichiara solo cosa possono contattare.
const REALBESTIA = 'https://raw.githubusercontent.com/realbestia1/domains/refs/heads/main/domains.json';
const STREAMVIX = 'https://raw.githubusercontent.com/qwertyuiop8899/streamvix/main/config/domains.json';

const bareHost = (site) => new URL(site).hostname;

/**
 * hosts    host fissi, oltre al sito del provider e a TMDB
 * lists    liste domini altrui, sostituite da config/domains.json senza uscire in rete
 * media    host dei video: 'citati' = presenti in una risposta già ricevuta; 'dopo-player' = qualsiasi host pubblico
 *          dopo aver contattato un player previsto (il link è offuscato, quindi non si può riconoscere prima)
 */
export const PROVIDERS = [
  {
    id: 'vixsrc', name: 'VixSrc', file: 'vixsrc.js', version: '1.0.0', types: ['movie', 'tv'],
    description: 'Film e serie, audio italiano', defaultSite: 'https://vixsrc.to',
    lists: { [REALBESTIA]: (d) => ({ vixsrc: d.vixsrc }) },
  },
  {
    id: 'altadefinizione', name: 'Altadefinizione', file: 'altadefinizione.js', version: '1.0.0', types: ['movie', 'tv'],
    description: 'Film e serie, audio italiano', defaultSite: 'https://altastreaming.duckdns.org',
    lists: { [REALBESTIA]: (d) => ({ ADS: d.altadefinizione }) },
    media: 'citati', needsCookie: true,
  },
  {
    id: 'guardoserie', name: 'Guardoserie', file: 'guardoserie.js', version: '1.0.0', types: ['movie', 'tv'],
    description: 'Film e serie, audio italiano', defaultSite: 'https://guardoseries.autos',
    lists: { [STREAMVIX]: (d) => ({ guardoserie: bareHost(d.guardoserie) }) },
    hosts: [/(^|\.)uqload\.[a-z]{2,}$/, /^loadm\.cam$/],
    players: [/(^|\.)uqload\.[a-z]{2,}$/, /^loadm\.cam$/],
    media: 'dopo-player',
  },
  {
    id: 'raiplay', name: 'RaiPlay', file: 'raiplay.js', version: '1.0.0', types: ['movie', 'tv'],
    description: 'Catalogo Rai in italiano', defaultSite: 'https://www.raiplay.it',
    hosts: [/(^|\.)raiplay\.it$/, /(^|\.)rai\.it$/],
    media: 'citati',
  },
];

export const providerById = (id) => PROVIDERS.find((p) => p.id === id);
