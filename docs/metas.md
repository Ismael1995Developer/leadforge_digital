# Metas e Projeções (`src/lib/goals`)

Decisões que o código sozinho não explica. O "como" está nos comentários de
`src/lib/goals/*.ts`; aqui ficam as fontes oficiais de cada métrica, o que
ainda não tem fonte e o porquê das regras.

**Estado (2026-10-28): GOALS.0–4, GOALS.5 (faixa Horas), GOALS.6–8 e GOALS.12
mínimo + início do ano operacional por espaço e visão trimestre/quadrimestre.**
Fontes definidas, script de cobertura, motor, persistência, adaptadores,
Configurações › Metas, Dashboard/Meu Dia, faixa em Financeiro › Horas,
fechamento mensal (cron + snapshot), visão anual/período, funil reverso por
negócio e E2E smoke. `InvoiceReceipt` ainda não está na `main`: receita
parcial por data continua no fallback `paidAt` (limitação registrada).
GOALS.9–11 ficam para v2.

## Princípios

- **Realizado, projetado, meta e falta nunca se misturam.** Realizado é o que
  a fonte oficial já registrou. Projetado é conta sobre o realizado (ou sobre
  a carteira) e nunca é somado a ele. Estimativa (`estimatedMinutes`,
  `plannedEstimatedMinutes`) nunca entra, nem como projeção.
- **Uma fonte por métrica.** A meta lê a mesma função ou a mesma regra que a
  tela de origem já usa. Não existe segundo cálculo "parecido".
- **Fuso da empresa sempre.** Todo recorte de dia, semana, mês e ano usa
  `CompanyInfo.timezone` (lido por `getTicketCalendar()` / `getBusinessHours()`),
  passado explicitamente. Nunca o fuso do processo: o container roda em UTC.
- **Inteiros na unidade-base.** Centavos para R$, minutos para horas, unidades
  para contagem, pontos-base (bps) para taxa. Nada de float para somar ou
  dividir dinheiro e tempo.
- **Sem fonte confiável, sem métrica.** Não há fallback inventado (ex.: usar
  `updatedAt` quando falta `paidAt`, ou `estimatedValue` quando falta proposta).
  O dado incompleto aparece como pendência, medido pelo script de cobertura.

## Decisões do dono (2026-10-23)

| # | Decisão |
|---|---|
| D1 | Meta financeira principal = **receita recebida por data real do pagamento**. Vencimento não é realizado. Faturamento emitido será métrica separada, depois. |
| D2 | `MEDIA_BUDGET` e `THIRD_PARTY_COST` (repasse/custo de terceiro) **não** são receita da LeadForge. |
| D3 | Venda em quantidade = `Deal` WON / `wonAt`. Valor da venda = `ProposalVersion` aceita (`acceptedVersion`); self-service = preço congelado em `Deal.metadata.purchase`. **`Deal.estimatedValue` nunca é autoridade financeira.** |
| D4 | Novo cliente = cliente cujo **primeiro recebimento** RECEIVABLE ocorreu no período. Venda nova para cliente antigo não é cliente novo. |
| D5 | Horas: realizado = `aggregateHours().hours.billableSeconds`; valor = `aggregateHours().finance.billableAmountCents`. Hora de chamado aguardando encerramento = PROJETADO, à parte. Estimativa nunca entra. |
| D6 | Meta do espaço = motor GOALS. Meta semanal por pessoa continua na `WorkSchedule` (`weeklyTargetMinutes`), intocada. |
| D7 | Meta financeira da MyFamily = **VALOR_FATURAVEL** das horas, independente de onde a fatura nasce. |
| D8 | Métrica em R$ só para quem tem `canReadFinance`. Métrica de contagem pode ser vista por colaborador autorizado no espaço. |
| D9 | `SalesGoal` não migra agora: continua para meta individual por vendedor. A meta do time migra no GOALS.11. |
| D10 | Limites de status, projeção a partir do 3º dia útil e amostra mínima do funil (20/5) — ver "Status" abaixo. |
| D11 | **Início do ano de metas é por espaço** (`SpaceGoalYearConfig.activeFromMonth`, tenant + space + ano civil). Meses anteriores não geram déficit nem contam como não cumpridos. Default ausente = janeiro (comportamento histórico). |
| D12 | **Trimestre / quadrimestre são só visão** sobre os 12 meses da meta anual — sem alvo editável por período nesta entrega. |

## Fontes oficiais — primeira onda

### RECEITA_RECEBIDA (R$, centavos) — D1, D2

- **O quê:** dinheiro recebido de `Invoice` `type = RECEIVABLE`, pela data em
  que o pagamento entrou.
- **Fonte por data:**
  - com o release 2 (`InvoiceReceipt`, M9): Σ `InvoiceReceipt.amountCents` com
    `paidAt` no período. Fatura que tem recebimento usa **só** os recebimentos
    (nunca também o total da fatura);
  - fatura `PAID` sem nenhum `InvoiceReceipt` (histórico): `COALESCE(paidAmount,
    amount)` em `Invoice.paidAt`;
  - enquanto o release 2 não estiver na `main`, só a segunda regra existe.
- **Fica fora:** `lineType` `MEDIA_BUDGET` e `THIRD_PARTY_COST` (D2); fatura
  `CANCELLED`; `deletedAt` preenchido; `PAID` sem `paidAt` (sem dia de
  recebimento — o script mede quantas são); recebimento parcial anterior ao
  release 2 (sem data por parcela).
- **Repasse com `lineType` nulo:** não há regra confiável para reconhecê-lo
  (categoria e descrição são texto livre). Fica dentro até alguém classificar a
  linha; o script mede o volume de recebíveis com `lineType` nulo.
- **Recorte:** `paidAt` (instante) no dia/mês local da empresa.
- **Projeção:** CARTEIRA = recebido + saldo das faturas que vencem até o fim do
  período ("se pagas em dia"); o vencido e não pago fica à parte, nunca somado.
  `dueDate` é data pura (meia-noite UTC), comparada como dia — mesma convenção
  de `startOfOperationDayUtc`.
- **Visibilidade:** só com `canReadFinance`, respeitando `applySensitiveScope`.
- **A conferir quando o release 2 entrar:** a consolidação de faturas não pode
  contar duas vezes o mesmo dinheiro (fatura consolidada × faturas de origem).

### VENDAS (contagem) — D3

- **O quê:** `Deal` com `stage = WON`, `deletedAt` nulo, `wonAt` no período
  (fuso da empresa).
- **Por que é a fonte única:** nenhum caminho manual leva a WON — criar, editar
  e mover no Kanban recusam. Só o gate financeiro (todas as cobranças iniciais
  da proposta pagas, `advanceDealAfterInitialChargeSettled` → `markDealWon`) e
  a ativação do self-service. Aceite, contrato e pagamento são etapas, não
  vendas: a venda conta uma vez por negócio.
- **Reaberto e ganho de novo:** `wonAt` avança; a venda conta no período da
  nova vitória.
- **Valor da venda (D3):** proposta aceita (`ProposalVersion` de
  `acceptedVersion`) ou `metadata.purchase.price` no self-service. Ainda **não**
  entra nesta onda: a composição (setup + recorrente, `pricePeriod` mensal ×
  anual) não está decidida. Ver "Ainda sem fonte confiável".

### NOVOS_LEADS (contagem)

- **O quê:** `Deal.createdAt` no período, `deletedAt` nulo, qualquer pipeline
  e origem (inclui importação da Prospecção, checkout e teste grátis) — a mesma
  regra de "Novos leads" do Dashboard.
- **Dias:** pode usar dias corridos (`CALENDAR`): lead do site entra no fim de
  semana.

### PROPOSTAS_ENVIADAS (contagem)

- **O quê:** cada proposta conta uma vez, pela data do **primeiro**
  `CommercialFlowEvent` `proposal.sent` — `computeProposalsSentInRange`
  (`lib/dashboard/kpis.ts`). Reenvio não conta de novo; proposta excluída não
  conta.
- **Legado:** proposta enviada antes do evento existir não tem data de envio e
  não conta (o script mede).

### HORAS_FATURAVEIS (horas, minutos) — D5

- **O quê:** `aggregateHours().hours.billableSeconds` da mesma coleta dos cards
  de Financeiro › Horas (`collectTimeItems` + `collectFeeItems` +
  `aggregateHours`, `lib/faturamento-horas/reports.ts`), de `[início do mês
  local, agora)`.
- **Competência:** hora de projeto pela data da sessão; hora de chamado só
  quando o chamado é encerrado (`CLOSED` + faturável), com todas as sessões
  ainda não faturadas. Inclui `HUMAN` e `AI` com origem `TIMER`, como a
  cobrança. Regras completas em `docs/financeiro-horas.md`.
- **Unidade:** a meta é em minutos; o realizado (segundos) vira minutos por
  truncamento — nunca superestima o realizado.
- **PROJETADO, à parte:** sessões do mês em chamado faturável ainda aberto
  (`TICKET_NOT_CLOSED` em `hours.excluded`) — "entram ao encerrar". Nunca
  somadas ao realizado.
- **Fora da meta:** não faturável, fora da cobrança, preço fechado, estimativa.

### VALOR_FATURAVEL (R$, centavos) — D5, D7

- **O quê:** `aggregateHours().finance.billableAmountCents` da mesma coleta:
  valor faturável do realizado no período (projeto + chamado + taxas fixas de
  Beta/garantia), à taxa aplicável.
- **MyFamily (D7):** é a meta financeira do espaço, independente de a fatura
  nascer no espaço MyFamily ou no Financeiro da LeadForge Digital.
- **Visibilidade:** a tela de origem já exige `requireFinance("read")`.

## Segunda onda — fonte definida, ainda não usada

| Métrica | Fonte |
|---|---|
| NOVOS_CLIENTES (D4) | cliente cujo menor `paidAt` de RECEIVABLE `PAID` (com `clientId`) cai no período |
| PROPOSTAS_ACEITAS | `Proposal.acceptedAt` no período (o fato do aceite, mesmo que a proposta seja cancelada depois) |
| CONTRATOS_ASSINADOS | `Contract.signedAt` no período |
| CHAMADOS_ENCERRADOS | `Ticket` `CLOSED` por `closedAt` |
| FATURAMENTO_EMITIDO (D1) | `Invoice` RECEIVABLE não cancelada por vencimento — a régua da tela do Financeiro |
| VALOR_FATURADO | `aggregateHours().finance.billedAmountCents` |

## Ainda sem fonte confiável — não implementar

| Métrica | Por quê |
|---|---|
| MRR (receita recorrente) | Recorrentes antigas têm `lineType` nulo e `ContractedService.price` é opcional. A "receita recorrente" da Precifica soma itens de propostas aceitas sem quantidade, desconto nem situação do serviço |
| Leads qualificados | `deal.qualification_completed` só sai de um caminho do código; mover etapa à mão não registra |
| Reuniões comerciais | `Meeting.dealId` existe, mas não se sabe se o time registra reunião comercial ali (o script mede) |
| Ticket médio / valor vendido | Fonte decidida (D3), mas a composição setup + recorrente e o período do self-service não. Hoje há três definições diferentes (CRM, Precifica, nenhuma no Dashboard) |
| Recebimento parcial por data | Sem data por parcela até o release 2 (`InvoiceReceipt`) |

## Motor (GOALS.1)

Tudo puro, sem Prisma, sem React, sem relógio implícito.

- `src/lib/goals/engine.ts` — rateio, meta necessária, mês, semana, hoje,
  projeção, status, taxa e funil reverso.
- `src/lib/goals/calendar.ts` — dias do mês e da semana recortada, a partir do
  calendário da empresa.
- `src/lib/tickets/business-calendar.ts` — ganhou `isBusinessDay` e
  `businessDayKeysBetween` (contagem de DIAS úteis), sobre o mesmo `resolveDay`
  dos Tickets: janela da empresa, 9 feriados nacionais + Sexta-feira Santa,
  exceções `OPEN`/`CLOSED`. Nenhum calendário novo.

### Fórmulas

| O quê | Fórmula | Arredondamento |
|---|---|---|
| Meta original do mês | anual × peso ÷ Σpesos, maiores restos (`allocateLargestRemainder`, `lib/shared`); Σ das 12 = anual exato | sobra vai aos meses de maior resto; empate no mês mais cedo |
| Meta necessária do mês | max(0, anual − realizado dos meses anteriores) × peso do mês ÷ Σ pesos dos meses restantes; uniforme = ÷ meses restantes | para cima |
| Falta do mês | max(0, necessária − realizado) | — |
| Necessário por dia | max(0, necessária − realizado antes de hoje) ÷ dias restantes com hoje | para cima |
| Meta de hoje / falta hoje | a mesma divisão; falta = max(0, meta de hoje − feito hoje) | para cima |
| Meta da semana | max(0, necessária − realizado antes da semana) ÷ dias restantes no início da semana × dias da semana no mês | para cima |
| Projeção linear | realizado ÷ dias decorridos (hoje incluso) × dias do período | mais próximo |
| Projeção carteira | recebido + a receber até o fim do período | exata |

- **Exemplos fixados nos testes:** 120.000 anual, 60.000 até agosto →
  setembro precisa de 15.000; 20.000 − 8.000 em 10 dias úteis → 1.200/dia;
  67h17 em 8 dias → 8h25/dia; R$ 1.893,35 em 8 dias → R$ 236,67/dia; 6
  clientes em 12 dias → 0,5/dia ou 3/semana.
- **Meta original nunca muda por desempenho.** A necessária usa só o realizado
  dos meses anteriores: fica estável durante o mês.
- **Contagem:** cada recomendação diária vem também em décimos (`perDayTenths`),
  para mostrar "0,5/dia".
- **Semana:** segunda a domingo, recortada ao mês. Dia que cai no mês vizinho
  pertence à meta de lá.
- **Hoje não é dia útil:** sem meta de hoje; o ritmo vale a partir do próximo
  dia útil (`FROM_NEXT_COUNTED_DAY`). **Sem dia útil restante:**
  `NO_DAYS_LEFT`, com a falta, sem divisão.
- **Sem dias configurados** (`businessDays` vazio): todo dia conta, o mesmo
  fallback de `addBusinessDays`.

### Status (D10)

Métrica de soma (R$, horas, contagem), nesta ordem:

| Status | Regra |
|---|---|
| `EXCEEDED` | realizado ≥ 110% da meta |
| `ACHIEVED` | realizado ≥ meta |
| `NOT_ACHIEVED` | período encerrado abaixo da meta |
| `START` | projeção indisponível (linear antes do 3º dia útil) |
| `ON_TRACK` | projeção ≥ 95% |
| `ATTENTION` | 80% ≤ projeção < 95% |
| `OFF_TRACK` | projeção < 80% |

- As comparações são inteiras, sobre a projeção **exata** (fração), não sobre a
  arredondada.
- Meta zero: `ACHIEVED` sem realizado, `EXCEEDED` com qualquer realizado.
- **Métrica de taxa** (`classifyRatioGoal`, separada; faixa confirmada pelo
  dono em 2026-10-23): `INSUFFICIENT_SAMPLE` primeiro (denominador < 20 ou
  numerador < 5), depois `ACHIEVED` (valor ≥ alvo), `ATTENTION` (≥ 90% e
  < alvo) e `OFF_TRACK` (< 90%). Sem ritmo diário nem projeção. Maior é melhor.

### Funil reverso

- vendas = ⌈falta em R$ ÷ ticket⌉ (ou a falta em vendas);
  propostas = ⌈vendas × propostas ÷ vendas da janela⌉;
  leads = ⌈propostas × leads ÷ propostas da janela⌉ — inteiros, para cima.
- Amostra com denominador < 20 ou numerador < 5 **para a cadeia** naquela
  etapa (`INSUFFICIENT_SAMPLE`). Sem ticket confiável (D3), não converte R$ em
  vendas (`NO_RELIABLE_TICKET`).
- Taxa acima de 100% (venda self-service sem proposta infla proposta → venda)
  é limitada a 100%: o funil nunca pede menos propostas do que vendas.

## Início do ano operacional e visão por período (D11, D12)

- **Tabela** `SpaceGoalYearConfig` (`tenantId` + `space` + `year` únicos):
  `activeFromMonth` 1–12. Migration `20261028140000_space_goal_year_config`.
- **API:** `GET/PUT /api/painel/configuracoes/metas/ano-config` (dono/Master).
  A lista de metas também devolve `yearConfig` do ano corrente (ou `?year=`).
- **Ao gravar o início:** meses `m < activeFromMonth` ficam `weightBps = 0` e
  `target = 0`; a anual redistribui só nos meses ativos abertos (travados
  ativos preservam target). Snapshot de mês inativo já fechado é zerado
  (`requiredTarget` / `realizedAtClose` = 0) — correção consciente para não
  poluir o acumulado. Cada meta ativa ganha revisão `ACTIVE_FROM_CHANGED`.
- **Criação:** `buildInitialMonths(..., activeFromMonth)` lê a config do
  espaço/ano — meta criada no meio do ano já nasce sem jan–(n−1).
- **Motor:** `engineWeights` no UNIFORM usa 0/1 conforme `weightBps`;
  `requiredMonthTarget` e `remainingMonths` ignoram meses com peso 0.
  Fechamento: mês inativo fecha 0/0.
- **Visão:** `GET .../metas/[id]/ano?period=year|quarter|quadrimester&index=`
  e agregação pura `aggregateGoalPeriod` (UI também agrega no cliente).
  Meses `INACTIVE` = “fora da operação”, não meta perdida.

## Persistência e administração (GOALS.2)

Migration `20261023120000_goals_persistence` (aditiva). `Goal` é a meta anual
de um indicador por tenant + espaço + ano + métrica (enum `GoalMetric`, só a
primeira onda); `GoalMonth` guarda as 12 metas ORIGINAIS (`target`, Σ = anual),
os pesos (`weightBps`, Σ = 10000) e, no fechamento futuro, `requiredTarget` e
`realizedAtClose`; `GoalRevision` é a trilha autoritativa, append-only. CHECKs
de faixa (ano 2000–2100, mês 1–12, valores ≥ 0) vivem só na migration.
`SpaceGoalYearConfig` (D11) vive na migration `20261028140000_…`.

- **Quem:** `requireTenantAdmin` (dono ou Master, por sessão) — inclusive para
  ler, nesta etapa. Chave de API nunca escreve nem lê meta. Tenant vem do
  contexto administrativo (`access.tenantId`), espaço do `getActiveSpaceId`
  (só um espaço a que a pessoa tem acesso). Particular não tem metas.
- **Rotas** (`/api/painel/configuracoes/metas`): `GET` lista (`?year=`,
  `?includeArchived=true`), `POST` cria; `/[id]` `GET` com os 12 meses e
  `PATCH` nova meta anual; `/[id]/arquivar` `POST`; `/[id]/historico` `GET`.
  **Sem DELETE.** Corpo sempre `.strict()`.
- **Criação:** uma transação — Goal + 12 GoalMonth + revisão `CREATED`. Ano já
  encerrado é recusado. O índice único `(tenantId, space, year, metric)` é a
  autoridade contra duplicata (P2002 → 409), inclusive em duplo clique.
- **Arquivada continua contando no índice único** (confirmado pelo dono em
  2026-10-23): arquivar é definitivo para aquela métrica e ano; para mudar o
  número, edita-se a meta ativa antes de arquivar.
- **Edição:** só a meta anual (ano, métrica, espaço e autor nunca mudam).
  Trava otimista: o corpo traz a `version`; o `UPDATE` exige `version` igual e
  `archivedAt` nulo; 0 linhas = 409. Sucesso incrementa a versão. Mesma meta
  anual = nada muda (nem versão, nem revisão).
- **Mês travado** = `closedAt` preenchido (job do GOALS.7) **ou mês já
  terminado no fuso da empresa** (confirmado pelo dono em 2026-10-23). O
  recorte por data é deliberado: até o job
  existir nenhum mês tem `closedAt`, e mudar a anual em novembro reescreveria a
  meta original de janeiro a outubro. Mês travado nunca é redistribuído; o
  restante (nova anual − Σ travados) vai só para os abertos, soma exata. Nova
  anual abaixo da soma travada é 409 com o valor na mensagem — nenhuma meta
  negativa.
- **Arquivamento:** `archivedAt` + revisão `ARCHIVED` na mesma transação, com
  trava de versão. Meses e revisões ficam; a meta some da lista ativa.
- **Auditoria:** `GoalRevision.changes` é montado no servidor
  (`lib/goals/plan.ts`) — campos conhecidos, meses que mudaram, meses
  travados — nunca o corpo da requisição. Depois do commit, espelho em
  `UserActivityEvent` (`GOAL_CREATED`/`GOAL_UPDATED`/`GOAL_ARCHIVED`) sem o
  valor da meta (D8); se ele falhar, a operação continua.
- **Fechamento (GOALS.7):** monthsPendingClose / isMonthEnded (puros) + job
  closePendingGoalMonths / cron metas-fechamento gravam o snapshot.
- **Catálogo** (`lib/goals/catalog.ts`): unidade (`CENTS`/`MINUTES`/`COUNT`),
  visibilidade (D8), projeção e dias de cada métrica. Sem fonte de realizado
  (GOALS.3).

## Adaptadores e progresso (GOALS.3)

- **Catálogo** (`lib/goals/catalog.ts`): cada métrica define unidade, tipo de
  projeção (`LINEAR`/`PORTFOLIO`), tipo de dia, se exige o Financeiro, módulos
  do espaço e o ADAPTADOR. O tipo obriga toda métrica a ter adaptador e a de
  carteira a ter também o de carteira — métrica sem fonte não compila.
- **Contrato** (`lib/goals/adapters.ts`): `getRealized({ tenantId, space,
  from, to, timeZone })` → realizado na unidade-base, sempre `[from, to)` em
  instantes. Campos fixos do Prisma; nada da requisição vira consulta.
- **Janelas** (`lib/goals/periods.ts`): mês até agora (corrente: até o fim de
  hoje, a mesma janela de `currentMonthPeriod`; passado: inteiro; futuro:
  vazio), antes de hoje, antes da semana — tudo da meia-noite local no fuso da
  empresa (`zonedTimeToUtc`). A semana vem de `monthDayFacts`, regra num lugar
  só. Helpers oficiais em `lib/goals/realized.ts`: mês, antes de hoje, hoje,
  antes da semana, semana, meses anteriores e acumulado do ano. "Hoje" e
  "semana" são diferenças (mês − antes), a mesma conta do motor.
- **REVENUE_RECEIVED:** o `InvoiceReceipt` ainda **não está na `main`**: vale o
  fallback documentado acima (`revenueReceivedFromPaidInvoices`, isolado para
  a troca). **Parciais por data ficam incompletos até o release 2.** O filtro
  de repasse usa `lineType IS NULL OR NOT IN (...)` — `notIn` sozinho
  descartaria as linhas sem tipo. Recebível não passa pelo recorte de dado
  sensível (folha/distribuição são contas a pagar); revisar se um recebível
  vier a ser marcado confidencial antes de abrir a leitura além do dono.
- **PROPOSALS_SENT:** o adaptador lê `countProposalsFirstSentInRange`
  (`lib/comercial/proposals-sent.ts`), a função neutra que o Dashboard também
  passou a usar (`computeProposalsSentInRange` só fixa o tenant dele). A meta
  conta POR PROPOSTA; o funil do GOALS.8 será por negócio — são perguntas
  diferentes.
- **Horas:** `HOURS_BILLABLE` = `floor(billableSeconds / 60)` (o realizado nunca
  passa da fonte; só a recomendação arredonda para cima); `BILLABLE_VALUE` =
  `billableAmountCents`, com as taxas fixas (paridade, D5). A coleta é
  memorizada por janela dentro da execução: as duas métricas leem o mesmo
  resultado.
- **Paridade provada nos testes:** horas = card "Faturáveis"; valor =
  `billableAmountCents` do relatório; propostas = `computeProposalsSentInRange`;
  vendas = `dealsWon` dos KPIs do CRM (longe da meia-noite — eles cortam em UTC);
  receita = consulta controlada por `paidAt`. Nenhuma divergência encontrada.
- **Competência que se move:** chamado reaberto perde o `closedAt` e, ao fechar
  de novo, leva todas as sessões para o novo mês — o realizado de um mês
  passado ainda aberto pode mudar. O snapshot do fechamento (GOALS.7) congela.
- **Progresso** (`lib/goals/progress.ts`, `getGoalProgress`): Goal + GoalMonth
  + adaptador + motor → meta original e necessária, realizado, falta,
  projeção, status, ritmo, hoje e semana do mês (padrão: o corrente; ano
  futuro = janeiro; encerrado = dezembro). A meta necessária usa o realizado
  dos meses anteriores (snapshot dos fechados + ao vivo dos abertos, em faixas
  contíguas). **Mês fechado** (`closedAt` com `realizedAtClose`) vale pelo
  snapshot (`realizedAtClose`, `requiredTarget`); o ao vivo aparece em
  `liveRealized` só para mostrar divergência. Meta arquivada: 409. Métrica em
  R$ sem `canReadFinance`: 403.
- **Prévia:** `GET /api/painel/configuracoes/metas/[id]/progresso?month=1..12`,
  só dono/Master nesta fase. Devolve só agregados — nenhum cliente, fatura,
  proposta ou id além do da meta.
- **Custo:** mês corrente = até 4 leituras por métrica (meses anteriores, mês,
  antes de hoje, antes da semana); horas = até 4 coletas, compartilhadas entre
  as duas métricas de horas. Sem cache nem materialização.

## Tela Configurações › Metas (GOALS.4)

- **Onde:** card "Metas" do grid de Configurações, painel inline como os
  demais itens de administração (`components/panel/configuracoes/metas/`).
  Aparece para dono/Master (o grid já filtra) e só onde o espaço oferece
  métrica — `availableGoalMetrics(space)`, pelos módulos do catálogo
  (`lib/goals/metrics-meta.ts`, puro, o mesmo que o servidor usa). Particular
  não mostra. Leitura e escrita continuam só dono/Master na API (decisão de
  2026-10-23); colaborador lendo contagem fica para depois.
- **A tela só formata.** Metas, 12 meses (`GoalMonth.target`), progresso
  (`/[id]/progresso`) e histórico chegam prontos. A única conta no navegador é
  a PRÉVIA antes de salvar, com o mesmo rateio do servidor
  (`distributeAnnualTarget`), rotulada "estimativa", e a agregação de período
  (`aggregateGoalPeriod`) no gráfico anual.
- **API ajustada para a tela** (sem mudança de cálculo): a lista devolve as
  métricas do espaço, o ano corrente, o fuso e `yearConfig` (D11); o histórico
  devolve o nome de quem alterou (`changedByName`) — a tela nunca mostra id; o
  progresso devolve `year.status` (atingida/superada/não atingida) só com o ano
  encerrado e dezembro visto.
- **Início do ano (D11):** select “Metas deste espaço valem a partir de” grava
  via `PUT .../ano-config` e redistribui metas ativas do ano.
- **Ano:** padrão o corrente no fuso da empresa; anos com meta mais os dois
  seguintes. Ano encerrado é somente leitura (sem criar, editar nem arquivar).
- **409 na edição:** a tela relê a meta. Versão mudou → "Esta meta foi alterada
  em outra sessão…" e recarrega a lista; versão igual → é recusa de regra (ex.:
  abaixo dos meses encerrados) e vale a mensagem do servidor, sem interpretar
  o texto.
- **Diálogos** pelo `components/ui/Dialog` (Radix): Esc, foco preso e título
  acessível. Status sempre com texto e ícone, nunca só cor.

## Dashboard e Meu Dia (GOALS.6)

`GET /api/painel/metas/progresso` — uma requisição para todas as metas ATIVAS
do espaço no ano corrente (tenant, espaço, ano e métricas saem do servidor e
das metas gravadas; a requisição não escolhe nada). Cada item traz meta
original e necessária, realizado, falta, % (bps), projeção, gap, status, ritmo,
hoje, semana e `expectedBps` (dias decorridos ÷ dias do mês, calculado no
servidor para o marcador da barra). Código: `overview.ts` (lote),
`visibility.ts` (quem vê o quê), `access.ts` (`requireGoalsViewer`).

- **Quem lê:** qualquer pessoa logada no painel com o espaço ativo (chave de
  API não). Contagem sem R$ (vendas, leads, propostas) é de todos; receita,
  valor faturável e horas exigem `canReadFinance` (horas: o módulo
  Financeiro › Horas já é `requireFinance("read")`; nenhuma permissão nova).
  Métrica sem acesso sai da LISTA — não vira 403 do lote — e nem é apurada. A
  lista é positiva: métrica nova nasce fechada. Configurações continua só
  dono/Master.
- **Desempenho:** `listActiveGoalsWithMonths` lê metas e meses numa consulta;
  uma só `GoalRun` serve todas, então HOURS_BILLABLE e BILLABLE_VALUE usam a
  MESMA coleta de horas por janela. Metas em série (o pool de 3 conexões do CI
  não é disputado) e memória só da requisição: sem cache persistente.
- **Tela:** seção "Metas do mês" no Dashboard (some sem meta visível; dono sem
  metas vê só o atalho "Definir metas") e bloco "Metas de hoje" no Meu Dia,
  complementar às tarefas. Textos em `components/panel/metas/goal-copy.ts`:
  dia não útil → "Ritmo a partir do próximo dia útil"; sem dias restantes →
  "Faltam X…" (sem dividir); atingida/superada → a mensagem, nunca "0 hoje";
  contagem fracionária → "0,5/dia · aproximadamente 3 nesta semana". É cálculo
  de meta: nada vira Task.

## Script de cobertura (GOALS.0)

`Back_end/database/sql/metas-goals0-cobertura.sql` — 19 consultas, `BEGIN READ ONLY` …
`ROLLBACK`, só contagens, meses, estados e ids internos. Mede: `PAID` sem
`paidAt`; parciais sem data; recebíveis por `lineType` (repasse e recorrente
com `lineType` nulo); pagos sem cliente; novos clientes por mês; cobertura de
`Meeting.dealId`; `SalesGoal` existentes e duplicadas do time; ganhos sem
`wonAt`, sem proposta aceita nem compra; proposta aceita sem `Deal` ou sem
versão aceita; divergência de `estimatedValue`; proposta sem evento de envio;
volume mensal do funil; horas sem classificação e IA sem `TIMER`; chamados e
projetos fora da cobrança; calendário da empresa; existência do
`InvoiceReceipt`.

Quem opera o banco roda onde quiser; o agente nunca roda em produção. O teste
`*.test.ts` barra escrita e coluna sensível; o `*.integration.test.ts` executa
cada consulta no banco de teste.

## FIX paralelo (fora do GOALS, registrado em 2026-10-23)

1. **Fuso dos KPIs antigos:** `lib/comercial/kpis.ts` (`monthRange` em UTC,
   `currentPeriod` na hora do processo) e `lib/dashboard/dateRange.ts`
   (`startOfDay` local do processo) cortam o mês às 21h de Brasília. O motor
   novo não herda isso; os KPIs atuais ficam como estão até o FIX.
2. **`SalesGoal`:** upsert sem transação com `assigneeId` nulo no índice único
   (duplo clique pode duplicar a meta do time — Q08 mede), exclusão definitiva
   e nenhuma trilha.
3. **Guard:** `/api/painel/crm/kpis` e `/api/painel/dashboard/comercial-kpis`
   usam só `requireAuth` — colaborador do espaço vê receita e ranking.
4. **Precifica:** `recurringRevenue` soma `price` de itens aceitos sem
   quantidade, desconto nem situação do serviço.

## Fechamento mensal e visão anual (GOALS.7)

- **Job:** `POST /api/cron/metas-fechamento` (`x-cron-secret` = `CRON_SECRET`),
  workflow N8N `docs/n8n/workflows/metas-fechamento.json` (dia 1, 05:00).
  Usa `monthsPendingClose` + adaptadores oficiais; grava
  `requiredTarget` / `realizedAtClose` / `closedAt` só onde `closedAt` é nulo
  (idempotente). Código: `lib/goals/close.ts`.
- **Visão anual:** `GET /api/painel/configuracoes/metas/[id]/ano` + gráfico em
  Configurações › Metas (expandir a meta). Snapshot nos fechados; live no
  corrente; target nos futuros. Divergência live × snapshot aparece à parte.

## Funil reverso (GOALS.8)

- Por **negócio** (não por proposta): lead → negócio com proposta → venda WON
  com proposta. Self-service sem proposta fica fora da taxa proposta→venda.
- Janela 90 dias; se amostra < 20/5, amplia para 180. Sem inventar taxa.
- Ticket médio em R$ ainda sem fonte (D3): meta em receita **não** vira vendas;
  a UI deixa isso explícito.
- Bloco no Dashboard (`FunnelHint`) quando há falta em `SALES_COUNT`.
  Código: `lib/goals/funnel.ts`, campo `funnel` do overview.

## Financeiro › Horas (GOALS.5)

- Faixa `HOURS_BILLABLE` / `BILLABLE_VALUE` na tela (`HoursGoalsStrip`).
- “Aguardando encerramento” = `TICKET_NOT_CLOSED` dos cards (`awaitingCloseSeconds`),
  **projetado**, nunca somado ao realizado.
- Migrar `REVENUE_RECEIVED` para `InvoiceReceipt` só quando o release 2 entrar;
  até lá, fallback `paidAt`.

## Meta da empresa (Feature-005, 2026-10-29)

- Escopo `space = "empresa"` (`COMPANY_GOAL_SPACE`, não é `SpaceId`): toda
  consulta filtra `space: scope.space`, então as listas de espaço nunca a
  alcançam, e o cookie nunca a escolhe.
- Só `REVENUE_RECEIVED` (`COMPANY_GOAL_METRICS`). Realizado e carteira =
  soma de `CONSOLIDATED_SPACE_IDS` pelo mesmo adaptador (`companyAware` em
  `catalog.ts`) — a meta da empresa e as dos espaços leem a mesma fonte.
- Independente das metas de cada espaço; início do ano próprio
  (`SpaceGoalYearConfig` com o mesmo sentinela); fechamento mensal na
  mesma rota de cron, numa passada extra.
- Administração: dono/Master, rotas de Configurações › Metas com
  `?escopo=empresa` (`requireGoalsAdminFor`). Leitura na visão da empresa
  (`GET /api/painel/financeiro/consolidado/metas`).

## E2E mínimo (GOALS.12)

- `e2e/metas-smoke.spec.ts`: dashboard sem sessão, API 401, cron 401/503.
- Fluxo autenticado completo (criar meta → progresso → fechamento) depende de
  credenciais de teste no ambiente — integração cobre o fechamento e o funil.

## Próximos passos (v2)

GOALS.9 sazonalidade manual → GOALS.10 segunda onda → GOALS.11 `SalesGoal` do
time → E2E autenticado completo. Alertas de meta ficam no FIX.11. Release 2
(`InvoiceReceipt`) desbloqueia parciais por data na receita.
