import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createApi } from './api.js';
import { createSite } from './site.js';

const demoMode = process.env.DEMO_MODE === '1';
const dbPath = resolve(process.env.DB_PATH ?? (demoMode ? 'data/demo.sqlite' : 'data/agenda.sqlite'));
mkdirSync(dirname(dbPath), { recursive: true });
const publicPrefix = (process.env.PUBLIC_PREFIX ?? '').replace(/\/$/, '');
if (publicPrefix && !/^\/[a-z0-9-]+$/.test(publicPrefix)) {
  throw new Error('PUBLIC_PREFIX deve ser uma rota simples, como /agenda-facil.');
}
const { server } = createApi({
  dbPath, publicPrefix, demoMode, serveSite: createSite(publicPrefix)
});
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
server.listen(port, host, () => console.log(`AgendaFácil em http://${host}:${server.address().port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.close());
}
