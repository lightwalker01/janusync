import { element, status } from './dom.js';
import { MasterPlaylist, walk } from './hls.js';

const LIMIT = 20_000;
const FIRST_SYNC = 150_000; // EasyProxy può dover misurare la sincronia
const HLS = 'application/vnd.apple.mpegurl';
const MEDIA_ERRORS = { 1: 'interrotto', 2: 'errore di rete', 3: 'video non decodificabile', 4: 'rifiutato, o formato non ammesso' };

/** Prova un video da questo dispositivo: prima ogni passaggio, poi il player del browser. */
export function deviceTest(video) {
  const button = element('button', { className: 'button', type: 'button', textContent: 'Prova su questo dispositivo' });
  const report = element('div', { className: 'device' });
  button.onclick = async () => {
    button.disabled = true;
    report.replaceChildren();
    try {
      await run(video, report);
    } finally {
      button.disabled = false;
    }
  };
  return element('div', { className: 'device' }, element('div', {}, button), report);
}

async function run({ url, original, hls, dual }, report) {
  const limit = dual ? FIRST_SYNC : LIMIT;
  if (hls) {
    await row(report, 'Passaggi', () => walk({ url }, (...step) => read(limit, ...step)).then(() => 'si aprono tutti'));
    if (!document.createElement('video').canPlayType(HLS)) {
      report.append(status('error', 'Questo browser non riproduce HLS da solo: prova con Safari.'));
      return;
    }
  }
  const players = original ? [['A. Playlist di JanuSync', url], ['B. Playlist originale', original]] : [['Video', url]];
  for (const [name, address] of players) {
    if (!report.isConnected) return; // nel frattempo è stato scelto un altro titolo
    const player = element('video', { controls: true, muted: true, playsInline: true });
    const plays = await row(report, name, () => play(player, address, limit), player);
    if (!plays && dual) await apart(address, report, limit);
  }
}

/** Il video unito non parte: si prova ogni fonte da sola, per sapere quale delle due il player rifiuta. */
async function apart(address, report, limit) {
  const master = MasterPlaylist.parse(await read(limit, 'playlist', address).catch(() => ''), address);
  const [variant] = master?.variants ?? [];
  if (!variant) return;
  for (const [name, part] of [['Solo il video', variant.url], ['Solo l\'audio italiano', master.audioUrl(variant)]]) {
    if (!part || !report.isConnected) return;
    const player = element('video', { controls: true, muted: true, playsInline: true });
    await row(report, name, () => play(player, part, limit), player);
  }
}

/** Una riga del resoconto, con l'esito di una prova. @returns {Promise<boolean>} */
async function row(report, name, attempt, ...more) {
  const line = element('div', { className: 'device' }, status('', `${name}: in corso`), ...more);
  const show = (state, text) => line.firstChild.replaceWith(status(state, `${name}: ${text}`));
  report.append(line);
  try {
    show('ok', await attempt());
    return true;
  } catch (error) {
    show('error', error.message);
    return false;
  }
}

/** Apre un passaggio come farebbe un player: senza cookie e senza dire da quale pagina arriva. */
async function read(limit, step, url, headOnly) {
  const fail = (reason) => { throw new Error(`si ferma a ${step} (${new URL(url).host}): ${reason}`); };
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), limit);
  try {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal: abort.signal });
    if (!response.ok) fail(`HTTP ${response.status}`);
    if (response.headers.get('content-type')?.startsWith('text/html')) fail('arriva una pagina web');
    return headOnly ? '' : await response.text();
  } catch (error) {
    if (error.name === 'AbortError') fail('tempo scaduto');
    // Il browser nasconde il motivo di un rifiuto senza CORS: si può sapere solo se il sito risponde.
    if (error instanceof TypeError) fail(await answers(url) ? 'il sito risponde ma non concede la lettura, quindi è un rifiuto' : 'il sito non è raggiungibile');
    throw error;
  } finally {
    clearTimeout(timer);
    abort.abort(); // di un pezzo di video bastano le intestazioni
  }
}

const answers = (url) => fetch(url, { mode: 'no-cors', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(LIMIT / 2) }).then(() => true, () => false);

/** Avvia il video senza audio e aspetta che scorra davvero. */
function play(player, url, limit) {
  return new Promise((resolve, reject) => {
    const finish = (settle, value) => {
      clearTimeout(timer);
      player.ontimeupdate = player.onerror = null;
      player.pause();
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new Error(`non parte entro ${limit / 1000} s`)), limit);
    player.ontimeupdate = () => player.currentTime > 0 && finish(resolve, player.videoWidth ? `parte, ${player.videoWidth}x${player.videoHeight}` : 'parte');
    player.onerror = () => finish(reject, new Error([MEDIA_ERRORS[player.error?.code] ?? 'errore', player.error?.message].filter(Boolean).join('. ')));
    player.src = url;
    player.play().catch(() => {}); // il motivo arriva da onerror
  });
}
