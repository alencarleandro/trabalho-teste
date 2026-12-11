import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availability, booking, fixture } from '../support/fixture.js';

function assertInternalError(response) {
  assert.equal(response.status, 500);
  assert.equal(response.location, null);
  assert.deepEqual(response.body, {
    error: 'INTERNAL_ERROR',
    message: 'Falha interna ao processar a solicitação.'
  });
}

test('FI01 | SQLite aborta o INSERT e o horário segue disponível', async (context) => {
  const api = await fixture(context);
  api.db.exec(`
    CREATE TEMP TRIGGER reject_appointment BEFORE INSERT ON main.appointments
    BEGIN
      SELECT RAISE(ABORT, 'FI01: INSERT abortado por trigger SQLite');
    END
  `);

  const failed = await api.request('/appointments', 'POST', booking);
  assertInternalError(failed);
  assert.match(api.errors[0], /FI01: INSERT abortado/);
  const afterFailure = await api.request('/appointments');
  assert.equal(afterFailure.status, 200);
  assert.deepEqual(afterFailure.body, []);
  const slot = await api.request(availability());
  assert.equal(slot.status, 200);
  assert.equal(slot.body.available, true);

  api.db.exec('DROP TRIGGER reject_appointment');
  const retry = await api.request('/appointments', 'POST', booking);
  assert.equal(retry.status, 201);
  assert.equal((await api.request('/appointments')).body.length, 1);
  context.diagnostic(api.errors[0]);
  context.diagnostic(`POST ${failed.status} ${failed.body.error} | registros: ${afterFailure.body.length} | disponível: ${slot.body.available} | nova tentativa: ${retry.status}`);
});

test('FI02 | Exceção após o UPDATE reverte o cancelamento antes do COMMIT', async (context) => {
  let faultActive = true;
  const api = await fixture(context, {
    checkpoint(point, id) {
      if (faultActive && point === 'afterCancellationUpdate') {
        const changed = api.db.prepare('SELECT status FROM appointments WHERE id = ?').get(id);
        throw new Error(`FI02: falha após UPDATE (${changed.status}) e antes do COMMIT`);
      }
    }
  });
  const created = await api.request('/appointments', 'POST', booking);
  assert.equal(created.status, 201);
  const path = created.location;
  const failed = await api.request(`${path}/cancel`, 'PATCH');
  assertInternalError(failed);
  assert.match(api.errors[0], /FI02: falha após UPDATE \(cancelled\) e antes do COMMIT/);

  await api.restart();
  const afterRestart = await api.request(path);
  assert.equal(afterRestart.status, 200);
  assert.equal(afterRestart.body.status, 'confirmed');
  const conflict = await api.request('/appointments', 'POST', booking);
  assert.equal(conflict.status, 409);
  assert.equal(conflict.body.error, 'SLOT_CONFLICT');
  faultActive = false;
  const retry = await api.request(`${path}/cancel`, 'PATCH');
  assert.equal(retry.status, 200);
  assert.equal(retry.body.status, 'cancelled');
  const slot = await api.request(availability());
  assert.equal(slot.status, 200);
  assert.equal(slot.body.available, true);
  context.diagnostic(api.errors[0]);
  context.diagnostic(`PATCH ${failed.status} | após reinício: ${afterRestart.body.status} | conflito: ${conflict.status} | nova tentativa: ${retry.status}`);
});
