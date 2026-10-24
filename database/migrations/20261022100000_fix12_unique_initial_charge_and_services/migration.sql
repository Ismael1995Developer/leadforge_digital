-- FIX.12: unicidade no banco para (a) a cobrança inicial/saldo de uma proposta
-- e (b) o serviço contratado, que antes dependiam só de checagem em código.
-- Aditiva: nenhuma coluna nova, nenhum dado alterado. Índices PARCIAIS (Prisma
-- não os expressa no schema; o schema.prisma permanece igual, como em
-- 20260821100000_jornada_finance_base).
--
-- PRÉ-REQUISITO: database/sql/fix12-duplicidades.sql (somente leitura) deve
-- devolver ZERO linhas. Se houver duplicata, a criação do índice FALHA e nada é
-- aplicado — resolver a duplicata (soft delete) é decisão do dono.
--
-- Rollback: DROP INDEX de cada um dos cinco índices abaixo.

-- (a) Uma cobrança inicial ativa por proposta (e linha). Cancelada/excluída não conta.
CREATE UNIQUE INDEX "Invoice_initial_charge_active_key"
  ON "Invoice" ("tenantId", "space", "proposalId", "lineType")
  WHERE "isInitialCharge" = true AND "proposalId" IS NOT NULL
    AND "recurring" = false AND "deletedAt" IS NULL AND "status" <> 'CANCELLED';

-- (a2) Um saldo (setup não inicial e não recorrente) ativo por proposta.
CREATE UNIQUE INDEX "Invoice_setup_balance_active_key"
  ON "Invoice" ("tenantId", "space", "proposalId")
  WHERE "lineType" = 'SETUP' AND "isInitialCharge" = false
    AND "proposalId" IS NOT NULL AND "recurring" = false
    AND "deletedAt" IS NULL AND "status" <> 'CANCELLED';

-- (b) Serviço contratado: por contrato + serviço.
CREATE UNIQUE INDEX "ContractedService_contract_service_active_key"
  ON "ContractedService" ("tenantId", "space", "contractId", "serviceId")
  WHERE "contractId" IS NOT NULL AND "deletedAt" IS NULL;

-- (b2) Por proposta + serviço, quando não há contrato (avulso).
CREATE UNIQUE INDEX "ContractedService_proposal_service_active_key"
  ON "ContractedService" ("tenantId", "space", "proposalId", "serviceId")
  WHERE "contractId" IS NULL AND "proposalId" IS NOT NULL AND "deletedAt" IS NULL;

-- (b3) Por paymentReference (checkout público / ciclo de vida).
CREATE UNIQUE INDEX "ContractedService_payment_reference_active_key"
  ON "ContractedService" ("tenantId", "paymentReference")
  WHERE "paymentReference" IS NOT NULL AND "deletedAt" IS NULL;
