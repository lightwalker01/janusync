import { setTimeout as wait } from 'node:timers/promises';
import { MasterPlaylist, PlaylistError, segmentsOf, walk } from './lib/hls.js';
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

const SAMPLES = 10;
const SAMPLE_TIME = 3000;

/**
 * Alcuni server hanno perso parte dell'audio e rispondono sempre con un errore agli stessi pezzi: se ne provano alcuni, sparsi in tutto il video.
 * @returns {Promise<{lost: number, total: number}|null>} null se non si è potuto controllare. Chi non risponde in tempo non conta come perso
 */
export async function lostAudio({ playlist, original, headers }, http, limit = SAMPLE_TIME) {
  const master = playlist && MasterPlaylist.parse(playlist, original);
  const address = master?.variants.length && master.audioUrl(master.variants[0]);
  if (!address) return null;
  const options = { headers: lowerCase(headers) };
  let lost = 0;
  let total = 0;
  const check = async () => {
    const parts = segmentsOf((await http.media(address, options))?.text ?? '', address);
    const chosen = new Set(Array.from({ length: SAMPLES }, (_, index) => parts[Math.floor((index * parts.length) / SAMPLES)]).filter(Boolean));
    await Promise.all([...chosen].map(async (url) => {
      try {
        if (!await http.media(url, { ...options, headOnly: true })) lost++;
      } catch (error) {
        if (!(error.status >= 500)) return;
        lost++;
      }
      total++;
    }));
  };
  const work = check().catch((error) => { if (!(error instanceof SourceError)) throw error; });
  const timer = new AbortController();
  await Promise.race([work, wait(limit, null, { signal: timer.signal }).catch(() => {})]);
  timer.abort();
  return total ? { lost, total } : null;
}
