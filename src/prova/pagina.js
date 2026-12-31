import { describe } from './tracce.js';

const TITLES = [['Friends 1x01', 'tv/1668/1/1'], ['Inception', 'movie/27205']];
const $ = (id) => document.getElementById(id);
const v = $('v');
const lines = [navigator.userAgent];
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// La stessa configurazione di Stremio Web 5 (stremio-video 0.5.0).
const STREMIO = { debug: false, enableWorker: true, lowLatencyMode: false, backBufferLength: 30, maxBufferLength: 50, maxMaxBufferLength: 80, maxFragLookUpTolerance: 0, maxBufferHole: 0, appendErrorMaxRetry: 20, nudgeMaxRetry: 20, manifestLoadingTimeOut: 30000, manifestLoadingMaxRetry: 10 };

function write(text, className = '') {
  lines.push(text);
  $('testo').value = lines.join('\n');
  $('esiti').append(Object.assign(document.createElement('p'), { className: `riga ${className}`, textContent: text }));
}
async function api(path, options) {
  const response = await fetch(`/api/${path}`, options);
  if (response.status === 401) throw new Error('Prima entra in JanuSync (apri la pagina principale, Amministrazione), poi ricarica questa.');
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const isAudio = (l) => l.startsWith('#EXT-X-MEDIA') && l.includes('TYPE=AUDIO');
const isItalian = (l) => isAudio(l) && l.includes('DEFAULT=YES');
const isSubs = (l) => l.startsWith('#EXT-X-MEDIA') && l.includes('TYPE=SUBTITLES');
const noSubs = (all) => all.filter((l) => !isSubs(l)).map((l) => l.replace(/,SUBTITLES="[^"]*"/, ''));
const onlyItalian = (all) => all.filter((l) => !isAudio(l) || isItalian(l));
const included = (all) => all.toSpliced(all.findIndex(isItalian) + 1, 0, '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="dual-audio",NAME="Incluso",DEFAULT=NO,AUTOSELECT=YES');
const VARIANTS = [
  ['1. Com\'è', (all) => all],
  ['2. Senza sottotitoli', noSubs],
  ['3. Solo italiano', onlyItalian],
  ['4. Solo italiano, senza sottotitoli', (all) => noSubs(onlyItalian(all))],
  ['5. Solo italiano e audio incluso dichiarato, senza sottotitoli', (all) => included(noSubs(onlyItalian(all)))],
  ['6. Com\'è più audio incluso dichiarato', (all) => (all.some((l) => isAudio(l) && !l.includes('URI=')) ? null : included(all))],
  ['7. Senza formati dichiarati', (all) => all.map((l) => l.replace(/,CODECS="[^"]*"/, ''))],
  ['8. Solo tracce originali separate, senza sottotitoli', (all) => {
    const rest = noSubs(all).filter((l) => !isItalian(l) && !(isAudio(l) && !l.includes('URI=')));
    const first = rest.findIndex(isAudio);
    return first < 0 ? null : rest.with(first, rest[first].replace('DEFAULT=NO', 'DEFAULT=YES'));
  }],
  ['9. Solo il video, senza tracce', (all) => noSubs(all).filter((l) => !isAudio(l)).map((l) => l.replace(/,AUDIO="[^"]*"/, ''))],
];

let frames = 0;
if (v.requestVideoFrameCallback) { const count = () => { frames++; v.requestVideoFrameCallback(count); }; v.requestVideoFrameCallback(count); }
const seen = () => (v.requestVideoFrameCallback ? frames : v.getVideoPlaybackQuality?.().totalVideoFrames ?? 0);
async function runs(limit, failed) {
  const time = v.currentTime, before = seen(), start = performance.now();
  while (performance.now() - start < limit) {
    await wait(200);
    if (failed()) return failed();
    if (v.error) return `errore ${v.error.code} ${v.error.message}`.trim();
    if (v.currentTime - time > 1.5 && seen() - before > 8) return '';
  }
  return `fermo: tempo +${(v.currentTime - time).toFixed(1)} s, fotogrammi +${seen() - before}, stato ${v.readyState}`;
}
async function play() {
  try { await Promise.race([v.play(), wait(8000)]); } catch (error) {
    if (error.name === 'NotAllowedError') { v.muted = true; await v.play().catch(() => {}); }
  }
}
/** Avvio, salto, cambio di traccia. */
async function check(failed, tracks, change) {
  await play();
  const start = await runs(20_000, failed);
  if (start) return [false, `avvio NO (${start})`];
  const done = [`avvio ok ${v.videoWidth}x${v.videoHeight}`, `tracce: ${tracks()}`];
  v.currentTime = 90;
  const seek = await runs(15_000, failed);
  done.push(seek ? `salto NO (${seek})` : 'salto ok');
  if (seek) return [false, done.join(' · ')];
  if (change()) {
    await wait(300);
    const other = await runs(15_000, failed);
    done.push(other ? `cambio traccia NO (${other})` : `cambio ok: ${tracks()}`);
    if (other) return [false, done.join(' · ')];
  }
  return [true, done.join(' · ')];
}

async function native(url) {
  if (!v.canPlayType('application/vnd.apple.mpegurl')) return [null, 'questo browser non legge HLS da solo'];
  v.src = url; v.load();
  const all = () => [...(v.audioTracks ?? [])];
  const result = await check(() => '', () => all().map((t) => `${t.label || 'senza nome'} [${t.language || '-'}]${t.enabled ? '*' : ''}`).join(', ') || 'elenco vuoto',
    () => { const other = all().find((t) => !t.enabled); if (other) for (const t of all()) t.enabled = t === other; return other; });
  v.pause(); v.removeAttribute('src'); v.load();
  return result;
}

async function stremio(url) {
  if (!Hls.isSupported()) return [null, 'hls.js non disponibile'];
  const hls = new Hls(STREMIO), errors = new Map();
  let fatal = '', codecs = '';
  hls.on(Hls.Events.ERROR, (_, e) => {
    const text = [e.details, e.sourceBufferName, e.frag?.type && `pezzo ${e.frag.type} ${e.frag.sn}`, e.reason, e.error?.message ?? e.err?.message].filter(Boolean).join(', ').replace(/https?:\S+/g, 'link').slice(0, 220);
    errors.set(text, (errors.get(text) ?? 0) + 1);
    if (e.fatal) fatal ||= `fatale: ${text}`;
  });
  hls.on(Hls.Events.BUFFER_CODECS, (_, tracks) => { codecs += `${codecs && ' | '}${Object.entries(tracks).map(([k, t]) => `${k}=${t.container};${t.codec ?? ''}/${t.levelCodec ?? ''}`).join(' ')}`; });
  hls.on(Hls.Events.MANIFEST_LOADING, () => { hls.subtitleTrack = -1; });
  hls.loadSource(url); hls.attachMedia(v);
  const result = await check(() => fatal, () => hls.audioTracks.map((t, i) => `${t.name} [${t.lang || '-'}]${i === hls.audioTrack ? '*' : ''}`).join(', ') || 'nessuna',
    () => { if (hls.audioTracks.length < 2) return false; hls.audioTrack = (hls.audioTrack + 1) % hls.audioTracks.length; return true; });
  hls.destroy();
  result[1] += ` · buffer: ${codecs || '-'}${errors.size ? ` · segnalati: ${[...errors].map(([t, n]) => `${t}${n > 1 ? ` (${n} volte)` : ''}`).slice(0, 5).join(' / ')}` : ''}`;
  return result;
}

async function title(name, path) {
  write(`\n== ${name}`);
  $('stato').textContent = `${name}: ricerca e preparazione`;
  const { videos, error } = await api(`test/gandual/${path}`);
  const video = videos?.find((one) => one.dual && one.name.includes('1080p')) ?? videos?.find((one) => one.dual);
  if (!video) return write(`nessun video DUAL ${error ?? ''}`, 'ko');
  const head = await fetch(video.url, { method: 'HEAD' }).catch((e) => ({ status: e.message }));
  write(`${video.name}. HEAD: ${head.status} ${head.headers?.get('content-type')}`);
  const response = await fetch(video.url, { cache: 'no-store' });
  const all = (await response.text()).split(/\r?\n/).filter((l) => l && !/^# /.test(l));
  if (!all[0]?.startsWith('#EXTM3U')) return write(`playlist non valida: HTTP ${response.status}`, 'ko');
  for (const l of all) if (l.startsWith('#')) write(l.replace(/URI="[^"]*"/, 'URI="…"'));
  $('stato').textContent = `${name}: lettura delle tracce`;
  for (const l of all) {
    const uri = /URI="([^"]+)"/.exec(l)?.[1] ?? (l.startsWith('#') ? null : l);
    if (uri) write(`- ${/TYPE=(\w+)/.exec(l)?.[1] ?? 'VIDEO'} ${/NAME="([^"]*)"/.exec(l)?.[1] ?? ''}: ${await describe(uri)}`);
  }
  for (const [player, run] of [['SAFARI', native], ['STREMIO', stremio]]) {
    for (const [label, make] of VARIANTS) {
      const text = make(all);
      if (!text) continue;
      $('stato').textContent = `${name}, ${player}: ${label}`;
      const { path: address } = await api('prova', { method: 'POST', body: text.join('\n') + '\n' });
      const [ok, outcome] = await run(new URL(address, location).href);
      write(`${player} ${label}: ${ok === null ? '' : ok ? 'OK' : 'KO'} ${outcome}`, ok ? 'ok' : 'ko');
      if (ok === null) break;
    }
  }
}

$('via').onclick = async () => {
  $('via').disabled = true;
  v.play().catch(() => {}); // il tocco autorizza le riproduzioni successive
  const lock = await navigator.wakeLock?.request('screen').catch(() => null);
  try {
    for (const one of new URLSearchParams(location.search).get('solo')?.split(',').map((p) => [p, p]) ?? TITLES) await title(...one);
    $('stato').textContent = 'Finito: tocca Copia tutto.';
  } catch (error) {
    write(`Interrotto: ${error.message}`, 'ko');
    $('stato').textContent = error.message;
  } finally {
    lock?.release();
    $('via').disabled = false;
  }
};
$('copia').onclick = async () => {
  $('testo').select();
  await navigator.clipboard?.writeText($('testo').value).catch(() => document.execCommand('copy'));
  $('copia').textContent = 'Copiato';
  setTimeout(() => { $('copia').textContent = 'Copia tutto'; }, 2000);
};
