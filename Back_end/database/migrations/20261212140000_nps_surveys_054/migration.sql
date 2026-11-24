-- Feature-054.1 — pesquisas NPS/CSAT configuráveis. Aditiva: tabela nova e
-- colunas com padrão; nada da pesquisa trimestral antiga muda.
CREATE TABLE "SaasSurvey" (
  "id" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "trigger" TEXT NOT NULL,
  "question" TEXT NOT NULL,
  "minDaysBetween" INTEGER NOT NULL DEFAULT 30,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaasSurvey_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "SaasSurvey_kind_check" CHECK ("kind" IN ('NPS','CSAT')),
  CONSTRAINT "SaasSurvey_trigger_check" CHECK ("trigger" IN ('QUARTERLY','AFTER_ONBOARDING','AFTER_SUPPORT'))
);
CREATE UNIQUE INDEX "SaasSurvey_productKey_kind_trigger_key" ON "SaasSurvey"("productKey","kind","trigger");

ALTER TABLE "SaasNpsResponse"
  ADD COLUMN "surveyId" TEXT,
  ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'NPS',
  ADD COLUMN "trigger" TEXT NOT NULL DEFAULT 'QUARTERLY',
  ADD COLUMN "productKey" TEXT,
  ADD COLUMN "packageCode" TEXT;
CREATE INDEX "SaasNpsResponse_productKey_createdAt_idx" ON "SaasNpsResponse"("productKey","createdAt");

-- As respostas antigas vieram só do Flow. O plano NÃO é inferido (fica nulo):
-- o plano de hoje não é o plano da época.
UPDATE "SaasNpsResponse" SET "productKey" = 'leadforge_flow' WHERE "productKey" IS NULL;

-- Pesquisa trimestral do LegisPro, ligada de início.
INSERT INTO "SaasSurvey" ("id","productKey","kind","trigger","question","minDaysBetween","updatedAt")
VALUES ('srv-lp-nps-q','erp_juridico','NPS','QUARTERLY',
  'De 0 a 10, o quanto você recomendaria o LegisPro a um colega?',90,CURRENT_TIMESTAMP);
