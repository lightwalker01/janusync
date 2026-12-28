// Unica uscita verso Internet per i provider: decide quali host sono ammessi e tiene il conto dei rifiuti.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import zlib from 'node:zlib';

export const MAX_BYTES = 4 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const TIMEOUT_MS = 12000;

// Server degli autori e servizi di decodifica: mai ammessi, nemmeno come host dei video.
const DENIED = [
  /(^|\.)stremio-italia\.eu$/, /(^|\.)realbestia\.com$/, /(^|\.)workers\.dev$/, /(^|\.)enc-dec\.app$/,
];

const PRIVATE = new net.BlockList();
for (const [a, p] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) PRIVATE.addSubnet(a, p, 'ipv4');

// IPv6: ammessi solo gli indirizzi globali 2000::/3, esclusi quelli che incapsulano un IPv4.
const GLOBAL6 = new net.BlockList();
GLOBAL6.addSubnet('2000::', 3, 'ipv6');
const EMBEDDED6 = new net.BlockList();
EMBEDDED6.addSubnet('2002::', 16, 'ipv6');
EMBEDDED6.addSubnet('2001::', 32, 'ipv6');
EMBEDDED6.addSubnet('2001:db8::', 32, 'ipv6');

export function isPublicAddress(ip) {
  if (net.isIPv4(ip)) return !PRIVATE.check(ip, 'ipv4');
  if (net.isIPv6(ip)) return GLOBAL6.check(ip, 'ipv6') && !EMBEDDED6.check(ip, 'ipv6');
  return false;
}

// Il controllo avviene sull'indirizzo a cui ci si collega davvero: un DNS che cambia risposta non lo aggira.
function publicLookup(hostname, options, callback) {
  dns.lookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return callback(err);
    const ok = list.filter((x) => isPublicAddress(x.address));
    if (!ok.length) return callback(new Error('indirizzo non pubblico'));
    if (options.all) callback(null, ok);
    else callback(null, ok[0].address, ok[0].family);
  });
}

// Una sola richiesta HTTPS, senza seguire i rimandi.
export function httpsTransport({ url, method, headers, body, timeoutMs, connect = {} }) {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method, lookup: publicLookup, signal: AbortSignal.timeout(timeoutMs), ...connect,
      headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) },
    }, (res) => {
      const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
      const unzip = { gzip: zlib.createGunzip, deflate: zlib.createInflate, br: zlib.createBrotliDecompress }[encoding];
      const stream = unzip ? res.pipe(unzip()) : res;
      const chunks = [];
      let size = 0;
      const fail = (e) => { req.destroy(); reject(e); };
      res.on('error', fail);
      stream.on('error', fail);
      stream.on('data', (c) => {
        size += c.length;
        if (size > MAX_BYTES) fail(new Error('risposta troppo grande'));
        else chunks.push(c);
      });
      stream.on('end', () => {
        const flat = {};
        for (const [k, v] of Object.entries(res.headers)) flat[k] = Array.isArray(v) ? v.join(', ') : String(v);
        resolve({ status: res.statusCode, headers: flat, text: Buffer.concat(chunks).toString('utf8') });
      });
    });
    req.on('error', reject);
    req.end(body || undefined);
  });
}

// Alcuni siti citano ancora indirizzi http: si prova sempre la versione cifrata.
function secure(url) {
  if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
  return url;
}

const hostMatches = (rules, host) => rules.some((r) => (typeof r === 'string' ? r === host : r.test(host)));

/**
 * Crea il fetch di una singola ricerca.
 * @param provider voce di registry.mjs
 * @param context  { domains, tmdbKey, cookie, transport }
 */
export function createGuard(provider, { domains, tmdbKey, cookie, transport = httpsTransport }) {
  const site = new URL(domains[provider.id] || provider.defaultSite).hostname.toLowerCase();
  const rules = [site, ...(provider.hosts || [])];
  const seen = [];              // testo delle risposte già ricevute, per riconoscere gli host dei video
  const report = { contacted: new Set(), blocked: new Map(), failed: new Map() };
  let playerContacted = false;

  function check(url, method, headers) {
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.port || url.username || url.password) return 'solo HTTPS standard';
    if (net.isIP(host.replace(/^\[|\]$/g, ''))) return 'indirizzo IP diretto';
    if (hostMatches(DENIED, host)) return 'server di terzi escluso';
    if (host === 'api.themoviedb.org') {
      return tmdbKey && url.searchParams.get('api_key') === tmdbKey ? null : 'manca la chiave TMDB';
    }
    if ('cookie' in headers && !(cookie && headers.cookie === cookie && host === site)) return 'cookie non tuo';
    if (hostMatches(rules, host)) {
      if (provider.players && hostMatches(provider.players, host)) playerContacted = true;
      return null;
    }
    // Host dei video: cambiano di continuo, quindi si ammettono solo in lettura.
    if (method === 'GET' && provider.media === 'citati' && seen.some((t) => t.includes(host))) return null;
    if (method === 'GET' && provider.media === 'dopo-player' && playerContacted) return null;
    return 'host non previsto';
  }

  async function guardedFetch(rawUrl, options = {}) {
    const method = String(options.method || 'GET').toUpperCase();
    const headers = {};
    for (const [k, v] of Object.entries(options.headers || {})) headers[String(k).toLowerCase()] = String(v);
    if (method !== 'GET' && method !== 'POST') throw new Error('metodo non ammesso');

    for (const [prefix, make] of Object.entries(provider.lists || {})) {
      if (String(rawUrl).split('?')[0] === prefix) {
        return { status: 200, headers: { 'content-type': 'application/json' }, text: JSON.stringify(make(domains)), url: prefix };
      }
    }

    let url = secure(new URL(rawUrl));
    let verb = method;
    let body = method === 'POST' ? String(options.body ?? '') : null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const reason = check(url, verb, headers);
      if (reason) {
        report.blocked.set(url.hostname, reason);
        throw new Error(`${url.hostname}: ${reason}`);
      }
      report.contacted.add(url.hostname);
      let res;
      try {
        res = await transport({ url, method: verb, headers, body, timeoutMs: TIMEOUT_MS });
      } catch (e) {
        report.failed.set(url.hostname, e.code || e.message);
        throw e;
      }
      if ([401, 403, 429].includes(res.status) || res.status >= 500) report.failed.set(url.hostname, `HTTP ${res.status}`);
      const location = [301, 302, 303, 307, 308].includes(res.status) && res.headers.location;
      if (!location) {
        seen.push(res.text.replace(/\\\//g, '/').toLowerCase());
        return { ...res, url: url.href };
      }
      const next = secure(new URL(location, url));
      if (next.hostname !== url.hostname) delete headers.cookie;
      seen.push(next.hostname.toLowerCase());
      if (res.status !== 307 && res.status !== 308) { verb = 'GET'; body = null; delete headers['content-type']; }
      url = next;
    }
    throw new Error('troppi rimandi');
  }

  return { fetch: guardedFetch, report };
}
