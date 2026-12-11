import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { cpus, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const lab = process.argv.includes('--laboratorio');
const duration = lab ? 8 : 60;
const warmup = lab ? 1 : 5;
const pauseMs = lab ? 80 : 0;
const installedOnWindows = process.platform === 'win32' && process.env.ProgramFiles
  ? join(process.env.ProgramFiles, 'k6', 'k6.exe') : '';
const k6 = process.env.K6_BIN || (installedOnWindows && existsSync(installedOnWindows) ? installedOnWindows : 'k6');
const serverEntry = fileURLToPath(new URL('../src/server.js', import.meta.url));
const cwd = fileURLToPath(new URL('../', import.meta.url));
const evidence = fileURLToPath(new URL('../evidencias', import.meta.url));

let worker;
function execute(args, env = process.env, progress = false) {
  return new Promise((resolve, reject) => {
    const child = spawn(k6, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    worker = child;
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', data => {
      stdout += data;
      if (progress) process.stdout.write(data);
    });
    child.stderr.setEncoding('utf8').on('data', data => { stderr += data; });
    child.once('error', error => reject(error.code === 'ENOENT'
      ? new Error('k6 não encontrado. Instale o k6 ou configure K6_BIN com seu executável.')
      : error));
    child.once('close', (code) => {
      worker = undefined;
      if (code !== 0) reject(new Error(stderr.trim() || `k6 terminou com código ${code}.`));
      else resolve(stdout.trim());
    });
  });
}

async function run(origin, users, seconds, summary, showProgress = false) {
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^K6_/i.test(name))),
    K6_NO_USAGE_REPORT: 'true',
    AGENDA_ORIGIN: origin, AGENDA_VUS: String(users), AGENDA_DURATION: String(seconds),
    AGENDA_PAUSE_MS: String(pauseMs), AGENDA_SUMMARY: summary ?? ''
  };
  const args = ['run', '--no-color'];
  if (!showProgress) args.push('--quiet');
  return execute([...args, 'performance/catalog.k6.js'], env, showProgress);
}

function extract(raw) {
  const metric = name => raw.metrics[name]?.values;
  const requests = metric('http_reqs');
  const latency = metric('http_req_duration');
  const failed = metric('http_req_failed');
  if (!requests?.count || ![requests.rate, latency?.avg, latency?.['p(95)'], failed?.rate].every(Number.isFinite)) {
    throw new Error('O resumo do k6 não contém todas as métricas de HTTP.');
  }
  return {
    elapsedSeconds: raw.state.testRunDurationMs / 1000, requests: requests.count,
    meanMs: latency.avg, p95Ms: latency['p(95)'],
    requestsPerSecond: requests.rate, errorPercent: 100 * failed.rate, errors: failed.passes
  };
}

async function measure() {
  const version = await execute(['version']);
  const directory = await mkdtemp(join(tmpdir(), 'agenda-k6-'));
  const child = spawn(process.execPath, [serverEntry], {
    env: {
      ...process.env, HOST: '127.0.0.1', PORT: '0', DB_PATH: join(directory, 'agenda.sqlite'),
      PUBLIC_PREFIX: '', LAB_DISABLED: '1'
    },
    stdio: ['ignore', 'pipe', 'inherit', 'ipc'], windowsHide: true
  });
  const closed = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  const report = {
    tool: 'k6', endpoint: 'GET /services',
    environment: {
      k6: version, node: process.version, platform: `${process.platform} ${process.arch} ${release()}`,
      cpu: cpus()[0]?.model, logicalCpus: cpus().length, ramGiB: Math.round(totalmem() / 2 ** 30)
    },
    conditions: {
      network: 'loopback', processes: 'API e k6 em processos separados na mesma máquina',
      warmupUsers: 10, warmupSeconds: warmup, pauseMs, timeoutMs: 3000, executor: 'constant-vus'
    },
    experiments: []
  };
  const logs = [];
  function log(line) { console.log(line); logs.push(line); }
  const rawReports = [];
  const stop = () => { worker?.kill(); child.kill(); };
  for (const event of ['SIGINT', 'SIGTERM', 'disconnect']) process.once(event, stop);
  try {
    const [line] = await Promise.race([
      once(lines, 'line'),
      closed.then(([code]) => { throw new Error(`A API temporária terminou com código ${code}.`); })
    ]);
    const origin = /http:\/\/127\.0\.0\.1:\d+/.exec(line)?.[0];
    if (!origin || !(await fetch(origin + '/services', { signal: AbortSignal.timeout(3000) })).ok) {
      throw new Error('A API temporária não está disponível para o teste.');
    }
    log(version);
    for (const [name, users] of [['A', 10], ['B', 30]]) {
      log(`Experimento ${name} | GET /services | ${users} VUs | ${duration} s | aquecimento: ${warmup} s`);
      await run(origin, 10, warmup);
      const summary = join(directory, `k6-${name}.json`);
      const startedAt = new Date().toISOString();
      const stdout = await run(origin, users, duration, summary, lab);
      if (stdout) logs.push(stdout);
      const raw = JSON.parse(await readFile(summary, 'utf8'));
      const result = { experiment: name, users, startedAt, targetSeconds: duration, ...extract(raw) };
      report.experiments.push(result);
      rawReports.push([name, raw]);
      log(`  concluído: ${result.requests} requisições | média: ${result.meanMs.toFixed(3)} ms | p95: ${result.p95Ms.toFixed(3)} ms | RPS: ${result.requestsPerSecond.toFixed(2)} | erros: ${result.errorPercent.toFixed(3)}%`);
    }
    if (lab) {
      console.log('LAB_METRICS ' + JSON.stringify(report));
    } else {
      await mkdir(evidence, { recursive: true });
      for (const [name, raw] of rawReports) {
        await writeFile(join(evidence, `k6-${name}.json`), JSON.stringify(raw, null, 2) + '\n');
      }
      await writeFile(join(evidence, 'desempenho.json'), JSON.stringify(report, null, 2) + '\n');
      await writeFile(join(evidence, 'desempenho.txt'), logs.join('\n') + '\n');
    }
  } finally {
    for (const event of ['SIGINT', 'SIGTERM', 'disconnect']) process.off(event, stop);
    lines.close();
    child.kill();
    await closed;
    await rm(directory, { recursive: true, force: true });
  }
}

await measure();
