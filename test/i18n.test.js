import test from 'node:test';
import assert from 'node:assert/strict';
import { decimal, localize, say, translate } from '../src/lib/i18n.js';
import { italian } from '../src/lib/it.js';
import { usedTexts } from './helpers.js';

const SAME = ['JanuSync', 'Password', 'Menu', '{0} {1}: {2} ({3} ms)']; // uguali in tutte le lingue

test('lingue: ogni frase ha la sua traduzione, e nessuna traduzione è di troppo', () => {
  const texts = usedTexts();
  assert.ok(texts.length > 150, 'le frasi vengono trovate');
  assert.deepEqual(texts.filter((text) => !SAME.includes(text) && !Object.hasOwn(italian, text)), [], 'da tradurre');
  assert.deepEqual(Object.keys(italian).filter((text) => !texts.includes(text)), [], 'non più usate');
});

test('lingue: ogni traduzione conserva tutti i valori', () => {
  const values = (text) => (text.match(/\{\d\}/g) ?? []).sort();
  for (const [text, translated] of Object.entries(italian)) assert.deepEqual(values(translated), values(text), text);
});

test('lingue: si traduce solo quando si mostra, anche una frase dentro l\'altra', () => {
  const text = say`EasyProxy is not responding: ${say`timed out`}`;
  assert.deepEqual([String(text), translate(text, 'it')], ['EasyProxy is not responding: timed out', 'EasyProxy non risponde: tempo scaduto']);
  assert.equal(translate(say`frase nuova con ${'{1}'} e ${2}`, 'it'), 'frase nuova con {1} e 2', 'senza traduzione resta quella del codice');
  assert.equal(translate(text, 'xx'), String(text));
  assert.equal(localize({ error: text, rows: [say`ready`, 'x'] }, 'it'), '{"error":"EasyProxy non risponde: tempo scaduto","rows":["pronta","x"]}');
  assert.deepEqual([decimal(4.55, 'en'), decimal(4.5, 'it')], ['4.5', '4,5']);
});
