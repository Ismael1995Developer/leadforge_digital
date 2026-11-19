-- Feature-047.2 — comissão de afiliado POR COBRANÇA paga (mensalidade).
--
-- Antes: uma comissão por vínculo (`attributionId` único), só da 1ª cobrança.
-- Agora: uma por (vínculo, cobrança), até o fim da campanha do afiliado.
-- Em etapas (CLAUDE.md, migration destrutiva): adiciona → preenche → nova
-- chave única → só então remove a antiga. Comissões gravadas são preservadas
-- (sem recálculo): ganham a cobrança do vínculo e contam como 1 mensalidade.

-- 1) colunas novas (nulas/padrão)
ALTER TABLE "SaasAffiliateCommission"
  ADD COLUMN "chargeId" TEXT,
  ADD COLUMN "monthsCovered" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "installmentFrom" INTEGER NOT NULL DEFAULT 1;

-- 2) preenche a cobrança das comissões existentes a partir do vínculo
UPDATE "SaasAffiliateCommission" c
SET "chargeId" = a."chargeId"
FROM "SaasReferralAttribution" a
WHERE a."id" = c."attributionId" AND c."chargeId" IS NULL;

-- 3) nova chave única (vínculo, cobrança): o replay do webhook não duplica
CREATE UNIQUE INDEX "SaasAffiliateCommission_attributionId_chargeId_key"
  ON "SaasAffiliateCommission"("attributionId", "chargeId");

-- 4) só agora a chave antiga (uma por vínculo) sai
DROP INDEX "SaasAffiliateCommission_attributionId_key";

ALTER TABLE "SaasAffiliateCommission"
  ADD CONSTRAINT "SaasAffiliateCommission_months_check"
    CHECK ("monthsCovered" >= 1 AND "installmentFrom" >= 1);
