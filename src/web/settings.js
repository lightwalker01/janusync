import { element, keyed, status } from './dom.js';
import { say } from './i18n.js';

/** Solo ciò che si può cambiare: il resto lo decide il server. */
const chosen = ({ id, enabled, site, usual, direct }) => ({ id, enabled, direct, ...(site !== usual && { site }) });

/**
 * Elenco delle fonti e, accanto, il dettaglio di quella scelta. Ogni modifica si salva da sola.
 * @param {(change: (state: object) => object, options?: object) => void} save `change` riceve lo stato più recente,
 *   così due modifiche ravvicinate non si annullano, e restituisce le impostazioni da salvare
 */
export function sourceList({ sources, showOriginal, checkAudio }, { picked, pick, save }) {
  const set = (values, options) => save((state) => ({ showOriginal: state.showOriginal, checkAudio: state.checkAudio, sources: state.sources.map(chosen), ...values(state) }), options);
  const change = (alter, options) => set((state) => ({ sources: alter(state.sources).map(chosen) }), options);
  const edit = (id, values, options) => change((list) => list.map((source) => (source.id === id ? { ...source, ...values } : source)), options);
  const move = (id, by) => (focus) => change((list) => {
    const from = list.findIndex((source) => source.id === id);
    const next = list.toSpliced(from, 1);
    next.splice(Math.max(0, from + by), 0, list[from]);
    return next;
  }, { focus });
  const current = sources.find(({ id }) => id === picked) ?? sources[0];
  return [
    element('div', { className: 'stack' },
      element('ol', { className: 'card sources' }, ...sources.map((source, index) => sourceRow(source, {
        current: source === current,
        pick: () => pick(source.id),
        toggle: (enabled, focus) => edit(source.id, { enabled }, { focus }),
        up: index > 0 && move(source.id, -1),
        down: index < sources.length - 1 && move(source.id, 1),
      }))),
      switchRow('originals', say`Show original versions`, say`Videos without Italian audio, marked "original".`, showOriginal,
        (value, focus) => set(() => ({ showOriginal: value }), { focus })),
      switchRow('check-audio', say`Check the Italian audio`, say`GanDual tries a few parts of it and warns if some are missing. Turn it off if searches become slow.`, checkAudio,
        (value, focus) => set(() => ({ checkAudio: value }), { focus }))),
    sourceDetail(current, (values, options) => edit(current.id, values, options)),
  ];
}

function sourceRow({ id, name, description, enabled, missing }, { current, pick, toggle, up, down }) {
  const row = element('li', {},
    keyed(`${id}-enabled`, toggleSwitch(enabled, toggle), name),
    keyed(`${id}-pick`, element('button', { className: 'pick', type: 'button', onclick: pick }, element('b', { textContent: name }), element('small', { textContent: description }))),
    !enabled ? status('', say`Off`) : missing ? status('warning', missing) : status('ok', say`Active`),
    element('div', { className: 'moves' }, moveButton(`${id}-up`, say`Move ${name} up`, '↑', up), moveButton(`${id}-down`, say`Move ${name} down`, '↓', down)));
  row.ariaCurrent = current;
  return row;
}

function sourceDetail({ id, name, description, enabled, missing, site, usual, siteFixed, direct, canRelay }, edit) {
  return element('section', { className: 'card' },
    element('div', {}, element('h2', { textContent: name }), element('small', { textContent: description })),
    enabled && missing && status('warning', missing),
    missing && element('a', { href: '#credentials', textContent: say`Go to Credentials` }),
    siteFixed ? element('p', { className: 'muted', textContent: say`EasyProxy knows the site, so it cannot be changed here. The video always goes through it.` })
      : siteForm(id, site, usual, (value) => edit({ site: value }, { focus: `${id}-site`, keep: true })),
    canRelay && switchRow(`${id}-relay`, say`Go through EasyProxy`, say`Needed away from home. When off, the video opens only on devices with the same public IP as the server.`, !direct,
      (value, focus) => edit({ direct: !value }, { focus })));
}

function toggleSwitch(checked, change) {
  const input = element('input', { type: 'checkbox', className: 'switch', checked, onchange: () => change(input.checked, input.dataset.key) });
  input.setAttribute('role', 'switch');
  return input;
}

const switchRow = (key, name, text, checked, change) => element('label', { className: 'switch-row' },
  element('span', {}, element('b', { textContent: name }), element('small', { textContent: text })), keyed(key, toggleSwitch(checked, change)));

const moveButton = (key, label, text, move) => keyed(key,
  element('button', { className: 'button icon', type: 'button', textContent: text, ariaLabel: label, disabled: !move, onclick: () => move(key) }));

function siteForm(id, site, usual, change) {
  const host = (address) => address.replace('https://', '');
  const input = keyed(`${id}-site`, element('input', { name: 'site', value: host(site), inputMode: 'url', autocapitalize: 'none', autocomplete: 'off', spellcheck: false, placeholder: host(usual) }));
  return element('form', { className: 'row', onsubmit: (event) => { event.preventDefault(); change(input.value); } },
    element('label', { className: 'field grow' }, say`Site address`, input),
    element('button', { className: 'button', textContent: say`Save` }),
    site !== usual && element('button', { className: 'button', type: 'button', textContent: say`Default`, onclick: () => change('') }));
}
