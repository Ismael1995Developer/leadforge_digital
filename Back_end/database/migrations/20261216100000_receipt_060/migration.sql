-- Feature-060.1 — recibo comercial de pagamento SaaS (um por cobrança paga).
-- Aditiva: tabela nova, só inserção. O snapshot é congelado na emissão; o
-- estado "estornado" nunca entra aqui (é derivado da cobrança ao renderizar).
CREATE TABLE "SaasReceipt" (
  "id" TEXT NOT NULL,
  "year" INTEGER NOT NULL,
  "seq" INTEGER NOT NULL,
  "number" TEXT NOT NULL,
  "chargeId" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasReceipt_seq_positive" CHECK ("seq" >= 1)
);
CREATE UNIQUE INDEX "SaasReceipt_number_key" ON "SaasReceipt"("number");
CREATE UNIQUE INDEX "SaasReceipt_year_seq_key" ON "SaasReceipt"("year","seq");
CREATE UNIQUE INDEX "SaasReceipt_chargeId_key" ON "SaasReceipt"("chargeId");
CREATE INDEX "SaasReceipt_organizationId_issuedAt_idx" ON "SaasReceipt"("organizationId","issuedAt");
ALTER TABLE "SaasReceipt" ADD CONSTRAINT "SaasReceipt_chargeId_fkey"
  FOREIGN KEY ("chargeId") REFERENCES "SaasCharge"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Só inserção: um recibo emitido não se edita nem se apaga.
CREATE TRIGGER saas_receipt_immutable
  BEFORE UPDATE OR DELETE ON "SaasReceipt"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_receipt_no_truncate
  BEFORE TRUNCATE ON "SaasReceipt"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();
