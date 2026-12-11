import { readFileSync } from 'node:fs';

const feature = readFileSync(new URL('../test/agendamentos.feature', import.meta.url), 'utf8');
export const scenarios = feature.split(/^\s*Cenário:\s*/m).slice(1).map((scenario, index) => {
  const [title, ...lines] = scenario.trim().split(/\r?\n/);
  return { id: `bdd-${index + 1}`, title, lines };
});
