import { italian } from './it.js';

// Le frasi nel codice sono in inglese: ogni altra lingua è un file di traduzioni. Se ne manca una, resta l'inglese.
const TEXTS = { en: {}, it: italian };
export const LANGUAGES = { en: 'English', it: 'Italiano' };

/** Frase da tradurre solo quando si mostra: chi la crea non conosce la lingua. */
export class Message {
  constructor(key, values = []) {
    this.key = key;
    this.values = values;
  }

  toString() { return translate(this, 'en'); }
}

/** say`Found ${count} videos` diventa la frase "Found {0} videos". I valori possono essere a loro volta frasi. */
export const say = (parts, ...values) => new Message(parts.reduce((text, part, index) => `${text}{${index - 1}}${part}`), values);

export function translate(text, language) {
  if (!(text instanceof Message)) return String(text ?? '');
  return (TEXTS[language]?.[text.key] ?? text.key).replace(/\{(\d+)\}/g, (_, index) => translate(text.values[index], language));
}

/** JSON con tutte le frasi già nella lingua scelta. */
export const localize = (data, language) => JSON.stringify(data, (_, value) => (value instanceof Message ? translate(value, language) : value));

// Senza Intl: nell'immagine Docker Node conosce solo l'inglese.
export const decimal = (number, language) => (language === 'it' ? number.toFixed(1).replace('.', ',') : number.toFixed(1));

/** Errore con un messaggio per chi usa JanuSync. In `message` è in inglese, in `text` si può tradurre. */
export class TextError extends Error {
  constructor(text) {
    super(String(text));
    this.text = text;
  }
}

export const textOf = (error) => error.text ?? error.message;
