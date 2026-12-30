import { element, language, status } from './dom.js';
import { say } from './i18n.js';

const SERVICE = { up: ['ok', say`Responding`], down: ['warning', say`Not responding`], unset: ['', say`Not configured`] };

/** Per esempio "3 days": l'unità più grande che non sia zero. */
function duration(time) {
  const [unit, size] = [['day', 86_400], ['hour', 3600], ['minute', 60]].find(([, length]) => time >= length) ?? ['second', 1];
  return new Intl.NumberFormat(language, { style: 'unit', unit, unitDisplay: 'long' }).format(Math.floor(time / size));
}

/** Stato del server, senza nulla di riservato: lo vede chiunque apra la pagina. */
export function serverStatus({ version, uptime, sources, easyproxy, tmdb, checkedAt, problem }) {
  const time = new Date(checkedAt).toLocaleTimeString(language, { hour: '2-digit', minute: '2-digit' });
  const rows = [
    [say`Version`, element('code', { textContent: version })],
    [say`Running for`, duration(uptime)],
    [say`Active sources`, say`${sources.active} of ${sources.total}`],
    ['EasyProxy', status(...SERVICE[easyproxy])],
    ['TMDB', status(...SERVICE[tmdb])],
  ];
  return [
    title(problem ? 'warning' : 'ok', problem ? say`Needs attention` : say`Up and running`),
    problem && element('p', { textContent: problem }),
    element('p', { className: 'muted', textContent: say`Checked at ${time}` }),
    element('dl', {}, ...rows.map(([name, value]) => element('div', {}, element('dt', { textContent: name }), element('dd', {}, value)))),
  ].filter(Boolean);
}

export const title = (state, text) => element('h1', {}, status(state, text));
