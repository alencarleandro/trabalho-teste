import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createApi } from './api.js';
import { scenarioDates } from './scenario-dates.js';

function buildScenarios() {
  const dates = scenarioDates();
  const cut = {
    customerName: 'Ana Souza', customerContact: 'ana@example.test',
    serviceId: 1, startsAt: dates.cut
  };
  const massage = {
    customerName: 'Bruno Lima', customerContact: 'bruno@example.test',
    serviceId: 2, startsAt: dates.massage
  };
  const past = { ...cut, startsAt: dates.past };
  const availability = ({ serviceId, startsAt }) =>
    '/appointments/availability?' + new URLSearchParams({ serviceId, startsAt });

  const scenarios = {
    'bdd-valida': [
      { label: 'Criar a reserva de Ana', method: 'POST', path: '/appointments', payload: cut, expected: 201, check: b => b.status === 'confirmed' },
      { label: 'Reiniciar a API de teste e consultar', method: 'GET', path: '/appointments/:id', restart: true, expected: 200, check: (b, session) => isDeepStrictEqual(b, session.results[0].body) }
    ],
    'bdd-passada': [
      { label: 'Tentar reservar na data passada', method: 'POST', path: '/appointments', payload: past, expected: 422, check: b => b.error === 'START_IN_PAST' },
      { label: 'Consultar a agenda vazia', method: 'GET', path: '/appointments', expected: 200, check: b => Array.isArray(b) && b.length === 0 }
    ],
    bdd: [
      { label: 'Criar a reserva de Ana', method: 'POST', path: '/appointments', payload: cut, expected: 201, check: b => b.status === 'confirmed' },
      { label: 'Tentar agendar a massagem', method: 'POST', path: '/appointments', payload: massage, expected: 409, check: b => b.error === 'SLOT_CONFLICT' },
      { label: 'Conferir a disponibilidade', method: 'GET', path: availability(massage), expected: 200, check: b => b.available === false },
      { label: 'Conferir as reservas gravadas', method: 'GET', path: '/appointments', expected: 200, check: b => b.length === 1 && b[0].serviceId === 1 }
    ],
    'falhas-criacao': [
      { label: 'Tentar criar com falha', method: 'POST', path: '/appointments', payload: cut, inject: true, expected: 500,
        check: (body, session, rows) => body.error === 'INTERNAL_ERROR' && session.insertBlocked && rows.length === 0 },
      { label: 'Consultar a agenda vazia', method: 'GET', path: '/appointments', expected: 200, check: rows => rows.length === 0 },
      { label: 'Conferir se o horário está livre', method: 'GET', path: availability(cut), expected: 200, check: body => body.available === true },
      { label: 'Repetir a reserva sem falha', method: 'POST', path: '/appointments', payload: cut, expected: 201,
        check: (body, session, rows) => body.status === 'confirmed' && rows.length === 1 && rows[0].id === body.id }
    ],
    falhas: [
      { label: 'Criar a reserva de Ana', method: 'POST', path: '/appointments', payload: cut, expected: 201, check: b => b.status === 'confirmed' },
      { label: 'Tentar cancelar com falha', method: 'PATCH', path: '/appointments/:id/cancel', inject: true, expected: 500,
        check: (body, session, rows) => body.error === 'INTERNAL_ERROR' && session.intermediate === 'cancelled' && rows[0]?.status === 'confirmed' },
      { label: 'Consultar a reserva após a falha', method: 'GET', path: '/appointments/:id', expected: 200, check: b => b.status === 'confirmed' },
      { label: 'Repetir o cancelamento sem falha', method: 'PATCH', path: '/appointments/:id/cancel', expected: 200, check: b => b.status === 'cancelled' },
      { label: 'Conferir se o horário foi liberado', method: 'GET', path: availability(cut), expected: 200, check: b => b.available === true }
    ]
  };
  return { scenarios, cut, past, massage, clock: dates.clock };
}

const base = '/lab/guiado';
const expiresIn = 15 * 60_000;
function json(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
  return true;
}

export function createGuidedLab() {
  const sessions = new Map();

  async function stopServer(session) {
    if (!session.serverClosed && session.server?.listening) {
      session.serverClosed = once(session.server, 'close');
      session.server.close();
    }
    await session.serverClosed;
  }

  async function dispose(session) {
    await stopServer(session);
    const directory = session.directory;
    if (!directory) return;
    session.directory = undefined;
    await rm(directory, { recursive: true, force: true });
  }

  async function close(id) {
    const session = sessions.get(id);
    if (!session) return;
    clearTimeout(session.expiry);
    sessions.delete(id);
    session.closed = true;
    await dispose(session);
  }

  async function launch(session) {
    if (session.closed) throw new Error('A sessão de teste foi encerrada.');
    const { server, db } = createApi({
      dbPath: session.dbPath,
      now: () => Date.parse(session.clock),
      checkpoint(_stage, id) {
        if (!session.injecting) return;
        session.intermediate = db.prepare('SELECT status FROM appointments WHERE id = ?').get(id)?.status;
        throw new Error('FI02: interrupção entre UPDATE e COMMIT');
      },
      onError(error) {
        if (error.message === 'FI01: INSERT abortado') session.insertBlocked = true;
        if (!session.injecting) console.error(error);
      }
    });
    session.server = server;
    session.db = db;
    session.serverClosed = undefined;
    const listening = once(server, 'listening');
    server.listen(0, '127.0.0.1');
    try {
      await listening;
    } catch (error) {
      db.close();
      throw error;
    }
    session.origin = 'http://127.0.0.1:' + server.address().port;
  }

  async function start(response, scenario, steps, clock) {
    if ([...sessions.values()].filter(session => !session.finished).length >= 16) {
      return json(response, 429, { message: 'Aguarde ou reinicie uma prática já aberta.' });
    }
    if (sessions.size >= 64) {
      const completed = [...sessions].find(([, session]) => session.finished);
      if (completed) await close(completed[0]);
    }
    const id = randomUUID();
    const session = { scenario, steps, clock, results: [], appointmentId: null, injecting: false, busy: false, dbPath: ':memory:' };
    session.expiry = setTimeout(() => close(id).catch(console.error), expiresIn).unref();
    sessions.set(id, session);
    try {
      if (scenario === 'bdd-valida') {
        session.directory = await mkdtemp(join(tmpdir(), 'agenda-pratica-'));
        session.dbPath = join(session.directory, 'agenda.sqlite');
      }
      await launch(session);
      return json(response, 201, { id, clock, steps: steps.map(step => step.label) });
    } catch (error) {
      if (sessions.has(id)) await close(id);
      else await dispose(session);
      throw error;
    }
  }

  async function advance(response, session, position) {
    const step = session.steps[position];
    if (session.results[position]) return json(response, 200, session.results[position]);
    if (!step || session.busy || position !== session.results.length ||
        session.results.some(result => !result.passed)) {
      return json(response, 409, { message: 'Execute as etapas na ordem do roteiro.' });
    }
    session.busy = true;
    session.injecting = step.inject === true;
    session.intermediate = undefined;
    try {
      if (step.restart) {
        await stopServer(session);
        await launch(session);
      }
      const route = step.path.replace(':id', session.appointmentId);
      const blockInsert = session.injecting && session.scenario === 'falhas-criacao';
      if (blockInsert) {
        session.db.exec(`
          CREATE TEMP TRIGGER reject_appointment BEFORE INSERT ON main.appointments
          BEGIN SELECT RAISE(ABORT, 'FI01: INSERT abortado'); END
        `);
      }
      const raw = await fetch(session.origin + route, {
        method: step.method,
        headers: { connection: 'close', ...(step.payload && { 'content-type': 'application/json' }) },
        body: JSON.stringify(step.payload),
        signal: AbortSignal.timeout(3000)
      });
      const body = await raw.json();
      if (blockInsert) session.db.exec('DROP TRIGGER reject_appointment');
      const snapshot = await fetch(session.origin + '/appointments', {
        headers: { connection: 'close' }, signal: AbortSignal.timeout(3000)
      });
      if (!snapshot.ok) throw new Error('Não foi possível ler a agenda após a etapa.');
      const appointments = await snapshot.json();
      const result = {
        method: step.method, path: route, payload: step.payload, status: raw.status,
        expected: step.expected, body, appointments, injected: session.injecting,
        restarted: step.restart === true,
        change: session.injecting && session.scenario === 'falhas' ? {
          before: session.results.at(-1)?.appointments[0]?.status,
          intermediate: session.intermediate,
          after: appointments.find(item => item.id === session.appointmentId)?.status
        } : undefined,
        passed: raw.status === step.expected && step.check(body, session, appointments)
      };
      if (position === 0 && result.passed && raw.status === 201) session.appointmentId = body.id;
      session.results.push(result);
      if (!result.passed || position + 1 === session.steps.length) {
        session.finished = true;
        await dispose(session);
      }
      return json(response, 200, result);
    } catch (error) {
      console.error(error);
      session.finished = true;
      await dispose(session).catch(console.error);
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
      const match = /^\/lab\/guiado\/(bdd(?:-valida|-passada)?|falhas(?:-criacao)?|[a-f0-9-]{36})(?:\/(\d))?$/.exec(path);
      if (!match) return json(response, 404, { message: 'Roteiro não encontrado.' });
      const [, key, index] = match;
      const { scenarios, cut, past, massage, clock } = buildScenarios();
      if (request.method === 'GET' && index === undefined && Object.hasOwn(scenarios, key)) {
        return json(response, 200, {
          draft: key === 'bdd-passada' ? past : cut,
          clock,
          alternative: key === 'bdd' ? massage : null,
          steps: scenarios[key].map(step => step.label)
        });
      }
      if (request.method === 'POST' && index === undefined && Object.hasOwn(scenarios, key)) {
        return start(response, key, scenarios[key], clock);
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
        await close(key);
        return json(response, 200, { closed: true });
      }
      return json(response, 409, { message: 'Aguarde a etapa atual antes de reiniciar.' });
    },
    stop() { return Promise.all([...sessions.keys()].map(close)); }
  };
}
