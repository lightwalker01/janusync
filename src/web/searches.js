import { element, language, seconds, status, tr } from './dom.js';
import { say } from './i18n.js';

const VIA = { addon: say`Addon`, plugin: say`Plugin`, test: say`Try a title` };
const two = (number) => String(number).padStart(2, '0');
const videoCount = (count) => (count === 1 ? say`1 video` : count ? say`${count} videos` : say`Not found`);

/** Le ultime ricerche: toccandone una si vede cosa ha risposto ogni fonte. @param {(search: object) => void} retry */
export function drawSearches(list, searches, retry) {
  const open = new Set([...list.querySelectorAll('details[open]')].map(({ dataset }) => dataset.at));
  if (!searches.length) return list.replaceChildren(element('p', { className: 'muted', textContent: say`No searches yet: open a title in the app, or use Try a title.` }));
  list.replaceChildren(element('div', { className: 'card searches' }, ...searches.map((search) => {
    const name = [search.title ?? search.path, search.title && search.season !== undefined && `${search.season}x${two(search.episode)}`].filter(Boolean).join(' ');
    const node = element('details', { open: open.has(search.at) },
      element('summary', {}, element('b', { textContent: name }), element('small', { textContent: [when(search.at), tr(VIA[search.via]), search.link].filter(Boolean).join(' \u00b7 ') }), outcome(search.sources)),
      element('ul', {}, ...search.sources.map(sourceRow)),
      element('button', { className: 'button', type: 'button', textContent: say`Try again`, ariaLabel: say`Try ${name} again`, onclick: () => retry({ ...search, name }) }));
    node.dataset.at = search.at;
    return node;
  })));
}

function when(at) {
  const time = new Date(at);
  const today = time.toDateString() === new Date().toDateString();
  return time.toLocaleString(language, { hour: '2-digit', minute: '2-digit', second: '2-digit', ...(!today && { day: 'numeric', month: 'short' }) });
}

/** Esito complessivo. Il tempo è quello della fonte più lenta. */
function outcome(sources) {
  if (sources.some(({ ms }) => ms === undefined)) return status('', say`In progress`);
  const videos = sources.reduce((sum, source) => sum + source.videos.length, 0);
  const failed = sources.filter(({ error }) => error).length;
  const text = [videoCount(videos), failed && (failed === 1 ? say`1 source with an error` : say`${failed} sources with errors`), seconds(Math.max(...sources.map(({ ms }) => ms)))];
  return status(videos ? (failed ? 'warning' : 'ok') : failed ? 'error' : '', text.filter(Boolean).map(tr).join(', '));
}

function sourceRow({ source, ms, cached, error, videos }) {
  const time = ms === undefined ? '' : cached ? say`already in memory` : seconds(ms);
  const found = ms === undefined ? status('', say`In progress`) : status(error ? 'error' : videos.length ? 'ok' : '', `${tr(error ?? videoCount(videos.length))}, ${tr(time)}`);
  return element('li', {}, element('div', { className: 'card-head' }, element('b', { textContent: source }), found),
    ...videos.map(({ name, details }) => element('small', { className: 'details' }, element('span', { textContent: name || tr(say`Video`) }), `\n${details}`)));
}
