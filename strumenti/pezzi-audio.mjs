// Provvisorio. Quali pezzi della voce italiana di VixSrc non arrivano, e perché. Da lanciare dalla cartella di JanuSync:
//   git show RAMO:strumenti/pezzi-audio.mjs | node --input-type=module - movie/771
// Non stampa indirizzi completi né chiavi. Circa 250 richieste piccole, in un minuto o due.
import dns from 'node:dns/promises';
import https from 'node:https';
import { Transport } from './src/net/transport.js';
import { SourceClient, USER_AGENT } from './src/net/client.js';
import { VixSrc } from './src/sources/vixsrc.js';
import { MasterPlaylist } from './src/lib/hls.js';

const LOCAL = process.env.PROVA_LOCALE ? JSON.parse(process.env.PROVA_LOCALE) : null; // solo per provare lo script
const [type, id, season, episode] = (process.argv.slice(2).find((one) => one.includes('/')) ?? 'movie/771').split('/');
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const source = new VixSrc(), transport = new Transport(LOCAL ?? {});
const BROWSER = { 'user-agent': USER_AGENT, referer: `${source.site}/`, origin: source.site };

/** Una richiesta con una connessione nuova, come fa EasyProxy. `ip` sceglie la macchina. */
const ask = (url, { headers = BROWSER, ip } = {}) => new Promise((resolve) => {
  const started = performance.now();
  const done = (status, more = {}) => resolve({ status, ms: Math.round(performance.now() - started), ...more });
  const lookup = ip && ((_, options, back) => (options.all ? back(null, [{ address: ip, family: 4 }]) : back(null, ip, 4)));
  const request = https.request(url, { headers, agent: false, timeout: 12_000, ...(lookup && { lookup }), ...LOCAL }, (response) => {
    const chunks = [];
    response.on('data', (chunk) => chunks.push(chunk)).on('error', () => done('interrotta'));
    response.on('end', () => done(response.statusCode, { headers: response.headers, body: Buffer.concat(chunks), ip: response.socket?.remoteAddress }));
  });
  request.on('timeout', () => { done('lenta'); request.destroy(); }).on('error', (error) => done(error.code ?? 'errore')).end();
});

async function playlists() {
  const http = new SourceClient({ site: source.site, transport, signal: AbortSignal.timeout(20_000) });
  const [video] = await source.find({ id, season: +season, episode: +episode, isTv: type === 'tv' }, { http, title: async () => null });
  if (!video) throw new Error('VixSrc non ha questo titolo');
  const master = MasterPlaylist.parse(video.playlist, video.original), [variant] = master.variants;
  const read = async (url) => (await http.media(url, { headers: BROWSER })).text.split('\n').filter((line) => line.trim() && !line.startsWith('#')).map((line) => new URL(line.trim(), url).href);
  return { audio: await read(master.audioUrl(variant)), video: await read(variant.url) };
}
const mark = ({ status }) => (status === 200 || status === 206 ? '.' : typeof status === 'number' ? String(status)[0] : status === 'lenta' ? 'L' : 'x');
const row = (results) => `${results.map(mark).join('')}  (${results.filter((one) => mark(one) === '.').length} su ${results.length}, ${Math.round(results.reduce((sum, one) => sum + one.ms, 0) / results.length)} ms in media)`;
const inTurn = async (urls, options) => { const all = []; for (const url of urls) all.push(await ask(url, options)); return all; };
const inFours = async (urls) => { const all = []; for (let n = 0; n < urls.length; n += 4) all.push(...await Promise.all(urls.slice(n, n + 4).map((url) => ask(url)))); return all; };
const about = ({ headers = {}, body }) => Object.entries(headers).filter(([name]) => /server|cache|age|via|cf-|x-|retry|content-(type|length)/i.test(name)).map(([name, value]) => `${name}: ${String(value).slice(0, 60)}`).join(' | ')
  + (/text|json/.test(headers['content-type'] ?? '') ? ` | testo: ${body.toString('utf8').replace(/<[^>]*>/g, ' ').replace(/https?:\S+/g, 'link').replace(/\s+/g, ' ').trim().slice(0, 160)}` : '');

const { audio, video } = await playlists();
const hosts = (urls) => Object.entries(Object.groupBy(urls, (url) => new URL(url).hostname)).map(([name, list]) => `${name} (${list.length})`).join(', ');
console.log(`== ${type}/${id}\nVoce: ${audio.length} pezzi da ${hosts(audio)}\nVideo di VixSrc: ${video.length} pezzi da ${hosts(video)}`);
const host = new URL(audio[0]).hostname;
const ips = LOCAL ? [] : await dns.resolve4(host).catch(() => []);
console.log(`Macchine di ${host}: ${ips.length}`);
console.log('\n. = arrivato, 5 = errore del server, 4 = rifiutato, L = oltre 12 s, x = connessione caduta');
const one = audio.slice(0, 50), two = audio.slice(600, 640);
const first = await inTurn(one);
console.log(`Voce 0-49, uno alla volta:     ${row(first)}`);
const second = await inFours(two);
console.log(`Voce 600-639, quattro insieme: ${row(second)}`);
console.log(`Voce 600-639, uno alla volta:  ${row(await inTurn(two))}`);
console.log(`Video 0-14, uno alla volta:    ${row(await inTurn(video.slice(0, 15)))}`);
const good = [...first, ...second].find((answer) => mark(answer) === '.'), bad = [...first, ...second].find((answer) => mark(answer) !== '.');
if (good) console.log(`\nRisposta buona: ${about(good)}`);
if (bad) console.log(`Risposta guasta: HTTP ${bad.status} ${about(bad)}`);

const broken = [...one.filter((_, n) => mark(first[n]) !== '.'), ...two.filter((_, n) => mark(second[n]) !== '.')].slice(0, 5);
if (broken.length) {
  console.log(`\nGli stessi ${broken.length} pezzi guasti, di nuovo:`);
  const rounds = [];
  for (let turn = 0; turn < 6; turn++) { rounds.push(await inTurn(broken)); if (turn < 5) await wait(4000); }
  broken.forEach((url, n) => console.log(`- pezzo ${audio.indexOf(url)}, ogni 4 s: ${rounds.map((round) => mark(round[n])).join('')}`));
  console.log(`Senza provenienza:  ${row(await inTurn(broken, { headers: { 'user-agent': USER_AGENT } }))}`);
  console.log(`Senza intestazioni: ${row(await inTurn(broken, { headers: {} }))}`);
  for (const [n, ip] of ips.slice(0, 6).entries()) console.log(`Macchina ${n + 1}:         ${row(await inTurn(broken, { ip }))}`);
  const numbers = broken.map((url) => audio.indexOf(url));
  for (let turn = 1; turn <= 3; turn++) {
    const again = (await playlists()).audio, same = numbers.map((n) => again[n]);
    console.log(`Playlist nuova ${turn} (${hosts(same)}): ${row(await inTurn(same))}`);
  }
  for (const number of LOCAL ? [] : ['02', '03', '04']) {
    const other = host.replace(/-\d+\./, `-${number}.`);
    if (other === host || !(await dns.resolve4(other).catch(() => [])).length) { console.log(`${other}: non esiste`); continue; }
    console.log(`${other}: ${row(await inTurn(broken.map((url) => url.replace(host, other))))}`);
  }
}
console.log('\nFinito.');
transport.close();
