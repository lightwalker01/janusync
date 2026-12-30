import { element, tr } from './dom.js';
import { say } from './i18n.js';

const CONFIRM_TIME = 4000;

/** Link personali: uno per dispositivo, così se ne può revocare uno senza rifare gli altri. */
export function keyCard({ id, name, links }, onlyOne, revoke) {
  // La chiave resta nascosta, così non finisce negli screenshot.
  const code = element('code', { textContent: links.addon.replace(/\/[0-9a-f]{40}\//, '/••••••/') });
  return element('article', { className: 'card' },
    element('div', { className: 'card-head' }, element('h2', { textContent: name }), !onlyOne && revokeButton(name, () => revoke(id))),
    code,
    element('div', { className: 'row' }, copyButton(say`Copy addon`, links.addon, code), copyButton(say`Copy plugin`, links.plugin, code)));
}

/** Chiede conferma con un secondo tocco: le app con quel link smettono di funzionare. */
function revokeButton(name, revoke) {
  const button = element('button', { className: 'button', type: 'button' });
  const draw = (confirm) => {
    button.classList.toggle('danger', confirm);
    button.textContent = tr(confirm ? say`Confirm revoke` : say`Revoke`);
    button.ariaLabel = tr(confirm ? say`Confirm revoke` : say`Revoke the ${name} link`);
  };
  let timer;
  button.onclick = () => {
    clearTimeout(timer);
    if (button.classList.contains('danger')) return revoke();
    draw(true);
    timer = setTimeout(draw, CONFIRM_TIME, false);
  };
  draw(false);
  return button;
}

export function copyButton(label, text, code) {
  const button = element('button', { className: 'button', type: 'button', textContent: label });
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = tr(say`Copied`);
      setTimeout(() => { button.textContent = tr(label); }, 2000);
    } catch {
      // Senza HTTPS il browser vieta la copia: si mostra il link intero, già selezionato.
      code.textContent = text;
      getSelection().selectAllChildren(code);
      button.textContent = tr(say`Copy the selected text`);
    }
  };
  return button;
}
