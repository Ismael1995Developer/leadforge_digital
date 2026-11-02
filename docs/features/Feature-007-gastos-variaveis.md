# Feature-007 — Gastos Variáveis no espaço Particular

| Campo        | Valor                                                                 |
| ------------ | --------------------------------------------------------------------- |
| Status       | Em execução                                                           |
| Área         | Back_end + Front_End + database                                       |
| Branch       | `feat/feature-007-gastos-variaveis`                                   |
| Criado em    | 2026-10-30 (auditoria e decisões); gravado aqui em 2026-11-01         |
| Responsável  | dono (pedido) / Claude (execução)                                     |
| Relacionados | Feature-005 (consolidação financeira), Feature-006 (SEC-008), `lib/financeiro/dashboard.ts` |

## 1. Objetivo

O espaço Particular ganha a seção **Gastos Variáveis**, com 5 abas: Alimentação /
Mercado, Gasolina, Lazer, Lanches e Marketplace / Compras. Cada aba mostra os
gastos do mês daquela categoria, o orçamento, o saldo e quanto ainda dá para
gastar por dia e por semana, com alerta quando o orçamento estoura.

Os gastos são os mesmos lançamentos do Financeiro Pessoal: lançar, editar ou
excluir numa tela reflete na outra, porque as duas leem o mesmo registro.

## 2. Escopo

- **Entra:** 3 categorias novas no Particular; orçamento por mês e categoria;
  consulta da aba (totais das 5 abas + lançamentos da aba); página própria no
  menu; botão "Orçamentos" no Financeiro Pessoal; filtro de mês na listagem.
- **Fica de fora:** Metas/GOALS; o painel "Gastos por categoria" do dashboard;
  os outros espaços; reclassificar lançamentos antigos de "Transporte".

## 3. Fluxo atual

- Lançamento é `Invoice` de saída, com `category` em texto livre,
  `paymentMethod`, exclusão lógica, trilha de auditoria e permissões
  (`requireFinance`, `canDeleteInvoice`, filtro de sensíveis em
  `lib/financeiro/sensitive.ts`).
- Categorias do Particular: `Back_end/src/lib/spaces/config.ts` (só
  "Alimentação" e "Lazer" das 5 abas existem).
- `listInvoices` (`lib/financeiro/repository.ts`) filtra categoria no servidor,
  mas não o mês: o mês é filtrado na tela (`FinanceiroPanel.tsx`).
- Rotas: `Back_end/src/financeiro/financeiro.controller.ts`
  (`api/painel/financeiro`, com `GET :id` depois das coleções).

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Gasto | `Invoice` de saída | usar; nenhuma tabela de gasto nova |
| Total por categoria | critério de `gastosPorCategoria` (`lib/financeiro/dashboard.ts`) | usar o mesmo critério (vencimento no mês, sem cancelada) |
| Limites do mês | `monthRangeUTC` / `dueDateRangeFilter` (`lib/financeiro/stats.ts`) | usar |
| Orçamento por categoria | nenhum; `lib/goals` não tem dimensão de categoria e está desligado no Particular | não serve → tabela nova só de configuração |
| Padrão de tabela de orçamento | `AdBudget` | seguir os nomes |
| Criar/editar/excluir/pagar | rotas atuais do Financeiro | usar; nenhuma rota nova grava lançamento |
| Formulário | `InvoiceForm.tsx` | estender (`defaultCategory`, `defaultStatus`) |
| Modal editar/excluir | embutido no `FinanceiroPanel.tsx` | extrair para `InvoiceEditModal.tsx` |
| Abas | tablist à mão de `relatorios/RelatoriosView.tsx` | seguir o padrão (não há `Tabs` em `ui`) |
| Indicadores | `Kpi` de `panel/Dashboard.tsx` | usar |
| Barra de progresso | cópias locais (ex.: `planejamentos/ProjetoPlanoCard.tsx`) | extrair `panel/shared/ProgressBar.tsx` (2º domínio) |
| Valor em moeda | `CurrencyField` | usar |
| Rota de página | `dashboard/planejamento/page.tsx` | seguir o padrão |

## 5. Arquitetura escolhida

- **Regra pura:** `Back_end/src/lib/financeiro/gastos-variaveis.ts` (abas,
  herança de orçamento, resumo do mês).
- **Persistência do orçamento:** `Back_end/src/lib/financeiro/orcamentos.ts`.
- **Borda:** 3 rotas no `financeiro.controller.ts`, antes de `GET :id`.
- **Tela:** rota `dashboard/gastos-variaveis`, `GastosVariaveisView.tsx`,
  `OrcamentosModal.tsx`, `InvoiceEditModal.tsx` (extraído), `panel/shared/ProgressBar.tsx`
  (extraído).
- **Ligação por espaço:** flag `showVariableExpenses` no `SpaceConfig`, `true`
  só no `particular`.
- **Alternativas descartadas:** orçamento dentro de Metas (sem dimensão de
  categoria, desligado no Particular); filtro de mês só na tela (o total
  precisa vir do backend).

## 6. Regras de negócio

1. As abas Alimentação / Mercado e Lazer usam as categorias já existentes
   "Alimentação" e "Lazer"; o histórico fica intacto. Novas: "Gasolina",
   "Lanches", "Marketplace / Compras". "Transporte" não muda.
2. Mês sem orçamento **repete o último valor definido**; um registro com valor
   nulo interrompe a repetição ("sem orçamento a partir daqui").
3. Total gasto = saídas da categoria com vencimento no mês, pagas e a pagar,
   sem as canceladas.
4. Limites: no mês atual, `daysLeft` conta de hoje ao fim do mês (hoje
   incluído); `diário = max(saldo, 0) / daysLeft`; `semanal = diário ×
   min(7, daysLeft)`. Mês futuro usa todos os dias; mês passado não tem limite.
   Sem orçamento, só o total.
5. Todos os números (total, saldo, percentual, limites, estouro) saem do
   backend; a tela não calcula.

## 7. Dados e migrations

Migration aditiva, uma tabela nova, nenhuma existente alterada:

```prisma
model FinanceBudget {
  id          String   @id @default(cuid())
  tenantId    String   @default("leadforge")
  space       String
  year        Int
  month       Int
  category    String
  amount      Decimal? @db.Decimal(10, 2) // null = sem orçamento a partir deste mês
  updatedById String?
  createdAt   DateTime @default(now())
  updatedAt   DateTime @updatedAt

  @@unique([tenantId, space, year, month, category])
  @@index([tenantId, space, category])
}
```

Lançamentos existentes não mudam; contagem de `Invoice` por espaço conferida
antes e depois no `leadforge_test`. No `leadforge_dev`, só com backup e
`migrate deploy`.

## 8. Segurança

- **Guard:** `requireFinance("read")` nas leituras, `requireFinance("write")`
  no PUT; o DELETE segue `canDeleteInvoice` das rotas atuais.
- **Tenant e espaço:** leitura e escrita filtram `tenantId` + espaço ativo; o
  espaço sem `showVariableExpenses` recebe 404.
- **Zod:** PUT valida `{year, month, items:[{category, amount|null}]}`, valor
  ≥ 0, categoria entre as das abas.
- **Sensíveis:** os lançamentos da aba passam pelo filtro de sensíveis.
- **Idempotência/transação:** upsert do orçamento em transação, pela chave
  única; repetir o PUT dá o mesmo estado.
- **Auditoria:** mudança de orçamento registrada na trilha do Financeiro.
- **Rota pública, segredo, webhook, dinheiro de cliente:** não se aplica.

## 8.1 UX/UI e performance

- Página com estados carregando, vazio ("nenhum gasto neste mês"), erro e
  sucesso; aba na URL (`?aba=gasolina`); ponto vermelho na aba que estourou;
  barra com `role="alert"` quando estoura; exclusão com confirmação.
- Totais das 5 abas num único `groupBy`; lançamentos só da aba aberta e do mês,
  cobertos pelo índice existente de `Invoice`.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 007.1 | Backend: flag, categorias, orçamento, consulta da aba, filtro de mês | `spaces/config.ts`, `schema.prisma` + migration, `lib/financeiro/gastos-variaveis.ts`, `orcamentos.ts`, `types.ts`, `validation.ts`, `repository.ts`, `financeiro.controller.ts` | médio (migration, ordem de rotas) | unitários + integração + contrato verdes |
| 007.2 | Financeiro Pessoal: `InvoiceForm` com padrões, `InvoiceEditModal` extraído, `OrcamentosModal` | `InvoiceForm.tsx`, `FinanceiroPanel.tsx`, `InvoiceEditModal.tsx`, `OrcamentosModal.tsx` | médio (regressão no painel) | `FinanceiroPanel.test.tsx` verde, comportamento idêntico |
| 007.3 | Página Gastos Variáveis, menu, atalho, `ProgressBar` | `dashboard/gastos-variaveis/page.tsx`, `GastosVariaveisView.tsx`, `PanelShell.tsx`, `CommandPalette.tsx`, `panel/shared/ProgressBar.tsx`, `docs/padroes-de-reuso.md` | baixo | teste do alerta de estouro; roteiro no navegador |
| 007.4 | Validação e entrega | — | — | `make check` verde; roteiro no navegador |

## 10. Validação

- **Unitários:** `gastos-variaveis` (meio do mês, último dia, mês passado, mês
  futuro, sem orçamento, estouro, herança, `null` interrompendo); schema Zod do PUT.
- **Integração (`leadforge_test`):** upsert idempotente; orçamento do Particular
  invisível em outro espaço e outro tenant; categoria fora das abas recusada.
- **Contrato:** gasto criado por `POST /financeiro` aparece na aba e no
  `GET /financeiro`; edição e exclusão refletem nas duas; marketing recebe 404;
  sem escrita recebe 403 no PUT.
- **Tela:** `FinanceiroPanel.test.tsx` verde; teste do `GastosVariaveisView`
  cobre o alerta.
- **Navegador:** build + start no `leadforge_test` com admin temporário e
  Playwright: lançar R$ 150 de Gasolina, ver no Financeiro, editar lá, ver na
  aba, excluir, definir orçamento, estourar, ver o alerta.
- `make check` completo uma vez no fim.

## 11. Riscos e pontos em aberto

- Ordem das rotas no Nest: as novas ficam antes de `GET :id` (ver Bug-006).
- Pendência herdada da Feature-006: marcar SEC-008 como resolvida (PR
  #500/#501), num commit `docs` separado neste PR.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-10-30 | — | auditoria e decisões do dono | — | pausada para o Bug-005 |
| 2026-11-01 | — | plano gravado; branch criada da `main` com #503 | — | — |
| 2026-11-01 | 007.1 | Flag `showVariableExpenses` e 3 categorias no Particular; `FinanceBudget` + migration `20261101120000_finance_budget` (aplicada no `leadforge_test`, `migrate diff` vazio); `gastos-variaveis.ts` (abas, herança, resumo); `orcamentos.ts`; filtro de mês no `listInvoices`; `GET gastos-variaveis`, `GET`/`PUT orcamentos` | — | 294 testes da pasta do Financeiro + contrato autenticado (8) verdes; typecheck verde. Desvio: os testes de integração do repositório foram feitos pelo contrato com sessão real (idempotência, tenant, espaço, 403, 404); o 400 de categoria fora das abas é do Zod. A trilha do orçamento grava os valores (é configuração, não remuneração). Sem commit |
| 2026-11-01 | SEC-008 | Marcada como resolvida (PR #500, #501) no padrão de segurança e no andamento da Feature-006 | — | Pendência herdada |
| 2026-11-01 | 007.1 | Commit e push (`780292ed`, docs `5fcca15e`) | — | `make check` verde (5.199 unitários, 3.565 integração, build). 1ª tentativa caiu no `prisma generate` (EPERM passageiro na DLL) |
| 2026-11-01 | 007.2 | `InvoiceForm` com `defaultCategory`/`defaultStatus`; `InvoiceEditModal` extraído do `FinanceiroPanel` (comportamento igual, testes antigos verdes); `OrcamentosModal`; botão "Orçamentos" e atalho "Gastos Variáveis" no Financeiro Pessoal | — | Desvio: "sem orçamento" é o campo vazio, sem caixa à parte; o modal envia só as linhas alteradas, para salvar sem mexer não fixar no mês o valor herdado |
| 2026-11-01 | 007.3 | Rota `dashboard/gastos-variaveis`, item no menu e na paleta, `GastosVariaveisView`, `ProgressBar` | — | Desvio: `ProgressBar` foi para `panel/shared/` (regra do catálogo para o 2º domínio), não `ui/`; o Planejamento usa a peça com o mesmo rótulo. Navegador (Next 3100 + Nest 4100 no `leadforge_test`, Playwright): lançar, ver e editar no Financeiro, ver na aba, orçar, estourar, excluir — tudo ok, sem erro de console/API. Achado e corrigido: `sr-only` em área rolável alargava a página no celular (629 px → 390 px) |
| 2026-11-01 | 007.3B | Página sem `spaces/server` (trava `test/architecture.test.ts`: páginas novas não importam módulo de servidor) | — | O `make check` pegou: a página copiava o Planejamento (legado da lista). Agora segue o padrão da consolidada: a API decide acesso (404 fora do Particular, a tela mostra a recusa e trava as ações) e devolve `space`; a tela usa `getSpace` puro. Navegador repetido, tudo ok |
| 2026-11-01 | 007.2/3 | Telas sobre a `main` com #504 (007.1) e #505 (Bug-007); `migration` do orçamento aplicada no `leadforge_dev` (backup antes); dono conferiu no localhost | — | `make check`: estático, unitários e schema ok; integração 3.564/3.565 — flake de carga em `propostas/repository.send-email` teste 7 (5,6 s × limite 5 s; percorre 5 status), fora desta entrega, isolado 30/30 três vezes; fase de build rodada à parte e ok |
