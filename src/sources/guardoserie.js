import { MasterPlaylist } from '../lib/hls.js';
import { say } from '../lib/i18n.js';
import { decodeEntities, firstMatch, normalize, overlap, searchWords, slug } from '../lib/text.js';
import { SourceError, USER_AGENT } from '../net/client.js';

const UQLOAD = /(^|\.)uqload\.[a-z]{2,}$/;
const LOADM = 'loadm.cam';
const MIN_SCORE = 5;
const MAX_PAGES = 3;
const TITLE_PARTS = /\s+[-\u2013\u2014:|]\s+|:\s+/;

const releaseYear = (text) => Number(firstMatch(text, /release-year\/(\d{4})/)) || 0;
const posterFile = (text = '') => firstMatch(text, /([A-Za-z0-9]+)\.(?:jpe?g|png|webp)/);

/** Somiglianza fra una scheda del sito e il titolo cercato. Locandina e titolo esatto pesano più dell'anno. */
export function score(card, info) {
  const names = [normalize(info.name), normalize(info.original)].filter(Boolean);
  const parts = decodeEntities(card.name).split(TITLE_PARTS).map(normalize).filter(Boolean);
  const known = parts.filter((part) => names.includes(part)).length;
  let points = 0;
  if (names.includes(normalize(card.name)) || (known > 0 && known === parts.length)) points = 5;
  else if (known) points = 3;
  else if (names.some((name) => overlap(normalize(card.name), name) >= 0.6)) points = 2;
  if (card.poster && card.poster === posterFile(info.poster)) points += 6;
  if (card.year && info.year) points += [2, 1][Math.abs(card.year - info.year)] ?? -3;
  return points;
}

export function parseCards(html) {
  const cards = html.split(/<div[^>]*class="ml-item"[^>]*>/).slice(1).map((block) => ({
    url: firstMatch(block, /<a[^>]*href="([^"]+)"/),
    name: firstMatch(block, /oldtitle="([^"]*)"/, /<h2>([^<]*)<\/h2>/) ?? '',
    poster: posterFile(firstMatch(block, /(?:data-original|data-src)="([^"]*image\.tmdb\.org[^"]*)"/)),
    year: releaseYear(block),
  }));
  // Con un solo risultato il sito porta direttamente alla scheda.
  return cards.length || !/id="(player2|seasons)"/.test(html) ? cards : [parseTitle(html)];
}

/** Dati di una scheda dalla sua pagina. */
function parseTitle(html) {
  return {
    url: firstMatch(html, /<link[^>]*rel="canonical"[^>]*href="([^"]+)"/, /property="og:url" content="([^"]+)"/),
    name: (firstMatch(html, /property="og:title" content="([^"]+)"/) ?? '').replace(/\s*-\s*Guardaserie\s*$/i, ''),
    poster: posterFile(firstMatch(html, /data-bg-image="url\(&#039;([^&]+)&#039;\)"/)),
    year: releaseYear(html),
  };
}

/** Per le serie con indirizzi irregolari: l'episodio in base al posto nell'elenco. Se l'indirizzo ha già i numeri, il posto non serve. */
export function linkByPosition(html, season, episode) {
  const list = html.split(/class="les-content"/).slice(1)[season - 1]?.split('</div>', 1)[0] ?? '';
  const link = [...list.matchAll(/href="([^"]+\/episodio\/[^"]+)"/g)].map(([, url]) => url)[episode - 1];
  return link && !/-stagione-\d+-episodio-\d+/.test(link) ? link : undefined;
}

/** Player della pagina, con l'etichetta della scheda che li contiene. */
export function parsePlayers(html) {
  const labels = new Map([...html.matchAll(/href="#tab(\d+)"[^>]*>([^<]*)</g)].map(([, tab, label]) => [tab, label]));
  const sections = html.split(/<div id="tab(?=\d+")/).slice(1).map((part) => [labels.get(Number.parseInt(part, 10).toString()), part]);
  const players = new Map();
  for (const [label = '', part] of sections.length ? sections : [['', html]]) {
    for (const [frame] of part.matchAll(/<iframe[^>]*>/gi)) {
      const address = [...frame.matchAll(/\s(?:data-)?src\s*=\s*["']([^"']+)/gi)].map(([, url]) => decodeEntities(url)).find((url) => /^(https?:)?\/\//.test(url));
      if (address && !players.has(address)) players.set(address, { url: new URL(address, 'https://x'), subtitled: /sub/i.test(label) });
      if (address && sections.length) break;
    }
  }
  return [...players.values()];
}

/** Espande il formato "eval(function(p,a,c,k,e,d)" sostituendo le parole, senza eseguire nulla. */
export function unpack(text) {
  const match = /\}\('([\s\S]*?)',\s*(\d+),\s*(\d+),\s*'([\s\S]*?)'\.split\('\|'\)/.exec(text);
  if (!match) return text;
  const [, body, radixText, , list] = match;
  const radix = Number(radixText);
  const encode = (n) => (n < radix ? '' : encode(Math.floor(n / radix))) + (n % radix > 35 ? String.fromCharCode((n % radix) + 29) : (n % radix).toString(36));
  const words = new Map(list.split('|').map((word, index) => [encode(index), word]));
  return body.replace(/\b\w+\b/g, (token) => words.get(token) || token);
}

export class Guardoserie {
  id = 'guardoserie';
  name = 'Guardoserie';
  description = say`Movies and series, Italian audio`;
  site = 'https://guardoseries.autos';
  hosts = [UQLOAD, LOADM];

  async find(query, { http, title }) {
    const info = await title();
    const page = info && (query.isTv ? await this.#episodePage(query, info, http) : await this.#moviePage(info, http));
    if (!page) return [];
    const players = parsePlayers(page.html);
    const results = await Promise.allSettled(players.map((player) => this.#open(player, page.url, http)));
    const videos = results.map((result) => result.value).filter(Boolean);
    const failed = results.find((result) => result.reason);
    if (!videos.length && failed) throw failed.reason;
    return videos.sort((a, b) => b.audio.includes('ITA') - a.audio.includes('ITA') || (Number.parseInt(b.quality, 10) || 0) - (Number.parseInt(a.quality, 10) || 0));
  }

  async #card(info, http, accepts) {
    const words = (name) => searchWords(name).split(' ').slice(0, 3).join(' ');
    const texts = new Set([words(info.name), words(info.original)].filter(Boolean));
    for (const text of texts) {
      const html = await http.text(`/?s=${encodeURIComponent(text)}`) ?? '';
      const [best] = parseCards(html).filter(({ url }) => url?.startsWith(`${http.site}/`) && accepts(new URL(url).pathname))
        .map((card) => ({ url: card.url, points: score(card, info) })).sort((a, b) => b.points - a.points);
      if (best?.points >= MIN_SCORE) return best.url;
    }
    for (const text of texts) {
      const url = await this.#quickSearch(text, info, http, accepts);
      if (url) return url;
    }
    return null;
  }

  /** I suggerimenti che il sito mostra mentre si scrive: a volte trovano titoli che la ricerca normale non dà. */
  async #quickSearch(text, info, http, accepts) {
    const html = await http.text('/wp-admin/admin-ajax.php', {
      method: 'POST', body: new URLSearchParams({ action: 'searchwp_live_search', swpengine: 'default', swpquery: text, s: text }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-requested-with': 'XMLHttpRequest', referer: `${http.site}/` },
    }).catch((error) => { if (error instanceof SourceError) return null; throw error; });
    const links = [...(html ?? '').matchAll(/<a[^>]*class="[^"]*ss-title[^>]*>/g)].map(([tag]) => firstMatch(tag, /href="([^"]+)"/))
      .filter((url) => url?.startsWith(`${http.site}/`) && accepts(new URL(url).pathname));
    // Qui mancano anno e locandina: si leggono dalla pagina, per non confondere due titoli uguali.
    for (const url of [...new Set(links)].slice(0, MAX_PAGES)) {
      if (score(parseTitle(await http.text(url) ?? ''), info) >= MIN_SCORE) return url;
    }
    return null;
  }

  async #moviePage(info, http) {
    const url = await this.#card(info, http, (path) => /^\/[^/]+\/?$/.test(path));
    return url && this.#page(url, http);
  }

  async #episodePage({ season, episode }, info, http) {
    const suffix = `-stagione-${season}-episodio-${episode}`;
    const series = await this.#card(info, http, (path) => path.startsWith('/serie/'));
    const names = series ? [new URL(series).pathname.split('/')[2]] : [slug(info.name), slug(searchWords(info.name)), slug(info.original)];
    for (const name of new Set(names.filter(Boolean))) {
      const page = await this.#page(`${http.site}/episodio/${name}${suffix}/`, http);
      if (page) return page;
    }
    // L'indirizzo dell'episodio non segue sempre il nome della serie: lo si cerca nella scheda.
    const list = series ? await http.text(series) ?? '' : '';
    const link = firstMatch(list, new RegExp(`href="([^"]+${suffix})/?"`, 'i')) ?? linkByPosition(list, season, episode);
    return link ? this.#page(link, http) : null;
  }

  async #page(url, http) {
    const html = await http.text(url, { headers: { referer: `${http.site}/` } });
    return html && /id="player2"|<iframe/i.test(html) ? { url, html } : null;
  }

  async #open({ url, subtitled }, page, http) {
    const video = UQLOAD.test(url.hostname) ? await this.#uqload(url, page, http) : url.hostname === LOADM && await this.#loadm(url, http);
    return video && { audio: [subtitled ? 'VO' : 'ITA'], subtitles: subtitled ? ['ITA'] : [], ...video };
  }

  async #uqload({ origin, pathname }, page, http) {
    const code = firstMatch(pathname, /\/(?:e\/|embed-)([A-Za-z0-9]+)/);
    if (!code) return null;
    const answer = await http.text(`${origin}/dl`, {
      method: 'POST', body: new URLSearchParams({ op: 'embed', file_code: code, auto: '1', referer: page }).toString(),
      headers: { 'content-type': 'application/x-www-form-urlencoded', referer: `${origin}/e/${code}`, origin },
    });
    const found = answer && firstMatch(unpack(answer), /file\s*:\s*["']([^"']+)/, /["']([^"']+\.(?:m3u8|mp4)[^"']*)/i);
    // Al posto dei video rimossi Uqload risponde con un filmato segnaposto.
    if (!found || found.includes('/static/')) return null;
    return this.#describe(new URL(found, origin).href, { 'User-Agent': USER_AGENT, Referer: `${origin}/`, Origin: origin }, 'Uqload', http);
  }

  async #loadm({ origin, hash }, http) {
    if (hash.length < 2) return null;
    const answer = await http.json(`${origin}/api/public/resolve?${new URLSearchParams({ file1: hash.slice(1), host: LOADM })}`, { headers: { referer: `${origin}/` } });
    return answer?.url ? this.#describe(answer.url, { 'User-Agent': USER_AGENT, Referer: `${origin}/` }, 'Loadm', http) : null;
  }

  async #describe(url, headers, player, http) {
    if (!/\.m3u8/i.test(url) && player === 'Uqload') return { container: 'mp4', url, headers, player, quality: '' };
    const master = MasterPlaylist.parse((await http.media(url, { headers: { referer: headers.Referer } }))?.text, url);
    if (!master) throw new SourceError(say`invalid ${player} playlist`);
    const [best] = master.variants;
    return { container: 'hls', url, headers, player, quality: best?.quality ?? '', codecs: best?.codecs, bitrate: best?.bandwidth };
  }
}
