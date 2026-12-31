import { element, language, seconds, status, tr } from './dom.js';
import { say } from './i18n.js';

const two = (number) => String(number).padStart(2, '0');

/** Le ultime ricerche in tabella, una riga per fonte. */
export function searchTable(searches) {
  if (!searches.length) return element('p', { className: 'muted', textContent: say`No searches yet: open a title in the app, or use Try a title.` });
  const head = [say`Time`, say`Title`, say`Source`, say`Result`].map((textContent) => element('th', { scope: 'col', textContent }));
  return element('table', {}, element('thead', {}, element('tr', {}, ...head)), element('tbody', {}, ...searches.map(row)));
}

function row({ at, title, path, season, episode, source, ms, videos, error }) {
  const time = new Date(at);
  const today = time.toDateString() === new Date().toDateString();
  const when = time.toLocaleString(language, { hour: '2-digit', minute: '2-digit', ...(!today && { day: 'numeric', month: 'short' }) });
  const name = [title ?? path, season !== undefined && title && `${season}x${two(episode)}`].filter(Boolean).join(' ');
  const found = error ?? (videos === 1 ? say`1 video` : videos ? say`${videos} videos` : say`Not found`);
  return element('tr', {}, element('td', { textContent: when }), element('th', { scope: 'row', textContent: name }), element('td', { textContent: source }),
    element('td', {}, status(error ? 'error' : videos ? 'ok' : '', `${tr(found)}, ${seconds(ms)}`)));
}
