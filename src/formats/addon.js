import { details, heading } from './label.js';
import { subtitleList, videoName } from './links.js';

export const addonManifest = ({ version, name, logo, description }) => ({
  id: 'lightwalker01.janusync', version, name, logo, description,
  resources: ['stream'], types: ['movie', 'series'], idPrefixes: ['tt', 'tmdb:'], catalogs: [],
});

/** Risultato nel formato degli addon di Stremio, letto anche da Nuvio. */
export const addonStream = (source, video, url, language) => ({
  name: `JanuSync\n${heading(source, video, language)}`,
  description: details(video, language),
  url,
  ...subtitleList(video),
  behaviorHints: {
    ...(video.headers && { notWebReady: true, proxyHeaders: { request: video.headers } }),
    ...(video.size && { videoSize: video.size }),
    // Con lo stesso gruppo, all'episodio dopo il player sceglie da solo la stessa fonte e qualità.
    bingeGroup: `janusync-${source.id}-${videoName(video)}`,
  },
});
