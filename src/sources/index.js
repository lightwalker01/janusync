import { Altadefinizione } from './altadefinizione.js';
import { Guardoserie } from './guardoserie.js';
import { RaiPlay } from './raiplay.js';
import { VixSrc } from './vixsrc.js';

/** Fonti disponibili, nell'ordine di partenza. */
export const SOURCES = [new VixSrc(), new Altadefinizione(), new Guardoserie(), new RaiPlay()];
