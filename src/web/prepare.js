import { api } from './api.js';
import { element, status } from './dom.js';
import { say, textOf } from './i18n.js';

const POLL = 3000;
const STATES = { waiting: '', running: '', ok: 'ok', error: 'error' };

/** Misura in anticipo la sincronia di un titolo, così il primo avvio su ogni app è rapido. Alla fine chiama `done`. */
export function prepareTitle(path, done) {
  const button = element('button', { className: 'button', type: 'button', textContent: say`Prepare this title` });
  const report = element('div', { className: 'device' });
  const draw = ({ rows }) => report.replaceChildren(...rows.map(({ name, state, text, seconds }) => status(STATES[state], `${name}: ${text}${seconds ? `, ${seconds} s` : ''}`)));
  button.onclick = async () => {
    button.disabled = true;
    report.replaceChildren(status('', say`Starting`));
    try {
      let job = await api(`prepare/${path}`, { method: 'POST' });
      draw(job);
      while (job.running && report.isConnected) {
        await new Promise((resolve) => setTimeout(resolve, POLL));
        job = await api(`prepare/${path}`);
        draw(job);
      }
      if (!job.running) await done();
    } catch (error) {
      report.replaceChildren(status('error', textOf(error)));
    } finally {
      button.disabled = false;
    }
  };
  return element('div', { className: 'device' }, element('div', {}, button),
    element('small', { textContent: say`Measures the sync of every quality. It can take a few minutes and goes on even if you close the page.` }), report);
}
