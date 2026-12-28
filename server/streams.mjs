import { randomBytes } from 'node:crypto';
import { providerById } from './registry.mjs';

const ITALY = '\u{1F1EE}\u{1F1F9}';
const PLAYLIST_MS = 6 * 3600_000;
const PLAYLIST_MAX = 1000;

// PriSynx antepone caratteri invisibili per l'ordinamento di Nuvio: qui l'ordine lo decide JanuSync.
const clean = (s) => String(s || '').replace(/[\u200B-\u200D\u2060-\u2064]/g, '').trim();

export function isItalian(stream) {
  const name = clean(stream.name);
  return name.includes(ITALY) && !/\bSUB\b/.test(name);
}

export const visible = (streams, showOriginal) => streams.filter((s) => showOriginal || isItalian(s));

/** Playlist che il provider restituisce dentro il link (data:). Stremio non le apre: le serve JanuSync, per un tempo limitato. */
export function createPlaylists() {
  const items = new Map();
  return {
    add(dataUrl) {
      const m = /^data:application\/[^,]*;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!m) return null;
      const text = Buffer.from(m[1], 'base64').toString('utf8').replace(/\r\n?/g, '\n');
      if (!text.startsWith('#EXTM3U')) return null;
      const id = randomBytes(12).toString('hex');
      items.set(id, { text, until: Date.now() + PLAYLIST_MS });
      while (items.size > PLAYLIST_MAX) items.delete(items.keys().next().value);
      return id;
    },
    get(id) {
      const item = items.get(id);
      return item && item.until > Date.now() ? item.text : null;
    },
  };
}

/** Dal formato dei plugin Nuvio a quello degli addon Stremio. */
export function toAddon(stream, providerId, base, playlists) {
  let url = stream.url;
  if (url.startsWith('data:')) {
    const id = playlists.add(url);
    if (!id) return null;
    url = `${base}/playlist/${id}.m3u8`;
  }
  const hints = stream.behaviorHints || {};
  const headers = stream.headers || hints.proxyHeaders?.request;
  const label = [providerById(providerId).name, stream.quality !== 'Auto' && stream.quality].filter(Boolean).join(' ');
  return {
    name: `JanuSync\n${label}${isItalian(stream) ? '' : ' (originale)'}`,
    description: clean(stream.title || stream.size),
    url,
    behaviorHints: {
      ...(headers ? { notWebReady: true, proxyHeaders: { request: headers } } : {}),
      bingeGroup: `janusync-${providerId}-${stream.quality || 'auto'}`,
      ...(hints.filename ? { filename: hints.filename } : {}),
      ...(hints.videoSize ? { videoSize: hints.videoSize } : {}),
    },
  };
}

/** Per il plugin il formato resta quello di PriSynx, che Nuvio conosce già. */
export function toPlugin(stream) {
  const { name, title, size, url, quality, type, headers, subtitles, behaviorHints } = stream;
  const original = isItalian(stream) ? '' : ' (originale)';
  return { name: name + original, title, size, url, quality, type, headers, subtitles, behaviorHints, provider: 'janusync' };
}
