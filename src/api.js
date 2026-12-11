import { createServer } from 'node:http';
import { openStore, transaction } from './store.js';

class RequestError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function send(response, status, body) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function readJson(request) {
  if (request.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    request.resume();
    throw new RequestError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Envie application/json.');
  }
  const chunks = [];
  let bytes = 0;
  let tooLarge = false;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > 16_384) tooLarge = true;
    if (!tooLarge) chunks.push(chunk);
  }
  if (tooLarge) throw new RequestError(413, 'BODY_TOO_LARGE', 'O limite é 16 KiB.');

  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch {
    // A resposta de validação é a mesma para JSON inválido e valores não aceitos.
  }
  throw new RequestError(400, 'INVALID_JSON', 'O corpo deve ser um objeto JSON válido.');
}

function validateId(value) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RequestError(400, 'INVALID_ID', 'O identificador deve ser um inteiro positivo.');
  }
  return value;
}

function validateStart(value, now) {
  // Exige UTC explícito. A comparação canônica também rejeita datas normalizadas, como 30 de fevereiro.
  const format = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
  const timestamp = typeof value === 'string' && format.test(value) ? Date.parse(value) : NaN;
  if (!Number.isFinite(timestamp) ||
      new Date(timestamp).toISOString() !== (value.length === 20 ? value.replace('Z', '.000Z') : value)) {
    throw new RequestError(400, 'INVALID_START', 'Informe uma data ISO 8601 em UTC, com segundos e sufixo Z.');
  }
  if (timestamp <= now()) {
    throw new RequestError(422, 'START_IN_PAST', 'O início deve ser posterior ao horário atual.');
  }
  return timestamp;
}

function customerField(value, name) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > 150) {
    throw new RequestError(400, 'INVALID_CUSTOMER', `Preencha ${name} com até 150 caracteres.`);
  }
  return value.trim();
}

function presentAppointment(row) {
  return {
    ...row,
    startsAt: new Date(row.startsAt).toISOString(),
    endsAt: new Date(row.endsAt).toISOString()
  };
}

export function createApi({
  dbPath, now = Date.now, checkpoint = () => {},
  onError = console.error, publicPrefix = '', demoMode = false, serveSite
}) {
  const { db, statements } = openStore(dbPath);

  function getAppointment(id) {
    const row = statements.appointment.get(id);
    if (!row) throw new RequestError(404, 'APPOINTMENT_NOT_FOUND', 'Agendamento não encontrado.');
    return row;
  }

  function interval(serviceId, value) {
    const service = statements.service.get(validateId(serviceId));
    if (!service) throw new RequestError(404, 'SERVICE_NOT_FOUND', 'Serviço não encontrado.');
    const startsAt = validateStart(value, now);
    const endsAt = startsAt + service.durationMinutes * 60_000;
    return { startsAt, endsAt, available: !statements.conflict.get(endsAt, startsAt) };
  }

  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (publicPrefix && (url.pathname === publicPrefix || url.pathname.startsWith(publicPrefix + '/'))) {
        url.pathname = url.pathname.slice(publicPrefix.length) || '/';
      }
      if (serveSite?.handles(url.pathname) && await serveSite.send(request, response, url.pathname)) return;
      const route = `${request.method} ${url.pathname}`;
      switch (route) {
        case 'GET /services':
          return send(response, 200, statements.listServices.all());
        case 'GET /appointments':
          return send(response, 200, statements.listAppointments.all().map(presentAppointment));
        case 'GET /appointments/availability': {
          const serviceId = url.searchParams.get('serviceId');
          const slot = interval(/^\d+$/.test(serviceId ?? '') ? Number(serviceId) : NaN, url.searchParams.get('startsAt'));
          return send(response, 200, {
            available: slot.available,
            startsAt: new Date(slot.startsAt).toISOString(),
            endsAt: new Date(slot.endsAt).toISOString()
          });
        }
        case 'POST /appointments': {
          const data = await readJson(request);
          const name = demoMode ? 'Cliente de demonstração' : customerField(data.customerName, 'customerName');
          const contact = demoMode ? 'demo@example.test' : customerField(data.customerContact, 'customerContact');
          const created = transaction(db, () => {
            const slot = interval(data.serviceId, data.startsAt);
            if (!slot.available) throw new RequestError(409, 'SLOT_CONFLICT', 'Horário indisponível.');
            const result = statements.insert.run(name, contact, data.serviceId, slot.startsAt, slot.endsAt);
            return getAppointment(result.lastInsertRowid);
          });
          response.setHeader('location', `${publicPrefix}/appointments/${created.id}`);
          return send(response, 201, presentAppointment(created));
        }
      }

      const detail = /^\/appointments\/(\d+)$/.exec(url.pathname);
      if (request.method === 'GET' && detail) {
        return send(response, 200, presentAppointment(getAppointment(validateId(Number(detail[1])))));
      }

      const cancellation = /^\/appointments\/(\d+)\/cancel$/.exec(url.pathname);
      if (request.method === 'PATCH' && cancellation) {
        const id = validateId(Number(cancellation[1]));
        const cancelled = transaction(db, () => {
          const appointment = getAppointment(id);
          if (appointment.status === 'cancelled') {
            throw new RequestError(409, 'ALREADY_CANCELLED', 'O agendamento já foi cancelado.');
          }
          statements.cancel.run(id);
          checkpoint('afterCancellationUpdate', id);
          return getAppointment(id);
        });
        return send(response, 200, presentAppointment(cancelled));
      }
      throw new RequestError(404, 'NOT_FOUND', 'Rota não encontrada.');
    } catch (error) {
      if (error instanceof RequestError) {
        return send(response, error.status, { error: error.code, message: error.message });
      }
      onError(error);
      return send(response, 500, { error: 'INTERNAL_ERROR', message: 'Falha interna ao processar a solicitação.' });
    }
  });
  server.on('close', () => db.close());
  return { server, db };
}
