import { chownSync, mkdirSync, readdirSync } from 'node:fs';
import path from 'node:path';

/**
 * Una cartella montata dall'host di solito è di root, e JanuSync non ci può scrivere. Se il container parte da root,
 * la cartella passa all'utente dell'immagine e il processo lascia i privilegi, prima di fare qualsiasi altra cosa.
 * @param {string} [user] numero dell'utente, impostato solo nell'immagine Docker
 */
export function leaveRoot(folder, user, system = process) {
  const id = Number(user);
  if (!id || system.getuid?.() !== 0) return;
  mkdirSync(folder, { recursive: true });
  for (const name of ['.', ...readdirSync(folder)]) chownSync(path.join(folder, name), id, id);
  system.setgroups([]);
  system.setgid(id);
  system.setuid(id);
}
