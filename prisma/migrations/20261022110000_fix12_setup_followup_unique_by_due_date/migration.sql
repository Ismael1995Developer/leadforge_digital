-- FIX.12: o setup parcelado (plano v2) e o saldo da entrada em parcelas geram
-- VÁRIAS cobranças não iniciais por proposta. A unicidade deixa de ser "uma por
-- proposta" e passa a ser "uma por proposta e vencimento": cada parcela tem
-- vencimento próprio (cadência >= 1 mês), então replay/corrida de criação
-- continua barrada pelo banco sem impedir as parcelas legítimas.
--
-- Substitui o índice da migration anterior (20261022100000), que ainda não foi
-- aplicada em produção; criada à parte porque migration aplicada nunca é editada.
-- Aditiva; nenhum dado alterado.
--
-- Rollback: DROP INDEX "Invoice_setup_followup_active_key"; e recriar
-- "Invoice_setup_balance_active_key" como em 20261022100000.

DROP INDEX IF EXISTS "Invoice_setup_balance_active_key";

CREATE UNIQUE INDEX "Invoice_setup_followup_active_key"
  ON "Invoice" ("tenantId", "space", "proposalId", "dueDate")
  WHERE "lineType" = 'SETUP' AND "isInitialCharge" = false
    AND "proposalId" IS NOT NULL AND "recurring" = false
    AND "deletedAt" IS NULL AND "status" <> 'CANCELLED';
