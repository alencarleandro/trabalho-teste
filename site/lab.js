const byId = id => document.getElementById(id);
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function query(path, options) {
  const response = await fetch(new URL('lab/execucoes' + path, document.baseURI), options);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const error = new Error(data?.message ?? 'O executor está indisponível. Tente novamente.');
    error.retryAfterMs = data?.retryAfterMs;
    throw error;
  }
  return data;
}

async function start(profile, status) {
  const deadline = Date.now() + 35_000;
  for (;;) {
    try {
      return await query('/' + profile, { method: 'POST', headers: { 'x-agendafacil-lab': '1' } });
    } catch (error) {
      if (!error.retryAfterMs || Date.now() >= deadline) throw error;
      status.textContent = 'Na fila. Aguardando o executor…';
      await wait(error.retryAfterMs + 50);
    }
  }
}
async function execute(panel, button) {
  button.disabled = true;
  const status = panel.querySelector('[role=status]');
  const log = panel.querySelector('pre');
  const detail = log.closest('details');
  if (detail) detail.hidden = false;
  status.textContent = 'Iniciando…';
  status.dataset.state = 'running';
  log.textContent = 'Aguardando a primeira resposta…';
  try {
    let job = await start(panel.dataset.profile, status);
    while (job.status === 'running') {
      status.textContent = 'Em execução…';
      log.textContent = job.output || 'Aguardando a primeira resposta…';
      await wait(450);
      job = await query('/' + job.id);
    }
    log.textContent = job.output;
    status.dataset.state = job.status;
    status.textContent = job.status === 'completed' ? 'Execução concluída' : 'Execução falhou';
    if (detail) detail.open = true;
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
  } catch (error) {
    status.dataset.state = 'failed';
    status.textContent = error.message;
    if (detail) detail.hidden = true;
  } finally {
    button.disabled = false;
  }
}

for (const panel of document.querySelectorAll('[data-profile]')) {
  const button = panel.querySelector('button');
  button.addEventListener('click', () => execute(panel, button));
  button.disabled = false;
  if (!panel.matches('.bdd-case')) panel.querySelector('[role=status]').textContent = 'Pronto para executar';
}
