import { say, TextError } from './i18n.js';

/** Chiede qualcosa al server. I messaggi d'errore arrivano già tradotti. @throws {TextError} con `status` se ha risposto */
export async function api(path, options) {
  let response;
  try {
    response = await fetch(`/api/${path}`, options);
  } catch {
    throw new TextError(say`JanuSync is not responding.`);
  }
  const data = await response.json().catch(() => ({ error: say`Invalid response (${response.status}).` }));
  if (response.ok) return data;
  // Accesso scaduto: la pagina torna a chiedere la password, da qualunque punto.
  if (response.status === 401 && path !== 'login') dispatchEvent(new Event('janusync:locked'));
  throw Object.assign(new TextError(data.error), { status: response.status });
}

export const send = (path, method, body) => api(path, { method, ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
