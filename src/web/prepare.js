import { element, status } from './dom.js';

const POLL = 3000;
const STATES = { waiting: '', running: '', ok: 'ok', error: 'error' };

/** Misura in anticipo la sincronia di un titolo, così il primo avvio su ogni app è rapido. Alla fine chiama `done`. */
export function prepareTitle(path, api, done) {
  const button = element('button', { className: 'button', type: 'button', textContent: 'Prepara questo titolo' });
  const report = element('div', { className: 'device' });
  const draw = ({ rows }) => report.replaceChildren(...rows.map(({ name, state, text, seconds }) => status(STATES[state], `${name}: ${text}${seconds ? `, ${seconds} s` : ''}`)));
  button.onclick = async () => {
    button.disabled = true;
    report.replaceChildren(status('', 'Avvio in corso'));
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
      report.replaceChildren(status('error', error.message));
    } finally {
      button.disabled = false;
    }
  };
  return element('div', { className: 'device' }, element('div', {}, button),
    element('small', { textContent: 'Misura la sincronia di ogni qualità. Può richiedere qualche minuto e continua anche se chiudi la pagina.' }), report);
}
