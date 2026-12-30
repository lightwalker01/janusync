import { deviceTest } from './device.js';
import { element, status } from './dom.js';
import { prepareTitle } from './prepare.js';

const $ = (id) => document.getElementById(id);
const seconds = (ms) => `${(ms / 1000).toFixed(1).replace('.', ',')} s`;
let sources = [];
let latest = 0; // le risposte di una prova superata si ignorano

async function api(path, options) {
  let response;
  try {
    response = await fetch(`/api/${path}`, options);
  } catch {
    throw new Error('JanuSync non risponde.');
  }
  const data = await response.json().catch(() => ({ error: `Risposta non valida (${response.status}).` }));
  if (response.status === 401 && path !== 'login') show(false);
  if (!response.ok) throw new Error(data.error);
  return data;
}

function show(inside) {
  $('login').hidden = inside;
  $('home').hidden = $('logout').hidden = !inside;
}

async function start() {
  const state = await api('state');
  sources = state.sources;
  $('links').replaceChildren(
    linkCard('Addon', 'Stremio e Nuvio', state.links.addon),
    linkCard('Plugin', 'Solo Nuvio completo: ogni fonte compare appena risponde', state.links.plugin),
  );
  show(true);
}

function linkCard(name, used, link) {
  // La chiave resta nascosta, così non finisce negli screenshot.
  const code = element('code', { textContent: link.replace(/\/[0-9a-f]{40}\//, '/••••••/') });
  return element('div', { className: 'card' },
    element('div', {}, element('h3', { textContent: name }), element('small', { textContent: used })), code, copyButton('Copia link', link, code));
}

function copyButton(label, text, code) {
  const button = element('button', { className: 'button', type: 'button', textContent: label });
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = 'Copiato';
      setTimeout(() => { button.textContent = label; }, 2000);
    } catch {
      // Senza HTTPS il browser vieta la copia: si mostra il link intero, già selezionato.
      code.textContent = text;
      getSelection().selectAllChildren(code);
      button.textContent = 'Copia il testo selezionato';
    }
  };
  return button;
}

function choose(title, button) {
  for (const other of $('titles').querySelectorAll('button')) other.setAttribute('aria-pressed', other === button);
  $('episode-form').hidden = title.type !== 'tv';
  $('results').replaceChildren();
  latest++;
  if (title.type === 'movie') return test(`movie/${title.id}`);
  $('episode-form').onsubmit = (event) => {
    event.preventDefault();
    const { season, episode } = event.target.elements;
    test(`tv/${title.id}/${Number(season.value)}/${Number(episode.value)}`);
  };
}

function test(path) {
  const run = ++latest;
  $('results').replaceChildren(...sources.map((source) => {
    const card = element('article', { className: 'card' });
    const draw = (outcome, ...rows) => run === latest && card.replaceChildren(
      element('div', { className: 'card-head' }, element('h3', { textContent: source.name }), outcome), ...rows.filter(Boolean));
    draw(status('', 'In corso'));
    api(`test/${source.id}/${path}`).then(({ ms, error, notes, videos }) => {
      if (error) draw(status('error', `${error}, ${seconds(ms)}`));
      else {
        const rows = videos.map(videoRow);
        // Dopo la preparazione cambia solo lo stato scritto accanto a ogni video.
        const refresh = async () => (await api(`test/${source.id}/${path}`)).videos
          .forEach(({ details }, index) => rows[index]?.querySelector('.details').replaceChildren(details));
        const outcome = rows.length ? 'Trovato' : notes.length ? 'Nessun video proposto' : 'Non trovato';
        draw(status(rows.length ? 'ok' : '', `${outcome}, ${seconds(ms)}`), ...rows,
          videos.some(({ dual }) => dual) && prepareTitle(`${source.id}/${path}`, api, refresh),
          notes.length && element('small', { className: 'details', textContent: notes.join('\n') }));
      }
    }).catch((error) => draw(status('error', error.message)));
    return card;
  }));
}

function videoRow({ name, details, url, checks, ...video }) {
  const code = element('code');
  return element('div', { className: 'video' },
    element('b', { textContent: name }),
    element('small', { className: 'details', textContent: details }),
    checks.length && element('ul', { className: 'checks' }, ...checks.map((check) => element('li', {},
      status(check.ok ? 'ok' : 'error', `${check.name}: ${check.ok ? 'si apre' : 'non si apre'}`),
      element('small', { textContent: check.ok ? check.used : `${check.used}. Si ferma qui: ${check.reason}` })))),
    element('div', { className: 'row' }, copyButton('Copia link del video', url, code)), code, deviceTest({ url, ...video }));
}

$('login-form').onsubmit = async (event) => {
  event.preventDefault();
  const { password } = event.target.elements;
  $('login-error').hidden = true;
  try {
    await api('login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: password.value.trim() }) });
    event.target.reset();
    await start();
  } catch (error) {
    $('login-error').textContent = error.message;
    $('login-error').hidden = false;
  }
};

$('logout').onclick = async () => {
  await api('logout', { method: 'POST' }).catch(() => {});
  location.reload();
};

$('search-form').onsubmit = async (event) => {
  event.preventDefault();
  const { q } = event.target.elements;
  q.blur();
  latest++;
  $('episode-form').hidden = true;
  $('titles').replaceChildren();
  $('results').replaceChildren();
  $('search-status').textContent = 'Ricerca in corso';
  try {
    const { titles } = await api(`titles?q=${encodeURIComponent(q.value)}`);
    $('search-status').textContent = titles.length ? '' : 'Nessun titolo trovato.';
    $('titles').replaceChildren(...titles.map((title) => {
      const button = element('button', { type: 'button' }, element('b', { textContent: title.name }),
        element('span', { textContent: [title.type === 'movie' ? 'Film' : 'Serie', title.year].filter(Boolean).join(', ') }));
      button.onclick = () => choose(title, button);
      return element('li', {}, button);
    }));
  } catch (error) {
    $('search-status').textContent = error.message;
  }
};

start().catch(() => show(false));
