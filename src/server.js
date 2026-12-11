import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createApi } from './api.js';

const dbPath = resolve(process.env.DB_PATH ?? 'data/agenda.sqlite');
mkdirSync(dirname(dbPath), { recursive: true });
const { server } = createApi({ dbPath });
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
server.listen(port, host, () => console.log(`AgendaFácil em http://${host}:${server.address().port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
