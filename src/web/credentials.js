import { confirmButton, element, keyed, status } from './dom.js';
import { say } from './i18n.js';

const secret = { type: 'password', autocomplete: 'new-password' }; // il browser non deve proporre la password della pagina
const web = { type: 'url', inputMode: 'url', autocapitalize: 'none', spellcheck: false, autocomplete: 'off' };
const KINDS = {
  easyproxy: {
    name: 'EasyProxy', what: say`Address and password`, use: say`For GanDual, and to watch VixSrc away from home.`,
    fields: [
      { name: 'url', label: say`Address used by the players`, placeholder: 'https://easyproxy.example', required: true, ...web },
      { name: 'internal', label: say`Address used by JanuSync, if different`, placeholder: 'http://easyproxy:7860', ...web },
      { name: 'password', label: say`EasyProxy password`, keep: say`EasyProxy password (empty: keep the saved one)`, ...secret },
    ],
  },
  tmdb: { name: 'TMDB', what: say`API key`, use: say`To recognise titles. It is free: themoviedb.org, Settings, API.`, fields: [{ name: 'value', label: say`API key`, required: true, ...secret }] },
  altadefinizione: { name: 'Altadefinizione', what: say`Account cookie`, use: say`From your own account on the site.`, fields: [{ name: 'value', label: say`Account cookie`, required: true, ...secret }] },
};

/**
 * Una scheda per servizio. Un valore salvato si può solo sostituire o togliere.
 * @param {(id: string, values?: object) => void} save senza `values` la credenziale si toglie
 */
export const credentialCards = (credentials, save) => credentials.map((credential) => {
  const { id, set, variable, url, internal } = credential;
  const { name, what, use } = KINDS[id];
  const check = element('span', {}, set ? status('', say`Checking`) : status('', say`Not set`));
  check.dataset.check = id;
  const card = element('article', { className: 'card' }, element('div', {}, element('div', { className: 'card-head' }, element('h2', { textContent: name }), check), element('small', { textContent: use })));
  const show = (...parts) => { while (card.children.length > 1) card.lastChild.remove(); card.append(...parts); };
  const form = () => credentialForm(credential, (values) => save(id, values), set && summary);
  function summary(focus) {
    const edit = keyed(`${id}-edit`, element('button', { className: 'button', type: 'button', textContent: say`Replace`, ariaLabel: say`Replace ${name}`, onclick: () => { show(form()); card.querySelector('input').focus(); } }));
    show(element('div', { className: 'saved' },
      element('div', {}, element('b', { textContent: what }), element('small', { className: 'details', textContent: [url, internal].filter(Boolean).join('\n') }),
        element('small', { textContent: variable ? say`Set outside JanuSync, with ${variable}: change it there.` : say`Saved` })),
      !variable && element('div', { className: 'row' }, confirmButton({ text: say`Remove`, label: say`Remove ${name}`, confirm: say`Confirm removal` }, () => save(id)), edit)));
    if (focus) edit.focus();
  }
  if (set) summary();
  else show(form());
  return card;
});

function credentialForm({ id, set, ...current }, save, cancel) {
  const inputs = KINDS[id].fields.map(({ label, keep, ...field }, index) => {
    const input = element('input', { ...field, value: current[field.name] ?? '' });
    return element('label', { className: 'field' }, set && keep ? keep : label, index ? input : keyed(`${id}-edit`, input));
  });
  return element('form', { className: 'stack', onsubmit: (event) => { event.preventDefault(); save(Object.fromEntries(new FormData(event.target))); } }, ...inputs,
    element('div', { className: 'row' }, element('button', { className: 'button', textContent: say`Save` }),
      cancel && element('button', { className: 'button', type: 'button', textContent: say`Cancel`, onclick: () => cancel(true) })));
}

/** Scrive l'esito dei controlli senza ridisegnare le schede, così non si perde ciò che si sta scrivendo. */
export function showChecks(list, credentials, checks) {
  for (const { id, set } of credentials.filter((credential) => credential.set)) {
    const { state, error } = checks[id] ?? {}; // il cookie non si può controllare senza cercare un titolo
    const text = { up: status('ok', say`Accepted`), down: status('error', error) }[state] ?? status('ok', say`Set`);
    list.querySelector(`[data-check=${id}]`)?.replaceChildren(text);
  }
}
