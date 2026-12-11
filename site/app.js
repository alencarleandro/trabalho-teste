const get = (id) => document.getElementById(id);
const form = get('booking');
const serviceInput = get('service');
const dateInput = get('start');
const checkButton = get('check');
const bookButton = form.querySelector('button[type=submit]');
const dateFormat = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const metricsFormat = (digits) => new Intl.NumberFormat('pt-BR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const services = new Map();
const initialDate = new Date(Date.now() + 86_400_000);
initialDate.setMinutes(0, 0, 0);
dateInput.value = new Date(initialDate.getTime() - initialDate.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

async function request(path, options) {
  const response = await fetch(new URL(path, document.baseURI), options);
  const data = await response.json();
  if (options || path.startsWith('appointments/availability')) {
    get('http-status').textContent = (options?.method || 'GET') + ' /' + path + ' → HTTP ' + response.status;
    get('http-body').hidden = false;
    get('http-body').textContent = JSON.stringify(data, null, 2);
  }
  if (!response.ok) throw new Error(data.message ?? `A API respondeu HTTP ${response.status}.`);
  return data;
}

function feedback(text, tone = '') {
  get('feedback').textContent = text;
  get('feedback').dataset.tone = tone;
}

function slot() {
  return { serviceId: Number(serviceInput.value), startsAt: new Date(dateInput.value).toISOString() };
}

async function showAppointments(inspect = false) {
  const button = get('refresh');
  const list = get('appointments');
  const status = get('list-status');
  button.disabled = true;
  try {
    const rows = await request('appointments', inspect ? { method: 'GET' } : undefined);
    list.replaceChildren(...rows.slice().reverse().map((row) => {
      const active = row.status === 'confirmed';
      const item = element('li');
      const content = element('div');
      content.append(element('strong', services.get(row.serviceId)?.name ?? `Serviço ${row.serviceId}`));
      content.append(element('span', `${dateFormat.format(new Date(row.startsAt))} · #${row.id}`, 'appointment-date'));
      const actions = element('div', '', 'appointment-actions');
      actions.append(element('span', active ? 'Confirmada' : 'Cancelada', active ? 'status active' : 'status'));
      const detail = element('button', 'Consultar', 'quiet cancel');
      detail.type = 'button';
      detail.setAttribute('aria-label', 'Consultar reserva #' + row.id);
      detail.addEventListener('click', async () => {
        try {
          await request(`appointments/${row.id}`, { method: 'GET' });
        } catch (error) {
          feedback(error.message, 'error');
        }
      });
      actions.append(detail);
      if (active) {
        const cancel = element('button', 'Cancelar', 'quiet cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', async () => {
          cancel.disabled = true;
          try {
            await request(`appointments/${row.id}/cancel`, { method: 'PATCH' });
            feedback(`Reserva #${row.id} cancelada. O horário está livre.`, 'success');
            await showAppointments();
          } catch (error) {
            feedback(error.message, 'error');
          } finally {
            cancel.disabled = false;
          }
        });
        actions.append(cancel);
      }
      item.append(content, actions);
      return item;
    }));
    status.textContent = rows.length ? '' : 'Nenhuma reserva cadastrada.';
  } catch {
    status.textContent = 'Não foi possível consultar as reservas. Tente atualizar.';
  } finally {
    button.disabled = false;
  }
}

get('refresh').addEventListener('click', () => showAppointments(true));

checkButton.addEventListener('click', async () => {
  if (!form.reportValidity()) return;
  checkButton.disabled = true;
  try {
    const result = await request(`appointments/availability?${new URLSearchParams(slot())}`);
    feedback(result.available ? 'Horário disponível.' : 'Esse intervalo está ocupado.', result.available ? 'success' : 'error');
  } catch (error) {
    feedback(error.message, 'error');
  } finally {
    checkButton.disabled = false;
  }
});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  bookButton.disabled = true;
  try {
    const result = await request('appointments', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ customerName: 'Cliente de demonstração', customerContact: 'demo@example.test', ...slot() })
    });
    feedback(`Reserva #${result.id} confirmada.`, 'success');
    await showAppointments();
  } catch (error) {
    feedback(error.message, 'error');
  } finally {
    bookButton.disabled = false;
  }
});

async function showCatalog() {
  try {
    const catalog = await request('services');
    for (const service of catalog) services.set(service.id, service);
    serviceInput.replaceChildren(...catalog.map((service) => new Option(
      `${service.name} · ${service.durationMinutes} min · ${money.format(service.priceCents / 100)}`,
      service.id
    )));
    serviceInput.disabled = bookButton.disabled = checkButton.disabled = catalog.length === 0;
  } catch {
    feedback('Catálogo indisponível. Recarregue a página para tentar novamente.', 'error');
  }
  await showAppointments();
}

async function showMetrics() {
  try {
    const { experiments } = await request('materiais/desempenho.json');
    for (const result of experiments) {
      const row = element('tr');
      const users = element('th', String(result.users));
      users.scope = 'row';
      row.append(users);
      for (const [value, digits, unit] of [
        [result.targetSeconds, 0, ' s'], [result.requests, 0, ''],
        [result.meanMs, 3, ' ms'], [result.p95Ms, 3, ' ms'],
        [result.requestsPerSecond, 2, ''], [result.errorPercent, 3, '%']
      ]) row.append(element('td', metricsFormat(digits).format(value) + unit));
      get('metrics').append(row);
      const caption = element('p', result.users + ' usuários · p95 ' + metricsFormat(3).format(result.p95Ms) + ' ms');
      const meter = document.createElement('meter');
      meter.max = Math.max(...experiments.map(item => item.p95Ms));
      meter.value = result.p95Ms;
      meter.setAttribute('aria-label', caption.textContent);
      get('p95-chart').append(caption, meter);
    }
    const [first, second] = experiments;
    if (first?.p95Ms > 0 && first.requestsPerSecond > 0 && second) {
      const p95 = metricsFormat(2).format(second.p95Ms / first.p95Ms);
      const variation = 100 * (second.requestsPerSecond / first.requestsPerSecond - 1);
      const change = new Intl.NumberFormat('pt-BR', { signDisplay: 'exceptZero', maximumFractionDigits: 2 }).format(variation);
      get('performance-note').textContent = `Com 30 usuários, o p95 foi ${p95}× o da carga de 10 e a vazão variou ${change}%.`;
    }
  } catch {
    get('metrics-status').textContent = 'A tabela de métricas está indisponível.';
  }
}

showCatalog();
showMetrics();
document.getElementById('show-catalog').onclick = async () => {
  try { await request('services', {method:'GET'}); } catch(error) { feedback(error.message,'error'); }
};
