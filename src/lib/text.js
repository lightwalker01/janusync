const ENTITIES = { amp: '&', quot: '"', apos: "'", rsquo: "'", lsquo: "'", hellip: '...', nbsp: ' ' };

export const decodeEntities = (text = '') => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (match, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? match;
  const code = dec ? Number(dec) : Number.parseInt(hex, 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : match;
});

/** Forma da confronto: minuscole, senza accenti né punteggiatura. */
export const normalize = (text = '') => decodeEntities(text).toLowerCase()
  .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/['\u2018\u2019\u02bc`]/g, '').replace(/&/g, ' e ')
  .replace(/[^a-z0-9]+/g, ' ').trim();

/** Parole da cercare in un sito: l'apostrofo separa, come per chi scrive il titolo. Per i confronti c'è `normalize`. */
export const searchWords = (text = '') => normalize(decodeEntities(text).replace(/['\u2018\u2019\u02bc`]/g, ' '));

export const slug = (text) => normalize(text).replaceAll(' ', '-');

/** Quanto due testi normalizzati coincidono: 1 se uguali, altrimenti il rapporto fra le lunghezze se uno contiene l'altro. */
export function overlap(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  return a.includes(b) || b.includes(a) ? Math.min(a.length, b.length) / Math.max(a.length, b.length) : 0;
}

export const firstMatch = (text, ...patterns) => {
  for (const pattern of patterns) {
    const match = pattern.exec(text);
    if (match) return match[1];
  }
  return undefined;
};
