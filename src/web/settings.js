import { element, status } from './dom.js';

/** Solo ciò che si può cambiare: il resto lo decide il server. */
const chosen = ({ id, enabled, site, usual, relay }) => ({ id, enabled, ...(site !== usual && { site }), ...(relay === false && { direct: true }) });

/**
 * Elenco delle fonti. Ogni modifica si salva da sola.
 * @param {(change: (state: object) => object, options?: object) => void} save `change` riceve lo stato più recente,
 *   così due modifiche ravvicinate non si annullano, e restituisce le impostazioni da salvare
 */
export function sourceList({ sources, showOriginal }, save) {
  const change = (alter, options) => save((state) => ({ showOriginal: state.showOriginal, sources: alter(state.sources).map(chosen) }), options);
  const edit = (id, values, options) => change((list) => list.map((source) => (source.id === id ? { ...source, ...values } : source)), options);
  const move = (id, by, focus) => change((list) => {
    const from = list.findIndex((source) => source.id === id);
    const next = list.toSpliced(from, 1);
    next.splice(Math.max(0, from + by), 0, list[from]);
    return next;
  }, { focus });
  return [
    element('ol', { className: 'sources' }, ...sources.map((source, index) => sourceRow(source, {
      edit: (values, options) => edit(source.id, values, options),
      up: index > 0 && ((focus) => move(source.id, -1, focus)),
      down: index < sources.length - 1 && ((focus) => move(source.id, 1, focus)),
    }))),
    switchRow('originals', 'Mostra le versioni originali', 'Video senza audio italiano, segnalati con "originale".', showOriginal,
      (value, focus) => save((state) => ({ showOriginal: value, sources: state.sources.map(chosen) }), { focus })),
  ];
}

function sourceRow(source, { edit, up, down }) {
  const { id, name, description, enabled, missing, site, usual, siteFixed, relay } = source;
  return element('li', { className: 'card' },
    element('div', { className: 'source' },
      switchRow(`${id}-enabled`, name, description, enabled, (value, focus) => edit({ enabled: value }, { focus })),
      element('div', { className: 'moves' }, moveButton(`${id}-up`, `Sposta ${name} più in alto`, '↑', up), moveButton(`${id}-down`, `Sposta ${name} più in basso`, '↓', down))),
    enabled && missing && status('warning', `Non attiva. ${missing}`),
    relay !== null && switchRow(`${id}-relay`, 'Passa da EasyProxy', 'Serve fuori casa. Se è spento, il video si apre solo dai dispositivi con lo stesso IP pubblico del server.', relay, (value, focus) => edit({ relay: value }, { focus })),
    !siteFixed && siteForm(id, site, usual, (value) => edit({ site: value }, { focus: `${id}-site`, keep: true })));
}

function switchRow(key, name, text, checked, change) {
  const input = element('input', { type: 'checkbox', className: 'switch', checked, onchange: () => change(input.checked, key) });
  input.setAttribute('role', 'switch');
  input.dataset.key = key;
  return element('label', { className: 'switch-row' }, input, element('span', {}, element('b', { textContent: name }), element('small', { textContent: text })));
}

function moveButton(key, label, text, move) {
  const button = element('button', { className: 'button icon', type: 'button', textContent: text, ariaLabel: label, disabled: !move, onclick: () => move(key) });
  button.dataset.key = key;
  return button;
}

/** Il sito si cambia di rado: resta chiuso, a meno che non sia già diverso da quello predefinito. */
function siteForm(id, site, usual, change) {
  const host = (address) => address.replace('https://', '');
  const input = element('input', { name: 'site', value: host(site), inputMode: 'url', autocapitalize: 'none', autocomplete: 'off', spellcheck: false, placeholder: host(usual) });
  input.dataset.key = `${id}-site`;
  const form = element('form', { className: 'row', onsubmit: (event) => { event.preventDefault(); change(input.value); } },
    element('label', { className: 'field grow', textContent: 'Indirizzo del sito' }, input),
    element('button', { className: 'button', textContent: 'Salva' }),
    site !== usual && element('button', { className: 'button', type: 'button', textContent: 'Predefinito', onclick: () => change('') }));
  return element('details', { open: site !== usual }, element('summary', { textContent: `Sito: ${host(site)}` }), form);
}
