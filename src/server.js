import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createApi } from './api.js';
import { createSite } from './site.js';
import { createLab } from './lab.js';
import { createGuidedLab } from './guided.js';

const demoMode = process.env.DEMO_MODE === '1';
const dbPath = resolve(process.env.DB_PATH ?? (demoMode ? 'data/demo.sqlite' : 'data/agenda.sqlite'));
mkdirSync(dirname(dbPath), { recursive: true });
const publicPrefix = (process.env.PUBLIC_PREFIX ?? '').replace(/\/$/, '');
if (publicPrefix && !/^\/[a-z0-9-]+$/.test(publicPrefix)) {
  throw new Error('PUBLIC_PREFIX deve ser uma rota simples, como /agenda-facil.');
}
const site = createSite(publicPrefix);
const lab = process.env.LAB_DISABLED === '1' ? null : createLab();
const guided = lab && createGuidedLab();
const routes = [site, lab, guided].filter(Boolean);
const { server } = createApi({
  dbPath, publicPrefix, demoMode,
  serveSite: {
    handles: (path) => routes.some(route => route.handles(path)),
    send: (request, response, path) => routes.find(route => route.handles(path)).send(request, response, path)
  }
});
const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? 3000);
server.listen(port, host, () => console.log(`AgendaFácil em http://${host}:${server.address().port}`));
for (const signal of ['SIGINT', 'SIGTERM', 'disconnect']) {
  process.once(signal, () => {
    lab?.stop();
    guided?.stop().catch(console.error);
    server.close();
  });
}
