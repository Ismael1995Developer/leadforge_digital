# Feature-008 — Farmácia, planejamento e sobra do mês no Financeiro Pessoal

| Campo        | Valor                                                                        |
| ------------ | ---------------------------------------------------------------------------- |
| Status       | Implementada (commit local, sem PR)                                          |
| Área         | Back_end + Front_End                                                         |
| Branch       | `feat/feature-008-planejamento-do-mes`                                       |
| Criado em    | 2026-11-01                                                                   |
| Responsável  | dono (pedido) / Claude (execução)                                            |
| Relacionados | Feature-007 (Gastos Variáveis), `lib/financeiro/stats.ts`, `FinanceiroPanel` |

## 1. Objetivo

1. Gastos Variáveis ganha a aba **Farmácia**.
2. **Falta pagar no mês** passa a somar o que ainda resta dos orçamentos dos
   Gastos Variáveis.
3. Card novo **Planejamento do mês**: tudo o que sai no mês (despesas, dívidas,
   investimentos e os orçamentos variáveis cheios).
4. Card novo **Saldo em caixa do mês**: o que sobra no fim do mês.

## 2. Escopo

- **Entra:** categoria e aba Farmácia no Particular; 3 números novos nos
  indicadores do Financeiro (só no espaço com Gastos Variáveis e com mês
  selecionado); 2 cards e o texto do "Falta pagar no mês".
- **Fica de fora:** outros espaços; dashboard do espaço; consolidação
  (Feature-005); Metas; reclassificar lançamentos antigos de "Saúde".

## 3. Fluxo atual

- `getFinanceStats` (`Back_end/src/lib/financeiro/stats.ts`) devolve
  `totalAPagar` = a pagar comum + Dívida + Investimentos, e `totalPago`.
- O gasto variável é um lançamento comum: o que já foi lançado já está em Pago
  ou A pagar. O orçamento fica em `FinanceBudget` e o resumo das abas sai de
  `getVariableExpenseTabs` (`orcamentos.ts`).
- `FinanceiroPanel.tsx` monta os cards com o que o backend devolve.
- Abas e modal de orçamentos leem `VARIABLE_EXPENSE_TABS`
  (`gastos-variaveis.ts`): uma aba nova ali aparece nas duas telas e no Zod do
  PUT de orçamentos.

## 4. O que já existe e será reutilizado

| Necessidade | Existente encontrado | Decisão |
| ----------- | -------------------- | ------- |
| Aba nova | `VARIABLE_EXPENSE_TABS` + categorias do `SpaceConfig` | estender |
| Saldo de cada orçamento no mês | `getVariableExpenseTabs` → `summary.remaining` | usar |
| Indicadores | `getFinanceStats` / `FinanceStats` | estender com 3 campos |
| Card | lista `kpis` do `FinanceiroPanel` | estender |

Nenhuma tabela, rota, componente ou dependência nova.

## 5. Arquitetura escolhida

- **Regra pura** em `gastos-variaveis.ts`: `variableBudgetRemaining(tabs)` =
  soma de `max(orçamento − gasto, 0)` das abas com orçamento.
- **`getFinanceStats`**: quando o espaço tem `showVariableExpenses` e há mês e
  ano no filtro, chama `getVariableExpenseTabs` e preenche os campos novos;
  nos demais casos eles vêm `null` e os cards não aparecem.
- **Tela:** só exibe; nenhuma conta no front.

## 6. Regras de negócio (definidas pelo dono em 2026-11-01)

1. **Orçamento restante** = Σ `max(orçamento − gasto, 0)` das abas com
   orçamento no mês. Aba sem orçamento soma 0. Com filtro de categoria, só a
   aba daquela categoria entra (outra categoria: 0).
2. **Falta pagar no mês** = a pagar comum + dívidas a pagar + investimentos a
   pagar + orçamento restante.
3. **Planejamento do mês** = Total pago no mês + Falta pagar no mês. Na
   prática: despesas do mês + dívidas + investimentos + o maior entre
   orçamento e gasto de cada aba variável (o gasto lançado não conta duas
   vezes; aba estourada conta o gasto real).
4. **Saldo em caixa do mês** = (recebido + a receber do mês, incluindo
   Dívida/Investimentos de entrada) − Planejamento do mês. Pode ser negativo
   (vermelho).
5. Sem mês selecionado ("no período"), nada muda: os campos novos vêm `null` e
   o "Falta pagar no período" segue sem orçamento.
6. O "Saldo de caixa" acumulado que já existe (dashboard) não muda.

## 7. Dados e migrations

Nenhuma. "Farmácia" é texto de categoria; lançamentos existentes intactos.

## 8. Segurança

- Guard e escopo: os do `GET /financeiro` atual (`requireFinance("read")`,
  tenant + espaço ativo); `getVariableExpenseTabs` já filtra tenant, espaço e
  sensíveis.
- Os números novos não embutem remuneração além do que `totalPago`/
  `totalAPagar` já embutem com o mesmo corte de `canSeeSensitive`.
- Dinheiro: só leitura e exibição; nada grava.

## 8.1 UX/UI e performance

- Cards novos no mesmo grid, com texto curto explicando a conta.
- Uma consulta a mais (o `groupBy` das abas + orçamentos) só no Particular com
  mês selecionado.

## 9. Etapas de entrega

| Etapa | Objetivo | Arquivos prováveis | Risco | Critério de aceite |
| ----- | -------- | ------------------ | ----- | ------------------ |
| 008.1 | Aba e categoria Farmácia | `spaces/config.ts`, `gastos-variaveis.ts` (+ testes) | baixo | aba aparece, orçamento aceita Farmácia |
| 008.2 | Backend: orçamento restante, planejamento, sobra | `gastos-variaveis.ts`, `stats.ts`, `types.ts` (+ testes) | médio (número exibido) | unitário da regra + integração no `leadforge_test` |
| 008.3 | Tela: cards e texto | `FinanceiroPanel.tsx` (+ teste) | baixo | teste do painel + navegador |
| 008.4 | Validação e entrega | — | — | `make check` verde |

## 10. Validação

- **Unitário:** `variableBudgetRemaining` (sem orçamento, dentro, estourado,
  filtro de categoria).
- **Integração:** mês com despesa fixa, dívida, investimento, gasto variável
  pago e orçamento: confere Falta pagar, Planejamento e Saldo; outro espaço
  recebe `null`; sem mês, `null`.
- **Tela:** `FinanceiroPanel.test.tsx` com os cards novos.
- **Navegador:** build + start no `leadforge_test`, conferir com os números do
  print do dono (Alimentação 1.700,00 − 63,32 = +1.636,68 no Falta pagar).

## 11. Riscos e pontos em aberto

- O working tree tem a correção do Bug-008 sem commit
  (`fix/bug-008-adiar-duplica-recorrente`); antes de abrir a branch desta
  feature ela é commitada ou guardada em stash.

## 12. Andamento

| Data | Etapa | Entregue | PR | Observação |
| ---- | ----- | -------- | -- | ---------- |
| 2026-11-01 | — | auditoria, decisões do dono e plano | — | aguardando aprovação |
| 2026-11-01 | — | plano aprovado pelo dono | — | — |
| 2026-11-01 | 008.1 | Categoria e aba Farmácia (`spaces/config.ts`, `VARIABLE_EXPENSE_TABS`); contrato agora com 6 abas | — | Abas, modal de orçamentos e Zod do PUT leem a mesma lista: nada mais mudou |
| 2026-11-01 | 008.2 | `variableBudgetRemaining` e `computeMonthPlanning` (regra pura); `getFinanceStats` devolve `planejamentoMes` e soma o restante ao `totalAPagar` | — | `./orcamentos` por import dinâmico (ele importa `monthRangeUTC` de `stats.ts`). Integração `stats.planejamento-mes` confere a conta direta (4.140,00) |
| 2026-11-01 | 008.3 | Cards "Planejamento do mês" e "Saldo em caixa do mês" no fim da grade; texto do "Falta pagar no mês" | — | Navegador (`next start` :3100 + Nest :4100 no `leadforge_test`, dez/2026): Falta pagar 6.061,67, Planejamento 7.037,53, Saldo 4.035,91, iguais à conta à mão; sem mês, os cards somem; aba Farmácia com orçamento e limites. Dados e admin temporário apagados |
| 2026-11-02 | 008.4 | `make check` completo verde (estático, unitários, schema, integração serial, build) | — | Push e PR bloqueados pelo modo automático; aguardam o dono |
