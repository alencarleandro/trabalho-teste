import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createApi } from './api.js';

const cut = {
  customerName: 'Ana Souza', customerContact: 'ana@example.test',
  serviceId: 1, startsAt: '2030-06-10T14:00:00Z'
};
const massage = {
  customerName: 'Bruno Lima', customerContact: 'bruno@example.test',
  serviceId: 2, startsAt: '2030-06-10T13:30:00Z'
};
const availability = ({ serviceId, startsAt }) =>
  '/appointments/availability?' + new URLSearchParams({ serviceId, startsAt });

const scenarios = {
  bdd: [
    { label: 'Criar a reserva de Ana', method: 'POST', path: '/appointments', payload: cut, expected: 201, check: b => b.status === 'confirmed' },
    { label: 'Tentar agendar a massagem', method: 'POST', path: '/appointments', payload: massage, expected: 409, check: b => b.error === 'SLOT_CONFLICT' },
    { label: 'Conferir a disponibilidade', method: 'GET', path: availability(massage), expected: 200, check: b => b.available === false },
    { label: 'Conferir as reservas gravadas', method: 'GET', path: '/appointments', expected: 200, check: b => b.length === 1 && b[0].serviceId === 1 }
  ],
  falhas: [
    { label: 'Criar a reserva de Ana', method: 'POST', path: '/appointments', payload: cut, expected: 201, check: b => b.status === 'confirmed' },
    { label: 'Cancelar com falha ativa', method: 'PATCH', path: '/appointments/:id/cancel', inject: true, expected: 500, check: b => b.error === 'INTERNAL_ERROR' },
    { label: 'Consultar a reserva após a falha', method: 'GET', path: '/appointments/:id', expected: 200, check: b => b.status === 'confirmed' },
    { label: 'Repetir o cancelamento sem falha', method: 'PATCH', path: '/appointments/:id/cancel', expected: 200, check: b => b.status === 'cancelled' },
    { label: 'Conferir se o horário foi liberado', method: 'GET', path: availability(cut), expected: 200, check: b => b.available === true }
  ]
};

const base = '/lab/guiado';
const expiresIn = 15 * 60_000;
function json(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
  return true;
}

export function createGuidedLab() {
  const sessions = new Map();

  function close(id) {
    const session = sessions.get(id);
    if (!session) return;
    clearTimeout(session.expiry);
    if (session.server.listening) session.server.close();
    sessions.delete(id);
  }

  async function start(response, scenario) {
    if ([...sessions.values()].filter(session => !session.finished).length >= 16) {
      return json(response, 429, { message: 'Aguarde ou reinicie uma prática já aberta.' });
    }
    if (sessions.size >= 64) {
      const completed = [...sessions].find(([, session]) => session.finished);
      if (completed) close(completed[0]);
    }
    const id = randomUUID();
    const session = { scenario, results: [], appointmentId: null, injecting: false, busy: false };
    const { server, db } = createApi({
      dbPath: ':memory:',
      now: () => Date.parse('2030-06-01T12:00:00Z'),
      checkpoint(_stage, id) {
        if (!session.injecting) return;
        session.intermediate = db.prepare('SELECT status FROM appointments WHERE id = ?').get(id)?.status;
        throw new Error('FI02: interrupção entre UPDATE e COMMIT');
      },
      onError(error) { if (!session.injecting) console.error(error); }
    });
    session.server = server;
    session.expiry = setTimeout(() => close(id), expiresIn).unref();
    sessions.set(id, session);
    try {
      server.listen(0, '127.0.0.1');
      await once(server, 'listening');
      session.origin = 'http://127.0.0.1:' + server.address().port;
      return json(response, 201, { id, steps: scenarios[scenario].map(step => step.label) });
    } catch (error) {
      close(id);
      throw error;
    }
  }

  async function advance(response, session, position) {
    const step = scenarios[session.scenario][position];
    if (session.results[position]) return json(response, 200, session.results[position]);
    if (!step || session.busy || position !== session.results.length ||
        session.results.some(result => !result.passed)) {
      return json(response, 409, { message: 'Execute as etapas na ordem do roteiro.' });
    }
    session.busy = true;
    session.injecting = step.inject === true;
    session.intermediate = undefined;
    try {
      const route = step.path.replace(':id', session.appointmentId);
      const raw = await fetch(session.origin + route, {
        method: step.method,
        headers: { connection: 'close', ...(step.payload && { 'content-type': 'application/json' }) },
        body: JSON.stringify(step.payload),
        signal: AbortSignal.timeout(3000)
      });
      const body = await raw.json();
      const snapshot = await fetch(session.origin + '/appointments', {
        headers: { connection: 'close' }, signal: AbortSignal.timeout(3000)
      });
      if (!snapshot.ok) throw new Error('Não foi possível ler a agenda após a etapa.');
      const appointments = await snapshot.json();
      const result = {
        method: step.method, path: route, payload: step.payload, status: raw.status,
        expected: step.expected, body, appointments, injected: session.injecting,
        change: session.injecting ? {
          before: session.results.at(-1)?.appointments[0]?.status,
          intermediate: session.intermediate,
          after: appointments.find(item => item.id === session.appointmentId)?.status
        } : undefined,
        passed: raw.status === step.expected && step.check(body)
      };
      if (position === 0 && result.passed) session.appointmentId = body.id;
      session.results.push(result);
      if (!result.passed || position + 1 === scenarios[session.scenario].length) {
        session.finished = true;
        session.server.close();
      }
      return json(response, 200, result);
    } catch (error) {
      console.error(error);
      session.finished = true;
      if (session.server.listening) session.server.close();
      return json(response, 503, { message: 'A resposta da API ficou indisponível. Reinicie o roteiro.' });
    } finally {
      session.busy = false;
      session.injecting = false;
    }
  }

  return {
    handles: path => path.startsWith(base + '/'),
    async send(request, response, path) {
      request.resume();
      if (request.headers['x-agendafacil-lab'] !== '1') {
        return json(response, 400, { message: 'Abra a prática no laboratório.' });
      }
      const match = /^\/lab\/guiado\/(bdd|falhas|[a-f0-9-]{36})(?:\/(\d))?$/.exec(path);
      if (!match) return json(response, 404, { message: 'Roteiro não encontrado.' });
      const [, key, index] = match;
      if (request.method === 'GET' && index === undefined && Object.hasOwn(scenarios, key)) {
        return json(response, 200, {
          draft: cut,
          alternative: key === 'bdd' ? massage : null,
          steps: scenarios[key].map(step => step.label)
        });
      }
      if (request.method === 'POST' && index === undefined && Object.hasOwn(scenarios, key)) {
        return start(response, key);
      }
      const session = sessions.get(key);
      if (!session) return json(response, 404, { message: 'A prática expirou. Reinicie o roteiro.' });
      if (request.method === 'POST' && index !== undefined) {
        if (session.finished && !session.results[index]) {
          return json(response, 409, { message: 'O roteiro terminou. Reinicie para tentar novamente.' });
        }
        return advance(response, session, Number(index));
      }
      if (request.method === 'DELETE' && index === undefined && !session.busy) {
        close(key);
        return json(response, 200, { closed: true });
      }
      return json(response, 409, { message: 'Aguarde a etapa atual antes de reiniciar.' });
    },
    stop() { for (const id of sessions.keys()) close(id); }
  };
}
