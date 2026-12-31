import { element, tr } from './dom.js';
import { say } from './i18n.js';

/** Copia negli appunti. Senza HTTPS, come nella rete di casa, il browser ammette solo il metodo vecchio. */
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = element('textarea', { value: text, readOnly: true, className: 'outside' });
    const { activeElement } = document;
    document.body.append(area);
    area.select();
    const done = document.execCommand('copy');
    area.remove();
    activeElement?.focus({ preventScroll: true });
    return done;
  }
}

/**
 * @param {string|(() => string)} text
 * @param {HTMLElement} [code] dove mostrare il testo, già selezionato, se neanche così si può copiare
 */
export function copyButton(label, text, code) {
  const button = element('button', { className: 'button', type: 'button', textContent: label });
  button.onclick = async () => {
    const wanted = typeof text === 'function' ? text() : text;
    const done = await copy(wanted);
    if (!done && code) {
      code.textContent = wanted;
      getSelection().selectAllChildren(code);
    }
    button.textContent = tr(done ? say`Copied` : code ? say`Copy the selected text` : say`Copy not allowed by the browser`);
    if (done || !code) setTimeout(() => { button.textContent = tr(label); }, 2000);
  };
  return button;
}
