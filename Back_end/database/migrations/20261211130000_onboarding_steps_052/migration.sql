-- Feature-052.2 — passos de onboarding configuráveis e progresso.
-- Aditiva. A semente reproduz EXATAMENTE os 5 passos fixos de hoje do Flow
-- (mesma ordem, mesmos textos e links).
CREATE TABLE "SaasOnboardingStep" (
  "id" TEXT NOT NULL,
  "productKey" TEXT NOT NULL,
  "sortOrder" INTEGER NOT NULL DEFAULT 0,
  "title" TEXT NOT NULL,
  "description" TEXT,
  "href" TEXT NOT NULL,
  "factKey" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "SaasOnboardingStep_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaasOnboardingStep_productKey_factKey_key"
  ON "SaasOnboardingStep"("productKey", "factKey");
CREATE INDEX "SaasOnboardingStep_productKey_active_sortOrder_idx"
  ON "SaasOnboardingStep"("productKey", "active", "sortOrder");

CREATE TABLE "SaasOnboardingProgress" (
  "id" TEXT NOT NULL,
  "organizationId" TEXT NOT NULL,
  "stepId" TEXT NOT NULL,
  "firstDoneAt" TIMESTAMP(3),
  "snoozedUntil" TIMESTAMP(3),
  CONSTRAINT "SaasOnboardingProgress_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SaasOnboardingProgress_organizationId_stepId_key"
  ON "SaasOnboardingProgress"("organizationId", "stepId");

ALTER TABLE "SaasOnboardingProgress"
  ADD CONSTRAINT "SaasOnboardingProgress_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "SaasOrganization"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SaasOnboardingProgress"
  ADD CONSTRAINT "SaasOnboardingProgress_stepId_fkey"
  FOREIGN KEY ("stepId") REFERENCES "SaasOnboardingStep"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "SaasOnboardingStep"
  ("id","productKey","sortOrder","title","href","factKey","updatedAt") VALUES
  ('onb-flow-contact','leadforge_flow',10,'Cadastre o primeiro contato','/flow/contatos','flow.contact',CURRENT_TIMESTAMP),
  ('onb-flow-deal','leadforge_flow',20,'Crie o primeiro negócio no funil','/flow/crm','flow.deal',CURRENT_TIMESTAMP),
  ('onb-flow-task','leadforge_flow',30,'Crie uma tarefa','/flow/tarefas','flow.task',CURRENT_TIMESTAMP),
  ('onb-flow-file','leadforge_flow',40,'Envie um arquivo','/flow/arquivos','flow.file',CURRENT_TIMESTAMP),
  ('onb-flow-team','leadforge_flow',50,'Convide alguém da equipe','/flow/equipe','flow.team',CURRENT_TIMESTAMP)
ON CONFLICT DO NOTHING;
