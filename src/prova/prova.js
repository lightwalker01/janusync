import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { TtlCache } from '../lib/cache.js';

// TEMPORANEO, solo sul ramo `prova-player`: confronta varianti della stessa playlist nei player del browser.
const file = (name, type) => ({ status: 200, type, body: readFileSync(new URL(name, import.meta.url)), headers: {} });
const FILES = new Map([
  ['/prova', file('index.html', 'text/html; charset=utf-8')],
  ['/prova/pagina.js', file('pagina.js', 'text/javascript; charset=utf-8')],
  ['/prova/tracce.js', file('tracce.js', 'text/javascript; charset=utf-8')],
  ['/prova/hls.js', file('hls.js', 'text/javascript; charset=utf-8')],
]);
const MAX = 200_000;
const variants = new TtlCache({ ttl: 3_600_000, max: 100 });

/** Parte aperta: la pagina e le varianti, che hanno un indirizzo casuale perché il player non invia sempre il cookie. */
export function openPart(path) {
  if (FILES.has(path)) return FILES.get(path);
  const text = variants.get(/^\/prova\/([\w-]{36})\.m3u8$/.exec(path)?.[1]);
  return text ? { status: 200, type: 'application/vnd.apple.mpegurl', body: text, headers: { 'Access-Control-Allow-Origin': '*' } } : null;
}

/** Conserva per un'ora il testo di una variante. Solo dopo l'accesso. */
export async function keep(request) {
  let text = '';
  for await (const chunk of request) if ((text += chunk).length > MAX) return null;
  const id = randomUUID();
  variants.set(id, text);
  return `/prova/${id}.m3u8`;
}
