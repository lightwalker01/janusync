const MAX_LANGUAGES = 5;

const decimal = (number) => number.toFixed(1).replace('.', ',');

function list(languages) {
  const hidden = languages.length - MAX_LANGUAGES;
  return languages.slice(0, MAX_LANGUAGES).join(', ') + (hidden > 0 ? ` +${hidden}` : '');
}

export const isOriginal = ({ audio }) => audio.length > 0 && !audio.includes('ITA');

/** Per esempio "VixSrc 1080p" o "Guardoserie 720p (originale)". */
export const heading = (source, video) => [source.name, video.quality, isOriginal(video) && '(originale)'].filter(Boolean).join(' ');

/** Caratteristiche del video, una riga per l'immagine e una per l'audio. */
export function details({ player, codecs = [], bitrate, size, audio, subtitles = [], note }) {
  const technical = [codecs.join(' / '), bitrate && `${decimal(bitrate / 1e6)} Mbps`, size && `${decimal(size / 1e9)} GB`, player];
  const tracks = [audio.length && `Audio ${list(audio)}`, subtitles.length && `Sottotitoli ${list(subtitles)}`, note];
  return [technical, tracks].map((parts) => parts.filter(Boolean).join(' \u00b7 ')).filter(Boolean).join('\n');
}
