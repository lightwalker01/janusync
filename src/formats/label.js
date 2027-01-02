import { decimal, say, translate } from '../lib/i18n.js';

const MAX_LANGUAGES = 5;

export const isOriginal = ({ audio }) => audio.length > 0 && !audio.includes('ITA');

/** Per esempio "VixSrc 1080p", "GanDual Movy 2160p" o "Guardoserie 720p (originale)". */
export const heading = (source, video, language) => [source.name, video.from, video.quality, isOriginal(video) && translate(say`(original)`, language)].filter(Boolean).join(' ');

/** Caratteristiche del video, una riga per l'immagine e una per l'audio. */
export function details({ player, codecs = [], bitrate, size, audio, subtitles = [], note }, language) {
  const list = (names) => names.slice(0, MAX_LANGUAGES).map((name) => translate(name, language)).join(', ') + (names.length > MAX_LANGUAGES ? ` +${names.length - MAX_LANGUAGES}` : '');
  const technical = [codecs.join(' / '), bitrate && `${decimal(bitrate / 1e6, language)} Mbps`, size && `${decimal(size / 1e9, language)} GB`, player];
  const tracks = [audio.length && say`Audio ${list(audio)}`, subtitles.length && say`Subtitles ${list(subtitles)}`, note];
  return [technical, tracks].map((parts) => parts.filter(Boolean).map((part) => translate(part, language)).join(' \u00b7 ')).filter(Boolean).join('\n');
}
