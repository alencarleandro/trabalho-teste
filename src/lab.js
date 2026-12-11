import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { scenarios } from '../support/gherkin.js';

const cwd = fileURLToPath(new URL('../', import.meta.url));
const profiles = new Map([
  ...scenarios.map(({ id, title }) => [id, {
    args: ['--test', '--test-reporter=spec', '--test-name-pattern=^' + RegExp.escape(title) + '$', 'test/bdd.test.js'],
    timeout: 15_000
  }]),
  ['falhas', { args: ['--test', '--test-reporter=spec', 'test/faults.test.js'], timeout: 15_000 }],
  ['carga', { args: ['performance/run.js', '--laboratorio'], timeout: 30_000 }]
]);

function stopChild(child) {
  if (child?.connected) child.disconnect();
  else child?.kill();
}

function json(response, status, data) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  response.end(JSON.stringify(data));
  return true;
}

export function createLab() {
  const jobs = new Map();
  let active = null;
  let nextRun = 0;
  const handles = (path) => path === '/lab/execucoes' || path.startsWith('/lab/execucoes/');

  function send(request, response, path) {
    if (request.method === 'GET' && path === '/lab/execucoes') {
      return json(response, 200, { profiles: [...profiles.keys()] });
    }
    const key = path.slice('/lab/execucoes/'.length);
    if (request.method === 'GET' && jobs.has(key)) {
      return json(response, 200, jobs.get(key));
    }
    if (request.method !== 'POST' || !profiles.has(key)) {
      return json(response, 404, { message: 'Execução ou roteiro não encontrado.' });
    }
    request.resume();
    if (request.headers['x-agendafacil-lab'] !== '1') {
      return json(response, 400, { message: 'Abra o laboratório para iniciar a execução.' });
    }
    if (active) return json(response, 409, { message: 'Há um teste em execução.', retryAfterMs: 650 });
    const delay = nextRun - Date.now();
    if (delay > 0) return json(response, 429, { message: 'Aguardando o próximo teste.', retryAfterMs: delay });

    const job = {
      id: randomUUID(), profile: key, status: 'running', output: '',
      startedAt: new Date().toISOString(), finishedAt: null, exitCode: null, metrics: null
    };
    jobs.set(job.id, job);
    if (jobs.size > 24) jobs.delete(jobs.keys().next().value);
    const profile = profiles.get(key);
    const child = spawn(process.execPath, profile.args, {
      cwd, windowsHide: true, stdio: key === 'carga' ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NODE_OPTIONS: '', FORCE_COLOR: '0', NODE_NO_WARNINGS: '1' }
    });
    active = child;
    let expired = false;
    const timeout = setTimeout(() => {
      expired = true;
      stopChild(child);
    }, profile.timeout);
    let output = '';
    function append(chunk) {
      output = (output + chunk).slice(-30_000);
      job.output = output.split('\n').filter(line => !line.startsWith('LAB_METRICS ')).join('\n');
    }
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', append);
    }
    child.on('error', () => append('\nNão foi possível iniciar a execução no servidor.\n'));
    child.once('close', (code) => {
      clearTimeout(timeout);
      active = null;
      nextRun = Date.now() + (key === 'carga' ? 2500 : 350);
      job.exitCode = code;
      job.finishedAt = new Date().toISOString();
      const metrics = output.split('\n').find(line => line.startsWith('LAB_METRICS '));
      if (metrics && code === 0) job.metrics = JSON.parse(metrics.slice('LAB_METRICS '.length));
      if (expired) append('\nA execução atingiu o limite de tempo.\n');
      job.status = code === 0 && (key !== 'carga' || job.metrics) ? 'completed' : 'failed';
    });
    return json(response, 202, job);
  }
  return { handles, send, stop: () => stopChild(active) };
}
