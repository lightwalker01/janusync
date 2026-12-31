import { say } from '../lib/i18n.js';
import { SourceError } from '../net/client.js';

const MAX_PROBES = 4;
const MAX_VIDEOS = 2;

export class Altadefinizione {
  id = 'altadefinizione';
  name = 'Altadefinizione';
  description = say`Movies and series, Italian audio. Needs your own account`;
  site = 'https://altadefinizionestreaming.org';
  needsCookie = true;

  async find(query, { http, title, cookie }) {
    const info = await title();
    if (!info) return [];
    const path = query.isTv ? `tv/${info.tmdbId}/${query.season}/${query.episode}` : `movie/${info.tmdbId}`;
    const data = await http.json(`/api/player-sources/${path}`, { headers: { cookie, referer: `${http.site}/`, accept: 'application/json' } });
    if (!data || data.unavailable) return [];
    if (data.gate) throw new SourceError(say`Altadefinizione asks for a verification (${data.gate})`);

    const files = new Map();
    for (const file of (data.sources ?? []).toSorted((a, b) => (a.priority ?? 99) - (b.priority ?? 99))) {
      if (file.provider !== 'cdn' || !URL.canParse(file.url)) continue;
      const { host } = new URL(file.url);
      if (!files.has(host)) files.set(host, file);
    }
    const seconds = 60 * (info.episodes.find((e) => e.number === query.episode)?.runtime || info.runtime);
    const videos = await Promise.all([...files.values()].slice(0, MAX_PROBES).map((file) => this.#probe(file, http, seconds)));
    return videos.filter(Boolean).slice(0, MAX_VIDEOS);
  }

  /** Verifica che il server risponda e ne ricava la dimensione, senza scaricare il file. */
  async #probe({ url, quality = '720p' }, http, seconds) {
    const response = await http.media(url, { headers: { range: 'bytes=0-0' }, headOnly: true }).catch(() => null);
    if (!response) return null;
    const size = Number(response.headers['content-range']?.split('/')[1]) || 0;
    return { container: 'mp4', url, quality: quality.replace(/^m/i, ''), audio: ['ITA'], size, bitrate: seconds && Math.round((size * 8) / seconds) };
  }
}
