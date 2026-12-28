import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PROVIDERS } from './registry.mjs';

const newKey = (name) => ({ id: randomBytes(4).toString('hex'), name, value: randomBytes(20).toString('hex') });

function defaults() {
  return {
    version: 1,
    keys: [newKey('Predefinita')],
    tmdbKey: '',
    altadefinizioneCookie: '',
    showOriginal: true,
    providers: PROVIDERS.map((p) => ({ id: p.id, enabled: true })),
  };
}

/** Impostazioni in <dataDir>/config.json, leggibili solo dal proprietario. Le variabili d'ambiente hanno la precedenza. */
export async function loadConfig(dataDir, env = process.env) {
  const file = path.join(dataDir, 'config.json');
  await mkdir(dataDir, { recursive: true });
  let saved = null;
  try {
    saved = JSON.parse(await readFile(file, 'utf8'));
  } catch (e) {
    // Un file illeggibile non va sovrascritto: contiene le chiavi dei dispositivi già configurati.
    if (e.code !== 'ENOENT') throw new Error(`${file} non è leggibile: ${e.message}`);
  }
  const config = { ...defaults(), ...saved };
  const known = (config.providers || []).filter((x) => PROVIDERS.some((p) => p.id === x.id));
  config.providers = [...known, ...PROVIDERS.filter((p) => !known.some((x) => x.id === p.id)).map((p) => ({ id: p.id, enabled: true }))];
  if (!saved) await saveConfig(dataDir, config);

  const domains = JSON.parse(await readFile(new URL('../config/domains.json', import.meta.url), 'utf8'));
  return {
    ...config,
    tmdbKey: env.TMDB_API_KEY || config.tmdbKey,
    altadefinizioneCookie: env.JANUSYNC_ADS_COOKIE || config.altadefinizioneCookie,
    domains,
  };
}

export async function saveConfig(dataDir, config) {
  const file = path.join(dataDir, 'config.json');
  const temp = `${file}.${randomBytes(4).toString('hex')}.tmp`;
  await writeFile(temp, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 });
  await rename(temp, file);
}

const digest = (s) => createHash('sha256').update(s).digest();

export function findKey(config, value) {
  const wanted = digest(String(value));
  let match = null;
  for (const key of config.keys) if (timingSafeEqual(digest(key.value), wanted)) match = key;
  return match;
}
