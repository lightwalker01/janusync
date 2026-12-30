import { languageCode, MasterPlaylist } from '../lib/hls.js';
import { say } from '../lib/i18n.js';
import { normalize, overlap, searchWords, slug } from '../lib/text.js';
import { SourceError } from '../net/client.js';

// Con un browser il servizio dei link nasconde le qualità più alte.
const PLAYER_AGENT = 'okhttp/4.12.0';
// Filmato che Rai manda al posto del video fuori dall'Italia.
const GEO_BLOCK = /\/video_no_available\./;
const SEARCH = { templateIn: '6470a982e4e0301afe1f81f1', templateOut: '6516ac5d40da6c377b151642' };
const MAX_PROGRAMS = 4;
const MAX_SETS = 6;
const EPISODES = /episodi|puntate/i;
const EXTRAS = /clip|extra|highlights|anticipazioni|backstage|speciali?/i;

/** Sottotitoli ufficiali, in file separati dal video. */
export function subtitleFiles({ subtitlesArray, subtitleList } = {}, site) {
  const files = [subtitlesArray, subtitleList].find((list) => Array.isArray(list) && list.length) ?? [];
  return files.filter((file) => file?.url && URL.canParse(file.url, site))
    .map((file) => ({ language: languageCode({ LANGUAGE: file.language || 'it' }), url: new URL(file.url, site).href }))
    .filter(({ url }) => /^https:\/\/([\w-]+\.)*rai(play)?\.it\//.test(url));
}

const similar = (name, info) => Math.max(...[info.name, info.original].map((known) => overlap(normalize(name), normalize(known)))) >= 0.6;
const matches = (name, info) => [info.name, info.original].some((known) => normalize(known) === normalize(name));
const listsEpisodes = (text) => /puntat|episod/i.test(text);

/** Anni nel nome di una stagione: "Stagione 2014-2015", "St 2014/15", "Stagione 2005". */
export function yearsOf(name) {
  const match = /\b((?:19|20)\d{2})(?:\s*[-/]\s*(\d{4}|\d{2}))?\b/.exec(name);
  if (!match) return null;
  const from = Number(match[1]);
  const to = match[2] ? Number(match[2].length === 2 ? match[1].slice(0, 2) + match[2] : match[2]) : from;
  return { from, to };
}

/**
 * Gruppi di video che possono contenere la stagione, dal più probabile.
 * `ordered`: i video seguono l'ordine degli episodi. Non vale per i gruppi per anno, spesso al contrario.
 */
export function seasonSets({ blocks = [] }, season, seasonDate) {
  const episodeBlocks = blocks.filter((block) => EPISODES.test(block.name));
  const others = blocks.filter((block) => !EPISODES.test(block.name) && !EXTRAS.test(block.name));
  const all = new Map();
  for (const block of [...episodeBlocks, ...others]) {
    for (const set of block.sets ?? []) {
      if (set?.path_id && !all.has(set.path_id)) all.set(set.path_id, { path: set.path_id, name: `${block.name ?? ''} ${set.name ?? ''}`.trim(), listed: listsEpisodes(set.name) });
    }
  }
  const sets = [...all.values()];
  const chosen = new Map();
  const add = (list, ordered) => list.forEach(({ path }) => chosen.has(path) || chosen.set(path, { path, ordered }));
  const episodesFirst = (list, test) => list.toSorted((a, b) => test(b) - test(a));

  const numbered = new RegExp(`\\b(?:stagione|st\\.?)\\s*${season}\\b`, 'i');
  add(sets.filter((set) => numbered.test(set.name)), true);
  if (seasonDate) {
    const [year, month] = seasonDate.split('-').map(Number);
    const start = month >= 7 ? year : year - 1; // la stagione televisiva va da settembre a giugno
    const dated = sets.map((set) => ({ ...set, years: yearsOf(set.name) })).filter((set) => set.years);
    const covers = ({ years }) => years.from === year || (year >= years.from && year <= years.to);
    add(episodesFirst(dated.filter(covers), (set) => set.listed), false);
    add(episodesFirst(dated.filter((set) => !covers(set) && set.years.from === start), (set) => set.listed), false);
  }
  if (!chosen.size && season === 1 && episodeBlocks.length === 1 && episodeBlocks[0].sets?.length === 1) add(sets.slice(0, 1), true);
  add(episodesFirst(sets, (set) => listsEpisodes(set.name)), false);
  return [...chosen.values()].slice(0, MAX_SETS);
}

function numbersOf({ season, episode, name = '', subtitle = '' }) {
  if (Number.parseInt(episode, 10)) return [Number.parseInt(season, 10) || 0, Number.parseInt(episode, 10)];
  const match = /\bS(\d+)\s*E(\d+)\b/i.exec(name) ?? /\bSt\.?\s*(\d+)\s*Ep\.?\s*(\d+)\b/i.exec(subtitle);
  return match && [Number(match[1]), Number(match[2])];
}

const dateOf = ({ name = '' }) => (/\b(\d{2})\/(\d{2})\/(\d{4})\b/.exec(name) ?? []).slice(1).reverse().join('-');

/** Cerca l'episodio per numero, poi per titolo, poi per data se in quel giorno ne è uscito uno solo. */
export function pickEpisode(items, { season, episode }, episodes, ordered) {
  const numbers = items.map(numbersOf);
  const exact = numbers.findIndex((pair) => pair && pair[1] === episode && (!pair[0] || pair[0] === season));
  if (exact >= 0) return items[exact].path_id;
  const wanted = episodes.find((e) => e.number === episode);
  if (wanted?.name && !/^(?:episodio|puntata|episode|ep\.?)\s*\d+$/i.test(wanted.name.trim())) {
    const name = normalize(wanted.name);
    const titled = items.find((item) => [item.episode_title, item.name?.split(' - ')[0]].some((text) => text && normalize(text) === name));
    if (titled) return titled.path_id;
  }
  if (wanted?.date && episodes.filter((e) => e.date === wanted.date).length === 1) {
    const sameDay = items.filter((item) => dateOf(item) === wanted.date);
    if (sameDay.length === 1) return sameDay[0].path_id;
  }
  return ordered && !numbers.some(Boolean) ? items[episode - 1]?.path_id : undefined;
}

export class RaiPlay {
  id = 'raiplay';
  name = 'RaiPlay';
  description = say`Rai catalogue in Italian`;
  site = 'https://www.raiplay.it';
  hosts = [/(^|\.)rai(play)?\.it$/];

  async find(query, { http, title }) {
    const info = await title();
    if (!info) return [];
    for (const path of await this.#programs(info, query, http)) {
      const program = await http.json(path);
      const video = program?.name && similar(program.name, info) && await this.#videoPath(program, query, info, http);
      if (video) return this.#open(await http.json(video), http);
    }
    return [];
  }

  async #programs(info, { isTv }, http) {
    const found = new Map();
    for (const text of new Set([info.name, info.original].flatMap((name) => [normalize(name), searchWords(name)]).filter(Boolean))) {
      const answer = await http.json('/atomatic/raiplay-search-service/api/v1/msearch', {
        method: 'POST', headers: { 'content-type': 'application/json', referer: `${http.site}/` },
        body: JSON.stringify({ ...SEARCH, params: { param: text, from: null, sort: 'relevance', onlyVideoQuery: false } }),
      }).catch(() => null);
      for (const card of answer?.agg?.titoli?.cards ?? []) if (card?.path_id && similar(card.titolo, info)) found.set(card.path_id, matches(card.titolo, info));
      if (found.size) break;
    }
    if (found.size) return [...found].sort((a, b) => b[1] - a[1]).map(([path]) => path).slice(0, MAX_PROGRAMS);
    // Se la ricerca non aiuta si prova l'indirizzo più probabile.
    return (isTv ? ['programmi', 'fiction'] : ['film', 'programmi']).map((section) => `/${section}/${slug(info.name)}.json`);
  }

  async #videoPath(program, query, info, http) {
    const { typology = '', year } = program.program_info ?? {};
    if (!query.isTv) {
      // L'anno di RaiPlay è spesso quello di messa in onda: esclude solo se precede l'uscita.
      const tooOld = info.year && Number(year) && Number(year) < info.year - 1;
      const isSeries = !/film/i.test(typology) && program.blocks?.some((block) => EPISODES.test(block.name));
      return tooOld || isSeries ? null : program.first_item_path;
    }
    if (/^film$/i.test(typology)) return null;
    for (const { path, ordered } of seasonSets(program, query.season, info.seasonDate)) {
      const video = pickEpisode((await http.json(path))?.items ?? [], query, info.episodes, ordered);
      if (video) return video;
    }
    return null;
  }

  async #open(video, http) {
    if (Object.keys(video?.rights_management?.rights?.drm ?? {}).length) return [];
    const content = video?.video?.content_url || video?.video_url;
    if (!content) return [];
    const address = new URL(content, http.site);
    address.searchParams.set('output', '62');
    const url = (await http.json(address, { headers: { 'user-agent': PLAYER_AGENT } }))?.video?.[0];
    if (!url) return [];
    const answer = GEO_BLOCK.test(url) ? { url } : await http.media(url, { headers: { 'user-agent': PLAYER_AGENT } });
    if (GEO_BLOCK.test(answer?.url)) throw new SourceError(say`RaiPlay: video not available from this country`);
    const master = MasterPlaylist.parse(answer?.text, url);
    if (!master) throw new SourceError(say`invalid ${'RaiPlay'} playlist`);
    const [best] = master.variants;
    const described = master.names('AUDIO').some((name) => /audiodescri/i.test(name));
    const files = subtitleFiles(video.video, http.site);
    return [{
      ...(files.length && { subtitleFiles: files, subtitles: [...new Set(files.map(({ language }) => language))] }),
      container: 'hls', url, headers: { 'User-Agent': PLAYER_AGENT }, audio: ['ITA'], note: described ? say`Audio description` : '',
      quality: best?.quality ?? '', codecs: best?.codecs, bitrate: best?.bandwidth,
    }];
  }
}
