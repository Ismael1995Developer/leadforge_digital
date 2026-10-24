# Ciclo de vida do cliente SaaS (PR 4A)

Automatiza o ciclo do cliente do produto self-service (teste grátis →
primeira cobrança → inadimplência → cancelamento) no pipeline **"Aquisição
Digital"**, que já existia. Nenhum pipeline novo, nenhuma coluna nova de
estado.

**Escopo do PR 4A:** teste + primeira cobrança + ciclo de vida. A mensalidade
recorrente automática do cliente ativo **não** está aqui — veio no PR 4C
(ver [Recorrência automática (PR 4C.1)](#recorrência-automática-pr-4c1)).

Código: `Back_end/src/lib/ciclo-vida/` — `types.ts` (estados, etapas, prazos),
`status.ts` (cálculo puro), `repository.ts` (aplicação), `emails.ts`
(templates), `crm-guard.ts` (trava do CRM). Rotina: `api/cron/ciclo-vida`.

## Decisões definitivas (proprietário, 2026-10-08)

- Só o pipeline **Aquisição Digital** entra neste ciclo. A regra antiga de 15
  dias continua valendo fora dele (contratos da agência, Ultratech).
- Teste = **7 dias** (ou o `trialDays` do pacote).
- Após o teste, a 1ª fatura vence em **3 dias**.
- Cliente novo: D+1 e D+2 após o vencimento = **somente leitura**
  (conceitual); D+3 = **suspenso**. Não passa por carência.
- Cliente já ativo: D+1 a D+3 = **carência**; D+4 e D+5 = **somente
  leitura**; D+6 = **suspenso**.
- Pagamento válido → **ativo** imediatamente.
- `wonAt` só na **primeira** ativação.
- Teste antigo (legado, sem o marco do ciclo) encontrado depois da janela
  **não** gera cobrança retroativa; teste novo sempre gera, mesmo após o
  agendador ficar fora do ar.
- O CRM **nunca** é a fonte da verdade.

## Regra principal: o CRM não é a fonte da verdade

O estado é **derivado** dos fatos — teste (`Deal.trialStartedAt/trialEndsAt`),
faturas a receber, cadastro do cliente, contratos e perda manual do negócio —
por `computeCustomerLifecycleState` (função pura, `now` injetado). A etapa do
Deal é só a projeção do último estado aplicado. Arrastar o card não libera nem
bloqueia ninguém: as etapas do ciclo recusam movimento manual, e o job corrige
qualquer desvio para o estado real.

## Estados e etapas

| Estado | Etapa (slug) | Categoria do Deal |
| --- | --- | --- |
| — | Checkout iniciado (`checkout_iniciado`) | NEGOTIATION |
| `TRIAL` | Teste 7 dias (`teste_7_dias`) | NEGOTIATION |
| `AWAITING_PAYMENT` | Aguardando pagamento (`aguardando_pagamento`) | NEGOTIATION |
| `ACTIVE` | Ativo (`ativo`) | WON |
| `GRACE_PERIOD` | Carência (`carencia`) | WON |
| `READ_ONLY` | Somente leitura (`somente_leitura`) | WON |
| `SUSPENDED` | Suspenso (`suspenso`) | WON |
| `CANCELLED` | Cancelado (`cancelado`) | LOST |

As duas primeiras já existiam; as outras seis vêm da migration de dados
`20261008210000_ciclo_vida_etapas`, só no pipeline "Aquisição Digital" do
space marketing.

## Prazos (`LIFECYCLE_POLICY`)

Dias de calendário contados do vencimento da fatura (D) no **dia da
operação** (ver [Fuso](#fuso-um-só-hoje)).

```
TESTE (7 dias)
  ↓ fim do teste → 1ª cobrança com vencimento em 3 dias
AGUARDANDO PAGAMENTO (até D, inclusive)
  ↓ D+1
SOMENTE LEITURA (D+1 e D+2)
  ↓ D+3
SUSPENSO
```

| Cliente que já pagou — atraso da fatura mais antiga | Estado |
| --- | --- |
| em dia ou D | ATIVO |
| D+1 a D+3 | CARÊNCIA |
| D+4 e D+5 | SOMENTE LEITURA |
| D+6 em diante | SUSPENSO |

Fatura cancelada não conta. Sem fatura emitida, o cliente novo fica em
AGUARDANDO PAGAMENTO e nunca escala sozinho.

**Cancelado:** cliente `CANCELLED` (ou excluído), todos os contratos
cancelados, ou negócio marcado como perdido. O negócio perdido volta se for
pago depois da perda; o cliente cancelado no cadastro só volta reativando o
cadastro.

### Relação com a regra de 15 dias

`BILLING_BLOCK_GRACE_DAYS = 15` (lib/cobranca) continua valendo para todo
cliente **fora** do ciclo: liga `billingBlocked` em D+16. `billingBlocked` é
trava **interna** (pausa as próximas faturas recorrentes; impede proposta,
contrato, lançamento e fechamento de horas novos). Para o cliente do ciclo ela
liga ao entrar em SUSPENSO, e a regra de 15 dias vira no-op.

## Fuso: um só "hoje"

Ciclo e desbloqueio contam o dia **da operação** (`CompanyInfo.timezone`,
lido por `getBusinessHours()`), nunca o do servidor (o container roda em UTC:
às 22h de São Paulo já é o dia seguinte lá).

- Helpers únicos em `Back_end/src/lib/shared/dates.ts`: `dateKeyInTimeZone` e
  `startOfOperationDayUtc`. Fatura vencida é `dueDate <
  startOfOperationDayUtc(now, fuso)` — o Financeiro grava `dueDate` como
  meia-noite UTC do dia do vencimento.
- `reevaluateClientBillingBlock(clientId, { now })` usa esse corte (antes:
  `startOfToday()` do servidor) e aceita `now` injetado; o ciclo passa o mesmo
  instante com que decidiu o estado.
- Testado perto da meia-noite: 20/10 às 22h30 em SP a fatura de 20/10 não está
  vencida (desbloqueia; ciclo ATIVO); às 00h30 de 21/10 está (bloqueio fica;
  ciclo CARÊNCIA).

Fora do ciclo, a regra de bloqueio de 15 dias do `runBillingCycle` continua
contando pelo dia do servidor (não alterada neste PR).

## O que cada estado aplica

Não há acesso do cliente final neste repositório — a plataforma é externa
(white-label) e a restrição de acesso lá é **manual** até o PR 4B. Nenhum
e-mail afirma restrição externa que não aconteceu: não existe registro de que
ela foi aplicada (a fila do PR 4B é quem vai registrar a execução da ação
manual).

| Estado | Aplicado aqui |
| --- | --- |
| TRIAL | etapa, próxima ação, e-mail de boas-vindas (no início) |
| AWAITING_PAYMENT | 1ª fatura pelo Financeiro, etapa, próxima ação, e-mail com o link de pagamento |
| ACTIVE | etapa, desbloqueio, e-mail |
| GRACE_PERIOD | etapa, próxima ação de cobrança, e-mail |
| READ_ONLY | etapa, próxima ação ("limitar o acesso — manual"), e-mail de restrição **pendente** |
| SUSPENDED | etapa, `billingBlocked` (suspensão financeira na LeadForge), ação Bolten preparada, e-mail que separa a suspensão financeira da restrição externa **pendente** |
| CANCELLED | etapa (perdido), ação Bolten preparada, e-mail |

## E-mails

Registro: `lifecycle.*` em `Back_end/src/lib/email/events.ts` — ao cliente
(financeiro ou `Client.email`), sempre pela fila do horário comercial,
`SAFE_CC`, template só do sistema.

| Estado | Assunto | Botão |
| --- | --- | --- |
| TRIAL | Seu teste de 7 dias começou | Tirar dúvidas no WhatsApp |
| AWAITING_PAYMENT | Seu período de teste terminou | Pagar agora |
| ACTIVE | Pagamento confirmado — acesso ativo | Acessar plataforma |
| GRACE_PERIOD | Identificamos uma pendência no pagamento | Regularizar pagamento |
| READ_ONLY | Pagamento em atraso: regularize para evitar a limitação do acesso | Regularizar agora |
| SUSPENDED | Assinatura suspensa por falta de pagamento | Reativar minha assinatura |
| CANCELLED | Sua assinatura foi encerrada | Falar com atendimento |

- READ_ONLY: "A limitação do seu acesso está pendente: regularize agora para
  evitar que ele passe a ser somente leitura".
- SUSPENDED: "a sua assinatura … está suspensa na LeadForge" (fato) + "A
  restrição do acesso à plataforma ainda está pendente e pode ser aplicada a
  qualquer momento" (pendência).

WhatsApp de `PLATAFORMA.whatsapp`; pagamento pelo link público da fatura;
"Acessar plataforma" pelo `SitePackage.destinationUrl` (sem link, sem botão).
O recibo de pagamento existente (`billing.payment_confirmed`) continua
saindo.

## Garantia de entrega e idempotência

- **O e-mail entra na fila na MESMA transação da transição.**
  `enqueueAutomaticEmailTx` (lib/email/automatic-delivery) grava a linha da
  `EmailDeliveryQueue` com o `tx` do ciclo, junto com a troca de etapa, o
  `billingBlocked` e o evento `lifecycle.state_changed`. Não existe estado
  aplicado sem o seu aviso na fila — nenhum outbox novo, é a fila de sempre.
- Falha **dentro** da transação (ex.: fila indisponível): tudo volta; a
  próxima execução aplica estado e e-mail juntos, uma vez.
- Processo cai **depois** do commit, antes do envio: a linha está WAITING; a
  varredura da fila (`email-horario-comercial`, a cada 5 min) envia.
- Chave única no banco por transição (`lifecycle:<deal>:<estado>:<instante>`):
  reprocessar nunca cria segunda linha nem segundo envio.
- Na hora do envio a fila revalida a etapa do Deal (`deal_lifecycle_stage`):
  aviso velho (o cliente pagou depois) é cancelado.
- Execuções simultâneas (job, webhook, CRM) disputam o lock do Deal
  (`acquireStageTransitionLock`) e releem os fatos depois dele; a segunda vê o
  estado já aplicado e não faz nada.
- A 1ª fatura nasce fora da transação (pelo Financeiro) com o seu marco
  `lifecycle.charge_created`; se a transação voltar, fatura e marco ficam
  juntos e a cobrança nunca é recriada.

### A 1ª cobrança nunca fica sem aviso

O e-mail de fim de teste (`lifecycle.awaiting_payment`) é a primeira
cobrança da fatura, e o ciclo de cobrança genérico (`runBillingCycle`, cron
`cobrancas`) é a rede de segurança — na mesma fila, sem duplicar:

- a fatura só vira "cobrada" (`chargeSentAt`) **depois** que o SMTP aceitar o
  e-mail do ciclo (efeito `mark_invoice_charge_sent`, o mesmo da cobrança
  genérica) — nunca ao enfileirar;
- enquanto o e-mail do ciclo está na fila (WAITING ou PROCESSING, inclusive
  entre tentativas), o ciclo de cobrança pula a fatura;
- se ele morrer (FAILED após as 5 tentativas) ou for cancelado sem sair, a
  fatura continua sem `chargeSentAt` e o ciclo de cobrança envia a cobrança
  genérica na rodada seguinte — uma vez (chave `billing.charge_issued:<fatura>`);
- pagamento confirmado cancela qualquer aviso antigo: o e-mail do ciclo
  revalida na hora do envio a etapa do Deal **e** se a fatura segue PENDING;
  a cobrança genérica revalida a fatura.

- O início do teste segue o mesmo desenho: marco `lifecycle.trial_started` e
  boas-vindas na mesma transação.

## Fluxos

- **Início do teste** — `submitSitePackageLead` (pacote TRIAL) cria o Deal em
  "Teste 7 dias" e chama `startCustomerTrial`. O teste não gera entitlement
  (`ClientFeatureEntitlement` exige contrato assinado).
- **Fim do teste** — o job gera a 1ª mensalidade por `createInvoice`:
  avulsa, valor congelado no Deal (`estimatedValue`), vencimento **3 dias
  depois da emissão** (no fluxo normal, o fim do teste; com o agendador fora
  do ar, o dia em que ela sai — nunca nasce vencida). Negócio sem valor: não
  cobra zero. Cobrança cancelada pela equipe não é recriada.
  - **Teste novo × legado.** O teste iniciado pelo ciclo tem o marco
    `lifecycle.trial_started` (gravado na mesma transação das boas-vindas,
    em `startCustomerTrial`). Com o marco, a 1ª cobrança sai sempre — mesmo
    que o agendador volte dias depois. Sem o marco (teste anterior a esta
    automação) e encerrado há mais de 3 dias quando o ciclo o vê: sem
    cobrança e sem e-mail; só o CRM reflete o estado, com próxima ação para a
    equipe. Nenhuma coluna nova: o marco é a evidência.
  - Pagamento durante o outage (fatura paga lançada pela equipe): o estado já
    é ATIVO e nenhuma cobrança é gerada.
- **Pagamento** — webhook (ou baixa manual) → Invoice PAID →
  `afterInvoiceSettled` → `recomputeCustomerLifecycleForClient` → ATIVO,
  desbloqueio, card movido, e-mail. Nunca derruba a baixa; se falhar, o job
  horário corrige.
- **Job** (`ciclo-vida`, de hora em hora) — aplica o estado derivado ao
  negócio do ciclo de cada cliente (o mais recente do pipeline com teste ou
  etapa do ciclo).

## CRM

`moveDeal` e `updateDeal` recusam mover um negócio para dentro ou para fora de
uma etapa do ciclo (`crm-guard.ts`), só no pipeline que tem "Aguardando
pagamento". Origem do lead: continua em `Deal.source` + UTMs, sem enum novo.

## Entrada pelo CRM (Prospecção → Aquisição Digital)

Um lead de Prospecção que quer o produto (CRM + IA do WhatsApp) é levado ao
funil pelo botão **Converter em Aquisição Digital** do negócio
(`POST /api/painel/crm/[id]/converter-aquisicao`, `convertDealToAcquisition`).
É ação de servidor, não arrastar o card: as etapas do ciclo são recusadas pelo
CRM de propósito.

- O MESMO negócio vai para **Checkout iniciado**, com o pacote escolhido
  (`SitePackage`) e o valor do pacote resolvido no servidor. Cliente e histórico
  seguem juntos.
- **Não inicia o teste**: sem `trialStartedAt`, o ciclo de vida não adota o
  negócio — nenhuma fatura, nenhum e-mail. O teste de 7 dias começa quando o
  cliente o iniciar.
- Exige cliente vinculado, negócio aberto (nem Ganho nem Perdido) e pacote
  ativo do espaço com preço. Tudo relido sob o lock do Deal; repetir devolve
  409 e não duplica evento.
- Trilha: `deal.stage_changed` e `deal.converted_to_acquisition`.

## Bolten

Nenhuma chamada externa. Com `BOLTEN_PROJECT_ACTIONS_ENABLED` desligada (o
padrão), ao entrar em SUSPENSO ou CANCELADO um cliente com projeto Bolten
vinculado ganha só o evento `lifecycle.bolten_action_required`
(`DEACTIVATE_PROJECT`); ao sair, `REACTIVATE_PROJECT`.

Ligada, quem manda é a fila `BoltenProjectAction` (PR 4B.1): em todo reconcile,
dentro da mesma transação, a fila é levada ao que o estado do cliente exige —
uma ação pendente quando o estado desejado difere do aplicado, cancelada pelo
sistema quando fica velha. A fila é secundária ao ciclo: se a sincronização
falhar, o ciclo conclui mesmo assim (savepoint), a falha fica registrada e a
reconciliação seguinte refaz a fila. Regras, premissa do estado inicial e
implantação: `docs/architecture/bolten.md` ("Ações manuais no projeto").

Os fatos do ciclo (teste, faturas, contratos, cadastro) e o estado que eles
exigem saem de `loadLifecycleFacts`, somente leitura: é o que o reconcile usa
sob o lock e o que a prévia das ações Bolten usa sem efeito colateral. A etapa
do negócio no CRM é projeção, nunca a fonte.

## Recorrência automática (PR 4C.1)

Antes do 4C.1 o cliente do teste recebia só a **1ª** fatura (avulsa); depois de
ATIVO, nada seguinte nascia sozinho. Agora, com a trava
`CUSTOMER_LIFECYCLE_RECURRENCE_ENABLED` ligada (**default desligada**), o ciclo
de vida mantém uma série de faturas — pelo Financeiro, sem assinatura nova no
Mercado Pago.

**Desenho** (`Back_end/src/lib/ciclo-vida/recorrencia*.ts`):

- **A série não é entidade nova.** É o `recurringGroupId` da 1ª cobrança do
  ciclo (achada pelo evento `lifecycle.charge_created`, nunca por texto, e
  conferida contra tenant, espaço e cliente), marcada com
  `Invoice.recurrenceManagedBy = CUSTOMER_LIFECYCLE`. Séries anteriores ficam
  `NULL` e seguem no motor genérico (sem backfill).
- **Nasce uma vez**, no reconcile, quando o estado é ATIVO, o cliente não está
  bloqueado, a 1ª fatura está PAID e o plano não é `ONE_TIME`. Um `UPDATE`
  condicional grava só a identidade da série (`recurringGroupId`, dono,
  cadência congelada, `recurring`); valor, vencimento, pagamento e status da
  fatura paga não mudam.
- **Periodicidade:** `SitePackage.pricePeriod` MONTHLY → +1 mês, YEARLY → +12
  meses, ONE_TIME → sem série. Lida uma vez e congelada em
  `Invoice.recurrenceCadence`.
- **Âncora:** o `dueDate` da 1ª fatura paga. Todo vencimento é âncora + k
  períodos (dia limitado ao fim do mês), nunca "anterior + 1": 31/01 → 28/02 →
  31/03 → 30/04, sem deriva.
- **Preço:** o da fatura anterior da série (começa no que o cliente pagou).
  Nem `Deal.estimatedValue`, nem o catálogo. Editar a PENDING seguinte é o
  reajuste formal — ela vira a base das próximas.
- **Gera só a próxima**, quando o cliente está ATIVO, a série não tem nenhuma
  PENDING e hoje já está a 7 dias do vencimento. O cron horário do ciclo é o
  relógio; `runBillingCycle` envia o link 3 dias antes, como sempre.
- **Sem acúmulo:** carência, somente leitura, suspensão e cancelamento não
  geram. Ao regularizar, os períodos que passaram são **pulados**: vale o
  primeiro aniversário da âncora a partir de hoje; se ele está a menos de 3
  dias, só aquela fatura vence em hoje + 3 e a âncora segue a mesma.
- **Concorrência:** claim em `recurringSpawned` na fatura mais recente +
  índice único parcial `(tenant, espaço, série, vencimento)` para séries
  geridas (uma competência, uma fatura), sob o lock do Deal. Falha da
  recorrência é isolada por savepoint (como a fila Bolten) e vai para o log
  técnico; a próxima rodada refaz.
- **Fora do motor genérico:** `generateRecurringInvoices` (cron e botão) e o
  claim de `spawnNextOccurrence` ignoram séries geridas. "Adiar" é bloqueado
  nelas (zeraria `recurringSpawned`); `recurring`, `recurrenceCadence` e o
  vencimento da fatura paga (âncora) não são editáveis.

**Prévia somente leitura:** `GET /api/painel/ciclo-vida/recorrencia/previsao`
(admin) — quem ganharia série (inclusive clientes que já pagaram antes), com
1ª fatura paga, periodicidade, âncora, valor e próximo vencimento, e aviso
quando o cliente tem outra cobrança recorrente a receber. Conferir antes de
ligar a trava.

## Cancelamento, proteção e visibilidade da recorrência (PR 4C.2)

**Cancelamento do cliente** (`recorrencia-cancelamento.ts`). Quando o estado
derivado é CANCELLED, o reconcile encerra a série gerida pelo ciclo de vida —
**independe da trava**: parar de cobrar quem cancelou não pode depender de um
interruptor.

- Faturas PENDING que **ainda não venceram** viram `CANCELLED` (`cancelledAt`
  e `cancelReason` = motivo fixo do ciclo de vida), nunca são excluídas. Cada
  uma é cancelada por `UPDATE` condicional (`PENDING`, sem `paymentId`): se o
  webhook baixou a fatura no meio, o pagamento prevalece.
- **PAID nunca é tocada.** Fatura **já vencida continua como dívida**.
  Pagamento **parcial** é preservado como está.
- Grava um marcador por série (`lifecycle.recurrence_cancelled`, no id da
  semente) e um evento por fatura (`lifecycle.recurrence_invoice_cancelled`).
  Com marcador, a série **não gera mais nada**, mesmo que o estado volte a
  ACTIVE.
  outro marcador; duas simultâneas serializam no lock do Deal.

### Regra: CANCELLED encerra a série; SUSPENDED não

**CANCELLED encerra definitivamente a série atual.** Se o cliente voltar
futuramente, a LeadForge não reativa automaticamente essa série. Uma nova
ativação comercial deve definir novamente plano, preço e recorrência. Esse
novo fluxo **não existe ainda** e não faz parte do 4C.2; hoje o retorno de um
CANCELLED não gera cobrança recorrente sozinho.

**SUSPENDED → ACTIVE continua a série existente**, sem cobranças retroativas:
os períodos em que o cliente ficou suspenso são pulados e vale o primeiro
aniversário da âncora a partir de hoje (mínimo de 3 dias). Nada é recriado.

**Gateway.** O Pix/boleto ainda `pending` das faturas canceladas é cancelado
**depois do commit**, fora do lock, por
`pagamentos/cancel-invoice-payment.ts` (extraído do cancelamento de contratos,
que passou a usá-lo). Nunca lança nem mexe na fatura; sucesso atualiza o
`Payment` local; falha vira `billing.cancel_failed` + CRITICAL técnico (sem
token/payload) e **é repetida a cada rodada horária** do ciclo para clientes
cancelados até limpar. Pagamento aprovado nunca é cancelado. Sem assinatura nem
preapproval no Mercado Pago.

**Proteção da série** (`financeiro/lifecycle-series-invoice.ts`). Para faturas
`CUSTOMER_LIFECYCLE`: **excluir (soft delete) é bloqueado** (cancela-se, com
motivo); **o vencimento não é editável** (nem o da paga — âncora — nem o da
PENDING — decide a posição da próxima); "Adiar", `recurring` e
`recurrenceCadence` seguem bloqueados; valor da PENDING continua editável.
"Prorrogação excepcional" separada da mudança estrutural não existe ainda
(**pendência**).

**Diagnóstico** (somente leitura, sem reparo automático):
`GET /api/painel/ciclo-vida/recorrencia/diagnostico` (admin) — anterior
"já gerou a próxima" sem sucessora viva, mais de uma PENDING, duas faturas na
mesma competência, identidade incompleta, cliente cancelado com futura
PENDING, fatura de outro tenant/espaço ou cliente. O reconcile também registra
(WARN `recurrence-sync`) a série que parou por sucessora ausente — nunca em
silêncio. Reparo não é automático: reabrir `recurringSpawned` reescreveria
histórico por uma máquina; o caminho que o produzia (excluir) já está
bloqueado.

**Próxima cobrança na ficha do cliente** (aba Comercial → Financeiro):
`GET /api/painel/clientes/[id]/recorrencia` — status (Ativa/Pausada/Cancelada),
periodicidade, valor atual, próxima cobrança (ou a prevista e quando nasce),
última paga e, quando não há próxima, o motivo (suspenso, cancelado, plano
pontual, não iniciada, geração desligada). Dados da série de Invoices, nunca do
Deal; com a trava desligada só mostra o que já existe.

## Fica para depois

- **PR 4B:** fila de ações manuais (Bolten e restrição de acesso na
  plataforma), com registro de "restrição aplicada" — aí os e-mails poderão
  afirmar a restrição.
- Upgrade/downgrade/pró-rata da recorrência.
- Nova ativação comercial de quem foi CANCELLED (ver a regra abaixo): plano, preço e recorrência definidos de novo; ainda não implementada.
- Checkout direto pelo Mercado Pago não cria Deal nem fatura; esses clientes
  não entram no ciclo.
- Edição dos templates do ciclo na Central de E-mails.
