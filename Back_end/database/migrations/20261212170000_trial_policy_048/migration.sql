-- Feature-048.1 — política de período de teste por produto + motivo da isenção.
-- Aditiva: tabela nova (só inserção) e uma coluna nula.
CREATE TABLE "SaasTrialPolicy" (
  "id" TEXT NOT NULL,
  "seq" SERIAL NOT NULL,
  "productId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "durationDays" INTEGER,
  "actorUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "effectiveFrom" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SaasTrialPolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasTrialPolicy_days_range" CHECK ("durationDays" IS NULL OR ("durationDays" >= 1 AND "durationDays" <= 90)),
  CONSTRAINT "SaasTrialPolicy_reason_len" CHECK (length(btrim("reason")) >= 10),
  CONSTRAINT "SaasTrialPolicy_actor_not_blank" CHECK (length("actorUserId") > 0)
);
CREATE UNIQUE INDEX "SaasTrialPolicy_seq_key" ON "SaasTrialPolicy"("seq");
CREATE INDEX "SaasTrialPolicy_productId_seq_idx" ON "SaasTrialPolicy"("productId","seq");
ALTER TABLE "SaasTrialPolicy" ADD CONSTRAINT "SaasTrialPolicy_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "SaasProduct"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Só inserção: o histórico da política não se edita nem se apaga.
CREATE TRIGGER saas_trial_policy_immutable
  BEFORE UPDATE OR DELETE ON "SaasTrialPolicy"
  FOR EACH ROW EXECUTE FUNCTION saas_ledger_reject_mutation();
CREATE TRIGGER saas_trial_policy_no_truncate
  BEFORE TRUNCATE ON "SaasTrialPolicy"
  FOR EACH STATEMENT EXECUTE FUNCTION saas_ledger_reject_mutation();

ALTER TABLE "SaasPackageAssignment" ADD COLUMN "reason" TEXT;
