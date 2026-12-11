import './ui.js';
import './guided-ui.js';

const byId = id => document.getElementById(id);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const buttons = [...document.querySelectorAll('[data-profile] button, [data-run]')];
const available = new Set();
const runner = button => byId(button.getAttribute('aria-controls')) ?? button.closest('[data-profile]');
const profile = button => button.dataset.run ?? runner(button).dataset.profile;
async function query(path, options) {
  const response = await fetch(new URL('lab/execucoes' + path, document.baseURI), options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.message);
  return data;
}
function lock(value) {
  for (const button of buttons) button.disabled = value || !available.has(profile(button));
}
async function execute(button) {
  lock(true);
  const panel = runner(button);
  const status = panel.querySelector('[role=status]');
  const log = panel.querySelector('pre');
  const row = button.closest('tr');
  const rowStatus = row?.querySelector('[role=status]');
  const title = row?.querySelector('th').textContent;
  function announce(message) {
    status.textContent = title ? title + ' · ' + message : message;
    if (rowStatus) rowStatus.textContent = message;
  }
  announce('Iniciando…');
  log.textContent = 'Aguardando a primeira resposta…';
  try {
    let job = await query('/' + profile(button), {method:'POST', headers:{'x-agendafacil-lab':'1'}});
    while (job.status === 'running') {
      announce('Em execução');
      log.textContent = job.output || 'Aguardando a primeira resposta…';
      await wait(450);
      job = await query('/' + job.id);
    }
    log.textContent = job.output;
    announce(job.status === 'completed' ? 'Execução concluída' : 'Execução falhou');
    if (job.metrics) {
      const rows = byId('live-rows');
      rows.replaceChildren();
      for (const e of job.metrics.experiments) {
        const row = rows.insertRow();
        const format = (value, digits) => value.toLocaleString('pt-BR', {
          minimumFractionDigits: digits, maximumFractionDigits: digits
        });
        for (const value of [e.users, format(e.meanMs, 3) + ' ms', format(e.p95Ms, 3) + ' ms',
          format(e.requestsPerSecond, 2), format(e.errorPercent, 3) + '%']) {
          row.insertCell().textContent = value;
        }
      }
      byId('live-metrics').hidden = false;
      const link = byId('download-live');
      if (link.href) URL.revokeObjectURL(link.href);
      link.href = URL.createObjectURL(new Blob([JSON.stringify(job.metrics,null,2)],{type:'application/json'}));
      link.hidden = false;
    }
  } catch (error) { announce(error.message); }
  finally { await wait(2600); lock(false); }
}
query('').then(({profiles}) => {
  for (const name of profiles) available.add(name);
  for (const button of buttons) {
    if (!available.has(profile(button))) continue;
    runner(button).querySelector('[role=status]').textContent = 'Pronto para executar';
    button.onclick = () => execute(button);
  }
  lock(false);
}).catch(() => {
  for (const panel of new Set(buttons.map(runner))) {
    panel.querySelector('[role=status]').textContent = 'Executor indisponível. Consulte as evidências da entrega.';
  }
});
