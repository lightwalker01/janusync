import http from 'node:http';
import { findKey } from './config.mjs';
import { addonManifest, pluginCode, pluginManifest, VERSION } from './manifests.mjs';
import { createPlaylists, toAddon, toPlugin, visible } from './streams.mjs';

const JSON_TYPE = 'application/json; charset=utf-8';
const ID = /^(tt\d{5,10}|\d{1,9})$/;
const NUM = /^\d{1,4}$/;

function parseQuery(type, id, season, episode) {
  const clean = id.replace(/^tmdb:/, '');
  if (!ID.test(clean)) return null;
  if (type === 'movie') return season === undefined ? { type, id: clean, season: null, episode: null } : null;
  if (!NUM.test(season ?? '') || !NUM.test(episode ?? '')) return null;
  return { type: 'tv', id: clean, season: Number(season), episode: Number(episode) };
}

/** Da "tt0903747:1:1" o "tmdb:1396:1:1" alla richiesta interna. */
function parseAddonId(type, raw) {
  const parts = raw.split(':');
  const id = parts[0] === 'tmdb' ? parts.splice(0, 2)[1] : parts.shift();
  if (id === undefined || parts.length !== (type === 'series' ? 2 : 0)) return null;
  return parseQuery(type === 'series' ? 'tv' : 'movie', id, ...parts);
}

export function createApp({ config, search, publicUrl = '', addonDeadlineMs = 12000 }) {
  const playlists = createPlaylists();

  function baseUrl(req) {
    if (publicUrl) return publicUrl.replace(/\/+$/, '');
    const host = req.headers.host || '';
    return /^[A-Za-z0-9.-]+(:\d{1,5})?$|^\[[0-9A-Fa-f:]+\](:\d{1,5})?$/.test(host) ? `http://${host}` : null;
  }

  async function route(req) {
    const path = req.url.split('?')[0];
    if (path === '/health') return { json: { ok: true, version: VERSION } };
    const [, keyValue, ...rest] = path.split('/').map((s) => decodeURIComponent(s));
    if (!keyValue || !findKey(config, keyValue)) return null;
    const origin = baseUrl(req);
    if (!origin) return { status: 400, json: { error: 'intestazione Host non valida' } };
    const base = `${origin}/${keyValue}`;

    if (rest.length === 1 && rest[0] === 'manifest.json') return { json: addonManifest() };

    if (rest[0] === 'stream' && rest.length === 3 && ['movie', 'series'].includes(rest[1]) && rest[2].endsWith('.json')) {
      const query = parseAddonId(rest[1], rest[2].slice(0, -5));
      if (!query) return { json: { streams: [] } };
      const { results } = await search.all(query, addonDeadlineMs);
      const streams = results.flatMap((r) => visible(r.streams, config.showOriginal).map((s) => toAddon(s, r.provider, base, playlists)));
      return { json: { streams: streams.filter(Boolean) } };
    }

    if (rest[0] === 'playlist' && rest.length === 2) {
      const text = playlists.get(rest[1].replace(/\.m3u8$/, ''));
      return text && { type: 'application/vnd.apple.mpegurl', body: text };
    }

    if (rest[0] === 'nuvio') {
      if (rest.length === 2 && rest[1] === 'manifest.json') return { json: pluginManifest(search.enabled()) };
      if (rest.length === 2 && rest[1].endsWith('.js')) {
        const id = rest[1].slice(0, -3);
        const body = search.enabled().includes(id) && pluginCode(id, base);
        return body && { type: 'text/javascript; charset=utf-8', body };
      }
      if (rest[1] === 'streams' && [5, 7].includes(rest.length) && rest.at(-1).endsWith('.json')) {
        const [, , id, type, ...ids] = rest;
        ids.push(ids.pop().slice(0, -5));
        const query = ['movie', 'tv'].includes(type) && parseQuery(type, ...ids);
        if (!query || !search.enabled().includes(id)) return { json: { streams: [] } };
        const result = await search.one(id, query);
        return { json: { streams: visible(result.streams, config.showOriginal).map(toPlugin) } };
      }
    }
    return null;
  }

  return http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', '*');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cache-Control', 'no-store');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();
    let answer;
    try {
      answer = ['GET', 'HEAD'].includes(req.method) ? await route(req) : { status: 405, json: { error: 'metodo non ammesso' } };
    } catch (e) {
      if (!(e instanceof URIError)) console.error('Errore interno:', e.message);
      answer = e instanceof URIError ? null : { status: 500, json: { error: 'errore interno' } };
    }
    answer ||= { status: 404, json: { error: 'non trovato' } };
    res.writeHead(answer.status || 200, { 'Content-Type': answer.type || JSON_TYPE });
    res.end(req.method === 'HEAD' ? undefined : answer.body ?? JSON.stringify(answer.json));
  });
}
