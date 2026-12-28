import { Worker } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
import { createGuard } from './guard.mjs';

const ROOT = new URL('../', import.meta.url);
const sources = new Map();

async function sourceOf(file) {
  if (!sources.has(file)) sources.set(file, await readFile(new URL(`providers/${file}`, ROOT), 'utf8'));
  return sources.get(file);
}

/** Interroga un provider. Non solleva mai errori: l'esito è in `outcome`: found, empty, error o timeout. */
export async function runProvider(provider, query, settings, { timeoutMs = 25000 } = {}) {
  const started = performance.now();
  const guard = createGuard(provider, settings);
  const log = [];
  const result = (outcome, streams = [], error = null) => ({
    provider: provider.id, outcome, streams, error, ms: Math.round(performance.now() - started), log,
    contacted: [...guard.report.contacted], blocked: Object.fromEntries(guard.report.blocked),
  });

  let source;
  try { source = await sourceOf(provider.file); } catch { return result('error', [], 'file del provider non leggibile'); }

  // Tre provider scambiano TMDB 603 (Matrix) per il test di Nuvio e cercano un altro film: con l'ID IMDb non succede.
  const id = query.id === '603' && query.type === 'movie' ? 'tt0133093' : query.id;

  return new Promise((resolve) => {
    const worker = new Worker(new URL('./worker.mjs', import.meta.url), {
      workerData: { source, file: provider.file, tmdbKey: settings.tmdbKey, cookie: settings.cookie, query: { ...query, id } },
      env: {}, resourceLimits: { maxOldGenerationSizeMb: 96 },
    });
    let finished = false;
    const finish = (...args) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(result(...args));
      worker.terminate();
    };
    const timer = setTimeout(() => finish('timeout', [], `nessuna risposta in ${timeoutMs / 1000} s`), timeoutMs);
    worker.on('error', (e) => finish('error', [], e.message));
    worker.on('exit', () => finish('error', [], 'il provider si è interrotto'));
    worker.on('message', ([kind, a, b]) => {
      if (kind === 'log') { if (log.length < 200) log.push({ level: a, text: b }); return; }
      if (kind === 'done') {
        const streams = JSON.parse(a).filter((s) => s && typeof s.url === 'string' && /^(https?:|data:application\/)/.test(s.url));
        if (streams.length) return finish('found', streams);
        // I provider restituiscono un elenco vuoto anche quando il sito li rifiuta: qui i due casi restano distinti.
        const problems = [...guard.report.failed, ...guard.report.blocked].map(([host, why]) => `${host}: ${why}`);
        return problems.length ? finish('error', [], problems.join('; ')) : finish('empty');
      }
      if (kind === 'fail') return finish('error', [], a);
      if (kind === 'fetch') {
        const { url, ...options } = JSON.parse(b);
        guard.fetch(url, options).then((r) => r, (e) => ({ error: e.message }))
          .then((r) => { if (!finished) worker.postMessage([a, JSON.stringify(r)]); });
      }
    });
  });
}
