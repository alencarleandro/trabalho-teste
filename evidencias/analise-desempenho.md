# Desempenho de GET /services

Os dois experimentos foram executados em 10 de dezembro de 2026, no horário de Brasília. A API e o gerador de carga rodaram em processos separados na mesma máquina Windows x64, com Node.js v24.14.1, Intel Core i5-12400F, 12 CPUs lógicas e 16 GiB de RAM. Cada experimento manteve o mesmo catálogo de três serviços, a mesma rota, conexões HTTP persistentes e cinco segundos de aquecimento com 10 usuários virtuais.

| Experimento | Usuários simultâneos | Duração medida | Requisições | Média | p95 | RPS | Taxa de erros |
|---|---:|---:|---:|---:|---:|---:|---:|
| A | 10 | 60,001 s | 1.635.713 | 0,364 ms | 0,532 ms | 27.261,23 | 0,000% |
| B | 30 | 60,001 s | 1.605.016 | 1,119 ms | 1,504 ms | 26.749,88 | 0,000% |

## Comparação

- A latência média subiu de **0,364 ms para 1,119 ms**, aproximadamente **3,07 vezes**. O p95 subiu de **0,532 ms para 1,504 ms**, aproximadamente **2,83 vezes**.
- A vazão caiu cerca de **1,88%**, mesmo com três vezes mais usuários. Houve 511,36 requisições a menos por segundo, calculadas com os valores sem arredondamento.
- Todas as requisições terminaram com HTTP 200. A taxa de erros permaneceu em zero nas duas cargas.

O aumento de latência sem ganho de vazão é compatível com saturação nas condições medidas. API e gerador disputaram recursos da mesma máquina e o script não mediu CPU, fila do event loop ou tempo de consulta ao SQLite separadamente. Com uma execução por nível de carga e uma única rota de leitura em um catálogo pequeno, os dados permitem descrever esta rodada. Identificar o gargalo e avaliar escritas concorrentes exige experimentos adicionais.

## Melhorias e novos experimentos

1. Repetir cada carga várias vezes, alternar a ordem e comparar a mediana e a dispersão das métricas. Instrumentar CPU, memória e atraso do event loop em ambos os processos.
2. Executar o gerador em outra máquina para avaliar a capacidade da API sem compartilhar CPU com o gerador. Manter as condições de rede iguais entre as cargas comparadas.
3. Medir criação e cancelamento com base isolada, intervalos distintos e um grupo separado de solicitações conflitantes. Distinguir HTTP 409 esperado de falhas internas e medir espera por bloqueios do SQLite.
4. Experimentar cache da resposta do catálogo, dado que os dados raramente mudam. Comparar com uma nova linha de base para medir o efeito antes de adotar a mudança.

Os dados completos estão em [desempenho.json](desempenho.json) e a execução está registrada em [desempenho.txt](desempenho.txt). O script pode ser repetido com `npm run perf`.
