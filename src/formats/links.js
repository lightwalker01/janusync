/** Link da incollare nelle app. Contengono una chiave personale. */
export const installLinks = (base) => ({ addon: `${base}/manifest.json`, plugin: `${base}/nuvio/manifest.json` });

/** Link diretto, oppure la playlist con una sola qualità servita da JanuSync. */
export const videoLink = (base, source, query, video) => video.url ?? `${base}/play/${source.id}/${query.path}/${video.quality}.m3u8`;
