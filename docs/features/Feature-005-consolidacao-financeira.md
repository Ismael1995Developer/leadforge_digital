# Feature-005 — Consolidação financeira e meta da empresa

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Implementada (sem commit)                                             |
| Área         | Back_end / Front_End / database                                       |
| Branch       | `feat/feature-005-consolidacao-financeira`                            |
| Criado em    | 2026-10-29                                                            |
| Responsável  | dono / agente                                                         |
| Relacionados | `docs/metas.md`, `docs/financeiro-horas.md`, `docs/architecture.md` ("Tenant e space", "Acesso delegado ao Financeiro"), Feature-002 |

## 1. Objetivo

O espaço LeadForge Digital (`marketing`) passa a ser o painel financeiro e de
metas da empresa: mostra receita, despesa, resultado, pendências e horas
somando LeadForge, MyFamily e Ultratech, no total e por espaço, e uma meta
global em R$. Nenhum registro dos outros espaços é movido, duplicado ou
alterado — cada espaço continua operando sozinho, com as próprias metas.

## 2. Escopo

- **Entra:** lista fixa de espaços consolidados; capacidade `CONSOLIDATED`
  para IA; guard próprio; serviço de agregação por consulta; endpoint Nest;
  meta da empresa (`REVENUE_RECEIVED`) com fechamento mensal; página
  consolidada; seção "Meta da empresa" em Configurações › Metas.
- **Fica de fora:** "opção B" de 2026-10-08 (receita da MyFamily lançada na
  LeadForge) — **substituída** por esta feature; trimestre/quadrimestre no
  Financeiro (segue só nas metas); multi-tenant e cron multi-tenant;
  `InvoiceReceipt`; meta consolidada de horas ou valor faturável.

## 3. Fluxo atual

- Espaço é a coluna `space String` de cada model; ids em
  `Back_end/src/lib/spaces/config.ts` (`SPACE_IDS` :31; `marketing` :220,
  `solar` :280, `myfamily` :355, `particular` :414). Espaço ativo pelo cookie
  `lf_space`, validado em `getActiveSpaceId()` (`spaces/server.ts:72`).
- O lançamento é a `Invoice` (`schema.prisma`, RECEIVABLE/PAYABLE;
  PENDING/PAID/CANCELLED; parcial = PENDING com `paidAmount`). Pagar muda a
  mesma linha (`financeiro/repository.ts` `markPaid`;
  `cobranca/repository.ts` `settleInvoiceFromApprovedPayment`). Nenhuma
  agregação soma `Payment`.
- Horas: `TaskTimeEntry` → `BillingRun` → `Invoice` no espaço do fechamento
  (`faturamento-horas/repository.ts` `invoiceBillingRun`). `run-finance.ts`
  separa EXPECTED / TO_INVOICE / INVOICED.
- Propostas nunca entram no Financeiro; a receita nasce como Invoice no
  aceite/assinatura.
- Indicadores: `getFinanceStats` (`financeiro/stats.ts`, competência por
  `dueDate`, espaço lido do cookie); metas por caixa (`paidAt`) em
  `goals/adapters.ts` `revenueReceivedAdapter`.
- Permissão do Financeiro por espaço: `requireFinance`
  (`financeiro/authz.ts`) = papel (dono/Master/admin) ou `FinanceAccessGrant`
  READ/WRITE/SENSITIVE por espaço, concedida no `FinanceAccessPanel.tsx`.
- Metas: `Goal @@unique([tenantId, space, year, metric])`, presas a um
  espaço; fechamento pelo cron `metas-fechamento`. Não há meta da empresa.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Totais por espaço | `getFinanceStats` | Estender: `FinanceScope.space?` opcional; sem ele, segue o cookie |
| Receita recebida (caixa) | `revenueReceivedAdapter`, `getPortfolio` | Usar por espaço e somar |
| Horas e valor a faturar | adaptadores `HOURS_BILLABLE` / `BILLABLE_VALUE`, `GoalRun` | Usar por espaço (rótulo "previsto") |
| Períodos, fechamento, snapshot | `periods.ts`, `period.ts`, `close.ts`, `buildGoalProgress`, `getGoalYearView` | Usar no escopo da empresa |
| Guard dono/Master, trilha de recusa | `getAdminAccess` / `requireTenantAdmin` (`tenant/ownership.ts`), recusa do `requireFinance` | Usar |
| Concessão para IA | `FinanceAccessGrant`, `setFinanceGrants`, `FinanceAccessPanel` | Estender com `CONSOLIDATED` |
| Interface | `PanelPage`, `Card`, `Kpi` (`panel/Dashboard.tsx`, repetido em `FinanceDashboard`), `GoalCard`, `GoalYearChart`, `GoalStatusBadge` | Usar; `Kpi` vai para `panel/shared` |

## 5. Arquitetura escolhida

- **Onde cada parte mora:** regra em `Back_end/src/lib/financeiro/`
  (`consolidated.ts`) e `Back_end/src/lib/goals/`; borda HTTP no controller
  Nest do Financeiro (`/api/painel/financeiro` já está no Nest); configuração
  da meta nas rotas Next existentes de `configuracoes/metas`; telas em
  `Front_End/src/components/panel/financeiro/consolidado/`.
- **Stack:** TypeScript; NestJS (endpoint), Next.js (tela e rotas de metas),
  Prisma (só um valor novo de enum).
- **Peças novas:** `consolidated.ts` (não há agregação entre espaços no
  Financeiro — a única leitura multi-espaço existente é do sino e do
  WhatsApp, sem dinheiro); `requireConsolidatedFinance` (nenhum guard atual
  expressa "dono/Master ou IA com concessão própria"); valor de enum
  `CONSOLIDATED`; página consolidada.
- **Alternativas descartadas:** gravar lançamentos espelho na LeadForge
  (duplica dinheiro, quebra o "não migrar"); liberar por READ nos três
  espaços (admin operacional entraria, contra a decisão do dono); tabela nova
  de meta da empresa (duplica `Goal`; o sentinela de espaço reaproveita
  motor, histórico e fechamento); coluna `space` nula em `Goal` (quebra o
  `@@unique`).

## 6. Regras de negócio

1. Espaços consolidados: `marketing`, `solar`, `myfamily` (flag
   `includeInCompanyConsolidation` em `SpaceConfig`). `particular` nunca.
   Hub: `marketing` (`companyHub`).
2. Consolidado = soma do que cada espaço já mostra; o valor de cada espaço é
   igual ao da tela Financeiro daquele espaço no mesmo critério.
3. Previsto (horas a faturar), faturado (RECEIVABLE não cancelado com
   vencimento no período — competência) e recebido (`paidAt` no período —
   caixa) aparecem separados e nunca se somam entre si.
4. Proposta não é receita; `Payment` e `BillingRun` não entram na soma.
5. Somente leitura: o consolidado não grava nada em nenhum espaço.
6. Acesso: dono da conta ou Master por sessão; IA (`User.kind = AI`) pela
   chave com `FinanceAccessGrant` `CONSOLIDATED` ativa no espaço hub.
   Admin operacional e colaboradores, nunca — nem com leitura em todos os
   espaços.
7. A IA recebe os agregados sem a folha (`canSeeSensitive = false`,
   `partial`).
8. Meta da empresa: métrica `REVENUE_RECEIVED`, realizado = soma do
   realizado dos espaços consolidados na mesma janela; independente das
   metas de cada espaço.

## 7. Dados e migrations

- Migration aditiva única: `ALTER TYPE "FinanceGrantCapability" ADD VALUE
  'CONSOLIDATED'`.
- Meta da empresa usa a coluna `space` existente com o valor sentinela
  `empresa` em `Goal`, `GoalRevision` e `SpaceGoalYearConfig` — sem coluna
  nova.
- Nenhum registro existente é alterado; soft delete e snapshots intocados.

## 8. Segurança

- **Guard:** `requireConsolidatedFinance` em toda leitura consolidada;
  recusa gravada na trilha, como no `requireFinance`.
- **Papel:** matriz testada (dono ✓, Master ✓, admin ✗, colaborador com READ
  nos três ✗, IA com `CONSOLIDATED` ✓, IA sem ou revogada ✗).
- **Tenant:** `tenantId` sempre do guard; consulta com `tenantId` +
  `space IN` lista fixa; espaço pedido pelo cliente só filtra dentro dela.
- **Espaço:** `particular` fora por ausência de flag e por teste.
- **Zod:** query `month`, `year`, `spaces` validada no `validation.ts`.
- **Concessão:** `CONSOLIDATED` só para `kind = AI`, só no hub, só pelo
  dono/Master, auditada.
- **Dados financeiros:** só agregados; nenhuma lista de lançamentos de outro
  espaço sai pelo consolidado.
- **Idempotência / transação / concorrência:** não se aplica (só leitura),
  exceto a concessão, que reusa a transação de `setFinanceGrants`.
- **Secrets / logs:** não se aplica; nenhum payload financeiro em log.
- **Lacuna registrada:** SEC-002 (2FA opcional para o dono) — o consolidado
  não amplia o que o dono já acessa.

## 8.1 UX/UI e performance

- Página consolidada com `PanelPage`: visão geral (receita prevista,
  faturada e recebida, despesas, resultado, pendentes, meta e % atingido),
  tabela por espaço, evolução mensal, comparativo com o período anterior,
  filtros de período (mês/ano) e de espaço. Estados: carregando, vazio,
  erro, parcial.
- Link no `FinanceiroPanel` só no hub e só com acesso (`canViewConsolidated`
  vindo do backend).
- 1366 e 390 px; foco e contraste conforme `docs/padroes-ux-ui.md`.
- Performance: consultas por espaço em `Promise.all`; `EXPLAIN` no
  `leadforge_test`; índice `[tenantId, space, type, paidAt]` só se o plano
  pedir (migration aditiva à parte).

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 005.0 | Plano, índice e branch | `docs/features/` | baixo | Doc em execução |
| 005.1 | Flags de espaço, `CONSOLIDATED` (migration), `requireConsolidatedFinance`, validação da concessão, caixa no `FinanceAccessPanel` | `spaces/config.ts`, `financeiro/authz.ts`, `access-grants.ts`, `schema.prisma`, `FinanceAccessPanel.tsx` | médio (permissão) | Matriz de acesso verde; concessão a humano ou fora do hub recusada |
| 005.2 | `FinanceScope.space?`, `consolidated.ts`, endpoint Nest | `financeiro/types.ts`, `stats.ts`, `consolidated.ts`, `financeiro.controller.ts` | médio (cálculo) | Paridade por espaço; soma = Σ; sem duplicidade; proposta, cancelada, Particular e outro tenant fora |
| 005.3 | Meta da empresa (sentinela, adaptador somado, ano-config, cron, rotas `scope=company`) | `lib/goals/*`, `cron.controller.ts`, rotas `configuracoes/metas` | médio | Realizado = Σ dos espaços; metas de espaço inalteradas |
| 005.4 | Página consolidada, seção da meta, extração do `Kpi` | `components/panel/financeiro/consolidado/*`, `GoalsSettings.tsx`, `panel/shared/Kpi.tsx` | baixo | Estados tratados; visto no navegador |
| 005.5 | Validação com dados fictícios, permissões, `make check` | — | baixo | Gate verde; seed removido |

## 10. Validação

- Unitários: `combineConsolidated`, matriz do guard, validação da concessão,
  adaptador somado da meta.
- Integração (`leadforge_test`): faturas nos três espaços + Particular +
  outro tenant, parcial, `Payment` aprovado, `BillingRun` faturado, proposta
  aceita com recorrência; paridade, sem duplicidade, fechamento da meta.
- Navegador: como dono e como admin (link ausente, API 403).
- Gate: testes focados por etapa; `make check` antes de commit/PR.

## 11. Riscos e pontos em aberto

- O mesmo dinheiro lançado à mão em dois espaços seria contado duas vezes:
  regra documentada — com a opção B substituída, nada da MyFamily é relançado
  na LeadForge.
- Competência × caixa podem divergir no mesmo período: rótulos explícitos.
- Sentinela `empresa` em listagens de metas sem filtro de espaço: auditar
  na 005.3.
- `ADD VALUE` de enum não se desfaz facilmente: inofensivo sem concessão.

Decisões do dono (2026-10-29): acesso só dono/Master e IA com concessão
própria; espaços LeadForge + MyFamily + Ultratech; opção B substituída; meta
global em Receita recebida.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-10-29 | 005.0 | Plano aprovado, índice e branch | — | — |
| 2026-10-30 | 005.1 | Flags `includeInCompanyConsolidation`/`companyHub` + `CONSOLIDATED_SPACE_IDS`/`COMPANY_HUB_SPACE`; migration `20261029120000_finance_grant_consolidated`; `requireConsolidatedFinance` e `canViewConsolidatedFinance`; `assertConsolidatedGrantAllowed`; caixa no `FinanceAccessPanel` (DTO `consolidatedAllowed`) | — | Testes: `authz.consolidated.test.ts`, `access-grants.test.ts`, `access-grants.consolidated.integration.test.ts`; estático verde. Visto no navegador fica para a 005.5. O comentário de `authz.grants.test.ts` cita uma integração `route.acesso-delegado` que não existe no repositório (registrado, não corrigido aqui) |
| 2026-10-30 | 005.2 | `consolidated.ts` (`getConsolidatedFinance`, puras `previousPeriod`/`resolveConsolidatedSpaces`/`toFigures`/`sumFigures`); `GET /api/painel/financeiro/consolidado` (Nest, `consolidatedQuerySchema`); `canViewConsolidated` no GET do Financeiro | — | **Desvio:** em vez de `FinanceScope.space?`, `getFinanceStats` ganhou um 3º parâmetro `opts.space` — o `FinanceScope` desce para as gravações do repositório, que ignorariam o campo e fariam parecer que aceitam outro espaço. Testes: `consolidated.test.ts`, `consolidated.integration.test.ts` (paridade, Payment/BillingRun sem duplicar, parcial, caixa × competência, Particular/outro tenant/cancelado/proposta fora, nada gravado); contrato 401 da rota nova |
| 2026-10-30 | 005.3 | `COMPANY_GOAL_SPACE`/`COMPANY_GOAL_METRICS` e `is*InScope` em `metrics-meta.ts`; `companyAware` no catálogo (REVENUE_RECEIVED soma `CONSOLIDATED_SPACE_IDS`, realizado e carteira); `assertScope` de `repository`/`year-config` e `overview` pelo escopo; `requireCompanyGoalsAdmin`/`requireGoalsAdminFor` e `?escopo=empresa` nas 7 rotas de Configurações › Metas (query schemas aceitam `escopo`); passada da empresa no cron `metas-fechamento`; `GET /api/painel/financeiro/consolidado/metas` (`getConsolidatedGoals`) | — | Auditoria do sentinela: toda consulta de `Goal`/`GoalMonth`/`SpaceGoalYearConfig` já filtra `space: scope.space` — nenhuma listagem de espaço alcança a meta da empresa. Testes: `goals/company.integration.test.ts` (soma, só receita, isolamento das listas, fechamento com snapshot, config de ano própria); goals + financeiro + rotas + cron: 46 arquivos verdes. Mensagem para espaço inexistente passou de "Espaço inválido." para "Metas não estão disponíveis neste espaço." |
| 2026-10-30 | 005.4 | Página `/dashboard/financeiro/consolidado` (`ConsolidatedFinanceView`: visão geral, tabela por espaço, comparativo com o período anterior, meta da empresa com `GoalCard` + `GoalYearChart`, filtros de período e espaço, estados carregando/vazio/erro/parcial); atalho "Visão da empresa" no `FinanceiroPanel`; card "Meta da empresa" em Configurações (`GoalsSettings scope="company"`, contexto `GoalsScopeContext` leva `?escopo=empresa` às URLs) | — | **Desvios:** `Kpi` não foi extraído — já é exportado por `panel/Dashboard.tsx` e importado por outros dois painéis; reaproveitado como está. A página não importa módulo de servidor (regra de `test/architecture.test.ts`): o acesso é só pelo guard da API, e a tela mostra a recusa. Visto no navegador (`next build`/`start` :3100 + Nest :4100 no `leadforge_test`, dados e usuários temporários já removidos): dono vê atalho, números e meta; admin operacional não vê o atalho e recebe 403; 1366 e 390 px sem rolagem horizontal. Observado e não alterado: o eixo Y do `GoalYearChart` corta os rótulos de valores grandes (componente existente) |
| 2026-10-30 | 005.5 | `make check` completo verde no `leadforge_test` (estático, unitários, schema/migrations/drift, integração serial, build) — 1009 s | — | Sem commit, push nem PR: aguardando o pedido do dono |
