# Feature-080 — Fim de série recorrente

| Campo        | Valor |
| ------------ | ----- |
| Status       | Implementada no código |
| Área         | Back_end / Front_End / database |
| Branch       | `feat/feature-080-fim-de-serie` (sobre a do Bug-051) |
| Criado em    | 2027-01-02 |
| Responsável  | proprietário / agente |
| Relacionados | Bug-051 (idempotência da recorrência) |

## 1. Objetivo

Uma cobrança recorrente só parava sendo cancelada à mão. Agora ela pode terminar
numa data ou depois de um número de parcelas.

## 2. Escopo

- **Entra:** fim por data ou por parcelas em série do Financeiro, na tela e na API.
- **Fica de fora:** série do ciclo de vida do cliente (encerra pelo próprio ciclo),
  cancelamento automático de títulos além do fim, cadência no formulário.

## 3. O que já existe e será reutilizado

Não há tabela de série: cadência e grupo já são copiados por ocorrência em
`Invoice`, e o fim segue o mesmo modelo. A escolha do próximo mês continua em
`recurrence-coverage.ts`.

## 4. Regras de negócio

- O motor obedece só a `recurrenceEndDate`: nada vence depois dela. O dia do fim
  ainda vale.
- O número de parcelas conta a primeira e vira data no servidor: o último dia do
  mês da última parcela. Mês coberto por lançamento à parte conta como parcela.
- Data e parcelas se excluem; as duas exigem recorrência.
- Editar o fim em uma ocorrência vale para a série inteira. `null` tira o fim.
  Trocar a cadência refaz a conta das parcelas.
- Títulos que já existiam depois do novo fim **não são cancelados**: a resposta
  (`occurrencesAfterEnd`) e a tela informam quantos são.
- Ao chegar ao fim, a última ocorrência não é marcada como já continuada. Estender
  ou tirar o fim retoma a série quando o ciclo dessa ocorrência chega.

## 5. Dados e migration

`20270106100000_invoice_recurrence_end_080`: duas colunas opcionais em `Invoice`,
sem backfill. Séries existentes seguem sem fim.

## 6. Segurança

Nenhuma rota nova. Os campos entram nas travas de fatura cancelada, de fechamento
por horas e do ciclo de vida, e na auditoria.

## 7. Validação

`recurrence-end.test.ts`, `repository.recurrence-end.integration.test.ts` e
`InvoiceForm.test.tsx`.

## 8. Andamento

| Data | Entregue | Observação |
| ---- | -------- | ---------- |
| 2027-01-02 | Implementação e testes | Depende do merge do Bug-051 |
