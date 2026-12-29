import { firstParts, MasterPlaylist } from './lib/hls.js';
import { SourceError } from './net/client.js';

const STREMIO_WEB = 'https://web.stremio.com';
const lowerCase = (headers = {}) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

/** I tre modi in cui un player può chiedere un video. */
const PLAYERS = [
  { name: 'Con le intestazioni della fonte', used: 'Nuvio, app di Stremio', headers: (video) => lowerCase(video.headers) },
  { name: 'Senza intestazioni', used: 'VLC, Safari', headers: () => ({ 'user-agent': 'VLC/3.0.21 LibVLC/3.0.21' }) },
  { name: 'Da un altro sito', used: 'Stremio Web', headers: () => ({ origin: STREMIO_WEB, referer: `${STREMIO_WEB}/` }), browser: true },
];

/** Apre un video come farebbe ogni player, fino al primo pezzo e senza scaricarlo. */
export const probe = (video, http) => Promise.all(PLAYERS.map(async ({ name, used, headers, browser }) => {
  try {
    await open(video, http, headers(video), browser);
    return { name, used, ok: true };
  } catch (error) {
    if (!(error instanceof SourceError)) throw error;
    return { name, used, ok: false, reason: error.message };
  }
}));

async function open(video, http, headers, browser) {
  const read = async (what, url, headOnly = false) => {
    const fail = (reason) => { throw new SourceError(`${what}: ${reason}`); };
    const response = await http.media(url, { headers, headOnly }).catch((error) => fail(error.message));
    if (!response) fail('non esiste');
    const { 'content-type': type = '', 'access-control-allow-origin': allowed } = response.headers;
    if (type.startsWith('text/html')) fail('arriva una pagina web');
    if (browser && allowed !== '*' && allowed !== STREMIO_WEB) fail('la fonte non ammette altri siti (CORS)');
    return response.text;
  };
  if (video.container !== 'hls') return read('file', video.url, true);

  const main = video.playlist ?? await read('playlist', video.url);
  const master = MasterPlaylist.parse(main, video.url);
  const [variant] = master?.variants ?? [];
  const tracks = variant ? [['video', variant.url], ['audio', master.audioUrl(variant)]] : [['video', video.url, main]];
  for (const [kind, url, known] of tracks) {
    if (!url) continue;
    const { key, segment } = firstParts(known ?? await read(`playlist ${kind}`, url), url);
    if (!segment) throw new SourceError(`playlist ${kind}: vuota o non valida`);
    if (key) await read(`chiave ${kind}`, key);
    await read(`primo pezzo ${kind}`, segment, true);
  }
}
