import { readFileSync, statSync, createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { createHash } from 'node:crypto';

const assets = new Map([
  ['/ui.css', ['../site/style.css', 'text/css; charset=utf-8']],
  ['/ui.js', ['../site/app.js', 'text/javascript; charset=utf-8']],
  ['/lab-ui.js', ['../site/lab.js', 'text/javascript; charset=utf-8']],
  ['/guided-ui.js', ['../site/guided.js', 'text/javascript; charset=utf-8']],
  ['/materiais/agendamentos.feature', ['../test/agendamentos.feature', 'text/plain; charset=utf-8']],
  ['/materiais/bdd.txt', ['../evidencias/bdd.txt', 'text/plain; charset=utf-8']],
  ['/materiais/fault-injection.txt', ['../evidencias/fault-injection.txt', 'text/plain; charset=utf-8']],
  ['/materiais/desempenho.txt', ['../evidencias/desempenho.txt', 'text/plain; charset=utf-8']],
  ['/materiais/desempenho.json', ['../evidencias/desempenho.json', 'application/json; charset=utf-8']],
  ['/materiais/k6-A.json', ['../evidencias/k6-A.json', 'application/json; charset=utf-8']],
  ['/materiais/k6-B.json', ['../evidencias/k6-B.json', 'application/json; charset=utf-8']],
  ['/materiais/analise.md', ['../evidencias/analise-desempenho.md', 'text/plain; charset=utf-8']]
]);

export function createSite(prefix) {
  const template = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');
  const version = createHash('sha256').update(template);
  for (const [path, [relative]] of assets) {
    if (path.endsWith('.js') || path.endsWith('.css')) {
      version.update(readFileSync(new URL(relative, import.meta.url)));
    }
  }
  const index = template.replaceAll('%%BASE%%', `${prefix}/`)
    .replaceAll('%%VERSION%%', version.digest('hex').slice(0, 12));

  async function send(request, response, path) {
    if (request.method !== 'GET' && request.method !== 'HEAD') return false;
    if (path === '/') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
      response.end(request.method === 'HEAD' ? undefined : index);
      return true;
    }
    if (!assets.has(path)) return false;

    const [relative, type] = assets.get(path);
    const file = new URL(relative, import.meta.url);
    let size;
    try {
      size = statSync(file).size;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('Material indisponível neste ambiente.');
      return true;
    }

    const headers = { 'content-type': type, 'accept-ranges': 'bytes' };
    if (path.endsWith('.js') || path.endsWith('.css')) headers['cache-control'] = 'no-cache';
    let start = 0;
    let end = size - 1;
    let status = 200;
    if (request.headers.range) {
      const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range);
      if (range?.[1]) {
        start = Number(range[1]);
        if (range[2]) end = Math.min(end, Number(range[2]));
      } else if (range?.[2]) {
        start = Math.max(0, size - Number(range[2]));
      }
      if (!range || (!range[1] && !range[2]) || start > end) {
        response.writeHead(416, { 'content-range': `bytes */${size}` });
        response.end();
        return true;
      }
      status = 206;
      headers['content-range'] = `bytes ${start}-${end}/${size}`;
    }
    headers['content-length'] = end - start + 1;
    response.writeHead(status, headers);
    if (request.method === 'HEAD' || size === 0) response.end();
    else {
      try {
        await pipeline(createReadStream(file, { start, end }), response);
      } catch (error) {
        if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error);
      }
    }
    return true;
  }
  return { handles: (path) => path === '/' || assets.has(path), send };
}
