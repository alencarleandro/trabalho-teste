import http from 'k6/http';
import { sleep } from 'k6';

const origin = __ENV.AGENDA_ORIGIN;
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin ?? '')) {
  throw new Error('Use a API temporária criada pelo script de desempenho.');
}
const pauseSeconds = Number(__ENV.AGENDA_PAUSE_MS || 0) / 1000;
http.setResponseCallback(http.expectedStatuses(200));

export const options = {
  discardResponseBodies: true,
  summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)'],
  scenarios: {
    catalogo: {
      executor: 'constant-vus',
      vus: Number(__ENV.AGENDA_VUS),
      duration: __ENV.AGENDA_DURATION + 's',
      gracefulStop: '3s'
    }
  }
};

export default function () {
  http.get(origin + '/services', { timeout: '3s', redirects: 0 });
  if (pauseSeconds) sleep(pauseSeconds);
}

export function handleSummary(data) {
  return __ENV.AGENDA_SUMMARY ? { [__ENV.AGENDA_SUMMARY]: JSON.stringify(data, null, 2) } : {};
}
