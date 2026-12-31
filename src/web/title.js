import { api } from './api.js';
import { copyButton } from './copy.js';
import { deviceTest } from './device.js';
import { $, element, seconds, status, tr } from './dom.js';
import { say, textOf } from './i18n.js';
import { prepareTitle } from './prepare.js';

let latest = 0; // le risposte di una prova superata si ignorano

/** Cerca un titolo e lo prova su ogni fonte attiva. @param {() => object[]} sources elenco aggiornato delle fonti */
export function titleTest(sources) {
  $('search-form').onsubmit = async (event) => {
    event.preventDefault();
    const { q } = event.target.elements;
    const run = ++latest;
    q.blur();
    $('episode-form').hidden = true;
    $('found').replaceChildren();
    $('results').replaceChildren();
    $('search-status').textContent = tr(say`Searching`);
    try {
      const { titles } = await api(`titles?q=${encodeURIComponent(q.value)}`);
      if (run !== latest) return;
      $('search-status').textContent = titles.length ? '' : tr(say`No title found.`);
      $('found').replaceChildren(...titles.map((title) => {
        const button = element('button', { type: 'button', onclick: () => choose(title, button, sources) }, element('b', { textContent: title.name }),
          element('span', { textContent: [tr(title.type === 'movie' ? say`Movie` : say`Series`), title.year].filter(Boolean).join(', ') }));
        return element('li', {}, button);
      }));
    } catch (error) {
      if (run === latest) $('search-status').textContent = tr(textOf(error));
    }
  };
}

/** Ripete una delle ultime ricerche. */
export function retryTitle({ name, path }, sources) {
  $('search-form').reset();
  $('episode-form').hidden = true;
  $('found').replaceChildren();
  $('search-status').textContent = name;
  tryAll(path, sources);
}

function choose(title, button, sources) {
  for (const other of $('found').querySelectorAll('button')) other.setAttribute('aria-pressed', other === button);
  $('episode-form').hidden = title.type !== 'tv';
  $('results').replaceChildren();
  latest++;
  if (title.type === 'movie') return tryAll(`movie/${title.id}`, sources());
  $('episode-form').onsubmit = (event) => {
    event.preventDefault();
    const { season, episode } = event.target.elements;
    tryAll(`tv/${title.id}/${Number(season.value)}/${Number(episode.value)}`, sources());
  };
}

function tryAll(path, sources) {
  const run = ++latest;
  const active = sources.filter((source) => source.active);
  if (!active.length) return $('results').replaceChildren(status('warning', say`No source is active: turn one on in Sources.`));
  $('results').replaceChildren(...active.map((source) => {
    const card = element('article', { className: 'card' });
    const draw = (outcome, ...rows) => run === latest && card.replaceChildren(
      element('div', { className: 'card-head' }, element('h2', { textContent: source.name }), outcome), ...rows.filter(Boolean));
    draw(status('', say`In progress`));
    api(`test/${source.id}/${path}`).then((result) => draw(...outcome(result, `${source.id}/${path}`)), (error) => draw(status('error', textOf(error))));
    return card;
  }));
}

/** Esito di una fonte, seguito dai suoi video. */
function outcome({ ms, error, notes, videos }, path) {
  const time = seconds(ms);
  if (error) return [status('error', `${error}, ${time}`)];
  const rows = videos.map(videoRow);
  // Dopo la preparazione cambia solo lo stato scritto accanto a ogni video.
  const refresh = async () => (await api(`test/${path}`)).videos
    .forEach(({ details }, index) => rows[index]?.querySelector('.details').replaceChildren(details));
  const found = rows.length ? say`Found` : notes.length ? say`No video offered` : say`Not found`;
  return [
    status(rows.length ? 'ok' : '', `${tr(found)}, ${time}`), ...rows,
    videos.some(({ dual }) => dual) && prepareTitle(path, refresh),
    notes.length > 0 && element('small', { className: 'details', textContent: notes.join('\n') }),
  ];
}

function videoRow({ name, details, url, checks, ...video }) {
  const code = element('code');
  return element('div', { className: 'video' },
    element('b', { textContent: name }),
    element('small', { className: 'details', textContent: details }),
    checks.length > 0 && element('ul', { className: 'checks' }, ...checks.map((check) => element('li', {},
      status(check.ok ? 'ok' : 'error', check.ok ? say`${check.name}: opens` : say`${check.name}: does not open`),
      element('small', { textContent: check.ok ? check.used : say`${check.used}. It stops here: ${check.reason}` })))),
    element('div', { className: 'row' }, copyButton(say`Copy video link`, url, code)), code, deviceTest({ url, ...video }));
}
