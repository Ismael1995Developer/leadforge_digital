-- 5B.2.3 — Apuração do custo por PROVIDER (generaliza a do Bolten, 4D.2).
-- Aditiva: duas colunas nuláveis, backfill e um índice. Nenhuma linha é
-- apagada e nenhum valor congelado (previsto/real) é tocado.

-- Snapshot da chave do provider no registry (ex.: 'BOLTEN', 'POSTIZ').
ALTER TABLE "ExternalAddonCostAccrual" ADD COLUMN "provider" TEXT;

-- Teto do plano congelado no fechamento (MONTHLY_FIXED_WITH_CAPACITY):
-- reconstrói a capacidade ociosa (overhead) de uma competência fechada.
ALTER TABLE "ExternalAddonCostAccrual" ADD COLUMN "capacityUnitsSnapshot" INTEGER;

-- Até aqui só a apuração do Bolten gravava linhas (4D.2).
UPDATE "ExternalAddonCostAccrual" SET "provider" = 'BOLTEN' WHERE "provider" IS NULL;

-- Fechamento, lock e conciliação passam a ser por competência + provider.
CREATE INDEX "ExternalAddonCostAccrual_tenantId_space_competence_provider_idx"
  ON "ExternalAddonCostAccrual"("tenantId", "space", "competence", "provider");
