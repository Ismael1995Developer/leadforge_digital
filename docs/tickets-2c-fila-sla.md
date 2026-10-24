# Tickets MyFamily — 2C: Fila, SLA e Jornada (planejamento)

> **Somente planejamento (2026-09-22).** Nenhum código, schema, migration, banco,
> cron ou VPS foi alterado. Base: branch `feat/myfamily-project-ticket-workflow`
> em `f21e944`, com as alterações locais da 2B/E1b ainda sem commit.
>
> **Escopo:** Tickets single-tenant, dono `leadforge` (`docs/architecture.md`,
> "Escopo multi-tenant desta fase"). Nada de multi-tenant, SaaS, 2D ou 2E.
>
> **Este documento não repete regras.** Validação: `docs/politica-de-validacao.md`.
> Aprovação e escalonamento: `Back_end/src/lib/tickets/approval-mode.ts`,
> `escalation.ts` e `docs/tickets-escalonamento-ativacao.md`. Operação de
> projetos: `docs/architecture/myfamily-project-operation.md`.

## 0. Resumo

A 2C entrega uma **fila derivada** (calculada na leitura, sem posição
gravada), um **prazo de início congelado na entrada da fila**, um **calendário
único de expediente da empresa** (janela + feriados + exceções), **relógios e
alertas visuais** e **avisos ao solicitante** em marcos que acontecem uma vez
só.

> **D1 — decidido (2026-09-22).** Urgência aprovada: início em até **1 dia
> útil**. Atendimento padrão: início em até **3 dias úteis (D+3)**. A unidade
> é **dia útil**, nunca hora acumulada dentro do expediente — "D+3" não é "72
> horas de expediente somadas" (seção 3.5). O relógio só corre depois da
> entrada **válida** na fila (seção 3.1). **Não muda** as 48 horas úteis do
> escalonamento da aprovação externa (2B). Rationale completo: seção 9.1.

> **Correção arquitetural — decidida (2026-09-22).** A referência de
> calendário para o SLA da fila é o **horário de funcionamento da EMPRESA**,
> nunca a jornada de um Space e nunca a jornada individual de um colaborador.
> Vive **junto aos dados cadastrais da empresa** (razão social, CNPJ, e-mail —
> `CompanyInfo`, Configurações → "Dados da empresa"), estendendo esse mesmo
> registro em vez de criar um segundo cadastro. `WorkSchedule` (jornada por
> colaborador) continua existindo, só para disponibilidade e controle de horas
> trabalhadas — nunca para SLA. O relógio de 48h do escalonamento de aprovação
> (2B, `TicketApproverConfig`) **não muda e não passa a usar este
> calendário** — os dois ficam independentes, por instrução explícita; risco
> documentado em B9 (seção 2) e no risco de seção 8. Detalhe: seção 3.5.

Antes de implementar:

1. **Todas as decisões bloqueantes desta rodada foram tomadas** (seção 9.1):
   D1, D2, D6, D7, D9, D14, D17, D18, D21. **Etapas 0, 1 e 10 podem começar
   já** — não dependem de mais nada.
2. **D17 decidida em 2026-09-22.** Usuários legados só recebem notificações de
   Tickets quando `assertTicketsAccess` comprova a autorização existente para
   operar no tenant `leadforge`, a conta está ativa e a permissão de
   admin/Space é pertinente. Vínculo revogado ou qualquer dúvida falha fechado.
   Isso não cria vínculo, backfill nem permissão.
3. **Defeito da 2B (B1):** a trava de execução da Task ignora `deferredUntil`.
   Um chamado adiado **nunca** é liberado pelo Kanban nem pelo cronômetro,
   mesmo depois da data. A fila depende dessa regra, então a correção entra
   como etapa 0.
4. **Priorizar** decide ordem e prazo na 2C — por isso a alteração exige
   admin + motivo (D9, decidido).
5. **Risco residual aceito conscientemente:** o calendário da empresa (2C) e
   a janela do aprovador por Space (2B, `TicketApproverConfig`) são
   independentes por decisão explícita — podem divergir sem aviso do sistema
   (B9, seção 2; risco em seção 8).

## 1. O que já existe e será reaproveitado

Busca feita no código antes de propor qualquer peça nova.

| Peça                                                                   | Onde                                                   | Uso na 2C                                                                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| `isExecutionAllowed` / `executionBlockReason`                          | `Back_end/src/lib/tickets/triage.ts`                            | **Única** definição de "liberado". É a condição de entrada na fila. Não se cria uma segunda.                          |
| `decideApprovalNeed`, `resolveApprovalMode`                            | `Back_end/src/lib/tickets/approval-mode.ts`                     | Inalterados. A fila só lê o resultado (`triageState`, `billingKind`).                                                 |
| `BusinessWindow`, `isWithinBusinessHours`, `approvalDeadline`          | `Back_end/src/lib/tickets/approval-deadline.ts`                 | O tipo da janela e a semântica de "hora útil". O cálculo do aprovador continua igual.                                 |
| `CompanyInfo`, `Back_end/src/lib/empresa/*` (repository, types, validation, `EmpresaSettings.tsx`) | linha única por tenant, sem espaço, dados de contato/legais já editáveis | **Reaproveitado como base do horário de funcionamento** (correção arquitetural) — estende o MESMO registro com `businessDays/Start/End`, `timezone`, em vez de um segundo cadastro. UI nova é ADJACENTE à existente, não dentro dela: guard muda para `requireTicketsOwner` (a rota atual usa `requireTenantAdmin`, sem checar tenant-alvo — ver risco em seção 8). |
| `PricingSettings` (`ticketTriageSlaHours`, `ticketOpenExposureLimitCents`) | `Back_end/database/schema.prisma`, `Back_end/src/lib/precifica`            | SLA de triagem e limite financeiro (2B, inalterados). **Não recebe campo novo da 2C** (D21, decidido): metas de fila/capacidade vão para `TicketQueueSettings`, tabela nova e exclusiva de Tickets. |
| `triageSlaView`                                                        | `Back_end/src/lib/tickets/triage.ts`                            | Modelo do relógio visual. Continua servindo a triagem; o relógio de início segue o mesmo formato.                     |
| `Task.startedAt`                                                       | `schema.prisma` (model `Task`)                         | Marco de **início do atendimento**: gravado uma vez, ao sair da coluna inicial, e protegido pela trava de execução.   |
| `Task.completedAt`, `Task.trackedSeconds`                              | idem                                                   | Fim da execução e consumo real para a previsão. Horas continuam vindo da Task, nunca de campo no Ticket.              |
| `priority`, `priorityRequested`, `workImpact`                          | `Ticket`                                               | As três entradas de prioridade pedidas.                                                                               |
| `notifyTicketTeamSafe`, `createNotificationsIdempotent`                | `Back_end/src/lib/tickets/notifications.ts`, `lib/notificacoes` | Alertas de SLA no sino, com `dedupKey` único no banco.                                                                |
| `TicketEmailDelivery` + `TicketEmailAttempt` e a reserva por CAS       | `Back_end/src/lib/tickets/opening-email.ts`                     | Envio único e registrado dos avisos ao solicitante. O motor é extraído do aviso de abertura, não copiado.             |
| `esc()` e o layout dos e-mails                                         | `Back_end/src/lib/tickets/email.ts`                             | Templates novos no mesmo arquivo.                                                                                     |
| Padrão de cron (`x-cron-secret`, `dryRun`, orçamento de 45 s, `partial`) | `api/cron/tickets-aprovacao-escalonamento`           | A varredura da 2C segue o mesmo desenho, com workflow n8n versionado desativado.                                      |
| Cálculo da Páscoa (`pascoa`)                                           | `Back_end/src/lib/calendario-editorial/datas-comemorativas.ts`  | Base dos feriados móveis. Passa a ser exportada; não se escreve outro algoritmo.                                      |
| `requireTicketsUser/Admin/Owner`, `TICKETS_TENANT_ID`                  | `Back_end/src/lib/tickets/scope.ts`                             | Todos os guards da 2C.                                                                                                |
| `logTicketEvent`                                                       | `Back_end/src/lib/tickets/repository.ts`                        | Trilha das entradas, reclassificações e exceções de calendário.                                                       |

**Examinados e descartados (por que não servem):**

| Candidato                                    | Motivo                                                                                                                                                    |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CustomHoliday` / datas comemorativas        | São datas **editoriais**: por tenant, sem espaço, `MM-DD` repetível, misturadas com Dia das Mães e Black Friday. "Data comemorativa" não é "dia sem expediente". |
| `WorkSchedule`                               | Jornada **por colaborador** — disponibilidade e controle de horas trabalhadas. Decisão explícita do proprietário (2026-09-22): nunca referência de SLA. Continua existindo para o que já fazia; só não é fonte do calendário da fila. |
| `TicketApproverConfig` (janela `businessDays/Start/End`, `timezone`) | É a janela do **aprovador** para o escalonamento de 48h (2B) — um relógio propositalmente diferente e intocado (correção arquitetural, 2026-09-22). Usá-la aqui misturaria os dois relógios; ver B9. |
| `WaInboxSettings.businessHours`              | Horário do WhatsApp, outro domínio.                                                                                                                       |
| `SlaProfile` (Precifica)                     | Perfil **comercial**, com adicional de preço. Usá-lo aqui criaria regra comercial.                                                                        |
| `Task.slaHours`                              | Campo informativo, sem cálculo nem calendário.                                                                                                            |
| `isWithinBusinessHours` do WhatsApp          | Duplicata que já existe (`Back_end/src/lib/whatsapp/inbox/repository.ts`), sem feriado. Não é tocada.                                                              |

## 2. Achados que afetam a 2C

| #   | Achado                                                                                                                                                                                                                                                                              | Efeito na 2C                                                              |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| B1  | **Defeito.** `assertTicketExecutionAllowed` (`Back_end/src/lib/tarefas/repository.ts`, ~l. 218) não seleciona `deferredUntil`. Em `executionBlockReason`, `DEFERRED` sem data sempre trava. Resultado: adiado faturável fica bloqueado para sempre no Kanban e no cronômetro. Os testes unitários passam a data; a integração não cobre. | Etapa 0: teste que reproduz + correção.                                   |
| B2  | "Hora útil" = minuto dentro da janela (`approval-deadline.test.ts`: "48h úteis = quase 5 dias"). O comentário do módulo diz o contrário ("48h de sexta 16h caem na terça") e está errado. Vale só para o escalonamento da aprovação (2B) — a 2C não herda esse contador: D1 decidiu dias úteis (seção 0/9.1), justamente para não repetir essa ambiguidade. | Documentação (etapa 11), sem relação com D1. As 48h úteis do escalonamento continuam intocadas. |
| B3  | `triageDueAt` é calculado em **horas corridas** (`triage.ts`, `triageDueAt`).                                                                                                                                                                                                       | D3: a 2C não altera (preserva a 2B).                                      |
| B4  | `PATCH /api/painel/tickets/[id]` usa `requireTicketsUser`: colaborador altera `priority` e `status`. A mudança de `status` também não passa pela trava de execução.                                                                                                                  | D9 (decidido). A 2C nunca usa `Ticket.status` como marco de início.       |
| B5  | `Ticket.status` e o status da Task são eixos independentes, sem sincronização.                                                                                                                                                                                                      | Início e fim vêm da Task (`startedAt`/`completedAt`).                     |
| B6  | Os e-mails da 2B omitem, **de propósito**, posição e previsão (`email.ts`, comentário em `renderTriageEmail`).                                                                                                                                                                       | A 2C não reescreve esses e-mails: envia avisos próprios.                  |
| B7  | **Superado pela correção arquitetural (2026-09-22).** A janela do Space (`TicketApproverConfig`) permanece não editável na tela — e está correto: ela só serve ao escalonamento (2B). O horário que a 2C precisa vem agora do `CompanyInfo` (empresa), com tela própria (seção 3.5). D8 deixa de ser "não editável nesta fase" e passa a "editável, só que no lugar certo, junto do cadastro da empresa". | D8 atualizado (seção 9.2).                                                |
| B8  | Não há teste do teste 11 da auditoria (triagem × vínculo concorrentes).                                                                                                                                                                                                             | Entra na etapa 4, porque a entrada na fila ocorre nas duas transações.    |
| B9  | **Dois calendários independentes, por decisão.** O horário da empresa (2C, `CompanyInfo`) e a janela do aprovador (2B, `TicketApproverConfig`) podem ter dias/horário/fuso DIFERENTES — nada os sincroniza, por instrução explícita (preservar o relógio de 48h intocado). Um dono pode configurar os dois de forma inconsistente (ex.: empresa fecha sábado, aprovador aceita prazo contando sábado) sem aviso do sistema. | Aceito conscientemente nesta fase. Documentar em `docs/architecture.md` (etapa 11); nenhuma tela avisa da divergência. |

### Pendências F2, F3, cron e usuários legados (conferidas)

- **F3 — resolvida neste escopo.** A triagem (`repository.ts`, `triageTicket`) e
  o vínculo (`project-link-repository.ts`, `decideTicketProjectLink`) travam a
  mesma chave, `ticket-exposure:leadforge:<space>`. Falta só a prova (B8).
- **F2 — a decisão está correta; restam duas pontas.** Limite, modalidade,
  aprovador e exposição saem do `leadforge`. A taxa vem de outra constante com o
  mesmo valor (`jornada/finance/repository.ts`). Resíduos:
  1. a **prévia** da triagem (`GET .../triagem`) chama `getPricingSettings(space)`
     sem tenant: um Master com o cookie noutro tenant vê o limite dele, mas a
     decisão usa o do `leadforge`. Só exibição. Correção de uma linha na etapa 3;
  2. a **gravação** de `PricingSettings` (`/api/painel/precifica/settings`, via
     `requireTenantAdmin`) segue o tenant-alvo do admin. O limite e o SLA de
     triagem editados por um Master noutro tenant nunca chegam aos Tickets. É a
     mesma classe de defeito que a E1b corrigiu nos aprovadores. **D21
     (decidido): não ampliar Precificação.** As metas da 2C não vivem ali —
     vivem numa tabela própria (`TicketQueueSettings`), fora do schema da
     Precifica inteiramente, gravada só por rota de Tickets com
     `requireTicketsOwner`. Os dois campos antigos continuam onde estão, sem
     migração nesta fase.
- **Escopo do cron.** O escalonamento ainda varre chamados de qualquer tenant
  (só existe o `leadforge`, então é inofensivo). **D18 (decidido): sim,
  filtrar.** A varredura da 2C filtra `tenantId = TICKETS_TENANT_ID`
  explicitamente, e o escalonamento da 2B ganha o mesmo filtro (etapa 10).
- **Usuários legados — D17 resolvida.** `resolveTicketTeam` reutiliza
  `assertTicketsAccess` e ainda exige conta ativa e papel admin ou atribuição
  ao Space. Uma conta sem `TenantMembership` não entra automaticamente:
  autorização existente precisa ser comprovada; vínculo revogado é recusado.

## 3. Especificação funcional

### 3.1 Quando o chamado está na fila

Um chamado está **na fila** no instante `t` quando **todas** as condições valem:

1. tenant `leadforge`, espaço do chamado, `deletedAt` nulo;
2. `status` fora de `RESOLVED`, `CLOSED` e `CANCELLED`;
3. `isExecutionAllowed(ticket, t)`, a mesma função da trava da Task, recebendo
   `deferredUntil` e o instante explicitamente;
4. instante de entrada ≤ `t`;
5. atendimento não iniciado: `Task.startedAt` nulo.

O **instante de entrada** é gravado uma vez em `Ticket.queueEnteredAt`, na
transação que libera o chamado. Pode estar no futuro (adiamento).

| Situação                                                                                     | Entra?                                               | Instante de entrada        |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------- | -------------------------- |
| `PENDING_TRIAGE` (inclui vínculo com projeto `REQUESTED`, que trava a triagem)               | Não                                                  | —                          |
| `LEGACY_EXPOSURE`, abaixo do limite → `READY`                                                | Sim                                                  | `triagedAt`                |
| `DISABLED`, abaixo do limite → `READY`                                                       | Sim                                                  | `triagedAt`                |
| `REQUIRED`, faturável (qualquer valor)                                                       | Só depois de `APPROVED`                              | `clientDecisionAt`         |
| Autorização **financeira** pendente (acima do limite, em qualquer modalidade) → `AWAITING_CLIENT_APPROVAL` | Não, até `APPROVED`                        | `clientDecisionAt`         |
| `AWAITING_CLIENT_APPROVAL` operacional (`REQUIRED`)                                          | Não, até `APPROVED`                                  | `clientDecisionAt`         |
| `APPROVED`                                                                                   | Sim                                                  | `clientDecisionAt`         |
| `REJECTED` faturável                                                                         | Não, enquanto houver cobrança                        | —                          |
| `DEFERRED` faturável                                                                         | Sim, **na data**                                     | `deferredUntil`            |
| Cortesia (`NON_BILLABLE_OTHER`) na triagem                                                   | Sim                                                  | `triagedAt`                |
| Beta ou garantia (`NON_BILLABLE_PROJECT`/`_WARRANTY`), vínculo aprovado **antes** da triagem | Sim                                                  | `triagedAt`                |
| Vínculo aprovado **depois** da triagem, com o chamado em `AWAITING` (vira `READY`), `REJECTED` ou `DEFERRED` | Sim                                  | `projectLinkDecisionAt`    |
| `complementaryHoursRequired = true` (bug de Beta acima da reserva)                           | Sim, com selo "horas complementares pendentes" (D15) | conforme as linhas acima   |
| Chamado sem Task (legado)                                                                    | Sim, com selo "sem tarefa": só sai ao ganhar Task e iniciar | conforme as linhas acima |
| `status = WAITING` antes do início                                                           | Continua na fila, com selo "aguardando solicitante" (D20) | —                     |

Regra única para os casos cobertos por projeto ou garantia:
`entrada = max(triagedAt, projectLinkDecisionAt)`. Ela produz `triagedAt`
quando o vínculo veio antes da triagem e `projectLinkDecisionAt` quando veio
depois.

**D2, resolvido — três instantes, não um só.** Sua instrução distingue
explicitamente "fim da triagem", "elegibilidade para fila" e "início efetivo
do SLA", e escolheu a letra **C** ("fim da triagem") como referência, mas
também disse para **não contar prazo durante aprovação pendente ou
adiamento**. Essas duas frases se chocam: a letra C, como eu a descrevi na
extração (9.2 da rodada anterior), incluía DE PROPÓSITO a espera pela
aprovação dentro do SLA — exatamente o oposto do que "não conte esse tempo"
pede. Não dá para aplicar as duas ao pé da letra ao mesmo tempo. A regra
precisa, sem decidir isso silenciosamente:

- **`triagedAt`** (fim da triagem) — um fato, gravado uma vez, sempre existe
  depois da triagem. Não é, por si, o início do SLA.
- **`queueEnteredAt`** (elegibilidade para fila) — o instante em que TODAS as
  autorizações necessárias existem (tabela acima). **É também o início
  efetivo do SLA** — são o MESMO instante, por definição: o SLA mede "quanto
  falta para começar a trabalhar", e isso só faz sentido a partir do ponto em
  que nada mais falta.
- **Onde C se aplica literalmente:** quando a triagem não abre aprovação nem
  adiamento (a maioria dos chamados — `LEGACY_EXPOSURE`/`DISABLED` abaixo do
  limite, cortesia, Beta/garantia já vinculado), `queueEnteredAt = triagedAt`
  no MESMO instante. Aqui "fim da triagem" e "início do SLA" são a mesma
  coisa, e a letra C vale ao pé da letra.
- **Onde C não pode valer ao pé da letra:** quando há `AWAITING_CLIENT_APPROVAL`
  ou `DEFERRED`, `queueEnteredAt` acontece DEPOIS de `triagedAt` — na
  aprovação (`clientDecisionAt`) ou na data do adiamento (`deferredUntil`).
  O intervalo entre os dois **não conta** para o SLA, honrando sua instrução
  explícita mais recente, que prevalece sobre a leitura original da letra C.

Isto **não muda nenhum mecanismo** já desenhado na tabela acima — é a MESMA
tabela, o MESMO campo `queueEnteredAt`. A mudança é só de nome e de deixar
explícito, para não haver dúvida: "início efetivo do SLA" = `queueEnteredAt`,
sempre; "fim da triagem" = `triagedAt`, um fato à parte que alimenta
`queueEnteredAt` só quando não há bloqueio pendente.

**Saída e retorno**

- `Task.startedAt` preenchido: sai da fila e vai para "Em atendimento".
- `RESOLVED`, `CLOSED`, `CANCELLED` ou soft delete: sai da fila.
- Voltar a `OPEN`/`IN_PROGRESS`/`WAITING` antes do início: volta ao **mesmo
  lugar**, porque `queueEnteredAt` e o prazo são preservados.
- Se um fluxo futuro voltar a travar um chamado liberado, a condição 3 o tira
  da fila sozinha: a fila é derivada, não há registro a desfazer.

**Chamados liberados antes da 2C** (`queueEnteredAt` nulo): entram na ordem com
o instante calculado pela mesma tabela, **sem SLA** ("anterior à fila") e
**sem e-mail** (D16). Não há backfill, e o deploy não dispara aviso em massa.

### 3.2 Ordenação, desempate e mudança de prioridade

Ordem total e determinística, aplicada em memória sobre os chamados na fila do
espaço:

| Nível | Chave                                     | Ordem                                                                                   |
| ----- | ----------------------------------------- | --------------------------------------------------------------------------------------- |
| 1     | **Urgência aprovada**: `priority = URGENT` | urgentes primeiro                                                                       |
| 2     | **Prioridade técnica**: `priority`        | `HIGH` > `MEDIUM` > `LOW`                                                               |
| 3     | **Sinal do solicitante**                  | `workImpact`: `BLOCKED` > `LIMITED` > `CAN_WAIT` > sem resposta; depois `priorityRequested`: `URGENT` > `HIGH` > `MEDIUM` > `LOW` > nulo |
| 4     | **Chegada**: instante de entrada          | mais antigo primeiro                                                                    |
| 5     | **Desempate estável**                     | `protocolYear`, `protocolSeq` (nulos por último), `number`, `id`                        |

- "Urgência aprovada" é a prioridade `URGENT` **gravada pela equipe** (triagem
  ou alteração posterior, só admin + motivo — D9, decidido). O "urgente" do
  solicitante continua sugestivo (`priorityRequested`, nível 3). Não há aval
  externo de urgência nem acréscimo de preço: nenhuma regra comercial nova.
- O resultado não depende da ordem em que o banco devolve as linhas.
- **Mudar a prioridade** reordena na próxima leitura e **não altera** o instante
  de entrada. Efeito no prazo, na seção 3.4.
- Não há envelhecimento automático (não foi pedido). A proteção contra
  chamado esquecido é o alerta de SLA.

### 3.3 Posição e previsão de atendimento

- **Posição** = índice (a partir de 1) na ordenação acima. Chamado em
  atendimento não tem posição.
- **Previsão de início**: simulação determinística, calculada na leitura.
  - `P` frentes de atendimento simultâneas (D12, padrão 1).
  - Chamados em atendimento ocupam as frentes com o saldo
    `max(0, estimatedMinutes − trackedSeconds/60)`.
  - A fila é percorrida em ordem. Cada chamado começa quando a frente mais
    cedo fica livre e a ocupa por `estimatedMinutes`.
  - O tempo é contado em minutos úteis a partir de `max(agora, próxima abertura)`
    e convertido em data pelo horário de funcionamento da empresa.
  - Adiados com data futura ainda não ocupam capacidade.
- **Para o solicitante**: só a data, "a partir de DD/MM", sem hora.
  **Para a equipe**: data e hora.
- Toda exibição leva o aviso: *"Previsão estimada pela fila atual; pode mudar
  com novas prioridades. Não é um prazo garantido."*
- Previsão depois do prazo de início: o chamado fica **em risco pela fila**
  (seção 3.6), antes mesmo de o prazo apertar.

### 3.4 Relógios de SLA

Quatro relógios separados. Só recebe **meta** o que tem regra do proprietário.

| Relógio                   | Começa                                                                                          | Para                                               | Meta                                                                                 | Origem                                                            |
| ------------------------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| **Resposta**              | abertura (`createdAt`)                                                                            | 1ª comunicação humana ao solicitante: e-mail da triagem (`triagedAt`) | nenhuma nova: coincide com a triagem (D4)                         | —                                                                 |
| **Triagem**               | `createdAt`                                                                                        | `triagedAt`                                        | `triageDueAt` da 2B (horas corridas, `ticketTriageSlaHours`)                          | 2B, inalterado (D3)                                               |
| **Início do atendimento** | `queueEnteredAt` — elegibilidade para fila; coincide com `triagedAt` (D2=C) SEM aprovação/adiamento pendente; senão, começa só quando a autorização chega (ver D2, 3.1) | `Task.startedAt`                                   | **padrão 3 dias úteis (D+3); urgente 1 dia útil — D1 decidido**                      | `TicketQueueSettings` (tabela nova, D21), congelada em `slaStartDueAt` |
| **Execução**              | `Task.startedAt`                                                                                   | `Task.completedAt` (ou `RESOLVED`/`CLOSED`)        | nenhuma: mede minutos úteis decorridos contra `estimatedMinutes` (D5)                 | —                                                                 |

- **O tempo de aprovação não é SLA da equipe.** Entre a triagem e a decisão, o
  relógio de início não corre: esse intervalo tem prazo e escalonamento
  próprios (2B). Isto é exatamente o que o D2 resolvido (3.1) formaliza: SLA
  começa em `queueEnteredAt`, nunca antes.
- **Classe** (`slaClass`): `URGENT` se `priority = URGENT`; senão `STANDARD`.
- **Prazo congelado.** Na entrada, `slaStartDueAt = entrada + meta da classe`,
  com o horário de funcionamento **daquele momento**. É um instante absoluto,
  como `triageDueAt` e `escalationDueAt`. Mudar metas, janela ou exceções
  depois **não reagenda** prazo existente.
- **Reclassificação** (prioridade alterada depois da entrada):
  - para urgente: `slaStartDueAt = min(prazo atual, agora + meta urgente)`;
  - saindo de urgente: **mantém** o prazo (D10). Promessa feita não piora
    sozinha;
  - cada reclassificação vai para a trilha, com de/para e motivo.

### 3.5 Horário de funcionamento da empresa

> Substitui inteiramente a antiga seção "Calendário útil do Space" —
> correção arquitetural decidida em 2026-09-22 (seção 0).

- **Janela**: `businessDays`, `businessStart`, `businessEnd` e `timezone` — **novos
  campos em `CompanyInfo`** (tenant único `leadforge`, **sem espaço**: a
  empresa tem UM horário, não um por Space). Sem a linha (tenant novo, nunca
  configurado), valem os defaults do schema (seg–sex, 08:00–18:00,
  `America/Sao_Paulo`), os mesmos valores que `TicketApproverConfig` já usava
  como default — só a FONTE muda, não os números de partida.
- **Isto não é a janela do aprovador nem a jornada do colaborador:**
  - `TicketApproverConfig.businessDays/Start/End/timezone` continua existindo,
    intocado, só para o prazo de 48h do escalonamento (2B). É um relógio
    diferente, por decisão explícita — ver B9. Um admin pode configurar os
    dois de forma diferente sem aviso do sistema.
  - `WorkSchedule` (por colaborador) continua só para disponibilidade e
    controle de horas trabalhadas — nunca entra nesta conta.
- **Feriados nacionais**: calculados por ano, sem tabela, lista fechada em D6
  (decidido: os 9 fixos + Sexta-feira Santa).
- **Exceções da empresa** (D7, decidido: calendário da empresa com recesso,
  feriado local e plantão): tabela nova `CompanyCalendarException`, por
  (tenant, data local) — **sem espaço**, mesma escala da janela:
  - `CLOSED`: dia sem expediente (feriado municipal, recesso, ponte);
  - `OPEN` com início e fim: expediente especial (sábado de plantão, meio
    período, abrir num feriado).
  - Criada só pelo dono (`requireTicketsOwner`), com motivo obrigatório e
    registro na trilha. Vale só para cálculos feitos depois.
- **Precedência por data local**: exceção > feriado > regra da semana.
- **Fuso**: todo cálculo usa `Intl` no fuso configurado da empresa, como
  `approval-deadline.ts` faz com o fuso do aprovador (horário de verão
  incluso). Exceções guardam a data local (`AAAA-MM-DD`).
- **Motor**: percorre dia a dia (não minuto a minuto), é exato ao minuto e tem
  teto de 366 dias. Sem minuto útil no período (configuração inválida), cai
  para horas corridas e registra aviso técnico, como `approvalDeadline` faz.
  Nunca entra em laço infinito.
- **Unidade das metas (D1, decidido)**: **dias úteis** — "N dias úteis" é o
  mesmo horário local no N-ésimo dia útil seguinte à entrada na fila (N = 1
  para urgente, N = 3 para padrão), **nunca** N × 24 horas de expediente
  acumuladas: 72 h de expediente, numa janela de 10 h/dia, passam de 7 dias
  úteis — bem mais lento que o D+3 pretendido. Entrada fora da janela conta a
  partir da próxima abertura, e o resultado é trazido para dentro do
  expediente daquele dia.
- **Onde mora e como se edita**: `CompanyInfo` (extensão) + tela nova
  ADJACENTE a "Dados da empresa" em Configurações — mesmo cadastro, mesma
  área da tela, endpoint e guard próprios (`requireTicketsOwner`, não o
  `requireTenantAdmin` do PATCH de empresa atual). Detalhe em 4.1 e 8.

### 3.6 Estados do relógio e alertas visuais

Relógio de **início** (função pura, no formato de `triageSlaView`):

| Estado      | Condição                                                                   | Exibição                                           |
| ----------- | -------------------------------------------------------------------------- | -------------------------------------------------- |
| `BLOCKED`   | não liberado                                                               | cinza, com o texto de `executionBlockReason`       |
| `SCHEDULED` | entrada no futuro (adiado)                                                 | azul, "Entra na fila em DD/MM"                     |
| `NO_SLA`    | liberado antes da 2C                                                       | cinza, "Sem SLA (anterior à fila)"                 |
| `ON_TIME`   | não iniciado, antes do prazo                                               | verde, "Iniciar até DD/MM HH:MM · restam Xh úteis" |
| `AT_RISK`   | restam ≤ 25% da meta em minutos úteis (D19), **ou** previsão depois do prazo | âmbar                                            |
| `BREACHED`  | agora ≥ prazo e não iniciado                                               | vermelho, "Atrasado Xh úteis"                      |
| `MET`       | iniciado até o prazo                                                       | verde, "Iniciado no prazo"                         |
| `MISSED`    | iniciado depois do prazo                                                   | vermelho, "Iniciado com atraso de Xh úteis"        |

Fora do expediente, o relógio mostra "parado fora do expediente, retoma
seg 08:00": o tempo restante é útil e não diminui à noite. O limite exato
segue `isDeadlineExpired` (`>=`).

**Execução** (só medida): "X h úteis de Y estimadas"; em âmbar,
**informativo**, quando passa do estimado. **Triagem**: `triageSlaView`
inalterado.

**Onde aparece:**

- aba **Fila** em Tickets: posição, classe, selo, previsão e a seção "Em
  atendimento";
- bloco **Fila e SLA** no detalhe do chamado;
- contadores "em risco" e "atrasados" no cabeçalho de Tickets;
- sino (seção 3.7).

Os selos visuais são calculados na leitura. **Não dependem do cron.**

### 3.7 Notificações

**Ao solicitante** (e-mail pelo SMTP do sistema, texto escapado, sem notas
internas, valores, token nem dado de outros chamados, sempre com o aviso de
previsão) — **D14, decidido: opção A**:

| Aviso                | Quando                                                                                                                  | Garantia de envio único                                                         |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `QUEUE_ENTERED`      | ao entrar na fila, com posição e previsão. Entrada imediata: depois do commit da ação. Adiado: quando a data chega (cron) | `TicketEmailDelivery` (ticket, tipo) único + reserva; o cron reenvia `FAILED` até 3 tentativas |
| `EXECUTION_STARTED`  | `Task.startedAt` preenchido (o cron detecta)                                                                            | idem                                                                            |
| Troca de classe/prioridade (urgente ↔ padrão) | depois do commit da alteração de prioridade por um admin                                              | uma por ação, best-effort (padrão dos e-mails de triagem e decisão da 2B)       |

**Não geram e-mail:** mudança de posição ou de previsão (só no painel) e
qualquer chamado com `queueEnteredAt` nulo (legado). Cancelamento e `WAITING`
não geram aviso próprio nesta fase (não há campo para dizer o que falta).

**À equipe** (sino, via cron): `ticket.sla_at_risk` e `ticket.sla_breached`.
`dedupKey` = tipo + chamado + `slaStartDueAt` + usuário, então uma
reclassificação gera ocorrência nova. Sem PII. Destinatários:
`resolveTicketTeam` — conforme D17 na seção 9.1.

### 3.8 Permissões

| Ação                                              | Guard                                                        |
| -------------------------------------------------- | ------------------------------------------------------------ |
| Ver a fila e o bloco de SLA                        | `requireTicketsUser` (o mesmo da lista)                      |
| Alterar prioridade (e, por D9, depois da triagem)  | `requireTicketsAdmin` + motivo (≥ 5 caracteres)              |
| Metas de SLA e capacidade (`TicketQueueSettings`)  | `requireTicketsOwner`                                        |
| Horário de funcionamento e exceções (`CompanyInfo` + `CompanyCalendarException`) | `requireTicketsOwner` — **não** o `requireTenantAdmin` do PATCH de empresa atual (ver seção 8) |
| Varredura                                         | `x-cron-secret` (503 sem segredo, 401 errado)                |
| Solicitante                                       | só e-mail. **Nenhuma rota pública nova** (D13)                |

### 3.9 O que a 2C não faz

Não cria página pública de acompanhamento, pausa ou prorrogação de SLA por
chamado individual (D7 decidiu: exceção é de CALENDÁRIO da empresa, não por
chamado), efeito comercial de SLA (multa, adicional, `SlaProfile`), capacidade
por técnico ou atribuição automática, relatório de cumprimento de SLA,
sincronização entre o horário da empresa e a janela do aprovador (B9), mudança
do SLA de triagem para horas úteis (D3) nem nada de multi-tenant. Também não
altera `triageState`, cobrança, exposição, tokens ou escalonamento.

## 4. Arquitetura mínima

### 4.1 Arquivos

| Arquivo                                                         | Tipo       | Conteúdo                                                                                                                               |
| --------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Back_end/src/lib/tickets/business-calendar.ts` (+ `.test.ts`)           | novo, puro | feriados nacionais, fusão com exceções, `addBusinessMinutes`, `addBusinessDays`, `businessMinutesBetween`, `nextBusinessInstant`. Reusa `BusinessWindow`; agnóstico de onde a janela vem. |
| `Back_end/src/lib/tickets/queue.ts` (+ `.test.ts`)                       | novo, puro | instante de entrada, "está na fila", chave de ordenação, classe, prazo, reclassificação, estados do relógio, previsão                 |
| `Back_end/src/lib/tickets/queue-entry.ts`                                | novo       | `enterQueueIfEligible(tx, ticket, now)`, usada dentro das transações existentes. Arquivo próprio para não criar ciclo com `repository.ts` |
| `Back_end/src/lib/empresa/repository.ts`                                 | **estendido, ETAPA 3 FEITA** | `getBusinessHours()` / `updateBusinessHours()` lendo/gravando os campos novos do MESMO `CompanyInfo`; CRUD de `CompanyCalendarException` (remoção física). Dono do dado — não duplica o que `getCompanyInfo` já faz. |
| `Back_end/src/lib/empresa/types.ts`, `validation.ts` (+ `validation.test.ts`) | estendidos, ETAPA 3 FEITA | `BusinessHoursDTO`, `CalendarExceptionDTO`, schema de horário e de exceção (motivo obrigatório, `OPEN` com início < fim, fuso IANA via `isValidIanaTimezone`, data real via round-trip UTC). |
| `Back_end/src/lib/tickets/calendar-repository.ts`                        | novo, ETAPA 3 FEITA | Adaptador FINO do lado Tickets: chama `Back_end/src/lib/empresa/repository.ts`, converte para `BusinessWindow`/`CalendarException[]` que `business-calendar.ts` consome. Não guarda dado próprio. |
| `Back_end/src/lib/tickets/queue-settings.ts`                             | novo, ETAPA 3 FEITA (não previsto no `4.1` original — `TicketQueueSettings` ganhou arquivo próprio em vez de entrar em `empresa/repository.ts`, por ser dado de Tickets, não de empresa) | `getTicketQueueSettings()`, `updateTicketQueueSettings()`, `toSlaTargets()` (converte para o formato que `queue.ts` consome). Schema em `Back_end/src/lib/tickets/validation.ts` (`updateTicketQueueSettingsSchema`), mesmo arquivo central de Zod do módulo. |
| `Back_end/src/lib/tickets/queue-repository.ts`                           | novo, **etapa 6** (não é este arquivo — `listTicketQueue` continua pendente) | `listTicketQueue(space)` e o bloco de SLA do detalhe (Tasks em lote, sem N+1)                                                          |
| `Back_end/src/lib/tickets/queue-sweep.ts` (+ integração)                 | novo       | varredura: avisos pendentes e alertas                                                                                                  |
| `Back_end/src/lib/tickets/ticket-email-delivery.ts`                      | extraído   | reserva/tentativa/desfecho genéricos, tirados de `opening-email.ts`, que passa a usá-los                                              |
| `Back_end/src/lib/tickets/triage.ts`                                     | alterado   | `executionBlockReason` aceita `now` opcional (padrão continua `Date.now()`)                                                            |
| `Back_end/src/lib/tarefas/repository.ts`                                 | alterado   | B1: selecionar `deferredUntil` na trava                                                                                                |
| `Back_end/src/lib/tickets/repository.ts`, `project-link-repository.ts`   | alterados  | chamam `enterQueueIfEligible` na triagem, na decisão e no vínculo; `updateTicket` separa a alteração de prioridade                    |
| `Back_end/src/lib/tickets/email.ts`, `notifications.ts`, `types.ts`, `validation.ts` | alterados | templates, 2 eventos de sino, DTOs, schema de prioridade com motivo                                                     |
| `Back_end/src/lib/comercial/eventos.ts`                                  | alterado   | tipos de trilha: `ticket.queue_entered`, `ticket.priority_changed`, `empresa.calendar_exception`                                       |
| `Back_end/src/lib/calendario-editorial/datas-comemorativas.ts`           | alterado   | `export` em `pascoa`                                                                                                                   |
| `api/painel/tickets/fila` (GET)                                 | nova rota, **etapa 6** | fila do espaço ativo. `requireTicketsUser`.                                                                                            |
| `api/painel/tickets/sla` (GET/PUT)                              | nova rota, ETAPA 3 FEITA | metas de SLA e capacidade (`TicketQueueSettings`). `requireTicketsOwner`.                                                              |
| `api/painel/configuracoes/empresa/horario-funcionamento` (GET/PUT) | nova rota, ETAPA 3 FEITA | janela de funcionamento (`CompanyInfo`). `requireTicketsOwner` — rota PRÓPRIA, não estende o PATCH atual de `/empresa` (guard mais fraco lá, ver seção 8). |
| `api/painel/configuracoes/empresa/horario-funcionamento/excecoes` (GET/POST) + `.../excecoes/[id]` (DELETE) | nova rota, ETAPA 3 FEITA — dividida em 2 arquivos (padrão de rota dinâmica já usado no projeto, ex. `clientes/[id]/...`), não 1 só como o `4.1` original sugeria | `CompanyCalendarException`. `requireTicketsOwner` nos 3 métodos.                                                              |
| `api/cron/tickets-fila-sla` (POST)                              | nova rota, **etapa 8** | varredura, com `?dryRun=1`                                                                                                             |
| `api/painel/tickets/[id]` (PATCH)                               | alterada, **etapa 5** | prioridade só com admin + motivo (D9)                                                                                                  |
| `docs/n8n/workflows/tickets-fila-sla.json`                      | novo, **etapa 8** | `"active": false`, `*/30`, `America/Sao_Paulo`, placeholder do segredo                                                                 |
| `TicketsView.tsx`, `TicketDetailModal.tsx`, `SlaBadge.tsx`, `QueueBlock.tsx`, `TicketsSlaSettings.tsx` | UI, **etapa 9** | aba Fila, bloco, selo e card de metas/capacidade em Configurações (Tickets) — inclusive a tela que consome `tickets/sla`, já pronta   |
| `EmpresaHorarioSettings.tsx` (novo) + `ConfiguracoesGrid.tsx` (alterado) | UI, ETAPA 3 FEITA (adiantada da etapa 9 — ponto 3 do pedido da etapa 3 pediu a tela junto do backend) | card novo "Empresa — Horário de funcionamento", posicionado logo após "Dados da empresa"; `EmpresaSettings.tsx` **não foi tocado** (continua só telefone/e-mail/cidade/razão social/CNPJ). |
| `Front_End/src/app/api/painel/tickets/[id]/triagem/route.ts`              | alterada, ETAPA 3 FEITA (F2, resíduo 1) | `GET` (prévia) passa `TICKETS_TENANT_ID` explícito a `getPricingSettings` — antes usava a resolução da sessão, que um Master com cookie noutro tenant confundia (só exibição; a decisão real do `POST` já era `leadforge` fixo). |

### 4.2 Fluxo

```text
triagem ─┐                      (mesma transação, mesmos locks de hoje)
decisão ─┼─► enterQueueIfEligible ─► queueEnteredAt, slaClass, slaStartDueAt,
vínculo ─┘   (UPDATE … WHERE queueEnteredAt IS NULL)   slaStartTargetMinutes
                     │ lê horário de funcionamento via Back_end/src/lib/empresa
                     │ commit
                     └─► aviso QUEUE_ENTERED (se entrada ≤ agora), best-effort

leitura (painel) ─► listTicketQueue ─► isInQueue + ordenação + previsão + relógio
                                        (nada gravado; horário atual só para exibir)

cron */30 ─► queue-sweep ─► QUEUE_ENTERED dos adiados que chegaram à data
                           ─► EXECUTION_STARTED de Task.startedAt novo
                           ─► sino: at_risk / breached (dedupKey)
```

## 5. Consistência: fila × horário da empresa × cron × concorrência

| Tema                              | Como fica consistente                                                                                                                                                                                                    |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Posição                           | Nunca é gravada. Duas leituras simultâneas podem diferir por um instante; nenhuma escrita disputa posição.                                                                                                              |
| Entrada                           | Gravada **dentro** da transação da transição e condicionada a `queueEnteredAt IS NULL`. Replay, duplo clique ou duas decisões: no máximo uma entrada.                                                                   |
| Locks                             | A triagem e o vínculo já seguram `ticket-exposure:leadforge:<space>`. A decisão do aprovador já se serializa pelo consumo do token. A alteração de prioridade usa `ticket-sla:<id>`. A exceção de calendário usa `empresa-calendario:leadforge` (tenant, sem espaço — escopo diferente do lock de exposição). |
| Horário na entrada                | Janela e exceções lidas na mesma transação: prazo e snapshot contam a mesma história (o princípio da leitura do aprovador na triagem).                                                                                   |
| Horário depois                    | Mudar janela, feriado ou exceção não move prazo existente. Só o "tempo restante" exibido usa o horário atual.                                                                                                           |
| Cron × ação do usuário            | Os dois podem tentar o mesmo aviso: a reserva por CAS de `TicketEmailDelivery` deixa um só enviar.                                                                                                                      |
| Cron duplicado ou lento           | Notificação com `dedupKey` único e entrega única: 2 a 5 execuções simultâneas geram um aviso. Orçamento de 45 s, `partial: true`, e o resto fica para o ciclo seguinte.                                                |
| Cron parado                       | Selos e relógios do painel continuam certos (são calculados na leitura). Atrasam só o sino e os e-mails de marco.                                                                                                      |
| Cadência × limiar                 | Ciclo de 30 min < limiar "em risco" (25% de 1 dia útil ≈ 2,5 h na janela padrão): o alerta chega antes do estouro.                                                                                                     |
| Adiado                            | A entrada futura é gravada na decisão, com o prazo calculado a partir de `deferredUntil`. O cron só envia o aviso quando a data chega.                                                                                  |
| Regras financeiras                | Nenhum passo da 2C escreve `triageState`, `billingKind`, `billable`, exposição, tokens ou `requiresClientApproval`. Os testes da etapa 4 conferem esses campos antes e depois.                                          |
| Dois calendários (B9)             | O horário da empresa (2C) e a janela do aprovador (2B) são lidos por caminhos de código totalmente separados (`Back_end/src/lib/empresa/*` vs `TicketApproverConfig`) — não há como um alterar o outro por engano, nem por import cruzado. |

## 6. Etapas de implementação

Uma mudança revisável por etapa. Nível de validação conforme
`docs/politica-de-validacao.md`; gate completo **uma vez**, na etapa 11. Modelo
conforme `AGENTS.md`: Sonnet, exceto a etapa 4 (regra financeira + concorrência
→ Opus).

| #   | Etapa                                            | Modelo | Depende de                    | Validação                         |
| --- | ------------------------------------------------ | ------ | ----------------------------- | --------------------------------- |
| 0   | Correção B1: adiado liberado na data             | Sonnet | —                             | 1 + integração de `tarefas`       |
| 1   | Calendário útil (puro)                           | Sonnet | — (D1, D6 decididos)          | 1                                 |
| 2   | Regras da fila e do SLA (puro)                   | Sonnet | 1; (D2, D9 decididos) D10–D12, D15, D16, D19, D20 | 1 (+ consumidores de `triage.ts`) |
| 3   | `CompanyInfo`/exceções/`TicketQueueSettings`     | Sonnet | 1; (D7 decidido) D12          | 2 (Prisma + auth)                 |
| 4   | Entrada na fila nas transições                   | Opus   | 2, 3; D16                     | 2                                 |
| 5   | Alteração de prioridade e reclassificação        | Sonnet | 4; (D9 decidido) D10          | 2 (auth)                          |
| 6   | Leitura da fila (read-model + API)               | Sonnet | 4                             | 2 (contrato)                      |
| 7   | Avisos ao solicitante                            | Sonnet | 3, 5, 6; (D14 decidido)       | 2 + prova da trava de SMTP        |
| 8   | Varredura (cron) e alertas no sino               | Sonnet | 6, 7; D17                    | 2 + prova da trava de SMTP  |
| 9   | Interface (Fila, SLA e Horário da empresa)       | Sonnet | 3, 6                          | 2 (fluxo de UI) + navegador       |
| 10  | Tenant no cron de escalonamento (D18, decidido)  | Sonnet | —                              | 1                                 |
| 11  | Documentação e gate                              | Haiku + gate | todas                   | documentação + `make check` uma vez |

Paralelizáveis: 0, 1 e 10 podem começar já (nada os bloqueia); 2 e 3 depois de
1; 9 começa pelos cards de Configurações logo depois de 3.

### Etapa 0 — Adiado liberado na data (B1)

- **Arquivos:** `Back_end/src/lib/tarefas/repository.ts` (`select` da trava) e um teste
  de integração novo em `Back_end/src/lib/tarefas/`.
- **Testes (o que falha antes vem primeiro):** chamado `DEFERRED` faturável com
  data passada → mover a Task para fora de `TODO` passa, e iniciar o cronômetro
  passa; data futura → 409 com "adiado"; coberto por projeto → passa.
- **Aceite:** o teste falha no código atual e passa depois; nenhuma outra
  condição da trava muda; as suítes de `tarefas` e de triagem seguem verdes.

### Etapa 1 — Calendário útil

- **Arquivos:** `business-calendar.ts` + teste; `export` de `pascoa`.
- **Testes:** dias úteis, sábado e domingo; feriados de 2026 e 2027 (Carnaval
  16–17/02/2026, Sexta-feira Santa 03/04/2026, Corpus Christi 04/06/2026,
  conforme D6); `CLOSED` num dia útil; `OPEN` num sábado com horário; `OPEN`
  num feriado; entrada fora da janela; horário de verão
  (`America/Sao_Paulo` em 2018 e um fuso com DST vigente);
  `addBusinessDays` com os valores decididos em D1 — entrada terça 15h: +1 dia
  útil (urgente) = quarta 15h; +3 dias úteis (padrão) = sexta 15h; entrada
  sexta 20h (fora da janela) conta a partir de segunda 08h; um feriado no meio
  do intervalo empurra a contagem em um dia; **nenhum destes casos soma horas
  de expediente** — D+3 é TRÊS DIAS ÚTEIS (contagem de dias), nunca 72 horas
  úteis acumuladas (3 × 24h, a leitura que a opção B do D1 rejeitou). O teste
  prova isso comparando `addBusinessDays(entrada, 3)` com
  `addBusinessMinutes(entrada, 72 × 60)`: divergem sempre — 72h de expediente,
  numa janela de 10h/dia, levam mais de 7 dias úteis para se completar, bem
  depois do D+3 real — exceto por coincidência de calendário nenhuma, porque
  as duas contagens não são comparáveis (uma é em dias, a outra em minutos);
  `businessMinutesBetween(a, addBusinessMinutes(a, m)) = m` — usada só para o
  "tempo restante" exibido e o limiar de risco (D19), nunca para calcular o
  prazo em si; paridade com `approvalDeadline` nos casos do teste da 2B
  (diferença < 5 min, o passo dele) — confirma que o relógio de 48h do
  escalonamento (2B) continua intocado e é um cálculo à parte do
  `addBusinessDays` da fila; janela sem dias → cai para horas corridas; teto
  de 366 dias verificado por contagem de iterações, não por tempo de relógio.
- **Aceite:** puro (sem Prisma nem `Date.now()` implícito), agnóstico de onde
  a janela vem (`BusinessWindow` genérico); `approval-deadline.ts` intocado.
  **Nenhuma decisão pendente bloqueia esta etapa — pode começar já.**

### Etapa 2 — Regras da fila e do SLA

- **Arquivos:** `queue.ts` + teste; `triage.ts` (`now` opcional).
- **Testes:** uma linha da tabela 3.1 por caso, incluindo a regra D2 resolvida
  (`queueEnteredAt` coincide com `triagedAt` sem aprovação/adiamento pendente;
  diverge quando há); ordenação total (mesma saída para qualquer permutação da
  entrada), cada nível da chave isolado e empates até o `id`; mudança de
  prioridade reordena sem mexer na entrada; prazo por classe (urgente =
  entrada + 1 dia útil; padrão = entrada + 3 dias úteis — D1); reclassificação
  (para urgente = mínimo; saindo de urgente = mantém); limites dos estados
  (exatamente no prazo = `BREACHED`; 25% exato); modificador fora do
  expediente; previsão com `P = 1` e `P = 2`, saldo em execução e registrado
  acima do estimado (saldo 0); legado `NO_SLA`; adiado futuro `SCHEDULED`.
- **Aceite:** os testes atuais de `triage.test.ts` passam sem alteração.

### Etapa 3 — `CompanyInfo` (horário), exceções e `TicketQueueSettings` — CONCLUÍDA (2026-09-22)

Implementada exatamente como planejado, com 3 ajustes feitos durante a
implementação (registrados em 4.1): `TicketQueueSettings` ganhou repositório
próprio (`queue-settings.ts`, não `empresa/repository.ts` — é dado de
Tickets, não de empresa); as exceções viraram 2 arquivos de rota (padrão
`[id]` já usado no projeto); o card `EmpresaHorarioSettings.tsx` foi
adiantado da etapa 9 (o pedido desta etapa incluiu a tela). **Migration
`20260922120000_ticket_company_calendar` criada e aplicada só no
`leadforge_test`** — nunca em `leadforge_dev`/produção (conferido:
`leadforge_dev` segue com essa e outras 3 migrations pendentes, do jeito que
já estava antes desta etapa). Os campos novos do `Ticket`
(`queueEnteredAt`/`slaClass`/`slaStartDueAt`/`slaStartTargetMinutes`) e o
enum `TicketEmailKind` **ficaram fora desta migration**, de propósito — só
fazem sentido junto do código que os escreve (etapa 4); adicioná-los agora
seria coluna morta. Como tratar `CalendarSearchExhaustedError` dentro das
transações da etapa 4 ficou documentado (não decidido) logo abaixo.

- **Arquivos:** `schema.prisma` + migration (seção 7); `Back_end/src/lib/empresa/repository.ts`
  (+ `types.ts`, `validation.ts`) estendido com horário e exceções;
  `Back_end/src/lib/tickets/calendar-repository.ts` (adaptador fino); rotas
  `configuracoes/empresa/horario-funcionamento` (+ `/excecoes`) e
  `tickets/sla`; a prévia da triagem passa `TICKETS_TENANT_ID` (F2, resíduo 1
  — sem relação com esta mudança, mas na mesma etapa por proximidade de
  arquivo).
- **Testes (integração, `leadforge_test`):** migration aplica em banco limpo
  (colunas novas em `CompanyInfo` com default, linha existente preservada);
  rotas de horário/exceções: 401 sem sessão, 403 colaborador, 403 admin que
  não é dono, 403 Master com cookie noutro tenant, 200 dono do `leadforge`; a
  gravação cai no MESMO `CompanyInfo` (`leadforge`, sem espaço) — telefone/
  e-mail/razão social/CNPJ preservados intactos por uma escrita de horário;
  o PATCH ATUAL de `/api/painel/configuracoes/empresa` (guard `requireTenantAdmin`)
  **não aceita** campos de horário no corpo (Zod separado, cada rota só
  reconhece os próprios campos) — prova de que os dois guards não se
  confundem; exceções: data inválida, `OPEN` sem início < fim, motivo curto,
  data repetida (409), `tenantId` sempre explícito, sem `space`; rota
  `tickets/sla`: mesmos guards, grava em `TicketQueueSettings` (nunca em
  `PricingSettings`).
- **Aceite:** migration só aditiva; nenhuma linha existente alterada (nem em
  `CompanyInfo` nem em `PricingSettings`); testes de `empresa` e da Precifica
  verdes sem alteração.

### Etapa 4 — Entrada na fila nas transições (Opus) — CONCLUÍDA (2026-09-22)

Implementada como planejado. Migration `20260922130000_ticket_queue_entry`
criada e aplicada **só no `leadforge_test`** — nunca em `leadforge_dev`/
produção. Os valores novos de `TicketEmailKind` continuam fora (etapa 7).
Três ajustes feitos durante a implementação:

1. **`enterQueueIfEligible(tx, ticket)` não recebe `now`.** A entrada é
   função do que já foi DECIDIDO (triagem, aprovação, vínculo), nunca de
   quando alguém pergunta — o parâmetro ficaria sem uso. Quem compara a
   entrada com o agora é a leitura (etapa 6) e o cron (etapa 8).
2. **O vínculo REJEITADO não chama a função.** Rejeitar nunca libera nada, e
   chamar ali criaria o único caso em que a regra erraria: um chamado
   LEGADO (liberado antes da 2C) ganharia entrada e prazo novos por causa de
   uma rejeição — backfill acidental, proibido por D16.
3. **`slaStartTargetMinutes` é congelado junto**, com
   `businessMinutesBetween(entrada, prazo)` do calendário daquele momento.
   Sem isso o limiar de risco (D19, 25%) mudaria de valor toda vez que
   alguém editasse o calendário, mesmo com o prazo intacto.

**`CalendarSearchExhaustedError` — decidido: opção A.** A entrada na fila
nunca falha por calendário. `queueEnteredAt` grava normalmente (o instante
não depende do calendário); `slaClass`/`slaStartDueAt`/
`slaStartTargetMinutes` ficam nulos; a rota registra
`ticket.queue_sla_unavailable` na trilha, tipo distinto do de D16. Motivo:
`CLAUDE.md`, "Gravação crítica" — a ação sempre se completa, e
`applyClientDecision` é rota PÚBLICA, onde travar a decisão do cliente por
uma configuração que ele não controla é o oposto da regra. **Mecanismo
escolhido:** só trilha, sem alerta no sino nesta etapa (o sino é da etapa 8)
e **sem estado novo no relógio** — `queueEnteredAt` preenchido com
`slaStartDueAt` nulo já distingue "calendário quebrado agora" de "legado"
(`queueEnteredAt` nulo), sem tocar em `queue.ts`. Se a etapa 6/9 quiser um
selo próprio, a informação já está no banco.

- **Arquivos:** `queue-entry.ts`; chamadas em `triageTicket`,
  `applyClientDecision` e `decideTicketProjectLink`.
- **Testes (integração):** cada linha da tabela 3.1 pelo caminho real (triagem,
  link de aprovação, vínculo); `REQUIRED` só entra depois de `APPROVED`;
  `DISABLED` acima do limite não entra; adiado grava a entrada futura e o
  prazo a partir dela; replay do link (`ALREADY_USED`) não muda nada;
  **triagem × vínculo em `Promise.all`** (B8): um desfecho coerente, nenhum
  token para chamado que virou gratuito, uma entrada; cinco decisões
  simultâneas → uma entrada; exceção criada depois da entrada não move o
  prazo; campos financeiros idênticos antes e depois; nenhum e-mail real.
- **Aceite:** as suítes da triagem, do vínculo, da decisão e do escalonamento
  passam **sem alteração de asserção**.

**Pendência a decidir NA etapa 4 — como tratar `CalendarSearchExhaustedError`
(RESOLVIDA na etapa 4: opção A, ver acima).** `computeSlaStartDueAt`/
`reclassifySlaDeadline` (`queue.ts`, etapa 2) chamam `addBusinessDays`
(`business-calendar.ts`, etapa 1), que agora **lança**
`CalendarSearchExhaustedError` em vez de inventar prazo quando o calendário
não tem nenhum dia útil alcançável em ~366 dias (feriados/exceções fechando
tudo, ou horário mal configurado). A partir da etapa 4, essa chamada passa a
acontecer **dentro** da transação de `triageTicket`, `applyClientDecision` e
`decideTicketProjectLink` — e aí a pergunta é real: o que a transação faz
quando isso acontece?

- **Opção A — a entrada na fila nunca falha por isso; só o prazo fica sem
  valor.** `queueEnteredAt` grava normalmente (é gravar QUANDO o chamado
  entrou, e isso não depende do calendário); `slaClass`/`slaStartDueAt`
  ficam `null`; registra o evento na trilha (`logTicketEvent`, tipo
  distinto de D16 — isto é calendário quebrado agora, não "legado sem
  backfill") para alguém corrigir a configuração. Alinhado com a regra de
  `CLAUDE.md` ("Gravação crítica"): a ação do cliente/da equipe **sempre se
  completa**; falha em etapa secundária vira pendência registrada, nunca
  rollback do aceite. Risco: se ninguém olhar a trilha, vários chamados
  entram sem SLA em silêncio.
- **Opção B — a transação inteira falha (500).** Triagem, decisão do
  cliente ou vínculo são desfeitos se o prazo não puder ser calculado.
  Contradiz a mesma regra de `CLAUDE.md` de forma mais grave em
  `applyClientDecision`: é rota **pública**, o CLIENTE agindo sobre o
  próprio chamado — travar a decisão dele por uma configuração de
  calendário que ele não controla é o oposto do que a regra pede.
- **Opção C — adiar o cálculo do prazo para depois (assíncrono/preguiçoso).**
  Contradiz o desenho já fechado da seção 3.4 ("Prazo congelado... na
  entrada" — o cálculo precisa do calendário DAQUELE instante). Provavelmente
  descartada, mas listada para não ficar sem registro.

**Inclinação, não decisão:** a opção A parece a única compatível com a regra
já escrita de `CLAUDE.md`, mas falta decidir o MECANISMO (que tipo de evento
grava, se gera alerta pra equipe além da trilha, se o relógio mostra um
estado distinto de `NO_SLA` para não confundir "legado" com "calendário
quebrado agora"). Fica para quem implementar a etapa 4 decidir com o
proprietário, não improvisado nesta etapa 3.

### Etapa 5 — Alteração de prioridade — CONCLUÍDA (2026-09-22)

Implementada como planejado, com três pontos de interpretação registrados
(nenhum alterou a etapa 4):

1. **Guard por PRESENÇA do campo, não por comparação de valor.** `priority`
   presente no corpo do `PATCH` exige admin + `priorityChangeReason` (Zod,
   ≥5 caracteres), mesmo que o valor enviado seja igual ao já gravado — é a
   leitura literal da tabela de permissões (seção 3.8), mais simples e mais
   segura que comparar contra o banco antes de decidir a autorização.
   **Efeito colateral real:** o `TicketDetailModal` atual (etapa 9, ainda
   não feita) envia `priority` em TODO `PATCH` de status/notas, sem motivo —
   toda gravação por essa tela vai passar a devolver 400/403 até a UI ser
   ajustada para só incluir `priority` quando o campo realmente mudar. Sem
   risco em produção (branch não implantada), mas registrado para não
   surpreender quem chegar na etapa 9.
2. **Assimetria de `slaClass` encontrada entre etapa 4 e etapa 5, relatada,
   NÃO alterada na etapa 4.** Na entrada (etapa 4), calendário sem dia útil
   alcançável zera `slaClass` JUNTO com `slaStartDueAt`. Na reclassificação
   (etapa 5), a mesma falha preserva/atualiza `slaClass` (função pura da
   prioridade, não depende do calendário) e só deixa `slaStartDueAt` sem
   valor. Os dois comportamentos convivem: a etapa 4 foi preservada
   intocada por instrução explícita desta rodada; a inconsistência fica
   registrada aqui para quem decidir se vale alinhar depois.
3. **Idempotência sem transação quando não há mudança real de valor.**
   `input.priority === undefined` OU `input.priority === existing.priority`
   seguem sem lock/calendário — só o segundo caso ainda passa pela
   transação (porque só se sabe depois de ler o valor atual), mas sem
   chamar `reclassifyQueueEntry` nem gravar trilha.

- **Arquivos:** rota `PATCH`, `validation.ts`, reclassificação em
  `queue-entry.ts`, trilha.
- **Testes:** colaborador altera prioridade → 403 (notas e assunto continuam
  permitidos; `status` conforme D9); admin sem motivo → 400; para urgente
  aproxima o prazo; saindo de urgente mantém; antes da entrada não há efeito no
  SLA; dois `PATCH` simultâneos → estado final coerente; trilha com de/para e
  motivo, sem PII.
- **Aceite:** o `PATCH` sem `priority` se comporta como hoje.

### Ajuste entre etapas 4 e 5 (2026-09-22)

Três correções pontuais, sem iniciar a etapa 6 nem refatorar módulo nenhum.

**Item 1 — CORRIGIDO.** A assimetria de `slaClass` relatada na entrega da
etapa 5 (ver acima) foi alinhada: `freezeSlaDeadline` (`queue-entry.ts`,
etapa 4) agora PRESERVA `slaClass` (função pura da prioridade) quando
`CalendarSearchExhaustedError` impede calcular `slaStartDueAt` — não zera
mais os dois juntos. `slaStartDueAt` continua nulo (nunca inventa
vencimento) e o relógio continua caindo em `NO_SLA`, porque
`resolveQueueClockState` (`queue.ts`, INTOCADO) decide isso por
`!slaStartDueAt`, nunca por `slaClass` — conferido com a MESMA função em
`queue-entry.integration.test.ts`. Teste pré-existente da etapa 4 corrigido
(a asserção antiga esperava `slaClass: null`, que era o próprio defeito) e
teste novo dedicado.

**Item 2 — CORRIGIDO.** `TicketDetailModal.tsx`: `priority` só entra no
corpo do `PATCH` quando `priority !== ticket.priority`. Antes, o formulário
mandava `priority` em TODO save (mesmo sem tocar o seletor), e a etapa 5
passou a exigir motivo sempre que o campo aparece — todo save quebrava.
Correção mínima: não implementa motivo nem a tela de reclassificação
(reservada para a etapa 9); quando a pessoa muda o seletor, um aviso abaixo
dele explica que salvar pode devolver erro (a mudança IS enviada nesse
caso, sem lógica nova de bloqueio — o erro existente do backend, se vier,
aparece no banner de erro já existente do modal). Ganho colateral pequeno:
`id`/`htmlFor` no campo de prioridade (não existia associação alguma),
necessário para o teste localizar o campo.

**Situação superada na etapa 9:** o seletor provisório foi substituído pela
ação dedicada com motivo obrigatório; o salvar geral não envia `priority`.

**Item 3 — DECIDIDO E IMPLEMENTADO na etapa 5. Rejeição integral (HTTP 409).**

> **Correção de documentação (etapa 11).** Esta seção descrevia o item 3 como
> "auditado, não corrigido, pendente do proprietário", e a tabela de três
> opções abaixo como "nenhuma implementada". Estava desatualizada: a política
> foi decidida e implementada. O texto original fica abaixo, como histórico da
> deliberação, mas **a opção vigente não é nenhuma das três** — é uma quarta,
> mais conservadora, descrita aqui.
>
> **O que vale hoje:** quando o chamado já tem `slaStartDueAt` VÁLIDO e a
> reclassificação para URGENT não consegue calcular o novo prazo
> (`CalendarSearchExhaustedError`), `reclassifyQueueEntry`
> (`Back_end/src/lib/tickets/queue-entry.ts`) lança `ConflictError` → **HTTP 409**. A
> operação inteira é rejeitada: `priority`, `slaClass`, `slaStartDueAt`,
> `slaStartTargetMinutes` e `queueEnteredAt` ficam intocados, nenhuma trilha
> é gravada, e o rollback do Postgres desfaz também `status`, notas e assunto
> que viessem no MESMO `PATCH`.
>
> **Por que não a opção 2 (que era o comportamento anterior):** gravar classe
> nova com data antiga prometia D+1 com um vencimento ainda D+3. Como
> `resolveQueueClockState`/`computeSlaRiskRatio` decidem risco só por
> `slaStartDueAt`, o chamado declarado urgente acenderia `AT_RISK`/`BREACHED`
> na data frouxa — tarde demais. Rejeitar preserva a promessa existente
> intacta e devolve um erro que a pessoa pode agir (corrigir o calendário e
> repetir), em vez de gravar em silêncio um estado incoerente.
>
> **Não é a mesma política da ENTRADA na fila (etapa 4, opção A).** Lá não há
> prazo a perder e a ação é de terceiros (rota pública do cliente): entra sem
> SLA e registra `ticket.queue_sla_unavailable`. A diferença é deliberada e
> está documentada nas duas pontas — `queue-entry.ts` explica as duas
> políticas lado a lado.
>
> **Testes:** `Front_End/src/app/api/painel/tickets/[id]/route.integration.test.ts` —
> rejeição com 409 e mensagem sobre calendário; atomicidade (status e notas do
> mesmo PATCH também revertidos); recuperação (o mesmo PATCH passa depois de o
> calendário voltar); e concorrência (para URGENT rejeita com 409 enquanto
> MEDIUM→LOW, que não toca o calendário, passa com 200).

<details>
<summary>Histórico da deliberação (texto original, superado)</summary>

**Item 3 — AUDITADO, NÃO CORRIGIDO. Política de falha pendente de
confirmação do proprietário.**

Cenário: chamado já na fila com `slaStartDueAt` VÁLIDO (ex.: STANDARD,
D+3); reclassificado para URGENT; o cálculo do NOVO prazo
(`addBusinessDays(now, 1 dia útil, …)`, dentro de `reclassifySlaDeadline`,
etapa 2, intocada) não confirma calendário
(`CalendarSearchExhaustedError`). Só pode acontecer indo PARA urgente — é o
único branch de `reclassifySlaDeadline` que toca o calendário (provado por
inspeção do código, não só por teste).

O comportamento ATUAL (implementado na etapa 5, não alterado nesta
auditoria):

- `slaClass` vira `URGENT` (reflete a prioridade nova — correto por si,
  não depende do calendário);
- `slaStartDueAt` mantém o prazo STANDARD ANTIGO (não inventa vencimento —
  também correto por si, mesma regra da opção A);
- a COMBINAÇÃO é o que fica em aberto: a classe promete D+1, mas a data
  gravada é a D+3 antiga — mais frouxa que o que "urgente" deveria valer.
  `resolveQueueClockState`/`computeSlaRiskRatio` (`queue.ts`) decidem risco
  e violação só por `slaStartDueAt`, nunca por `slaClass` — um chamado
  URGENT (já ordenado primeiro na fila, seção 3.2) só acende
  AT_RISK/BREACHED na data frouxa, tarde demais pra urgência declarada.
  `calendarUnavailable: true` fica na trilha, mas nenhuma leitura (etapa
  6/9) o expõe ainda — hoje é só um registro, não um aviso visível.

Cenário reproduzível registrado em
`Front_End/src/app/api/painel/tickets/[id]/route.integration.test.ts`, teste
"AUDITORIA (política pendente): reclassificar p/ URGENT sob calendário
quebrado produz classe nova + prazo STANDARD antigo" — prova a combinação
com uma asserção adicional (`slaStartTargetMinutes` gravado é maior que um
único dia útil da janela padrão: continua sendo a meta de um chamado
PADRÃO, não a de um URGENTE).

**Três opções levantadas, nenhuma implementada:**

| # | Opção | `slaClass` | `slaStartDueAt` | Efeito |
|---|-------|-----------|-----------------|--------|
| 1 | No-op total nas duas falhas | mantém o ANTIGO (`STANDARD`) | mantém o antigo | `priority`/`slaClass` divergem até nova tentativa; SLA internamente coerente (classe e data combinam); nenhum campo lido por `queue.ts` hoje depende desse invariante (`compareQueueOrder` usa `priority` bruto, `resolveQueueClockState` não lê `slaClass`) |
| 2 | **Atual** — classe nova, data antiga | `URGENT` | mantém o antigo | `slaClass` sempre reflete `priority` (invariante limpo); risco/violação sob medida frouxa demais para um chamado urgente |
| 3 | Classe nova, data nula | `URGENT` | `null` (vira `NO_SLA`) | mais honesto sobre "não sei o prazo", mas RETIRA uma promessa já feita — contradiz D10/"prazo congelado não reagenda" de forma mais séria que as outras duas |

**Inclinação, não decisão:** a Opção 1 parece a menor correção segura — ela
não inventa data nem apaga promessa — mas introduz uma divergência nova
(`priority` ≠ `slaClass`) que hoje não existe em nenhum outro ponto do
sistema; o impacto prático dela é baixo porque NADA em `queue.ts` lê
`slaClass` para decidir ordenação ou estado do relógio (confirmado por
inspeção: `compareQueueOrder` usa `priority`; `resolveQueueClockState` nem
recebe `slaClass` como parâmetro) — o campo é só rótulo/exibição hoje. A
Opção 3 é a que mais contraria uma regra já escrita (D10) e por isso parece
a pior. Fica para o proprietário decidir com o mecanismo (se muda
`reclassifyQueueEntry`, se gera evento de trilha distinto, se a etapa 6/9
precisa de um estado de relógio próprio para essa combinação) antes de
qualquer código mudar.

</details>

### Etapa 6 — Leitura da fila — CONCLUÍDA (2026-09-22)

Implementada como planejado, com dois pontos de design registrados:

1. **`listTicketQueue` só produz `NO_SLA`/`ON_TIME`/`AT_RISK`/`BREACHED`.**
   `BLOCKED`/`SCHEDULED`/`MET`/`MISSED` são estruturalmente impossíveis na
   fila viva: quem entra em `items` já passou por `isTicketInQueueAt`, que
   garante `isExecutionAllowedNow = true` (condição 3) e `taskStartedAt =
   null` (condição 5) — os dois estados que fariam BLOCKED/MET/MISSED
   aparecer nunca coexistem com "está na fila". SCHEDULED também não: a
   condição 4 (`enteredAt ≤ now`) já exclui entrada futura. Os 8 estados só
   aparecem juntos em `getTicketQueueBlock` (o bloco do DETALHE, para UM
   chamado, dentro ou fora da fila viva) — provado com um teste por estado.
2. **`getTicketQueueBlock` só paga o custo de simular a fila inteira
   (posição/previsão) quando o chamado REALMENTE está na fila agora.** Fora
   dela (bloqueado, agendado, legado sem entrada, encerrado), computa
   sozinho — mais barato, e a previsão não faz sentido para quem não está
   na fila mesmo.

- **Arquivos:** `queue-repository.ts` (novo — `listTicketQueue`,
  `getTicketQueueBlock`), rota `GET /api/painel/tickets/fila` (nova), bloco
  `queueBlock` em `TicketDetailDTO`/`getTicket` (`types.ts`/`repository.ts`
  — só um campo adicionado ao `select` existente da Task, `startedAt`, para
  não pagar uma segunda consulta).
- **Testes (integração):** 27 em `queue-repository.integration.test.ts`
  (membership — 9 casos da tabela 3.1 incluindo tenant/espaço/soft-delete/
  status encerrado/entrada futura/em atendimento; ordenação e posição;
  previsão com P=1 e P=2; efeito do "em atendimento" na previsão; estimativa
  nula tratada como 0 minuto, nunca inventada, nos dois lugares — fila e
  saldo de quem está em atendimento; Tasks em lote, provado por spy no
  `prisma.task.findMany`, exatamente 1 chamada; os 8 estados do relógio via
  `getTicketQueueBlock`; `getTicket` com o bloco anexado, DTO enxuto — 9
  chaves, nada financeiro novo) + 3 em `fila/route.integration.test.ts`
  (401 sem sessão, 200 para colaborador comum, escopo por espaço).
- **Aceite:** limite de 300 (`QUEUE_LIMIT`, mesmo valor e motivo de
  `listTickets`); `TicketQueueItemDTO` não tem nenhum campo financeiro.

### Etapa 7 — Avisos ao solicitante — CONCLUÍDA (2026-09-23)

Implementada como planejado. Escopo confirmado por leitura literal do
próprio arquivo (seção 3.7 + a lista "rotas de triagem, aprovação, vínculo e
prioridade" da etapa): **só `QUEUE_ENTERED` (imediato) e "troca de
classe/prioridade"** — `EXECUTION_STARTED` é 100% cron-detectado
(`Task.startedAt`), nenhuma das quatro rotas desta etapa cria uma Task, logo
nenhuma delas pode disparar esse aviso; fica inteiro para a etapa 8. Nenhum
conflito nem decisão de negócio pendente encontrado — só um ajuste técnico
registrado abaixo.

**Migration nova (só `leadforge_test`):** `TicketEmailKind` ganhou os dois
valores (`QUEUE_ENTERED` e `EXECUTION_STARTED` juntos, já que etapa 8 não
tem migration própria prevista — sem isto ela precisaria de uma só para
isso). `ALTER TYPE … ADD VALUE`, sem uso na mesma migration.

**Ajuste técnico a `queue-repository.ts` (etapa 6), necessário e aditivo:**
`listTicketQueue` ganhou `spaceOverride?: string` opcional (assinatura
compatível, comportamento idêntico quando omitido) e `getTicketQueueBlock`
passa `ticket.space` explicitamente, nunca mais o cookie de sessão. Motivo:
montar o e-mail de `QUEUE_ENTERED` fora de uma requisição com cookie de
espaço confiável seria repetir a classe de defeito F2 (decisão calculada
para o espaço errado). Comportamento idêntico para todo chamador existente
(`getTicket`), confirmado pelos 30 testes da etapa 6 passando sem alteração
de asserção.

**Extração do motor de e-mail — o que foi generalizado e o que não foi.**
`ticket-email-delivery.ts` extrai só a reserva por CAS (`claimTicketEmailAttempt`)
e o registro do desfecho (`finalizeTicketEmailDelivery`) — a parte
IGUAL entre `OPENING` e `QUEUE_ENTERED`. **Não** extrai `RESEND_LIMITS`
(cooldown/tetos do botão "Reenviar aviso"): isso é específico de `OPENING`,
que tem botão; `QUEUE_ENTERED` não tem nesta fase (o único reenvio é o
cron, etapa 8, com regra própria de até 3 tentativas). Puxar o limite de
reenvio para o módulo genérico seria arquitetura paralela disfarçada de
reuso. `opening-email.ts` foi refatorado para usar o motor extraído
internamente — as três suítes existentes passam **sem alteração de
asserção** (53/53).

**Duas verificações pedidas, sem ampliar o escopo:**

1. **O limite de 300 preserva a ordenação por prioridade — confirmado por
   leitura de código, nada alterado.** `listTicketQueue` (`queue-repository.ts`)
   chama `sortQueue(...)` sobre TODOS os membros da fila e só DEPOIS aplica
   `.slice(0, QUEUE_LIMIT)` — o corte descarta o que vier depois da posição
   300, nunca reordena. Um espaço com mais de 300 chamados na fila perde
   visibilidade dos últimos, não a ordem dos 300 primeiros.
2. **Estimativas ausentes PODEM produzir previsão enganosa — confirmado,
   registrado como pendência de interface (etapa 9), nada implementado.**
   `estimatedMinutes: null` é tratado como 0 minuto ocupado (convenção já
   existente em `simulateQueueStarts`, etapa 2, e replicada aqui no saldo de
   quem está em atendimento) — nunca uma duração inventada, mas TAMBÉM não é
   uma duração real: um chamado sem estimativa "libera a frente
   instantaneamente" na simulação, o que torna `predictedStartAt` de quem
   está atrás dele artificialmente OTIMISTA (mais cedo do que a realidade
   tende a ser). O aviso genérico já obrigatório em toda exibição de
   previsão ("pode mudar... não é um prazo garantido", seção 3.3) amortece
   isso para QUEM LÊ o aviso, mas não sinaliza a CAUSA específica. **Fica
   registrado aqui para a etapa 9:** quando algum chamado que compõe a
   previsão de um outro (a própria frente ocupada, ou algum QUEUE_ENTERED
   à frente na ordenação) está sem `estimatedMinutes`, a interface deveria
   marcar essa previsão como baseada em dado incompleto — nenhum campo novo
   foi adicionado a `TicketQueueItemDTO`/`TicketQueueBlockDTO` para isto
   nesta etapa, por não ter sido pedido.

- **Arquivos:** `ticket-email-delivery.ts` (novo — motor genérico),
  `queue-email.ts` (novo — `deliverQueueEnteredEmail`), `opening-email.ts`
  (refatorado para usar o motor extraído; `brandedConfig` exportada),
  `email.ts` (`renderQueueEnteredEmail`/`renderPriorityChangedEmail` +
  assuntos), `queue-entry.ts` (`isImmediateQueueEntry`), `queue-repository.ts`
  (`spaceOverride`), rotas `triagem`, `chamados/aprovacao`, `vinculo-projeto`
  (chamada ao `QUEUE_ENTERED` pós-commit) e `[id]` PATCH (aviso de troca de
  classe, best-effort, sem `TicketEmailDelivery`).
- **Testes:** 11 em `email.queue.test.ts` (templates puros — escape,
  posição/previsão, sem valor/nota/token, sem data inventada quando
  `slaStartDueAt` é nulo); 9 em `queue-email.integration.test.ts`
  (`NOT_FOUND`, `SENT`, `ALREADY_SENT`, concorrência real com 5 chamadas
  simultâneas → 1 `SENT`, falha SMTP recusada e falha SMTP que lança → as
  duas `FAILED` com só a categoria, `SKIPPED` fora da fila, posição/previsão
  batendo com `listTicketQueue`, legado/calendário indisponível ainda
  recebe o aviso); 4 novos em `[id]/route.integration.test.ts` (troca de
  classe dispara; HIGH→LOW não dispara; antes da entrada não dispara; falha
  de SMTP não desfaz a reclassificação); 1 novo em
  `aprovacao/route.integration.test.ts` ("adiado futuro → nada na decisão",
  confirmando `queueEnteredAt` gravado no futuro mas nenhum `sendEmail`/
  `TicketEmailDelivery` de `QUEUE_ENTERED`); as três suítes de
  `opening-email` (53 testes) sem alteração de asserção; 27 de
  `queue-repository.integration.test.ts` (etapa 6) sem alteração de
  asserção — 1 teste próprio corrigido por flakiness (dependia do horário
  real de quando a suíte roda; comparava contra `Date.now() + 30min` em vez
  da próxima abertura do calendário — bug pré-existente da etapa 6, achado
  e corrigido agora, sem mudar o que a etapa 6 implementa).
- **Aceite:** prova da trava de SMTP antes das suítes — rodada duas vezes
  nesta etapa (antes da refatoração de `opening-email.ts` e de novo antes
  das suítes novas), sempre 32/32.

### Etapa 8 — Varredura e alertas — CONCLUÍDA (2026-09-22)

Implementada como planejado. Nenhum arquivo das etapas 0–7 foi alterado além
dos três já previstos no `4.1` (`email.ts`, `notifications.ts`,
`queue-email.ts`) — os três só ganharam adição, nenhuma linha existente
mudou de comportamento (confirmado pelas suítes das etapas 6/7 passando sem
alteração de asserção).

**D17 — resolvida na etapa 9 (2026-09-22).** `resolveTicketTeam` passou a
reutilizar `assertTicketsAccess` para o tenant `leadforge`, depois de filtrar
conta ativa e papel admin ou atribuição ao Space. Assim, legado autorizado
recebe o sino, mas usuário legado sem permissão pertinente, conta desativada
e vínculo revogado ficam fora. A implementação não cria `TenantMembership`,
não faz backfill e não concede permissão nova. Para qualquer outro tenant, o
vínculo ativo continua obrigatório.

**Três decisões de design tomadas na implementação, nenhuma no
planejamento original:**

1. **`EXECUTION_STARTED` ganhou motor próprio em `queue-email.ts`
   (`deliverExecutionStartedEmail`), não um arquivo novo.** O `4.1`
   original não listava esse arquivo para a etapa 8, mas o objetivo
   "reutilizar `ticket-email-delivery.ts`, templates e mecanismos de
   idempotência" exigia ligar o valor `EXECUTION_STARTED` do
   `TicketEmailKind` (já criado na etapa 7, sem uso) a um motor de envio de
   verdade. Criar um arquivo `execution-started-email.ts` separado teria
   duplicado a extração já feita — `deliverQueueEnteredEmail` e
   `deliverExecutionStartedEmail` agora convivem no mesmo arquivo,
   compartilhando o tipo de retorno (`TicketQueueEmailOutcome`, renomeado de
   `QueueEnteredEmailOutcome` — sem outro importador fora do arquivo,
   confirmado por busca antes de renomear).
2. **Alertas de SLA reusam `listTicketQueue` (etapa 6) por espaço, em vez de
   um cálculo próprio.** A varredura não conhece uma lista fixa de espaços
   habilitados — consulta `DISTINCT space` entre os chamados ativos do
   tenant e chama `listTicketQueue(now, space)` para cada um. Garante que o
   sino e a aba Fila NUNCA divirjam sobre o que está `AT_RISK`/`BREACHED`
   (mesma função pura, `resolveQueueClockState`), ao custo de uma simulação
   de fila inteira por espaço a cada ciclo — aceitável na escala de um
   único tenant/poucos espaços habilitados.
3. **Candidatos de `EXECUTION_STARTED` filtram por `Task.startedAt` em
   memória, depois de buscar os chamados elegíveis.** Sem relação Prisma
   entre `Ticket` e `Task` (soft-FK), o `take` do lote só é aplicado DEPOIS
   do filtro por `startedAt não nulo` — o mesmo cuidado que `escalation.ts`
   já tinha com `escalationDueAt`, para o corte não esconder candidatos
   reais atrás de chamados ainda não iniciados.

- **Arquivos:** `queue-sweep.ts` (novo), rota
  `api/cron/tickets-fila-sla` (nova), `notifications.ts` (2 eventos de
  sino), `email.ts` (+`renderExecutionStartedEmail`), `queue-email.ts`
  (+`deliverExecutionStartedEmail`), workflow n8n desativado
  (`tickets-fila-sla.json`), linha nova em `docs/n8n/README.md`.
- **Testes:** 17 em `queue-sweep.integration.test.ts` (adiado que chegou à
  data → um aviso em duas execuções; falha de SMTP → `FAILED`, nunca
  propaga; reenvio limitado a 3 tentativas, depois para; concorrência real
  — 5 chamadas simultâneas → um envio só; `tenantId` de outro tenant
  ignorado; início de execução → um aviso, sem duplicar; chamado sem Task
  iniciada → nada tentado; legado sem `queueEnteredAt` → nunca recebe
  aviso, mesmo com Task iniciada; `dryRun` conta sem gravar nem enviar;
  orçamento mínimo → `partial: true`; `AT_RISK`/`BREACHED` avisam a equipe
  uma vez por prazo; reclassificação com novo prazo gera ocorrência nova;
  `NO_SLA` nunca gera alerta; conta legada — ver D17 acima); 5 em
  `route.test.ts` (503/401/200/`dryRun`, mesmo padrão do escalonamento);
  16 em `email.queue.test.ts` (`renderExecutionStartedEmail` — escapa
  assunto e nome, nunca traz posição/previsão/valor/nota/token).
- **Aceite:** o arquivo versionado continua com `"active": false` e o
  placeholder do segredo. Trava de SMTP provada antes das suítes (32/32).
  `typecheck`/`lint`/`prettier` verdes nos arquivos alterados; suítes de
  regressão das etapas 6/7 (`queue-email`, `notifications`,
  `opening-email`, `escalation`) passam sem alteração de asserção.
  `make check` **não rodado** — instrução explícita desta etapa.

### Etapa 9 — Interface — CONCLUÍDA (2026-09-22)

- **Interface:** `TicketsView` ganhou as abas Chamados/Fila reutilizando
  `GET /api/painel/tickets/fila`; o detalhe exibe `QueueBlock`; `SlaBadge`
  cobre os oito estados, com `NO_SLA` sem vencimento inventado e alertas
  visuais para risco/atraso. `TicketsSlaSettings` foi ligado ao card
  "Chamados — Fila e SLA" e consome a rota da etapa 3. O card de horário da
  empresa, já entregue na etapa 3, foi preservado.
- **Estimativa incompleta:** `TicketQueueItemDTO` e `TicketQueueBlockDTO`
  informam `predictionIncomplete`, calculado no servidor inclusive quando a
  lacuna está numa frente já em atendimento. O navegador só exibe o sinal.
- **Prioridade:** o salvar geral não envia mais `priority`. A ação dedicada é
  visível somente para admin, exige motivo e envia apenas `priority` +
  `priorityChangeReason`; sem mudança, nenhuma requisição é feita. O backend
  continua sendo a autoridade do guard.
- **D17:** `resolveTicketTeam` aplica a decisão registrada na seção 9.1, com
  testes para legado autorizado, não autorizado, desativado e vínculo
  revogado.
- **Limite de 300 — risco confirmado aqui, CORRIGIDO na etapa 10:**
  `runTicketQueueSweep` chamava `listTicketQueue` e percorria apenas
  `queue.items`; como essa leitura corta após a posição 300, chamados a partir
  da posição 301 não recebiam alertas `AT_RISK`/`BREACHED` no sino. A ordem dos
  300 primeiros continua correta. A separação entre a leitura do cron e a
  paginação da UI foi feita na etapa 10 (`limit` opcional em
  `listTicketQueue`); o teto de 300 da tela ficou como estava.
- **Aceite:** nenhum número decisório é calculado no navegador;
  `EmpresaSettings.tsx` não foi alterado. Testes focados e verificação visual
  devem constar na entrega da etapa; `make check` permanece reservado à etapa
  11.

### Etapa 10 — Tenant no cron de escalonamento (D18) — CONCLUÍDA (2026-09-22)

Implementada como planejada, mais UMA correção fora do texto original da
etapa, pedida explicitamente na rodada e indispensável à segurança do cron
(o corte de 300 na varredura de SLA — ver abaixo).

**D18 — o filtro.** `tenantId: TICKETS_TENANT_ID` entrou no objeto
`aguardando` de `escalation.ts`, que é o mesmo usado pelas DUAS consultas da
varredura: os candidatos a encaminhamento e a contagem
`legacyWithoutSnapshot`. Um objeto só, para não existir caminho sem o filtro.
A contagem importa tanto quanto a busca: ela sai no corpo da resposta do
cron, e contar pedidos de outro tenant ali vazaria a existência deles. As
gravações não mudaram — os ids já vêm de uma consulta filtrada, e o CAS
(`updateMany` por `id`) continua sendo o detector de corrida que sempre foi.

**Corte de 300 na varredura de SLA — CORRIGIDO.** É o risco que a etapa 9
registrou sem corrigir. `runTicketQueueSweep` lia a fila por
`listTicketQueue`, que corta em `QUEUE_LIMIT`, e percorria só `queue.items`:
o chamado na posição 301 nunca recebia `AT_RISK`/`BREACHED` no sino. E não
era um azar uniforme — pela ordenação da seção 3.2, quem cai depois da 300ª
é o de MENOR prioridade, justamente o perfil que envelhece até vencer sem
ninguém olhar. O corte escondia o caso que o alerta existe para pegar.

A correção mantém um caminho de código só (a regra continua sendo
`resolveQueueClockState`, nunca uma segunda versão do relógio):
`listTicketQueue` ganhou um terceiro parâmetro opcional `limit`
(padrão `QUEUE_LIMIT`, compatível com todo chamador existente), e `null`
desliga o corte. Só a varredura passa `null`. O teto de 300 continua valendo
para a tela, que é de onde ele veio — é paginação, não o que o sistema
enxerga.

Desligar o corte **não muda** o que a tela já respondia: `sortQueue` sempre
rodou sobre todos os membros ANTES do `slice` (o corte nunca reordenou nada)
e `simulateQueueStarts` é sequencial — a previsão do item `i` depende só dos
anteriores. Há teste comparando as duas leituras campo a campo nas 300
primeiras posições. Custo: nenhuma consulta a mais — `loadCandidates` já lia
todos os chamados não encerrados do espaço; o corte só encurtava um array em
memória e a simulação, que é O(n·P).

**Consequência assumida:** sem o teto de 300, o tempo passou a ser a única
trava da fase 3. Por isso o orçamento agora é checado por CHAMADO, e não só
por espaço. Parar no meio não perde nada — os candidatos são recalculados do
banco no ciclo seguinte e o `dedupKey` impede aviso repetido.

- **Arquivos:** `escalation.ts` (filtro de tenant), `queue-repository.ts`
  (`limit` opcional; `QUEUE_LIMIT` exportado), `queue-sweep.ts`
  (`limit: null` + orçamento por chamado).
- **Testes:** 2 novos em `escalation.integration.test.ts` (chamado de outro
  tenant não é encaminhado, não tem o link do principal superado e o do
  `leadforge` continua encaminhando — o par prova as duas metades; e o
  legado de outro tenant fora de `legacyWithoutSnapshot`); 3 novos em
  `queue-sweep.integration.test.ts` (posição 301 vencida recebe alerta; as
  300 primeiras posições idênticas com e sem corte; posição 301 com 5
  varreduras simultâneas → um aviso só). Os cinco foram vistos FALHANDO
  contra o código anterior antes de passarem.
- **D17 preservado:** `resolveTicketTeam`/`notifications.ts` não foram
  tocados. Nenhum vínculo criado, nenhum backfill, nenhuma permissão
  concedida — o teste de D17 continua verde sem alteração de asserção.

**Pendências registradas, NÃO corrigidas (fora do escopo desta etapa):**

1. **`getTicketQueueBlock` tem a mesma cegueira do corte.** Para um chamado
   na posição 301+, ele chama `listTicketQueue` cortada e o `.find()` não o
   acha: devolve `inQueue: true` com `position: null` e
   `predictedStartAt: null`. Só afeta o detalhe do chamado, nunca o sino.
   A correção é passar `limit: null` ali também, mas isso faria TODA abertura
   de detalhe simular a fila inteira — é um custo por requisição de usuário,
   diferente do custo de um cron a cada 30 min, e merece decisão, não uma
   mudança silenciosa.
2. **Fases 1 e 2 podem faminto-espremer a fase 3.** O orçamento é consumido
   na ordem das fases: um lote de e-mails lento (SMTP degradado, até 100
   tentativas) pode esgotar os 45 s antes de a fase 3 começar, e nenhum
   alerta de SLA sai naquele ciclo. É anterior a esta etapa e fica visível em
   `partial: true`, mas nada garante progresso da fase 3 sob pressão.
3. **Fila muito grande ainda pode ter cauda não examinada** — agora por
   tempo, não por um corte fixo. Como a ordem é determinística, a mesma cauda
   tende a ser a preterida ciclo após ciclo. Aceitável na escala de um tenant
   único; deixa de ser se o volume crescer.

### Etapa 11 — Documentação e gate — CONCLUÍDA (2026-09-23)

Além da documentação prevista, esta etapa recebeu três correções autorizadas
na abertura da rodada (as pendências que as etapas 10 e 5 deixaram em aberto).

**Correção 1 — posição de chamados 301+ no detalhe.**
`getTicketQueueBlock` chamava `listTicketQueue` e procurava o chamado no
resultado já cortado em `QUEUE_LIMIT`: da 301ª posição em diante devolvia
`inQueue: true` com `position: null`. A tela afirmava "está na fila" sem saber
onde.

O pedido foi explícito em evitar simular a fila inteira a cada abertura, e a
separação pedida era possível: **posição e previsão têm custos diferentes**. A
posição é o índice na ordenação — não custa calendário e não tem teto. A
previsão é que caminha o calendário, e `simulateQueueStarts` é **sequencial**:
o início previsto do item `i` sai das frentes ocupadas pelos itens `0..i-1`,
nunca de quem vem depois. Logo basta simular o **prefixo** até o chamado
pedido.

`buildQueueContext` (leitura + ordenação completa) e `predictQueuePrefix`
(simulação de um prefixo) passaram a ser compartilhados pelas duas entradas de
`queue-repository.ts`. **O detalhe ficou mais barato que antes**, não mais
caro: um chamado na 5ª posição simula 5 itens em vez de 300. Para a 301ª, é a
resposta certa onde não havia resposta. A tela continua cortando em
`QUEUE_LIMIT` — o teto de exibição não mudou.

**Correção 2 — SMTP lento não cala mais os alertas de SLA.** As fases de
e-mail rodavam antes dos alertas e dividiam o mesmo orçamento. O transporte
tolera ~23 s por mensagem (`connectionTimeout`/`greetingTimeout` de 8 s +
`socketTimeout` de 15 s, `Back_end/src/lib/email/sender.ts`): **duas** mensagens presas
consumiam os 45 s do ciclo, e os alertas — a proteção contra chamado
esquecido — não saíam nenhuma vez, ciclo após ciclo, justamente quando o
sistema já estava degradado.

A correção é de ordem, não de mecanismo: **alertas de SLA primeiro**. Funciona
porque essa fase não fala com o mundo externo — lê a fila e grava notificação,
tudo banco, com o orçamento checado a cada chamado; não trava e não demora de
forma imprevisível. Para o problema simétrico (fila gigante atrasando os
e-mails), ela cede a vez em `SLA_PHASE_BUDGET_SHARE` (metade) do orçamento.
Idempotência, teto de tentativas e filtros de tenant ficaram intocados: as duas
garantias de não-duplicação (reserva por CAS e `dedupKey`) independem da ordem.

**Correção 3 — documentação do calendário quebrado na reclassificação.** A
política é **rejeição integral com HTTP 409** quando existe prazo válido,
decidida e implementada na etapa 5 (`ConflictError` em `reclassifyQueueEntry`,
com 4 testes de integração cobrindo rejeição, atomicidade, recuperação e
concorrência). O planejamento ainda a descrevia como "auditada, não corrigida,
pendente do proprietário". **Só a documentação mudou** — nenhuma linha de
código foi tocada. Ver o item 3 do "Ajuste entre etapas 4 e 5", acima.

**Documentação entregue:**

| Onde | O quê |
| --- | --- |
| `docs/architecture.md` | lista de crons completa (17, era uma lista de 12 desatualizada); seção nova dos dois crons de Tickets; seção nova dos DOIS calendários independentes (B9) com o risco aceito; 4 linhas novas na tabela de escopo multi-tenant (crons, configuração da fila, destinatários do sino) |
| `docs/architecture/tickets-portal.md` | "Fora do escopo" ganhou o que a 2C deliberadamente não faz, e a nota de que previsão nunca é promessa |
| `docs/tickets-fila-sla-ativacao.md` | **novo** — ativação da varredura, no formato do documento de escalonamento, com a conferência de configuração que só esta varredura exige e o aviso do `wouldNotifyBreached` alto no primeiro `dryRun` |
| `docs/n8n/README.md` | aponta para o documento de ativação e registra a ordem das fases |
| `Back_end/src/lib/tickets/approval-deadline.ts` | **B2 corrigido**: o comentário dizia que 48h úteis de sexta 16h caem na terça. Erra — são 4,8 dias de expediente, e caem na sexta seguinte, como o próprio teste do módulo prova. Só o comentário mudou; o cálculo da 2B está intocado |
| `docs/tickets-continuidade-2d-2e.md` | **novo** — handoff: invariantes que a 2D não deve quebrar, bloqueios de publicação, 11 pendências funcionais com custo e decisão que falta, dívidas de observação e o checklist de revisão visual do proprietário. **Não define o escopo da 2D/2E** |

**Revisão de migrations:** as três da 2C (`ticket_company_calendar`,
`ticket_queue_entry`, `ticket_queue_email_kinds`) são **estritamente
aditivas** — só `CREATE TYPE`, `ADD COLUMN`, `CREATE TABLE`, `CREATE INDEX` e
`ALTER TYPE … ADD VALUE`. Nenhum `DROP`, `UPDATE`, `DELETE` ou backfill.
`leadforge_test` em dia (94/94). **`leadforge_dev` tem uma pendente**
(`ticket_queue_email_kinds`) — registrada como bloqueio de publicação, não
aplicada (instrução da rodada). Postgres 16 aceita `ADD VALUE` em transação, e
a migration não usa o valor novo nela mesma.

## 7. Migrations

Uma migration, **só aditiva**, sem backfill:

| Alteração                                                                                                                                               | Risco e mitigação                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Ticket`: `queueEnteredAt DateTime?`, `slaClass TicketSlaClass?`, `slaStartDueAt DateTime?`, `slaStartTargetMinutes Int?`; `@@index([tenantId, space, queueEnteredAt])` | Colunas nulas: nenhuma linha muda. Nulo = legado (seção 3.1). Índice numa tabela pequena.                                                                               |
| `enum TicketSlaClass { STANDARD URGENT }`                                                                                                               | Novo tipo, sem uso anterior.                                                                                                                                              |
| `CompanyInfo`: `businessDays Int[] @default([1,2,3,4,5])`, `businessStart String @default("08:00")`, `businessEnd String @default("18:00")`, `timezone String @default("America/Sao_Paulo")` | Colunas novas com default no MESMO registro (`tenantId` único, já existe). Telefone/e-mail/razão social/CNPJ não são tocados. Correção arquitetural (seção 0) — substitui o que antes seria `TicketApproverConfig`. |
| `CompanyCalendarException` (`tenantId` **sem default**, `date` `AAAA-MM-DD`, `kind`, `start?`, `end?`, `reason`, `createdById`, datas); `@@unique([tenantId, date])` — **sem `space`**, diferente do que a versão anterior deste plano propunha (`TicketCalendarException`) | Sem `@default("leadforge")` — mesmo cuidado que a auditoria apontou nas outras tabelas. Excluir = remoção física + trilha: prazos já congelados não dependem da linha. |
| `TicketQueueSettings` (nova, tenant único): `slaUrgentBusinessDays Int @default(1)`, `slaStandardBusinessDays Int @default(3)`, `queueParallelism Int @default(1)` (D12) | Tabela isolada, fora da Precifica (D21, decidido: não ampliar `PricingSettings`). `@@unique` no `tenantId`, mesmo padrão de `TicketApproverConfig`.                        |
| `enum TicketEmailKind` + `QUEUE_ENTERED`, `EXECUTION_STARTED`                                                                                           | `ALTER TYPE … ADD VALUE`: a migration não pode usar o valor novo na mesma transação (não usa). `@@unique([ticketId, kind])` inalterado: os dois avisos são únicos por chamado. |

Criada com `prisma migrate dev` contra o banco de teste, **nunca** `db push`.
Seguida de `prisma generate` antes do typecheck.

**Diferença desta versão para a anterior:** as metas de SLA (`ticketSlaStandardBusinessDays`/
`ticketSlaUrgentBusinessDays`) saíram de `PricingSettings` (D21 as proibiu
ali) e foram para `TicketQueueSettings`. As exceções de calendário saíram de
`TicketCalendarException` (por Space) e foram para `CompanyCalendarException`
(por tenant, sem espaço — correção arquitetural). A janela em si deixou de
ser um campo novo isolado e passou a estender `CompanyInfo`.

## 8. Riscos de segurança

| Risco                                                          | Mitigação                                                                                                                     |
| -------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Furar a fila ou ganhar prazo urgente mudando a prioridade      | D9: só admin, com motivo e trilha; teste de 403.                                                                              |
| Gravar configuração num tenant que os Tickets não leem (classe F2) | `TicketQueueSettings` e horário de funcionamento gravados só por rota de Tickets com `requireTicketsOwner`; fora do schema da Precifica; tabela de exceções sem default de tenant. |
| **Guard herdado mais fraco que o necessário (novo, desta versão)** | A rota ATUAL de `/api/painel/configuracoes/empresa` usa `requireTenantAdmin` puro — sem checar se o tenant-alvo do admin É o `leadforge` (mesma classe de defeito da F2, latente ali, fora do escopo desta 2C). A 2C **não estende essa rota**: horário e exceções ganham rota PRÓPRIA, com `requireTicketsOwner` (que checa o tenant-alvo). Teste da etapa 3 prova que o payload de horário no PATCH antigo é ignorado. |
| Alcançar dados de outro tenant                                 | Toda leitura e escrita por `TICKETS_TENANT_ID`; o cron filtra o tenant explicitamente (D18); teste com linha de outro tenant. |
| Efeito retroativo (prazo prometido que muda)                   | Prazo congelado na entrada; testes de mudança de horário e de meta depois da entrada.                                         |
| E-mail em massa no deploy                                      | Legado (`queueEnteredAt` nulo) não recebe aviso; teste.                                                                      |
| Spam ao solicitante                                            | Marcos únicos por chamado; troca de classe só por ação de admin; reenvio automático limitado a 3; posição e previsão fora do e-mail. |
| Informação de fila exposta                                     | O e-mail traz só o próprio chamado e a posição; nenhuma rota pública; sem PII no sino e na trilha.                            |
| Negação de serviço pelo cálculo                                | Motor dia a dia com teto de 366 dias; fila limitada a 300; previsão O(n·P).                                                   |
| Erro de fuso ou horário de verão                               | `Intl` no fuso configurado da empresa, relógio do servidor, testes com DST.                                                    |
| Cron exposto ou disparado por engano                           | `x-cron-secret`, `dryRun`, workflow desativado, segredo só no n8n.                                                            |
| Regra financeira alterada sem querer                           | A 2C não escreve campo financeiro; teste de igualdade antes e depois na etapa 4.                                              |
| E-mail real em teste                                           | Trava de SMTP comprovada antes das suítes das etapas 7, 8 e 11.                                                               |
| Dois calendários divergem sem aviso (B9)                       | Aceito conscientemente; documentado em `docs/architecture.md` (etapa 11); nenhuma mitigação automática nesta fase.            |

## 9. Decisões

### 9.1 Decididas nesta rodada (2026-09-22)

| #   | Decisão final                                                                                                                                                                          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Urgência aprovada: início em até 1 dia útil. Padrão: início em até 3 dias úteis (D+3). Unidade é dia útil, nunca hora acumulada. Rationale completo (opções A/B/C descartadas): seção 0/3.5. |
| D2  | Início efetivo do SLA = `queueEnteredAt` (elegibilidade para fila), sempre — coincide com `triagedAt` (fim da triagem, letra C) quando não há aprovação nem adiamento pendentes; diverge quando há, e o intervalo pendente NÃO conta. **Conflito com a leitura literal da letra C, explicitado e resolvido em 3.1** — não decidido silenciosamente. |
| D6  | Opção A: só os 9 feriados nacionais fixos + Sexta-feira Santa param o relógio por lista fechada; os demais (Carnaval, Corpus Christi etc.) só por exceção (D7).                        |
| D7  | Opção A: exceções são de CALENDÁRIO DA EMPRESA (`CompanyCalendarException`, `CLOSED`/`OPEN`) — recesso, feriado local, plantão. Não há prorrogação de SLA por chamado individual nesta fase. |
| D9  | Só admin altera prioridade depois da triagem, com motivo (≥ 5 caracteres). `status` continua sem controle extra — a fila não depende dele.                                             |
| D14 | Opção A: e-mail ao solicitante só na entrada na fila, no início do atendimento e na mudança de prioridade/classe. Nunca em mudança de posição/previsão.                                |
| D17 | Permitir notificações de Tickets a usuários legados somente quando `assertTicketsAccess` comprovar sua autorização existente para operar no tenant `leadforge`, com conta ativa e permissão pertinente (admin ou Space). Não considerar automaticamente qualquer usuário sem `TenantMembership`; em dúvida, negar. Não criar vínculos, backfill ou permissões. |
| D18 | Sim: o cron de escalonamento (2B) e a varredura da 2C filtram `tenantId = TICKETS_TENANT_ID` explicitamente (etapa 10).                                                                 |
| D21 | Não ampliar `PricingSettings`. Metas de SLA/capacidade vivem em `TicketQueueSettings`, tabela nova e exclusiva de Tickets.                                                              |
| —   | **Correção arquitetural:** horário de funcionamento é da EMPRESA (`CompanyInfo`), não do Space nem do colaborador. Ver seção 0 e 3.5. Consequência: D8 (abaixo) muda de "não" para "sim, noutro lugar". |

### 9.2 Recomendação padrão, sem bloqueio

Valem como abaixo, a menos que você diga o contrário.

| #   | Pergunta                                                                | Recomendação                                                                                                  |
| --- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| D3  | O SLA de triagem passa a horas úteis?                                   | Não na 2C (preserva a 2B). Hoje um chamado de sexta 17h vence a triagem sábado 17h.                           |
| D4  | SLA de resposta separado?                                               | Não: a primeira comunicação humana é o e-mail da triagem.                                                    |
| D5  | Meta de execução?                                                       | Não: só medir e sinalizar quando passar do estimado.                                                         |
| D8  | **Atualizada pela correção arquitetural.** O horário de funcionamento fica editável? | **Sim** — não mais "não na 2C". Edita-se em Configurações → "Empresa — Horário de funcionamento" (`CompanyInfo`, `requireTicketsOwner`), adjacente ao cadastro de empresa. A janela do APROVADOR (`TicketApproverConfig`, 2B) continua não editável por esta tela — é outro relógio (B9). |
| D10 | Tirar a urgência devolve o prazo padrão?                                | Não: o prazo prometido é mantido.                                                                             |
| D11 | Ordem das chaves                                                        | Urgência > técnica > sinal do solicitante > chegada > protocolo; sem envelhecimento.                          |
| D12 | Capacidade da previsão                                                  | Campo `queueParallelism` em `TicketQueueSettings` (não mais em `PricingSettings`), padrão 1, editável pelo dono. |
| D13 | Onde o solicitante vê posição e previsão?                               | Só no e-mail. Página pública de acompanhamento fica fora (exige token, no padrão de `PasswordResetToken`).     |
| D15 | Chamado com horas complementares pendentes entra na fila?               | Sim, com selo: a trava atual o libera e a 2C não cria gate financeiro novo.                                   |
| D16 | Chamados já liberados antes da 2C                                       | Entram na ordem, sem SLA e sem e-mail. Sem backfill. **Confirmado nesta rodada — ver D17 acima.**             |
| D19 | Limiar "em risco"                                                       | 25% da meta restante, ou previsão depois do prazo.                                                            |
| D20 | O relógio pausa em `WAITING`?                                           | Não na 2C. Pausa exige registrar intervalos (tabela própria) e é regra a definir.                             |

**Estado das decisões:** D1, D2, D6, D7, D9, D14, D17, D18 e D21 estão
decididas. D17 foi aplicada na etapa 9 sem criar vínculo ou ampliar o escopo
single-tenant.
