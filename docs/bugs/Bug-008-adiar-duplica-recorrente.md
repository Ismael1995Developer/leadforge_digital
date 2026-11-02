# Bug-008 — "Adiar" numa série recorrente duplica as ocorrências seguintes

| Campo       | Valor                                                                  |
| ----------- | ---------------------------------------------------------------------- |
| Status      | Corrigido no código                                                    |
| Gravidade   | S2                                                                     |
| Tipo        | Defeito antigo                                                         |
| Área        | Back_end                                                               |
| Branch      | `fix/bug-008-adiar-duplica-recorrente`                                 |
| Aberto em   | 2026-11-01                                                             |
| Relacionado | commit `b32bbf8b` (introduziu), auditoria do PR 4C (2026-10-14), #410  |

## 1. Relato

Encontrado em análise geral do código, sem relato de usuário. A auditoria do
PR 4C (2026-10-14) já tinha anotado "`postponeInvoice` zera
`recurringSpawned` (pode duplicar o sucessor)" sem abrir correção.

Esperado: adiar um lançamento recorrente ("não vai ser paga este mês", no
formulário do lançamento) empurra só aquele vencimento para o mês seguinte.
Acontecia: na rodada seguinte do cron `financeiro-recorrentes` (ou no botão
"Gerar recorrentes"), todas as ocorrências seguintes da série eram criadas de
novo, em dobro, até dezembro. Vale para qualquer espaço e para contas a pagar
e a receber do motor genérico. Séries do ciclo de vida SaaS
(`recurrenceManagedBy`) não são afetadas: o "Adiar" já é bloqueado nelas.

## 2. Reprodução

`Back_end/src/lib/financeiro/repository.postpone-recurring.integration.test.ts`:
série mensal semeada em 10/03/2026, cron de março materializa março a
dezembro (10 faturas), adia a de março, cron de abril.

```
antes:  expected [ '2026-04-10', '2026-04-10', …(16) ]   → 8 faturas a mais (maio a dezembro em dobro)
depois: ✓ 2 testes
```

## 3. Evidências

| Verificação                                                     | Resultado                                     |
| --------------------------------------------------------------- | --------------------------------------------- |
| Teste de reprodução antes da correção                           | falha: 18 faturas em vez de 10                |
| Mesmo teste depois                                              | passa                                         |
| Adiar a cauda (sem sucessora)                                   | série continua a partir dela, sem duplicar    |
| Suítes vizinhas (recorrência, virada de ano, spawn, pagamento, ciclo de vida, contrato da API) | 104 testes verdes |

## 4. Causa raiz

`postponeInvoice` (`Back_end/src/lib/financeiro/repository.ts`) gravava
`recurringSpawned: false` em qualquer lançamento. Toda série genérica já nasce
materializada até 31/12 (`materializeThroughYearEnd`), então uma fatura do
meio da série já tem a sucessora, e `recurringSpawned: true` é o que impede o
motor de gerá-la de novo. Zerado o campo, a fatura adiada (vencimento no mês
seguinte, ainda `PENDING`) volta a ser selecionada por
`generateRecurringInvoices` e `advanceDueSeries` → `materializeThroughYearEnd`
recria cada mês até dezembro.

## 5. Correção

`postponeInvoice` deixa de alterar `recurringSpawned`. A fatura que já gerou a
sucessora continua marcada; a cauda continua `false` e a série segue dela, como
antes. Comentários de `postponeInvoice` e de `lifecycle-series-invoice.ts`
atualizados: o bloqueio do "Adiar" nas séries do ciclo de vida continua, pelo
motivo que ainda vale (o vencimento decide a posição da próxima fatura).

## 6. Alcance

- Código irmão: nenhum outro ponto zera `recurringSpawned` de um lançamento
  existente (`rg recurringSpawned` em `Back_end/src`).
- Dados: o defeito existe desde 2026-07-06. Se alguém adiou uma recorrente do
  meio de uma série e o cron rodou no mês seguinte, há duplicatas gravadas. A
  conferência abaixo é só leitura; reparo (cancelar com motivo, nunca apagar)
  é etapa separada com aprovação do dono.

```sql
-- Séries com mais de uma fatura viva no mesmo vencimento (só leitura).
-- 2 linhas no mês da adiada são esperadas; repetição nos meses seguintes é o bug.
SELECT "tenantId", space, "recurringGroupId", "dueDate"::date, count(*)
FROM "Invoice"
WHERE "recurringGroupId" IS NOT NULL AND "deletedAt" IS NULL
  AND status <> 'CANCELLED'
GROUP BY 1, 2, 3, 4
HAVING count(*) > 1
ORDER BY 3, 4;
```

## 7. Andamento

| Data       | O que aconteceu                                               | PR |
| ---------- | ------------------------------------------------------------- | -- |
| 2026-11-01 | Reproduzido por teste de integração, corrigido no código      |    |
