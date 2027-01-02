/** Link da incollare nelle app. Contengono una chiave personale. */
export const installLinks = (base) => ({ addon: `${base}/manifest.json`, plugin: `${base}/nuvio/manifest.json` });

/** Sottotitoli in file separati, nel formato comune ad addon e plugin. */
export const subtitleList = ({ subtitleFiles: files }) => (files
  ? { subtitles: files.map(({ language, url }, index) => ({ id: `janusync-${index + 1}`, lang: language.toLowerCase(), url })) } : {});

/** Nome di un video dentro la sua fonte. La stessa qualità può esserci più volte: di siti diversi, unita all'audio italiano e originale. */
export const videoName = ({ from, quality, target }) => `${quality || 'auto'}${from ? `-${from.toLowerCase()}` : ''}${target ? '-ita' : ''}`;

/** Link diretto, oppure la playlist con una sola qualità servita da JanuSync. */
export const videoLink = (base, source, query, video) => video.url ?? `${base}/play/${source.id}/${query.path}/${videoName(video)}.m3u8`;
