import { decimal, Message, say, translate } from './i18n.js';

export const $ = (id) => document.getElementById(id);
export let language = 'en';
export const tr = (text) => (text instanceof Message ? translate(text, language) : text);
export const seconds = (ms) => `${decimal(ms / 1000, language)} s`;

/** Crea un elemento. Le frasi `say` si traducono qui, sia nelle proprietà sia fra i figli. */
export function element(tag, properties = {}, ...children) {
  const translated = Object.entries(properties).map(([name, value]) => [name, tr(value)]);
  const node = Object.assign(document.createElement(tag), Object.fromEntries(translated));
  node.append(...children.filter(Boolean).map(tr));
  return node;
}

const CONFIRM_TIME = 4000;

/** Pulsante per ciò che non si può annullare: chiede conferma con un secondo tocco. */
export function confirmButton({ text, label, confirm }, action) {
  const button = element('button', { className: 'button', type: 'button' });
  const draw = (asking) => {
    button.classList.toggle('danger', asking);
    button.textContent = tr(asking ? confirm : text);
    button.ariaLabel = tr(asking ? confirm : label);
  };
  let timer;
  button.onclick = () => {
    clearTimeout(timer);
    if (button.classList.contains('danger')) return action();
    draw(true);
    timer = setTimeout(draw, CONFIRM_TIME, false);
  };
  draw(false);
  return button;
}

/** `key` ritrova il comando dopo che la pagina è stata ridisegnata. */
export function keyed(key, node, label) {
  node.dataset.key = key;
  if (label) node.ariaLabel = label;
  return node;
}

export const status = (state, text) => element('span', { className: `status ${state}` }, element('span', { textContent: text }));

/** Traduce i testi già scritti nella pagina: la frase inglese è la chiave. Si chiama una volta sola. */
export function speak(chosen) {
  language = document.documentElement.lang = chosen;
  const inLanguage = (text) => tr(say([text.trim()]));
  const texts = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (texts.nextNode()) if (texts.currentNode.data.trim()) texts.currentNode.data = inLanguage(texts.currentNode.data);
  for (const name of ['placeholder', 'aria-label']) {
    for (const node of document.querySelectorAll(`[${name}]`)) node.setAttribute(name, inLanguage(node.getAttribute(name)));
  }
}
