# Feature-081 — Exclusão de lançamento por chave, com concessão própria

| Campo        | Valor |
| ------------ | ----- |
| Status       | Implementada no código; **merge só com aprovação explícita do proprietário** |
| Área         | Back_end / Front_End / database |
| Branch       | `feat/feature-081-delete-por-chave` |
| Criado em    | 2027-01-02 |
| Responsável  | proprietário / agente |
| Relacionados | `docs/agentes-ia-api.md`, decisão de 2026-10-08 (concessões do Financeiro) |

## 1. Objetivo

O agente financeiro cancela uma duplicata, mas não consegue tirá-la da lista. Esta
feature permite a exclusão lógica pela chave, com uma permissão separada, dada pelo
dono por agente e por espaço.

**Muda uma regra de permissão:** desde 2026-10-08 a chave nunca excluía.

## 2. Escopo

- **Entra:** capacidade `DELETE`, a rota `DELETE /api/painel/financeiro/:id` por
  chave, a opção no painel e a auditoria.
- **Fica de fora:** conceder a permissão a alguém (o dono faz no painel, depois
  do deploy), exclusão em lote, exclusão por login (não muda).

## 3. Fluxo

`requireFinance("delete", { apiKey: true })` → `assertCanDeleteInvoice` →
`deleteCancelledInvoiceByKey` (chave) ou `softDeleteInvoice` (login, como antes).

## 4. Regras de negócio

- `DELETE` exige `READ`, é só para agente de IA e não vem com `WRITE`.
- Só exclui lançamento `CANCELLED` com `paidAt`, `paidAmount` e `paymentId`
  vazios. A condição está no próprio `UPDATE`, então um pagamento simultâneo vence.
- Fechamento por horas, recorrência do ciclo de vida e custo conciliado do Bolten
  seguem bloqueados.
- Salário e pró-labore sem `SENSITIVE` respondem 404: precisa das duas concessões.

## 5. Dados e migration

`20270106110000_finance_grant_delete_081`: só `ADD VALUE 'DELETE'` no enum. Não
concede nada. O valor não sai do enum num rollback, mas fica sem uso.

## 6. Segurança

- Só o dono ou Master concede (`requireOwnerScope`); a chave não concede a si mesma.
- Sucesso e recusa vão para a trilha: agente, id da chave, espaço, id do
  lançamento e resultado. Nunca a chave, o hash, valor ou descrição.
- Espaço e tenant vêm da chave e da concessão; id de outro espaço responde 404.

## 7. Validação

`delete-por-chave.contract.integration.test.ts`, `authz.delete.test.ts` e
`FinanceAccessPanel.test.tsx`.

## 8. Andamento

| Data | Entregue | Observação |
| ---- | -------- | ---------- |
| 2027-01-02 | Implementação e testes | Aguarda aprovação do proprietário para o merge |
