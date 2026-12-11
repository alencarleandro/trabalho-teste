# AgendaFácil

## 🧪 [Acesse aqui o laboratório do AgendaFácil no Arsenal](https://arsenal.dev.br/agenda-facil/)

Faça uma reserva, execute os cenários BDD, simule falhas e compare o desempenho com 10 e 30 usuários.

**[Baixar o vídeo final da equipe (MP4, 5 min 42 s)](https://github.com/alencarleandro/trabalho-teste/raw/refs/heads/main/materiais/Video%20trabalho%20teste%20-%20IsabellaLuisa_LeandroAlencar_NatalieAbreu%2CIslayderJackson_MatheusDias_ViniciusGomes.mp4)**

API REST para agendar serviços em uma agenda compartilhada. Projeto de Teste de Software com especificação executável em BDD, injeção de falhas e experimentos de desempenho.

## Integrantes da equipe

- Isabella Luisa
- Leandro Alencar
- Natalie Abreu
- Vinicius Gomes
- Islayder Jackson
- Matheus Dias

## Como executar

Instale o **Node.js 24 ou superior** com npm. O projeto usa o servidor HTTP, o driver SQLite e o executor de testes do Node.js. Para executar as medições de desempenho, instale também o **Grafana k6**.

```text
npm start
npm run demo
npm test
npm run test:bdd
npm run test:faults
npm run perf
```

`npm start` atende em `http://127.0.0.1:3000` e cria `data/agenda.sqlite` na primeira execução. As variáveis de ambiente opcionais são `HOST`, `PORT` e `DB_PATH`. O catálogo inicial contém corte de cabelo, massagem e manicure. O servidor normal usa o relógio do sistema. Os testes e a demonstração automatizada usam relógio fixo e bancos temporários próprios. `npm run perf` inicia e encerra seu próprio processo da API, com banco temporário e porta livre.

## Funcionalidades e regras

| RF | Método e rota | Resultado de sucesso |
|---|---|---|
| RF01 | `GET /services` | 200 com catálogo, preços em centavos de real e duração em minutos |
| RF02 | `POST /appointments` | 201, corpo do agendamento confirmado e cabeçalho `Location` |
| RF03 | `GET /appointments` | 200 com lista ordenada por início e ID, incluindo os cancelados |
| RF03 | `GET /appointments/{id}` | 200 com o agendamento |
| RF04 | `PATCH /appointments/{id}/cancel` | 200 com status `cancelled` |
| RF05 | `GET /appointments/availability?serviceId=1&startsAt=<UTC>` | 200 com `available` e intervalo calculado |

- **RN01–RN03.** Nome e contato são obrigatórios, o serviço deve existir e o início deve ser futuro. Use ISO 8601 em UTC, com segundos e sufixo `Z`.
- **RN04.** Todos os serviços ocupam a mesma agenda. Há conflito entre reservas ativas se o início de uma ocorre antes do fim da outra e seu fim ocorre depois do início da outra. Um serviço pode começar exatamente quando o anterior termina. A consulta de disponibilidade é informativa e o POST verifica o horário novamente dentro da transação.
- **RN05–RN06.** Apenas uma reserva existente e ativa pode ser cancelada. O histórico fica registrado e o horário volta a ficar disponível.
- **RN07.** As escritas são transacionais. `BEGIN IMMEDIATE` protege a verificação de disponibilidade e a gravação contra escritas concorrentes no mesmo banco SQLite. A confirmação é enviada depois do commit.

Corpos de erro têm os campos `error` e `message`. Erros comuns incluem 400 para dados inválidos, 404 para recurso inexistente, 409 para sobreposição ou reserva já cancelada, 415 para tipo de conteúdo inválido, 422 para data passada e 500 para falha interna.

### Exemplo em PowerShell

Com `npm start` em outro terminal, execute:

```powershell
$base = 'http://127.0.0.1:3000'
$inicio = (Get-Date).ToUniversalTime().AddDays(1).ToString('yyyy-MM-ddTHH:mm:ss.fffZ')
Invoke-RestMethod "$base/services"
$dados = @{
    customerName = 'Ana Souza'
    customerContact = 'ana@example.test'
    serviceId = 1
    startsAt = $inicio
} | ConvertTo-Json
$reserva = Invoke-RestMethod "$base/appointments" -Method Post -ContentType 'application/json' -Body $dados
$reserva
Invoke-RestMethod "$base/appointments/$($reserva.id)"
Invoke-RestMethod "$base/appointments/$($reserva.id)/cancel" -Method Patch
Invoke-RestMethod "$base/appointments/availability?serviceId=1&startsAt=$inicio"
```

## Testes e evidências

### Desafio 1 · BDD

O arquivo [agendamentos.feature](test/agendamentos.feature) especifica três cenários em Gherkin em português. [bdd.test.js](test/bdd.test.js) associa cada frase a uma chamada HTTP ou asserção e executa a especificação com `node:test`. Cada cenário oferece uma prática com os dados predefinidos e um botão de execução automatizada individual.

| Cenário | Comportamento verificado |
|---|---|
| Confirmar e persistir | HTTP 201, duração calculada, `Location` e mesmo estado após reinício |
| Recusar data passada | HTTP 422 e banco sem agendamentos |
| Recusar sobreposição parcial | HTTP 409 entre dois serviços de duração diferente e horário indisponível |

Saída da execução em [evidencias/bdd.txt](evidencias/bdd.txt).

### Desafio 2 · Fault Injection

Os [testes automatizados](test/faults.test.js) injetam falhas em pontos distintos e consultam a API após a falha. Cada teste utiliza um arquivo SQLite isolado.

| Cenário | Ponto e falha | Resultado esperado e observado |
|---|---|---|
| FI01 · Criação | Trigger temporário aborta o `INSERT` com `RAISE(ABORT)` | HTTP 500 com mensagem genérica, zero reservas gravadas, horário livre e HTTP 201 após remover o trigger |
| FI02 · Cancelamento | Exceção após o `UPDATE`, com o estado intermediário `cancelled` observado antes do commit | HTTP 500, rollback preserva `confirmed` até após reiniciar a API e uma nova reserva conflitante recebe HTTP 409. Ao retentar o cancelamento, HTTP 200 e horário livre |

Os dois cenários comprovam a recuperação dentro dos limites dos pontos testados. FI01 mede uma rejeição do próprio SQLite. FI02 confirma a reversão de uma mudança que já havia sido aplicada na transação. A resposta pública mantém um contrato genérico e a causa fica disponível nos logs internos. Próximos testes podem simular bloqueio do SQLite por outra conexão e encerramento abrupto durante uma transação. Uma melhoria operacional seria registrar a etapa e um identificador de requisição nos logs de falha.

Saída da execução em [evidencias/fault-injection.txt](evidencias/fault-injection.txt).

### Desafio 3 · Desempenho

O [cenário Grafana k6](performance/catalog.k6.js) usa o executor `constant-vus` para medir `GET /services` por 60 segundos com 10 usuários virtuais e outros 60 segundos com 30. O [orquestrador](performance/run.js) inicia sua própria API local e aquece o catálogo por 5 segundos com 10 usuários antes de cada medição. API e k6 usam processos separados na mesma máquina e se comunicam via loopback.

O k6 fornece a média e o p95 de `http_req_duration`, a taxa de `http_reqs` e a fração de `http_req_failed`. A duração HTTP inclui envio, espera pela resposta e recebimento. O k6 classifica somente HTTP 200 como sucesso nessa rota. O orquestrador registra também a versão, a máquina e as condições de execução.

Instale o k6 seguindo a [documentação oficial](https://grafana.com/docs/k6/latest/set-up/install-k6/) e confirme com `k6 version`. Se o binário estiver fora do PATH, configure `K6_BIN` com o caminho completo. O comando `npm run perf` atualiza a [análise numérica em JSON](evidencias/desempenho.json), o [log](evidencias/desempenho.txt) e os resumos nativos do k6 para [10 usuários](evidencias/k6-A.json) e [30 usuários](evidencias/k6-B.json). A [análise escrita](evidencias/analise-desempenho.md) descreve a rodada versionada.

## Demonstração

`npm run demo` percorre catálogo, disponibilidade, criação, conflito, consulta e cancelamento em um servidor local. O [registro da demonstração](evidencias/api.txt) contém as respostas HTTP dessa execução.

## Site demonstrativo e Arsenal

O servidor oferece o CRUD e as três estações de teste em `/`. O site cria reservas fictícias, consulta a disponibilidade, permite cancelar e carrega as evidências reais do trabalho.

| Campo de cadastro no Arsenal | Valor |
|---|---|
| Nome | AgendaFácil |
| Rota | `/agenda-facil` |
| Pasta de trabalho | Caminho absoluto desta pasta `AgendaFacil` |
| Comando | `npm run start:arsenal` |
| Porta | `4122` |
| Visível no hub | Sim |

O comando de demonstração para o Arsenal usa a rota `/agenda-facil`, a porta 4122 e o banco dedicado `data/arsenal-demo.sqlite`. Nesse modo, os dados do cliente são fixados no servidor e as reservas publicadas no site têm caráter demonstrativo.

## Testes no laboratório

As práticas BDD cobrem uma reserva válida que persiste após reiniciar a API de teste, uma tentativa com data passada e dois serviços com horários sobrepostos. A FI01 interrompe a primeira criação e a FI02 interrompe o primeiro cancelamento. Em ambas, a falha ocorre automaticamente na etapa indicada. Depois, consulte a agenda e repita a operação sem falha. Cada etapa envia uma chamada HTTP real. As práticas usam bancos SQLite temporários próprios.

Abra a página inicial com `npm start` e selecione CRUD. Escolha um serviço e um horário futuro, reserve duas vezes e compare o HTTP 201 com o 409. Cancele a reserva e consulte a disponibilidade para mostrar a liberação do horário.

Os botões de BDD e injeção de falhas executam os testes do repositório em bancos temporários e mostram a saída do processo. O laboratório permite uma execução de cada vez. Na estação de desempenho, o botão do k6 inicia uma nova API temporária e mede 10 e 30 usuários por 8 segundos cada, com aquecimento de 1 segundo e pausa de 80 ms por usuário. O relatório dessa rodada pode ser baixado em JSON. O gráfico e a tabela iniciais usam os experimentos de 60 segundos versionados no repositório. Os slides e o vídeo originais documentam a medição anterior, com o gerador em Node.js.

Para disponibilizar somente as evidências gravadas e a agenda, inicie o servidor com `LAB_DISABLED=1`.
