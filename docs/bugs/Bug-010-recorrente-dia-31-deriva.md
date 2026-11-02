# Bug-010 — Série recorrente do dia 31 fica presa no dia 28

| Campo       | Valor                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| Status      | Em análise (plano aguardando aprovação do dono)                        |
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

## 5. Correção proposta (aguarda aprovação)

1. Helper puro em `lib/shared/recurrence.ts`:
   `addMonthsOnDay(date, months, anchorDay)` — soma os meses e usa
   `min(anchorDay, último dia do mês)`. `addMonths` fica como está (outros
   usos).
2. Dia-âncora da série = dia do vencimento da **primeira** fatura do
   `recurringGroupId` (a de `createdAt` mais antigo, sem filtro de
   `deletedAt`/status, para não mudar se ela for excluída ou cancelada). Sem
   migration: lido dentro da transação do `spawnNextOccurrence`.
   Alternativa (decisão D2): coluna nova `recurrenceAnchorDay` nullable +
   backfill, evitando a consulta extra.
3. `spawnNextOccurrence`, a busca de idempotência e `materializeThroughYearEnd`
   passam a usar o mesmo cálculo. A busca de idempotência aceita também a
   data pela regra antiga, para não falhar fechado em séries cujo sucessor foi
   criado antes da correção.
4. "Adiar" (Bug-008) continua mudando só aquela ocorrência; o dia das
   seguintes vem da âncora.

Decisões do dono:

- **D1.** Série que já derivou (hoje no dia 28): a próxima ocorrência gerada
  volta ao dia original (31) — recomendado — ou mantém o 28?
- **D2.** Âncora lida da primeira fatura (sem migration, recomendado) ou
  coluna nova?
- **D3.** Faturas futuras **já materializadas** até dezembro com o dia
  errado: ficam como estão (recomendado; o dono ajusta à mão se quiser) ou
  script de reparo revisado, em etapa separada (`docs/bugs/README.md`,
  regra 5)?

Testes: unitário do helper (31/01 → 28/02 → 31/03, ano bissexto, cadência
trimestral do dia 31); integração da série dia 31 materializada até dezembro;
idempotência com sucessor legado no dia 28.

## 6. Alcance

- Contratos: renovação usa `addMonths(oldEndDate, …)`
  (`lib/contratos/repository.ts:1695`), mesmo padrão no fim de vigência;
  avaliar junto.
- Ciclo de vida SaaS: não afetado.

## 7. Andamento

| Data       | O que aconteceu                                 | PR |
| ---------- | ----------------------------------------------- | -- |
| 2026-11-02 | Análise e plano; nada implementado              |    |
