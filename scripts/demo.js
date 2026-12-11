import assert from 'node:assert/strict';
import { test } from 'node:test';
import { availability, booking, fixture } from '../support/fixture.js';

await test('Demonstração da API HTTP com banco SQLite temporário', async (context) => {
  const api = await fixture(context);

  async function show(path, status, method = 'GET', body) {
    const result = await api.request(path, method, body);
    assert.equal(result.status, status);
    console.log(`${method} ${path} -> HTTP ${result.status}`);
    console.log(JSON.stringify(result.body, null, 2));
    return result;
  }

  await show('/services', 200);
  await show(availability(), 200);
  const created = await show('/appointments', 201, 'POST', booking);
  await show('/appointments', 409, 'POST', { ...booking, customerName: 'Bruno Lima' });
  await show(created.location, 200);
  await show(`${created.location}/cancel`, 200, 'PATCH');
  await show(availability(), 200);
  await show('/appointments', 200);
});
