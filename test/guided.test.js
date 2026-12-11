import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { createGuidedLab } from '../src/guided.js';

test('Os roteiros guiados exercitam as rotas reais em bancos separados', async context => {
  const guided = createGuidedLab();
  const { server } = createApi({ dbPath: ':memory:', publicPrefix: '/agenda-facil', serveSite: guided });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  context.after(async () => {
    await guided.stop();
    return new Promise(resolve => server.close(resolve));
  });
  const origin = 'http://127.0.0.1:' + server.address().port + '/agenda-facil';
  function request(path, method = 'POST') {
    return fetch(origin + '/lab/guiado/' + path, { method, headers: { 'x-agendafacil-lab': '1' } });
  }
  const bdd = await (await request('bdd')).json();
  const valid = await (await request('bdd-valida')).json();
  const past = await (await request('bdd-passada')).json();
  const faults = await (await request('falhas')).json();
  const creation = await (await request('falhas-criacao')).json();
  assert.equal((await request(bdd.id + '/1')).status, 409);

  const actual = [];
  for (const [session, expected] of [
    [bdd, [201, 409, 200, 200]], [faults, [201, 500, 200, 200, 200]],
    [valid, [201, 200]], [past, [422, 200]], [creation, [500, 200, 200, 201]]
  ]) {
    const results = [];
    for (const [index, code] of expected.entries()) {
      const response = await request(`${session.id}/${index}`);
      assert.equal(response.status, 200);
      const result = await response.json();
      assert.equal(result.status, code);
      assert.equal(result.passed, true);
      results.push(result);
    }
    actual.push(results);
  }
  assert.equal(actual[0][3].body.length, 1);
  assert.equal(actual[1][1].injected, true);
  assert.deepEqual(actual[1][1].change, { before: 'confirmed', intermediate: 'cancelled', after: 'confirmed' });
  assert.equal(actual[0][1].appointments[0].customerName, 'Ana Souza');
  assert.equal(actual[1][2].body.status, 'confirmed');
  assert.equal(actual[1][3].body.status, 'cancelled');
  assert.equal(actual[1][4].body.available, true);
  assert.equal(actual[2][1].restarted, true);
  assert.deepEqual(actual[2][1].body, actual[2][0].body);
  assert.equal(actual[3][0].body.error, 'START_IN_PAST');
  assert.deepEqual(actual[3][0].appointments, []);
  assert.deepEqual(actual[3][1].body, []);
  assert.equal(actual[4][0].injected, true);
  assert.equal(actual[4][0].change, undefined);
  assert.deepEqual(actual[4][1].body, []);
  assert.equal(actual[4][2].body.available, true);
  assert.equal(actual[4][3].appointments.length, 1);
  assert.equal(actual[4][3].injected, false);
  assert.deepEqual(await (await request(faults.id + '/1')).json(), actual[1][1]);
  assert.deepEqual(await (await fetch(origin + '/appointments')).json(), []);
  assert.equal((await request(bdd.id, 'DELETE')).status, 200);
  assert.equal((await request(bdd.id + '/0')).status, 404);
});
