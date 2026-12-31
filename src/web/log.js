import { api } from './api.js';
import { copyButton } from './copy.js';
import { $, element, language, tr } from './dom.js';
import { say, textOf } from './i18n.js';

const EVERY = 3000;
const MAX_LINES = 1000;
const LEVELS = ['info', 'warning', 'error'];
const lines = [];
let timer;

/** Aggiorna il log tecnico finché la sua sezione è aperta. */
export function watchLog(open) {
  clearInterval(timer);
  if (!open) return;
  timer = setInterval(() => { if (!document.hidden) read(); }, EVERY);
  read();
}

async function read() {
  try {
    const { lines: fresh } = await api(`log?after=${lines.at(-1)?.id ?? 0}`);
    lines.push(...fresh.filter(({ id }) => id > (lines.at(-1)?.id ?? 0)));
    lines.splice(0, lines.length - MAX_LINES);
    draw(fresh.length > 0);
  } catch (error) {
    $('log-status').textContent = tr(textOf(error));
  }
}

function shown() {
  const { level, text } = $('log-filter').elements;
  const wanted = text.value.trim().toLowerCase();
  return lines.filter((line) => LEVELS.indexOf(line.level) >= LEVELS.indexOf(level.value) && line.text.toLowerCase().includes(wanted));
}

/** Le righe nuove arrivano in fondo. Chi sta leggendo più in alto non viene spostato. */
function draw(changed) {
  const list = $('log-lines');
  const visible = shown();
  $('log-status').textContent = tr(say`Lines shown: ${visible.length} of ${lines.length}`);
  if (!changed) return;
  const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  list.replaceChildren(...visible.map(({ at, level, text }) => element('li', { className: level },
    element('time', { textContent: new Date(at).toLocaleTimeString(language), title: at }), level !== 'info' && element('b', { textContent: level }), element('span', { textContent: text }))));
  if (atEnd) list.scrollTop = list.scrollHeight;
}

$('log-filter').oninput = () => draw(true);
$('log-filter').onsubmit = (event) => event.preventDefault();
$('log-filter').append(copyButton(say`Copy all`, () => shown().map(({ at, level, text }) => `${at} ${level} ${text}`).join('\n')));
