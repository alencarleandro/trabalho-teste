import './ui.js';
import './guided-ui.js';

const byId = id => document.getElementById(id);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const panels = [...document.querySelectorAll('[data-profile]')];
async function query(path, options) {
  const response = await fetch(new URL('lab/execucoes' + path, document.baseURI), options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.message);
  return data;
}
function lock(value) {
  for (const panel of panels) panel.querySelector('button').disabled = value;
}
async function execute(panel) {
  lock(true);
  const status = panel.querySelector('[role=status]');
  const log = panel.querySelector('pre');
  status.textContent = 'Iniciando…';
  try {
    let job = await query('/' + panel.dataset.profile, {method:'POST', headers:{'x-agendafacil-lab':'1'}});
    while (job.status === 'running') {
      status.textContent = 'Em execução';
      log.textContent = job.output || 'Aguardando a primeira resposta…';
      await wait(450);
      job = await query('/' + job.id);
    }
    log.textContent = job.output;
    status.textContent = job.status === 'completed' ? 'Execução concluída' : 'Execução falhou';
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
  } catch (error) { status.textContent = error.message; }
  finally { await wait(2600); lock(false); }
}
query('').then(() => {
  for (const p of panels) {
    p.querySelector('[role=status]').textContent = 'Pronto para executar';
    p.querySelector('button').onclick = () => execute(p);
  }
  lock(false);
}).catch(() => panels.forEach(p => p.querySelector('[role=status]').textContent = 'Executor indisponível. Consulte as evidências da entrega.'));
const full = byId('present');
if (document.fullscreenEnabled) {
  full.hidden = false;
  full.onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  document.addEventListener('fullscreenchange', () => full.textContent = document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia');
}
