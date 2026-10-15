-- Taxa por PROJETO (M2): novo escopo e FK em BillableRate. Aditiva.
-- Rollback: o código ignora o escopo PROJECT; coluna e índice podem ficar
-- (valor de enum não é removido pelo Postgres sem recriar o tipo).

ALTER TYPE "BillableRateScope" ADD VALUE 'PROJECT';

ALTER TABLE "BillableRate" ADD COLUMN "projectPlanId" TEXT;

ALTER TABLE "BillableRate"
  ADD CONSTRAINT "BillableRate_projectPlanId_fkey"
  FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE INDEX "BillableRate_project_rate_idx"
  ON "BillableRate" ("tenantId", "space", "scope", "projectPlanId", "effectiveFrom");
