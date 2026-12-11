# language: pt
Funcionalidade: Gerenciar reservas na agenda compartilhada

  Cenário: Uma reserva confirmada pode ser recuperada após reiniciar a API
    Dado que o catálogo oferece um corte de 30 minutos
    Quando Ana reserva esse serviço para 10 de junho às 14h UTC
    Então a API devolve 201 e identifica a reserva confirmada
    E a mesma reserva aparece na consulta após reiniciar a API

  Cenário: Uma reserva com data passada é recusada sem gravar dados
    Dado que a agenda está vazia
    Quando Ana solicita o corte para um horário passado
    Então a API devolve 422 com o motivo START_IN_PAST
    E a agenda permanece vazia

  Cenário: Uma massagem é recusada se começar antes e invadir uma reserva ativa
    Dado que Ana já tem um corte agendado das 14h às 14h30 UTC
    Quando Bruno solicita uma massagem de 60 minutos para as 13h30 UTC
    Então a API devolve 409 com o motivo SLOT_CONFLICT
    E a disponibilidade informa que o intervalo da massagem está ocupado

  Cenário: Um horário fica disponível novamente após o cancelamento
    Dado que Ana já tem um corte agendado das 14h às 14h30 UTC
    Quando Ana cancela sua reserva
    Então a API devolve 200 e mantém a reserva registrada como cancelada
    E Bruno consegue reservar o horário liberado

  Cenário: Dois serviços podem se encostar sem sobreposição
    Dado que Ana já tem um corte agendado das 14h às 14h30 UTC
    Quando Bruno solicita um corte para as 14h30 UTC
    Então a API devolve 201 para a reserva de Bruno
