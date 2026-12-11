const services = { 1: 'Corte de cabelo · 30 min', 2: 'Massagem · 60 min' };
const statuses = { confirmed: 'Confirmada', cancelled: 'Cancelada' };
const explanations = {
  'bdd-valida': [
    'A API retornou 201 e a reserva confirmada aparece na agenda de teste.',
    'A API de teste foi encerrada e reaberta. A consulta retornou a mesma reserva confirmada no mesmo arquivo SQLite.'
  ],
  'bdd-passada': [
    'A data escolhida está antes do relógio do cenário. A API retornou 422 com START_IN_PAST.',
    'A listagem retornou vazia. A tentativa recusada não gravou uma reserva.'
  ],
  bdd: [
    'O corte da Ana foi gravado das 14h às 14h30. Selecione Bruno para abrir o segundo formulário.',
    'A massagem começa antes, mas termina às 14h30. A API detectou os 30 minutos de sobreposição e recusou a segunda reserva.',
    'A disponibilidade retornou false para o intervalo da massagem. A agenda continua ocupada pelo corte.',
    'A consulta confirma que só a reserva da Ana ficou gravada.'
  ],
  'falhas-criacao': [
    'O SQLite bloqueou a gravação. O erro 500 era esperado. Consulte a agenda para verificar se alguma reserva ficou salva.',
    'A agenda está vazia. Confira se o horário de Ana continua livre.',
    'O horário está livre. Repita a reserva com os mesmos dados.',
    'A API retornou 201. A agenda agora contém uma única reserva confirmada para Ana.'
  ],
  falhas: [
    'A reserva está confirmada. Tente cancelar para observar a falha antes da confirmação da transação.',
    'O UPDATE chegou a marcar a reserva como cancelada dentro da transação. A exceção disparou o rollback. Consulte a reserva para confirmar o estado.',
    'A reserva continua confirmada. Repita o cancelamento sem a falha.',
    'Desta vez a transação terminou. A reserva aparece como cancelada.',
    'A disponibilidade retornou true. O cancelamento liberou o intervalo.'
  ]
};
const practices = {
  'bdd-valida': ['Prática de reserva válida', 'A reserva é para hoje, após o horário simulado do teste. A consulta após reiniciar usa o mesmo arquivo SQLite.', 'Comece criando a reserva de Ana.'],
  'bdd-passada': ['Prática de data passada', 'A data predefinida vem antes do relógio da API de teste.', 'Envie a tentativa com a data passada.'],
  bdd: ['Prática de sobreposição', 'A agenda começa vazia. Use os dados de Ana e Bruno, já preenchidos e bloqueados.', 'Comece criando a reserva de Ana.'],
  'falhas-criacao': ['FI01 · Falha na criação', 'O banco bloqueia apenas a primeira tentativa de salvar a reserva de Ana.', 'Tente criar a reserva para observar o erro de gravação.'],
  falhas: ['FI02 · Falha no cancelamento', 'O primeiro cancelamento é interrompido depois da alteração e antes da confirmação no banco.', 'Comece criando a reserva de Ana.']
};

async function api(path, method = 'GET') {
  const response = await fetch(new URL('lab/guiado/' + path, document.baseURI), {
    method, headers: { 'x-agendafacil-lab': '1' }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || 'A prática não está disponível.');
  return data;
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function interval(startsAt, minutes) {
  const end = new Date(Date.parse(startsAt) + minutes * 60_000).toISOString();
  return startsAt.slice(11, 16) + ' – ' + end.slice(11, 16);
}

function dateLabel(value) {
  const [year, month, day] = value.slice(0, 10).split('-');
  return [day, month, year].join('/');
}

function mount(panel, config) {
  const get = name => panel.querySelector('[data-' + name + ']');
  const mode = panel.dataset.guided;
  const overlap = mode === 'bdd';
  const [title, intro, startMessage] = practices[mode];
  const form = panel.querySelector('form');
  const picker = [...panel.querySelectorAll('[data-person]')];
  const reset = get('reset');
  const history = get('history');
  const actions = config.steps.map((label, index) => {
    const button = element('button', label, 'button outline');
    button.type = 'button';
    button.addEventListener('click', () => advance(index));
    get('actions').append(button);
    return button;
  });
  let session;
  let position = 0;
  let busy = false;
  let stopped = false;
  let person = 'draft';

  function showDraft() {
    const item = config[person];
    form.elements.customer.value = item.customerName;
    form.elements.service.value = services[item.serviceId];
    form.elements.date.value = dateLabel(item.startsAt);
    form.elements.interval.value = interval(item.startsAt, item.serviceId === 1 ? 30 : 60);
    for (const button of picker) button.setAttribute('aria-pressed', String(button.dataset.person === person));
  }

  function controls() {
    for (const [index, button] of actions.entries()) {
      const ready = !busy && !stopped && index === position &&
        (!overlap || index !== 1 || person === 'alternative');
      button.disabled = !ready;
      button.classList.toggle('primary', index === position);
      button.classList.toggle('outline', index !== position);
    }
    reset.hidden = !session;
    reset.disabled = busy;
    for (const button of picker) button.disabled = busy || (button.dataset.person === 'alternative' && position === 0);
  }

  function showAgenda(rows) {
    const list = get('reservations');
    get('empty').hidden = rows.length > 0;
    list.replaceChildren(...rows.map(row => {
      const item = element('li', '');
      const description = element('div', '');
      description.append(element('strong', row.customerName + ' · ' + services[row.serviceId].split(' · ')[0]));
      description.append(element('span', row.startsAt.slice(11, 16) + ' – ' + row.endsAt.slice(11, 16) + ' UTC · #' + row.id, 'appointment-date'));
      const active = row.status === 'confirmed';
      item.append(description, element('span', statuses[row.status], active ? 'status active' : 'status'));
      return item;
    }));
  }

  function display(label, result) {
    const call = result.method + ' ' + result.path;
    get('http').hidden = false;
    get('response').hidden = false;
    get('payloads').hidden = false;
    get('response').textContent = (result.restarted ? 'Após reiniciar a API de teste · ' : '') + call + ' → HTTP ' + result.status;
    get('response').dataset.expected = String(result.passed);
    get('request').textContent = result.payload ? JSON.stringify(result.payload, null, 2) : 'Sem corpo. Veja a rota acima.';
    get('body').textContent = JSON.stringify(result.body, null, 2);
    const log = element('li', label + ' · HTTP ' + result.status);
    history.querySelector('ol').append(log);
    history.hidden = false;
    showAgenda(result.appointments);

    if (overlap) {
      get('time-cut').classList.toggle('saved', result.appointments.some(row => row.serviceId === 1));
      if (result.body?.error === 'SLOT_CONFLICT') {
        get('time-massage').textContent = 'Massagem recusada';
        get('time-massage').classList.add('rejected');
        get('overlap-note').textContent = 'A faixa em comum é 14h–14h30. Só o corte ficou salvo.';
      }
    }
    if (result.change) {
      get('rollback').hidden = false;
      for (const stage of ['before', 'intermediate', 'after']) {
        get(stage).textContent = statuses[result.change[stage]] ?? 'Estado indisponível';
      }
    }
  }

  async function advance(index) {
    busy = true;
    controls();
    try {
      if (!session) {
        session = await api(mode, 'POST');
        if (session.clock !== config.clock) {
          config = await api(mode);
          showDraft();
          showIntro();
        }
      }
      const result = await api(session.id + '/' + index, 'POST');
      display(config.steps[index], result);
      position++;
      stopped = !result.passed || position === actions.length;
      const message = result.passed ? explanations[mode][index] : 'O resultado divergiu do esperado. Confira a resposta e reinicie.';
      get('guided-status').textContent = message;
    } catch (error) {
      get('guided-status').textContent = error.message;
    } finally {
      busy = false;
      controls();
    }
  }

  reset.addEventListener('click', async () => {
    busy = true;
    controls();
    try {
      await api(session.id, 'DELETE');
    } catch (error) {
      if (!error.message.includes('expirou')) {
        get('guided-status').textContent = error.message;
        busy = false;
        controls();
        return;
      }
    }
    session = undefined;
    position = 0;
    stopped = busy = false;
    person = 'draft';
    showDraft();
    showAgenda([]);
    for (const name of ['response', 'payloads', 'rollback', 'history']) get(name).hidden = true;
    history.querySelector('ol').replaceChildren();
    get('http').hidden = true;
    history.open = false;
    get('time-cut').classList.remove('saved');
    get('time-massage').textContent = 'Massagem de Bruno';
    get('time-massage').classList.remove('rejected');
    get('overlap-note').textContent = 'Os intervalos coincidem entre 14h e 14h30.';
    get('guided-status').textContent = 'Prática reiniciada. ' + startMessage;
    controls();
    actions[0].focus();
  });

  for (const button of picker) {
    button.addEventListener('click', () => {
      person = button.dataset.person;
      showDraft();
      controls();
      if (position === 1) get('guided-status').textContent = person === 'alternative'
        ? 'Os dados de Bruno já estão carregados. Tente agendar a massagem.'
        : 'Selecione Bruno para ver a segunda reserva.';
    });
  }
  form.addEventListener('submit', event => event.preventDefault());
  get('practice-title').textContent = title;
  function showIntro() {
    get('practice-intro').textContent = intro + ' Relógio do teste: ' + dateLabel(config.clock) + ' às 12h UTC.';
  }
  showIntro();
  get('profiles').hidden = !overlap;
  get('overlap').hidden = !overlap;
  get('guided-status').textContent = startMessage;
  showDraft();
  controls();
}

const template = document.getElementById('guided-template');
for (const panel of document.querySelectorAll('[data-guided]')) {
  panel.append(template.content.cloneNode(true));
  api(panel.dataset.guided).then(config => mount(panel, config)).catch(error => {
    panel.replaceChildren(element('p', error.message));
  });
}
