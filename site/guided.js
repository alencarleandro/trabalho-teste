async function api(path, method) {
  const response = await fetch(new URL('lab/guiado/' + path, document.baseURI), {
    method, headers: { 'x-agendafacil-lab': '1' }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'Não foi possível executar a etapa.');
  return data;
}

function addResult(list, label, result) {
  for (const item of list.querySelectorAll('details')) item.open = false;
  const item = document.createElement('li');
  const details = document.createElement('details');
  details.open = true;
  const title = document.createElement('summary');
  title.textContent = `${label} · HTTP ${result.status}${result.passed ? ' · Resultado esperado' : ` · Esperado HTTP ${result.expected}`}`;
  title.dataset.result = result.passed ? 'passed' : 'failed';
  const output = document.createElement('pre');
  output.tabIndex = 0;
  output.textContent = [
    result.method + ' ' + result.path,
    result.injected ? 'FI02 ativa nesta chamada' : null,
    result.payload && JSON.stringify(result.payload, null, 2),
    '',
    'Resposta HTTP ' + result.status,
    JSON.stringify(result.body, null, 2)
  ].filter(line => line != null).join('\n');
  details.append(title, output);
  item.append(details);
  list.append(item);
}

for (const panel of document.querySelectorAll('[data-guided]')) {
  const next = panel.querySelector('[data-next]');
  const reset = panel.querySelector('[data-reset]');
  const status = panel.querySelector('[role=status]');
  const log = panel.querySelector('ol');
  const startLabel = next.textContent;
  let session;
  let position = 0;
  let finished = false;

  next.addEventListener('click', async () => {
    next.disabled = reset.disabled = true;
    try {
      if (!session) {
        session = await api(panel.dataset.guided, 'POST');
        reset.hidden = false;
      }
      const result = await api(`${session.id}/${position}`, 'POST');
      addResult(log, session.steps[position], result);
      position++;
      finished = !result.passed || position === session.steps.length;
      next.textContent = finished ? 'Roteiro encerrado' : session.steps[position];
      status.textContent = result.passed
        ? (finished ? 'Roteiro concluído.' : 'Etapa conferida. Prossiga para a próxima.')
        : 'O resultado divergiu do esperado. Confira a resposta ou reinicie.';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      next.disabled = finished;
      reset.disabled = false;
    }
  });

  reset.addEventListener('click', async () => {
    next.disabled = reset.disabled = true;
    try {
      if (session) await api(session.id, 'DELETE');
    } catch (error) {
      if (!error.message.includes('expirou')) {
        status.textContent = error.message;
        next.disabled = finished;
        reset.disabled = false;
        return;
      }
    }
    session = undefined;
    position = 0;
    finished = false;
    log.replaceChildren();
    status.textContent = 'Roteiro reiniciado.';
    next.textContent = startLabel;
    next.disabled = reset.disabled = false;
    reset.hidden = true;
  });
}
