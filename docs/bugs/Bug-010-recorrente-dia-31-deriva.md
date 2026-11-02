# Bug-010 — Série recorrente do dia 31 fica presa no dia 28

| Campo       | Valor                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| Status      | Corrigido no código                                                    |
| Gravidade   | S3                                                                     |
| Tipo        | Defeito antigo                                                         |
| Área        | Back_end                                                               |
| Branch      | `fix/bug-010-recorrente-dia-31`                                        |
| Aberto em   | 2026-11-02                                                             |
| Relacionado | #410 (virada de ano), Bug-008 (Adiar), auditoria do PR 4C (2026-10-14) |

## 1. Relato

Encontrado em análise de código, sem relato de usuário. Vale para contas a
pagar e a receber do motor genérico do Financeiro (`recurring: true`, sem
`recurrenceManagedBy`), em qualquer espaço.

Esperado: lançamento mensal com vencimento em 31/01 vence em 28/02 (último dia
de fevereiro) e **volta** a 31/03, 30/04, 31/05…

Acontece: 31/01 → 28/02 → 28/03 → 28/04 → … para sempre. O mesmo vale para o
dia 30 e 29 (fevereiro puxa para 28/29 e a série não volta).

## 2. Reprodução

Pela aritmética, sem banco: `addMonths(addMonths(31/01, 1), 1)` = 28/03,
enquanto `addMonths(31/01, 2)` = 31/03. O teste de integração entra junto
com a correção (série semeada em 31/01 → cron → vencimentos esperados).

## 3. Evidências

| Verificação | Resultado |
| ----------- | --------- |
| `addMonths` (`lib/shared/recurrence.ts:8`) | Corta o dia no último do mês alvo — correto para um passo, mas perde o dia original |
| `spawnNextOccurrence` (`lib/financeiro/repository.ts:863`) | Próximo vencimento = `addMonths(fresh.dueDate, cadência)`: parte do vencimento **anterior**, já cortado |
| Idempotência (`repository.ts:918`) | Procura o sucessor pela mesma conta; tem de mudar junto, senão falha fechado |
| `materializeThroughYearEnd` (`repository.ts:970`) | Mesmo cálculo para decidir se ainda cabe no ano |
| Ciclo de vida SaaS (`lib/ciclo-vida/recorrencia.ts:61`) | **Já correto**: `nominalDueDate(âncora, cadência, k)` sempre parte da âncora |

## 4. Causa raiz

Cada ocorrência é calculada a partir da ocorrência anterior, não do dia
original da série. Depois do primeiro mês curto o dia original se perde.

## 5. Correção

Decisões do dono (2026-11-02): **D1** série que já derivou volta ao dia
original; **D2** dia lido da primeira fatura da série, sem migration; **D3**
faturas futuras já materializadas com o dia errado ficam como estão (ajuste
à mão, se preciso).

1. `nextRecurringDueDate(anterior, meses, diaDaSérie)` em
   `lib/shared/recurrence.ts`. Se a ocorrência anterior está abaixo do dia da
   série **e no 28–30**, foi corte de fim de mês (ou deriva da regra antiga):
   volta ao dia da série. Qualquer outro dia foi escolhido à mão e continua
   ditando as seguintes — o comportamento que já existia ao editar o
   vencimento de uma parcela. Sem dia da série (lançamento antigo sem
   `recurringGroupId`), regra antiga.
2. `seriesAnchorDay` (`lib/financeiro/repository.ts`): dia do vencimento da
   fatura do grupo criada primeiro (`createdAt`, sem filtrar excluída ou
   cancelada), lido na transação do `spawnNextOccurrence`.
3. `spawnNextOccurrence` cria com a regra nova; a busca de idempotência aceita
   a data nova **ou** a antiga, para não falhar fechado em sucessor criado
   antes da correção. `materializeThroughYearEnd`/`advanceDueSeries` seguem
   com `addMonths` só para decidir o ano — o mês é o mesmo nas duas regras.

Limite conhecido: se a **primeira** fatura da série foi adiada de 31/01 para
28/02, o dia da série vira 28.

Testes:

- `lib/shared/recurrence.test.ts` (novo, 6 casos): 31 → 28/02 → 31/03, dia 30
  e 29, bissexto, deriva voltando, trimestral, dia escolhido à mão, sem
  âncora. Antes: `nextRecurringDueDate is not a function`.
- `repository.recurrence-year-rollover.integration.test.ts`: expectativas
  antigas (`…28`) trocadas pelas novas; casos novos "série que já derivou
  volta ao 31" (falhava: `expected '2026-12-28' to be '2026-12-31'`) e
  "parcela mudada à mão continua ditando" (já passava; garante que não muda).
  27 testes de recorrência verdes, rodando em série.

## 6. Alcance

- Contratos: renovação usa `addMonths(oldEndDate, …)`
  (`lib/contratos/repository.ts:1695`), mesmo padrão no fim de vigência;
  avaliar junto.
- Ciclo de vida SaaS: não afetado.

## 7. Andamento

| Data       | O que aconteceu                                 | PR |
| ---------- | ----------------------------------------------- | -- |
| 2026-11-02 | Análise e plano; nada implementado              |    |
| 2026-11-02 | D1–D3 decididos pelo dono; correção e testes    |    |
