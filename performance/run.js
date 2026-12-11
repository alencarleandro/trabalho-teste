import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { Agent, get } from 'node:http';
import { totalmem, cpus, release, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';

const lab = process.argv.includes('--laboratorio');
const durationMs = lab ? 8_000 : 60_000;
const pauseMs = lab ? 80 : 0;
const endpoint = '/services';
const serverEntry = fileURLToPath(new URL('../src/server.js', import.meta.url));
const evidence = fileURLToPath(new URL('../evidencias', import.meta.url));

function request(url, agent) {
  return new Promise((resolve) => {
    const started = performance.now();
    const complete = (status) => resolve({ status, ms: performance.now() - started });
    const request = get(url, { agent }, (response) => {
      response.on('error', () => complete('response_error'));
      response.on('end', () => complete(response.statusCode));
      response.resume();
    });
    request.setTimeout(3000, () => request.destroy(new Error('timeout')));
    request.on('error', (error) => complete(error.message === 'timeout' ? 'timeout' : 'request_error'));
  });
}

async function experiment(url, users, windowMs, reportProgress = false) {
  const agent = new Agent({ keepAlive: true, maxSockets: users });
  const samples = [];
  const statusCounts = {};
  const startedAt = new Date().toISOString();
  const began = performance.now();
  const deadline = began + windowMs;
  const progress = reportProgress && setInterval(() => {
    console.log(`  ${Math.round((performance.now() - began) / 1000)}s | ${samples.length} respostas concluídas`);
  }, lab ? 2000 : 15_000);

  async function virtualUser() {
    while (performance.now() < deadline) {
      const { status, ms } = await request(url, agent);
      statusCounts[status] = (statusCounts[status] ?? 0) + 1;
      samples.push(ms);
      if (pauseMs && performance.now() < deadline) await delay(Math.min(pauseMs, deadline - performance.now()));
    }
  }

  try {
    await Promise.all(Array.from({ length: users }, virtualUser));
  } finally {
    if (progress) clearInterval(progress);
    agent.destroy();
  }
  const elapsedSeconds = (performance.now() - began) / 1000;
  const count = samples.length;
  const errors = count - (statusCounts[200] ?? 0);
  samples.sort((left, right) => left - right);
  return {
    users,
    startedAt,
    targetSeconds: windowMs / 1000,
    elapsedSeconds,
    requests: count,
    statusCounts,
    errors,
    meanMs: samples.reduce((sum, ms) => sum + ms, 0) / count,
    p95Ms: samples[Math.ceil(0.95 * count) - 1],
    requestsPerSecond: count / elapsedSeconds,
    errorPercent: 100 * errors / count
  };
}

async function measure() {
  const directory = await mkdtemp(join(tmpdir(), 'agenda-perf-'));
  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: '0', DB_PATH: join(directory, 'agenda.sqlite'),
      PUBLIC_PREFIX: '', LAB_DISABLED: '1'
    },
    stdio: ['ignore', 'pipe', 'inherit']
  });
  const closed = new Promise((resolve) => child.once('close', resolve));
  const report = {
    endpoint: `GET ${endpoint}`,
    environment: {
      node: process.version,
      platform: `${process.platform} ${process.arch} ${release()}`,
      cpu: cpus()[0]?.model,
      logicalCpus: cpus().length,
      ramGiB: Math.round(totalmem() / 2 ** 30)
    },
    conditions: {
      network: 'loopback',
      processes: 'API e gerador separados na mesma máquina',
      warmupUsers: 10,
      warmupSeconds: lab ? 1 : 5,
      timeoutMs: 3000,
      requestModel: lab ? 'uma requisição por VU, com pausa de 80 ms e HTTP keep-alive'
        : 'uma requisição por VU, sem pausa, com HTTP keep-alive'
    },
    experiments: []
  };
  const consoleLines = createInterface({ input: child.stdout });

  try {
    const listening = await Promise.race([
      once(consoleLines, 'line').then(([line]) => line),
      closed.then((code) => { throw new Error(`A API encerrou com código ${code}.`); })
    ]);
    const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(listening)?.[0];
    if (!origin) throw new Error(`Endereço da API indisponível. ${listening}`);
    const url = origin + endpoint;
    const agent = new Agent();
    const preflight = await request(url, agent);
    agent.destroy();
    if (preflight.status !== 200) throw new Error(`Verificação inicial falhou: ${preflight.status}`);

    if (!lab) await mkdir(evidence, { recursive: true });
    for (const [name, users] of [['A', 10], ['B', 30]]) {
      console.log(`Experimento ${name} | GET ${endpoint} | ${users} VUs | ${durationMs / 1000} s`);
      await experiment(url, report.conditions.warmupUsers, report.conditions.warmupSeconds * 1000);
      const result = await experiment(url, users, durationMs, true);
      report.experiments.push({ experiment: name, ...result });
      console.log(`  concluído: ${result.elapsedSeconds.toFixed(3)} s | ${result.requests} requisições`);
      console.log(`  média: ${result.meanMs.toFixed(3)} ms | p95: ${result.p95Ms.toFixed(3)} ms | RPS: ${result.requestsPerSecond.toFixed(2)} | erros: ${result.errorPercent.toFixed(3)}%`);
      if (!lab) await writeFile(join(evidence, 'desempenho.json'), JSON.stringify(report, null, 2) + '\n');
    }
    if (lab) console.log('LAB_METRICS ' + JSON.stringify(report));
  } finally {
    consoleLines.close();
    child.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  }
}

await measure();
