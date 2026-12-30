import { element } from './dom.js';

const CONFIRM_TIME = 4000;

/** Link personali: uno per dispositivo, così se ne può revocare uno senza rifare gli altri. */
export function keyCard({ id, name, links }, onlyOne, revoke) {
  return element('article', { className: 'card' },
    element('div', { className: 'card-head' }, element('h3', { textContent: name }), !onlyOne && revokeButton(name, () => revoke(id))),
    linkRow('Addon', 'Stremio e Nuvio', links.addon),
    linkRow('Plugin', 'Solo Nuvio completo: ogni fonte compare appena risponde', links.plugin));
}

function linkRow(name, used, link) {
  // La chiave resta nascosta, così non finisce negli screenshot.
  const code = element('code', { textContent: link.replace(/\/[0-9a-f]{40}\//, '/••••••/') });
  return element('div', { className: 'part' },
    element('div', {}, element('b', { textContent: name }), element('small', { textContent: used })), code,
    element('div', {}, copyButton('Copia link', link, code)));
}

/** Chiede conferma con un secondo tocco: le app con quel link smettono di funzionare. */
function revokeButton(name, revoke) {
  const button = element('button', { className: 'button small', type: 'button', textContent: 'Revoca', ariaLabel: `Revoca il link ${name}` });
  let timer;
  button.onclick = () => {
    clearTimeout(timer);
    if (button.classList.contains('danger')) return revoke();
    button.classList.add('danger');
    button.textContent = button.ariaLabel = 'Conferma revoca';
    timer = setTimeout(() => {
      button.classList.remove('danger');
      button.textContent = 'Revoca';
      button.ariaLabel = `Revoca il link ${name}`;
    }, CONFIRM_TIME);
  };
  return button;
}

export function copyButton(label, text, code) {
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
