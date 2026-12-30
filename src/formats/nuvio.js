import { details, heading } from './label.js';
import { subtitleList } from './links.js';

const AUTHOR = 'lightwalker01';

export const pluginManifest = ({ version, description }, sources) => ({
  name: 'JanuSync', version, description, author: AUTHOR,
  scrapers: sources.map((source) => ({
    id: `janusync-${source.id}`, name: source.name, description: source.description, version, author: AUTHOR,
    filename: `${source.id}.js`, supportedTypes: ['movie', 'tv'], enabled: true, contentLanguage: ['it'],
    formats: ['m3u8', 'mp4'], limited: false, supportsExternalPlayer: false,
  })),
});

/** Risultato nel formato dei plugin di Nuvio. */
export const pluginStream = (source, video, url, language) => ({
  name: heading(source, video, language), title: details(video, language), url, quality: video.quality || 'Auto', type: video.container === 'hls' ? 'hls' : 'url',
  ...(video.headers && { headers: video.headers }),
  ...subtitleList(video),
});

/** File eseguito da Nuvio: chiede i risultati a JanuSync. Senza async/await, che i suoi motori non garantiscono. */
export const pluginCode = (source, base) => `// JanuSync, ${source.name}. Contains a personal key: do not share it.
var BASE = ${JSON.stringify(`${base}/nuvio/${source.id}`)};

function getStreams(id, type, season, episode) {
  var path = type === 'movie' ? '/movie/' + id : '/tv/' + id + '/' + season + '/' + episode;
  return fetch(BASE + path.replace('tmdb:', '') + '.json').then(function (response) {
    if (!response.ok) throw new Error('JanuSync answered ' + response.status);
    return response.json();
  }).then(function (answer) {
    return answer.streams;
  }).catch(function (error) {
    console.error('[JanuSync] ' + error.message);
    return [];
  });
}

if (typeof module !== 'undefined' && module.exports) module.exports = { getStreams: getStreams };
else globalThis.getStreams = getStreams;
`;
