import { PlaylistError, walk } from './lib/hls.js';
import { say, textOf } from './lib/i18n.js';
import { SourceError } from './net/client.js';

const STREMIO_WEB = 'https://web.stremio.com';
const lowerCase = (headers = {}) => Object.fromEntries(Object.entries(headers).map(([name, value]) => [name.toLowerCase(), value]));

/** I tre modi in cui un player può chiedere un video. */
const PLAYERS = [
  { name: say`With the source's headers`, used: say`Nuvio, Stremio apps`, headers: (video) => lowerCase(video.headers) },
  { name: say`Without headers`, used: 'VLC, Safari', headers: () => ({ 'user-agent': 'VLC/3.0.21 LibVLC/3.0.21' }) },
  { name: say`From another site`, used: 'Stremio Web', headers: () => ({ origin: STREMIO_WEB, referer: `${STREMIO_WEB}/` }), browser: true },
];

/** Se il video passa da EasyProxy conta solo che il server riesca ad aprirlo. */
const RELAYED = [{ ...PLAYERS[0], name: say`From the server`, used: say`Then the video goes through EasyProxy, for every player` }];

/** Apre un video come farebbe ogni player, fino al primo pezzo e senza scaricarlo. */
export const probe = (video, http, relayed = false) => Promise.all((relayed ? RELAYED : PLAYERS).map(async ({ name, used, headers, browser }) => {
  try {
    await open(video, http, headers(video), browser);
    return { name, used, ok: true };
  } catch (error) {
    if (!(error instanceof SourceError || error instanceof PlaylistError)) throw error;
    return { name, used, ok: false, reason: error.text };
  }
}));

function open(video, http, headers, browser) {
  const read = async (what, url, headOnly = false) => {
    const fail = (reason) => { throw new SourceError(say`${what}: ${reason}`); };
    const response = await http.media(url, { headers, headOnly }).catch((error) => fail(textOf(error)));
    if (!response) fail(say`does not exist`);
    const { 'content-type': type = '', 'access-control-allow-origin': allowed } = response.headers;
    if (type.startsWith('text/html')) fail(say`a web page comes back`);
    if (browser && allowed !== '*' && allowed !== STREMIO_WEB) fail(say`the source does not allow other sites (CORS)`);
    return response.text;
  };
  return video.container === 'hls' ? walk(video, read) : read(say`file`, video.url, true);
}
