import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { availability, booking, fixture } from '../support/fixture.js';

const bruno = { customerName: 'Bruno Lima', customerContact: 'bruno@example.test' };
const massageStart = '2030-06-10T13:30:00Z';
const adjacentStart = '2030-06-10T14:30:00Z';
const steps = {
  async 'que o catálogo oferece um corte de 30 minutos'({ api }) {
    const result = await api.request('/services');
    assert.equal(result.status, 200);
    assert.ok(result.body.some((service) => service.id === 1 && service.durationMinutes === 30));
  },
  async 'Ana reserva esse serviço para 10 de junho às 14h UTC'(state) {
    state.result = await state.api.request('/appointments', 'POST', booking);
  },
  'a API devolve 201 e identifica a reserva confirmada'({ result }) {
    assert.equal(result.status, 201);
    assert.equal(result.body.status, 'confirmed');
    assert.equal(result.body.endsAt, '2030-06-10T14:30:00.000Z');
    assert.equal(result.location, `/appointments/${result.body.id}`);
  },
  async 'a mesma reserva aparece na consulta após reiniciar a API'({ api, result }) {
    await api.restart();
    assert.deepEqual(await api.request(result.location), { status: 200, location: null, body: result.body });
    assert.deepEqual((await api.request('/appointments')).body, [result.body]);
  },
  async 'que a agenda está vazia'({ api }) {
    const result = await api.request('/appointments');
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, []);
  },
  async 'Ana solicita o corte para um horário passado'(state) {
    const data = { ...booking, startsAt: '2030-05-31T14:00:00Z' };
    state.result = await state.api.request('/appointments', 'POST', data);
  },
  'a API devolve 422 com o motivo START_IN_PAST'({ result }) {
    assert.equal(result.status, 422);
    assert.equal(result.body.error, 'START_IN_PAST');
  },
  async 'a agenda permanece vazia'({ api }) {
    assert.deepEqual((await api.request('/appointments')).body, []);
  },
  async 'que Ana já tem um corte agendado das 14h às 14h30 UTC'(state) {
    const existing = await state.api.request('/appointments', 'POST', booking);
    assert.equal(existing.status, 201);
    state.existingId = existing.body.id;
  },
  async 'Bruno solicita uma massagem de 60 minutos para as 13h30 UTC'(state) {
    const data = { ...booking, ...bruno, serviceId: 2, startsAt: massageStart };
    state.result = await state.api.request('/appointments', 'POST', data);
  },
  'a API devolve 409 com o motivo SLOT_CONFLICT'({ result }) {
    assert.equal(result.status, 409);
    assert.equal(result.body.error, 'SLOT_CONFLICT');
  },
  async 'a disponibilidade informa que o intervalo da massagem está ocupado'({ api }) {
    const result = await api.request(availability(massageStart, 2));
    assert.equal(result.status, 200);
    assert.equal(result.body.available, false);
    assert.equal((await api.request('/appointments')).body.length, 1);
  },
  async 'Ana cancela sua reserva'(state) {
    state.result = await state.api.request(`/appointments/${state.existingId}/cancel`, 'PATCH');
  },
  async 'a API devolve 200 e mantém a reserva registrada como cancelada'({ api, result, existingId }) {
    assert.equal(result.status, 200);
    assert.equal(result.body.status, 'cancelled');
    assert.equal((await api.request(`/appointments/${existingId}`)).body.status, 'cancelled');
  },
  async 'Bruno consegue reservar o horário liberado'({ api, existingId }) {
    assert.equal((await api.request(availability())).body.available, true);
    const replacement = await api.request('/appointments', 'POST', { ...booking, ...bruno });
    assert.equal(replacement.status, 201);
    assert.notEqual(replacement.body.id, existingId);
    assert.equal(replacement.body.status, 'confirmed');
  },
  async 'Bruno solicita um corte para as 14h30 UTC'(state) {
    const data = { ...booking, ...bruno, startsAt: adjacentStart };
    state.result = await state.api.request('/appointments', 'POST', data);
  },
  'a API devolve 201 para a reserva de Bruno'({ result }) {
    assert.equal(result.status, 201);
    assert.equal(result.body.customerName, bruno.customerName);
    assert.equal(result.body.startsAt, '2030-06-10T14:30:00.000Z');
  }
};

const feature = readFileSync(new URL('./agendamentos.feature', import.meta.url), 'utf8');
const scenarios = feature.split(/^\s*Cenário:\s*/m).slice(1);
assert.ok(scenarios.length >= 3, 'A especificação deve declarar ao menos três cenários.');

for (const scenario of scenarios) {
  const [title, ...lines] = scenario.trim().split(/\r?\n/);
  test(title, async (context) => {
    const state = { api: await fixture(context) };
    const keywords = [];
    for (const line of lines.map((text) => text.trim()).filter(Boolean)) {
      const match = /^(Dado|Quando|Então|E) (.+)$/.exec(line);
      assert.ok(match, `Etapa Gherkin inválida: ${line}`);
      const [, keyword, phrase] = match;
      keywords.push(keyword);
      assert.ok(Object.hasOwn(steps, phrase), `Etapa sem implementação: ${line}`);
      await steps[phrase](state);
      context.diagnostic(line);
    }
    assert.deepEqual(keywords.filter((keyword) => keyword !== 'E'), ['Dado', 'Quando', 'Então']);
  });
}
