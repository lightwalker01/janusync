import { api, send } from './api.js';
import { credentialCards, showChecks } from './credentials.js';
import { $, element, speak, status, tr } from './dom.js';
import { say, textOf } from './i18n.js';
import { keyCard } from './links.js';
import { watchLog } from './log.js';
import { drawSearches } from './searches.js';
import { sourceList } from './settings.js';
import { serverStatus, title } from './status.js';
import { retryTitle, titleTest } from './title.js';

const SECTIONS = ['titles', 'sources', 'links', 'credentials', 'searches', 'log'];
let current = null; // ultimo stato ricevuto dal server, solo dopo l'accesso
let picked = ''; // fonte di cui si vede il dettaglio
let saving = Promise.resolve();
let hiding;

/** Mostra ciò che indica l'indirizzo: lo stato, aperto a tutti, oppure una sezione dell'amministrazione. */
async function route() {
  const section = SECTIONS.find((name) => `#${name}` === location.hash);
  if (section && !current) {
    const state = await api('state').catch((error) => { if (error.status !== 401) report('error', textOf(error)); });
    if (!state) return lock();
    draw(state);
  }
  toggleMenu(false);
  $('home').hidden = Boolean(section);
  $('admin').hidden = !section;
  watchLog(section === 'log');
  if (!section) return ask(false);
  for (const name of SECTIONS) $(name).hidden = name !== section;
  for (const link of $('nav').querySelectorAll('a')) link.ariaCurrent = link.hash === `#${section}` ? 'page' : null;
  scrollTo(0, 0);
  $(section).querySelector('h1').focus({ preventScroll: true });
  if (section === 'credentials') readChecks();
  if (section === 'searches') readSearches();
}

/** Chiede la password lì dove c'era il pulsante. L'indirizzo resta: dopo l'accesso si arriva dove si voleva andare. */
function lock() {
  current = null;
  watchLog(false);
  $('admin').hidden = true;
  $('home').hidden = false;
  ask(true);
}

function ask(open) {
  $('enter').hidden = open;
  $('login').hidden = !open;
  $('login-error').hidden = true;
  if (open) $('login').elements.password.focus();
}

function toggleMenu(open) {
  $('nav').classList.toggle('open', open);
  $('menu').setAttribute('aria-expanded', open);
  $('menu').textContent = tr(open ? say`Close` : say`Menu`);
}

/** Disegna fonti, link e credenziali. `focus` è il comando appena usato: ridisegnando non si perde il punto. */
function draw(state, focus) {
  current = state;
  $('language').replaceChildren(...Object.entries(state.languages).map(([value, name]) => element('option', { value, textContent: name, selected: value === state.language })));
  $('source-list').replaceChildren(...sourceList(state, {
    picked,
    pick: (id) => {
      picked = id;
      draw(current, `${id}-pick`);
      $('source-list').lastElementChild.scrollIntoView({ block: 'nearest' }); // sul telefono il dettaglio sta sotto l'elenco
    },
    save: (change, options) => save(() => send('settings', 'PUT', change(current)), options),
  }));
  $('keys').replaceChildren(...state.keys.map((key) => keyCard(key, state.keys.length === 1, (id) => save(() => send(`keys/${id}`, 'DELETE')))));
  $('name-form').elements.name.value = state.appName;
  $('credential-list').replaceChildren(...credentialCards(state.credentials, async (id, values) => {
    const saved = await save(() => send(`credentials/${id}`, values ? 'PUT' : 'DELETE', values), { focus: `${id}-edit`, keep: true });
    if (saved) readChecks();
  }));
  const again = focus && document.querySelector(`[data-key="${focus}"]`);
  if (again) (again.disabled ? again.parentElement.querySelector(':enabled') : again)?.focus({ preventScroll: true });
}

/**
 * Salva una modifica alla volta e mostra l'esito. Se non riesce la pagina torna allo stato vero,
 * tranne con `keep`: chi ha scritto un indirizzo sbagliato deve poterlo correggere.
 */
function save(work, { focus, keep } = {}) {
  saving = saving.then(async () => {
    try {
      draw(await work(), focus);
      report('ok', say`Saved`);
      return true;
    } catch (error) {
      if (current && !keep) draw(current, focus);
      report('error', textOf(error));
      return false;
    }
  });
  return saving;
}

/** Messaggio in fondo allo schermo: si vede da qualunque punto della pagina. */
function report(state, text) {
  clearTimeout(hiding);
  $('report').replaceChildren(status(state, text));
  $('report').hidden = false;
  hiding = setTimeout(() => { $('report').hidden = true; }, state === 'ok' ? 2000 : 8000);
}

/** Chiede se EasyProxy e TMDB accettano le credenziali appena mostrate. */
async function readChecks() {
  const { credentials } = current;
  try {
    const checks = await api('checks');
    if (current?.credentials === credentials) showChecks($('credential-list'), credentials, checks);
  } catch (error) {
    report('error', textOf(error));
  }
}

async function readSearches() {
  try {
    drawSearches($('search-list'), (await api('searches')).searches, (search) => {
      location.hash = 'titles';
      retryTitle(search, current.sources);
    });
  } catch (error) {
    report('error', textOf(error));
  }
}

async function readStatus() {
  $('status').replaceChildren(...await api('status').then(serverStatus, (error) => [title('error', textOf(error))]));
}

$('login').onsubmit = async (event) => {
  event.preventDefault();
  const { password } = event.target.elements;
  $('login-error').hidden = true;
  try {
    await send('login', 'POST', { password: password.value.trim() });
    event.target.reset();
    await route();
  } catch (error) {
    $('login-error').textContent = tr(textOf(error));
    $('login-error').hidden = false;
  }
};

$('key-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  if (await save(() => send('keys', 'POST', { name: form.elements.name.value }))) form.reset();
};

$('name-form').onsubmit = (event) => {
  event.preventDefault();
  save(() => send('name', 'PUT', { name: event.target.elements.name.value }), { keep: true });
};

$('searches-refresh').onclick = readSearches;

$('language').onchange = async ({ target }) => {
  if (await save(() => send('language', 'PUT', { language: target.value }))) location.reload();
};

$('logout').onclick = async () => {
  await api('logout', { method: 'POST' }).catch(() => {});
  location.replace('/');
};

$('menu').onclick = () => toggleMenu(!$('nav').classList.contains('open'));
addEventListener('janusync:locked', lock);
addEventListener('hashchange', () => { route(); if (!$('home').hidden) readStatus(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('home').hidden) readStatus(); });

speak((await api('language').catch(() => ({}))).language ?? 'en');
$('status').replaceChildren(title('', say`Checking`));
titleTest(() => current.sources);
readStatus();
route();
