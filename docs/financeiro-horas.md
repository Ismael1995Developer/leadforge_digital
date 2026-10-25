# Fechamento por horas (`src/lib/faturamento-horas`)

Decisões que o código sozinho não explica. O "como" está nos comentários de
cada arquivo; aqui fica o "por quê" e o que ficou de fora.

## Fonte das horas

- `TaskTimeEntry` com `executor = HUMAN` (cronômetro ou lançamento manual)
  **ou `AI`** — esta só com `origin = TIMER` (cronômetro do servidor);
  sessão de IA sem origem confiável sai como `AI_ORIGIN_UNTRUSTED`, visível
  para revisão. A IA não tem jornada: o tempo todo é hora normal. `SYSTEM` e
  `MONITORING` nunca são faturáveis. O executor de chamada por chave de API
  é decidido no servidor (sempre `AI`; `SYSTEM`/`MONITORING` por chave é
  recusado) — `lib/tarefas/executor.ts`. Detalhes de executor são internos:
  nunca vão a cliente.
- **Chamado**: só `CLOSED` + faturável gera cobrança, e a competência é o
  mês do `closedAt` (todas as sessões ainda não faturadas, de qualquer data).
  `OPEN`/`IN_PROGRESS`/`WAITING`/`RESOLVED` ficam fora, visíveis como
  `TICKET_NOT_CLOSED`; `CANCELLED` nunca cobra; `CLOSED` sem `closedAt` é
  `TICKET_CLOSED_WITHOUT_DATE`. Reabrir apaga `closedAt`, mas o que já foi
  faturado fica no fechamento; o trabalho novo cobra no novo encerramento.
- **Chamado convertido em projeto** (`CONVERTED_TO_PROJECT`): R$ 0 como
  chamado; as sessões ainda não faturadas viram horas do projeto de origem
  (`ProjectPlan.originTicketId`), pela data da sessão, taxa e modalidade do
  projeto, com o chamado preservado em `BillingLine.ticketId`. Convertido não
  reabre. Sessão já faturada continua faturada (correção = estorno).
- Só `TaskTimeEntry` com `executor = HUMAN` (regra anterior; ver acima).
  `Task.estimatedMinutes`, `Ticket.estimatedMinutes` e
  `ProjectPlan.plannedEstimatedMinutes` aparecem apenas em "estimado ×
  realizado" — nunca somam hora nem viram cobrança.
- Hora faturável = `regularSeconds + overtimeSeconds`. Entrada sem
  classificação (histórico anterior à Fase 8.5) é **excluída** e aparece como
  aviso "fora da cobrança", mesma regra da Jornada.
- Origem: Task com `ticketId` → hora de **chamado**; senão, com
  `projectPlanId` → hora de **projeto**. Tasks de contrato, CRM ou internas não
  entram (já são cobertas por contrato/mensalidade).
- Cliente: sempre o do projeto (`ProjectPlan.clientId`) ou do chamado
  (`Ticket.clientId`), lido ao vivo. Sem cliente → excluída (`NO_CLIENT`).
- Chamado de espaço dedicado (MyFamily): o portal não exige e-mail
  cadastrado, então o chamado nasce vinculado ao **único** cliente ativo do
  espaço (`lib/tickets/dedicated-client.ts`). Zero ou dois ou mais clientes
  ativos = sem vínculo, e a hora cai em `NO_CLIENT`. Chamados abertos antes
  disso: `scripts/backfill-ticket-dedicated-client.ts` (relatório por
  padrão; `--apply --confirm-database=<nome>` grava).
- Task apagada (soft delete) continua contando: a hora foi trabalhada, e a
  Jornada também a conta. O rascunho existe para revisar isso antes de
  finalizar.

## Modalidade de cobrança do projeto

`ProjectPlan.billingModel` decide se a hora de **projeto** pode virar
cobrança. Definido pelo financeiro (permissão de escrita) em Financeiro ›
Faturamento por horas, com trilha `PROJECT_UPDATED`.

| Modalidade | Hora de projeto no fechamento | Taxas fixas (Beta/garantia) |
| --- | --- | --- |
| `HOURLY` | entra, com `BillableRate` | entram |
| `FIXED_PRICE` | excluída (`FIXED_PRICE`) — receita vem da proposta/contrato | não entram |
| `HYBRID` | só tarefas marcadas como adicional autorizado (`Task.additionalBillingAuthorizedAt`, trilha `TASK_UPDATED`); o resto sai como `HYBRID_NOT_AUTHORIZED` | não entram (fazem parte do escopo fechado) |
| `null` (legado) | excluída (`BILLING_MODEL_UNSET`) | não entram |

- **Nunca inferida de `BillableRate`.** Ter taxa não significa que o cliente
  contratou por hora.
- **Legado sem backfill.** A migration cria a coluna nula: nenhum projeto
  existente passa a gerar cobrança nova até alguém escolher a modalidade.
- Hora excluída por modalidade **continua** em realizado, custo,
  produtividade e estimado × realizado. No relatório, a de preço fechado
  aparece em `hours.fixedPriceSeconds` (não em "fora da cobrança") e sai da
  conta de margem, porque a receita dela não passa por este módulo.
- Hora de **chamado** segue a triagem do chamado, qualquer que seja a
  modalidade do projeto vinculado.
- Mudar a modalidade não altera fechamento `FINALIZED`/`INVOICED` (snapshot);
  só afeta prévias, rascunhos recalculados e fechamentos novos.

## Taxas

| Origem | Taxa | Fonte |
| --- | --- | --- |
| Chamado faturável | `Ticket.hourlyRateCentsSnapshot` | congelada na triagem — o valor que o solicitante viu |
| Chamado não faturável (Beta, garantia, cortesia) | — | hora contada, valor zero, motivo na linha |
| Chamado sem decisão (`PENDING`) | — | excluído até a triagem decidir |
| Projeto | `BillableRate` → `PricingSettings.projectHourlyRateCents` → `BillableRate` SPACE | Tarefa > **Projeto** (`PROJECT`) > Contrato > Cliente > Colaborador (vigentes no instante da entrada) > **Hora de Projeto** (`PROJECT_DEFAULT`) > valor/hora do espaço legado (`SPACE`) |

Taxa de colaborador nunca substitui, em silêncio, a taxa específica do
projeto. A taxa de projeto é `BillableRate` de escopo `PROJECT` (com
vigência), gravada por `setBillableRate`, que confere que o projeto é do
mesmo tenant e espaço.

**Valores padrão independentes** (Configurações → Precificação → Operação →
"Valores padrão", gravados com `requireFinance("write")` em
`PUT /api/painel/financeiro/faturamento-horas/configuracao`), em centavos,
por tenant + espaço:

- **Hora de Projeto** — último nível da hierarquia de projeto. Nunca usada em
  chamado.
- **Hora de Chamado** — sugerida na triagem e congelada em
  `Ticket.hourlyRateCentsSnapshot`. Nunca usada em projeto; o fechamento só lê
  o snapshot.

Null ou 0 = não configurado: vale o `BillableRate` SPACE legado, como antes.
A Hora de Projeto não tem vigência: prévias e rascunhos recalculados usam o
valor atual; linhas `FINALIZED`/`INVOICED` e snapshots de chamado nunca mudam.

Faturável sem taxa é **excluído** (`NO_RATE`), nunca cobrado a R$ 0.

Arredondamento: `valuateEntry` da Jornada (centavo por entrada, meio para
cima, em BigInt). Relatório da Jornada e fechamento chegam no mesmo centavo.

## Taxas fixas (Beta e garantia estendida)

Entram no fechamento do período em que a etapa **BETA foi concluída**
(`ProjectPlanStage.completedAt`): é quando o monitoramento foi prestado e a
garantia começa a contar. Valores de `summarizePlanningFinance` (garantia só
acima de 30 dias). Dias de Beta/garantia nunca viram horas.

## Ciclo e imutabilidade

`prévia` (nada grava) → `DRAFT` → `FINALIZED` → `INVOICED` (ação explícita
ou lançamento automático do cron, abaixo).
`DRAFT` e `FINALIZED` podem ser cancelados; `FINALIZED` exige motivo.

- **DRAFT**: pode ser recalculado (hora lançada depois, taxa corrigida).
- **FINALIZED**: linhas, taxas e total congelados. Nada no código edita.
- **INVOICED**: a conta a receber existe em Lançamentos (e em Cobranças) e
  aponta para o fechamento (`Invoice.billingRunId`, único). Sai daqui só pelo
  **estorno**.

### Fatura gerada por fechamento

A edição comum de lançamentos (`updateInvoice`, `postponeInvoice`,
`softDeleteInvoice`) recusa com 409 qualquer mudança que faça a fatura
divergir do fechamento: valor (comparado em centavos), tipo, cliente,
recorrência, entrar ou sair de `CANCELLED` e exclusão. Descrição,
vencimento, observações, categoria e `PENDING ↔ PAID` seguem editáveis.
Regra pura em `src/lib/financeiro/billing-run-invoice.ts`; fatura sem
`billingRunId` não é afetada.

### Estorno

`cancelBillingRun` sobre `INVOICED`, com motivo obrigatório, na mesma
transação e sob a trava do cliente: cancela a fatura (`PENDING →
CANCELLED` condicional), cancela o fechamento, libera as linhas e grava
`BILLING_RUN_CANCELLED` com `invoiceStatus` na trilha. A fatura fica
cancelada e mantém o `billingRunId`, então a referência não se perde.
Recusado se a fatura já foi paga ou tem pagamento no gateway (`paymentId`
ou `Payment` pendente com `reference = invoice:<id>`) — estorno de dinheiro
recebido é tratamento administrativo, fora do sistema.

## Correção depois de fechar

Um fechamento finalizado não é reaberto. Os caminhos são:

1. **Hora esquecida** lançada depois, num período já fechado: ela não entrou
   em fechamento nenhum. Aparece em "a faturar" e entra no **próximo**
   fechamento que cobrir aquela data (ex.: fechamento manual do período
   antigo, só com as sobras).
2. **Erro no fechamento ainda não cobrado**: cancelar com motivo (as fontes
   são liberadas) e gerar outro.
3. **Erro depois de cobrado, antes de pagar**: estornar (acima) e gerar
   outro fechamento — as fontes voltam a ficar livres.
4. **Erro depois de pago**: crédito/débito manual fora deste módulo. Um
   ajuste automático (`BillingLine` negativa) **não** foi implementado.

## Integridade da sessão

- Uma sessão fica em **um** fechamento ativo, em qualquer tipo
  (`BillingLine_active_time_source_key`, `(tenantId, sourceId)` parcial).
- Sessão em fechamento `FINALIZED`/`INVOICED` não pode ser editada
  (`faturamento-horas/frozen.ts`, sob a mesma trava do cliente). Em `DRAFT`
  pode, mas **finalizar** recoleta e compara com as linhas congeladas: se
  sessão, taxa ou chamado mudaram, 409 "rascunho desatualizado — recalcule".
- Tarefa sem chamado nem projeto não é cobrada; a prévia avisa
  (`warnings.unlinked`) e `POST /api/painel/tarefas/[id]/vinculo`
  (administrador por sessão) vincula depois — nunca troca vínculo existente.

## Idempotência

- `pg_advisory_xact_lock` por tenant + espaço + cliente serializa gerar,
  recalcular, finalizar, cancelar e cobrar o mesmo cliente.
- Índice único parcial `BillingLine(tenantId, sourceType, sourceId) WHERE
  releasedAt IS NULL`: a mesma entrada/taxa nunca fica em dois fechamentos
  ativos, mesmo que a trava seja pulada. Cancelar preenche `releasedAt`.
  O Prisma não representa índice parcial no schema — ele vive só na migration
  `20260929200000_hourly_billing_runs` e o `migrate diff` não tenta removê-lo.
- `Invoice.billingRunId` único: replay e duplo clique em "Gerar cobrança"
  reconciliam para a mesma fatura.

## Fechamento mensal automático

`POST /api/cron/fechamento-horas` (N8N, dia 1). Duas opções por espaço, as
duas desligadas por padrão:

1. **Rascunho** (`PricingSettings.hourlyBillingMonthlyDraft`): cria no máximo
   um `DRAFT` por cliente com valor a cobrar no mês local anterior.
2. **Fechar e lançar** (`hourlyBillingMonthlyAutoInvoice`, decisão do
   proprietário em 2026-10-01): o fechamento que o cron **acabou de criar**
   também é finalizado e vira conta a receber `PENDING`, vencendo em
   `MONTHLY_INVOICE_DUE_DAYS` (10) dias. Sem revisão humana. Só vale com o
   rascunho ligado; desligar o rascunho desliga esta também.

Nunca envia e-mail. Um fechamento automático cancelado não é recriado. O cron
não empurra adiante o que já existia: um rascunho que alguém está revisando
não é finalizado por baixo dele. Se finalizar ou lançar falhar (ex.: cliente
bloqueado por inadimplência), o fechamento fica como está — rascunho ou "A
faturar" nos cards — e a falha vai para o log (`monthly-auto-invoice`).

## Fatura de várias competências (M4) e acúmulo

- Cada competência continua com o **seu** fechamento e as suas linhas. Uma
  fatura pode cobrir vários fechamentos FINALIZED do mesmo cliente
  (`invoiceBillingRuns`, `POST .../cobranca-consolidada`): `Invoice.billingRunId`
  (único) aponta o fechamento mais antigo — a âncora — e cada fechamento
  aponta a fatura em `BillingRun.invoiceId` (índice comum desde a M4).
- Recusa: cliente diferente, status ≠ FINALIZED, fechamento em outra fatura,
  períodos sobrepostos, total zero ou acima do limite, mais de 24 competências.
  Repetir o mesmo conjunto devolve a mesma fatura.
- **Estorno é da fatura inteira**: cancela a fatura e todos os fechamentos
  dela, juntos, e libera as fontes. Fatura paga ou com pagamento em andamento
  (`pending`/`in_process`/`authorized`/`in_mediation`) não estorna.
- **Acúmulo** (`accumulate.ts`, `GET|POST .../acumular`): competências com valor
  faturável ainda não faturado, de qualquer data, viram um DRAFT por mês.
  Nunca finaliza nem cobra; não toca DRAFT em revisão; não reacumula o que já
  foi faturado; não incorpora fatura emitida e não paga.
- Extrato da fatura: `loadInvoiceStatement` — um bloco por competência,
  subtotais e total conferido contra o valor da fatura; mesma confidencialidade.

## Pagamentos: conciliação e recebimentos

- `pagamentos/reconcile.ts`: classificação única do status do gateway;
  reconsulta de pagamento sem desfecho com as MESMAS funções do webhook;
  **desligada** (`PAYMENT_RECONCILIATION_ENABLED`). Estorno/chargeback de fatura
  paga gera alerta e entra em "a conciliar" — nunca desfaz a baixa.
- Fatura com recebimento parcial nunca é quitada sozinha pelo gateway integral
  (`invoice_partially_paid`): fica em "a conciliar", com o `Payment` preservado.
- `InvoiceReceipt` (M9): uma linha por recebimento (manual ou gateway), só
  inserção, lida por `GET /api/painel/financeiro/[id]/recebimentos` com o mesmo
  RBAC da fatura. A trilha genérica continua sem valores. Sem backfill.

## Consolidação aprovada de faturas em aberto (M7/M8)

- Proposta → aprovação → emissão, ações separadas, só administrador humano por
  sessão (chave de agente recusada). Aprovar e emitir REVALIDAM o estado
  financeiro (`fingerprint`); mudou → `EXPIRED`.
- Emissão atômica atrás de `INVOICE_CONSOLIDATION_ENABLED`: fatura nova + origens
  CANCELLED com `consolidatedIntoId` + fechamentos reapontados + proposta
  EXECUTED. Falha em qualquer gravação desfaz tudo.
- Fatura com pagamento parcial é **inelegível** (decisão técnica pendente).

## Fuso

O período é escolhido em datas locais (fuso de `CompanyInfo.timezone`) e vira
`[periodStart, periodEnd)` com `periodEnd` = meia-noite local do dia seguinte.

## E-mail

Nada neste módulo envia e-mail. Gerar cobrança (manual ou automática) cria a
conta a receber `PENDING`; o envio continua no fluxo de Cobranças, sujeito à
regra de horário comercial já existente.

## Riscos conhecidos

- Projetos legados ficam sem cobrança de hora e de taxas fixas até o
  financeiro definir a modalidade — conservador de propósito, mas exige a
  revisão da carteira depois do deploy.
- Criar link de pagamento não usa a trava do cliente: um link gerado no
  mesmo instante de um estorno pode escapar da checagem de `Payment`
  pendente. Janela pequena, sem trava hoje.
- `postponeInvoice` volta fatura `PAID` para `PENDING` (comportamento
  anterior, vale para qualquer fatura).
