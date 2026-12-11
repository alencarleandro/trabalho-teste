# Desempenho de GET /services com k6

## Método

O Grafana k6 rodou com o executor `constant-vus` durante 60 segundos com 10 usuários virtuais e outros 60 segundos com 30. Cada carga teve 5 segundos de aquecimento com 10 usuários e usou o mesmo catálogo de três serviços. A API e o k6 rodaram em processos separados na mesma máquina, via loopback. O k6 emitiu uma requisição por vez por usuário virtual, com conexões persistentes e sem pausa.

A média e o p95 vêm de `http_req_duration`. O k6 calcula essa duração somando envio, espera e recebimento da resposta. A vazão é a taxa de `http_reqs` e a taxa de erros é `http_req_failed`. Somente HTTP 200 foi classificado como sucesso. [Referência das métricas do k6](https://grafana.com/docs/k6/latest/using-k6/metrics/reference/)

## Resultados

Medição de 11 de dezembro de 2026, no horário de Brasília. Ambiente: Windows x64, v24.14.1, 12th Gen Intel(R) Core(TM) i5-12400F, 12 CPUs lógicas e 16 GiB de RAM. Versão do gerador: k6 v2.0.0.

| Experimento | Usuários virtuais | Duração medida | Requisições | Média | p95 | Req/s | Erros |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 10 | 60,000 s | 1.665.437 | 0,337 ms | 1,001 ms | 27.757,06 | 0,000% |
| B | 30 | 60,001 s | 1.599.051 | 1,100 ms | 2,000 ms | 26.650,40 | 0,000% |

Com 30 usuários, a latência média foi 3,27 vezes a da carga de 10 e o p95 foi 2,00 vezes maior. A vazão caiu 3,99%. O k6 registrou zero erros nas duas cargas.

## Limites e próximos experimentos

Uma rodada por carga e uma única consulta de catálogo descrevem este ensaio. A API e o gerador compartilharam CPU e memória. Como o teste não mediu esses recursos por processo, os números não identificam o gargalo. Um novo ensaio pode repetir cada carga em ordens alternadas, instrumentar CPU e atraso do event loop e executar o k6 em outra máquina.

As medições também podem incluir criação e cancelamento concorrentes com banco isolado. Nesses cenários, separe o HTTP 409 esperado de falhas de infraestrutura e meça a espera por bloqueios no SQLite.

Consulte os [dados consolidados](desempenho.json), o [log](desempenho.txt) e os resumos nativos do k6 de [10 usuários](k6-A.json) e [30 usuários](k6-B.json). Para reproduzir o ensaio, use `npm run perf`.
