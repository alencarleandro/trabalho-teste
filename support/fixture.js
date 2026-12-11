import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApi } from '../src/api.js';

import { scenarioDates } from '../src/scenario-dates.js';

export const dates = scenarioDates();
export const start = dates.cut;
export const booking = {
  customerName: 'Ana Souza',
  customerContact: 'ana@example.test',
  serviceId: 1,
  startsAt: start
};

export function availability(startsAt = start, serviceId = 1) {
  return `/appointments/availability?${new URLSearchParams({ serviceId, startsAt })}`;
}

export async function fixture(context, options = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'agenda-facil-'));
  const dbPath = join(directory, 'test.sqlite');
  const errors = [];
  let api;
  let origin;

  async function stop() {
    if (!api?.server.listening) return;
    const closed = once(api.server, 'close');
    api.server.close();
    await closed;
  }

  async function launch() {
    api = createApi({
      dbPath,
      now: () => Date.parse(dates.clock),
      onError: (error) => errors.push(error.message),
      ...options
    });
    api.server.listen(0, '127.0.0.1');
    await once(api.server, 'listening');
    origin = `http://127.0.0.1:${api.server.address().port}`;
  }

  context.after(async () => {
    await stop();
    await rm(directory, { recursive: true, force: true });
  });
  await launch();

  return {
    get db() { return api.db; },
    errors,
    async request(path, method = 'GET', data) {
      // Cada chamada fica independente inclusive nos testes de reinício.
      const headers = { connection: 'close' };
      if (data !== undefined) headers['content-type'] = 'application/json';
      const response = await fetch(origin + path, { method, headers, body: JSON.stringify(data) });
      return { status: response.status, location: response.headers.get('location'), body: await response.json() };
    },
    async restart() {
      await stop();
      await launch();
    }
  };
}
