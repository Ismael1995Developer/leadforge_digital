-- Evolução ProjectPlan: definição BACKLOG, planejamento técnico, fees Beta/Garantia,
-- aprovação do planejamento (distinta de ProjectPlanStatus.APPROVED), riscos e dependências.
-- Aditivo. Defaults seguros para projetos legacy.

-- Task: caminho crítico simples
ALTER TABLE "Task" ADD COLUMN IF NOT EXISTS "isCritical" BOOLEAN NOT NULL DEFAULT false;

-- Enums
DO $$ BEGIN
  CREATE TYPE "ProjectPlanningApprovalStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'CHANGES_REQUESTED');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProjectPlanRiskLevel" AS ENUM ('LOW', 'LOW_MEDIUM', 'MEDIUM', 'MEDIUM_HIGH', 'HIGH');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ProjectPlanDependencyType" AS ENUM ('TOOL', 'ACCESS', 'EXTERNAL_SERVICE', 'PEOPLE', 'INFRASTRUCTURE', 'OTHER');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

-- ProjectPlan: campos de definição / planejamento / fees
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "problemStatement" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "description" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "scopeIn" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "scopeOut" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "executionStrategy" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "initialEstimateMinutes" INTEGER;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "qaPlan" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "criticalPathSummary" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "betaActive" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "betaDays" INTEGER;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "betaMonitoringFeeCents" INTEGER;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "betaEndsAt" TIMESTAMP(3);
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "warrantyDays" INTEGER;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "extendedWarrantyFeeCents" INTEGER;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "planningRevision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "projectConclusion" TEXT;
ALTER TABLE "ProjectPlan" ADD COLUMN IF NOT EXISTS "planningApprovalStatus" "ProjectPlanningApprovalStatus" NOT NULL DEFAULT 'DRAFT';

-- Riscos
CREATE TABLE IF NOT EXISTS "ProjectPlanRisk" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
  "space" TEXT NOT NULL,
  "projectPlanId" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "probability" "ProjectPlanRiskLevel" NOT NULL,
  "impact" "ProjectPlanRiskLevel" NOT NULL,
  "mitigation" TEXT,
  "contingencyPlan" TEXT,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "ProjectPlanRisk_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ProjectPlanRisk_tenantId_space_projectPlanId_idx"
  ON "ProjectPlanRisk"("tenantId", "space", "projectPlanId");

ALTER TABLE "ProjectPlanRisk" DROP CONSTRAINT IF EXISTS "ProjectPlanRisk_projectPlanId_fkey";
ALTER TABLE "ProjectPlanRisk"
  ADD CONSTRAINT "ProjectPlanRisk_projectPlanId_fkey"
  FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Dependências
CREATE TABLE IF NOT EXISTS "ProjectPlanDependency" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
  "space" TEXT NOT NULL,
  "projectPlanId" TEXT NOT NULL,
  "type" "ProjectPlanDependencyType" NOT NULL DEFAULT 'OTHER',
  "name" TEXT NOT NULL,
  "description" TEXT,
  "critical" BOOLEAN NOT NULL DEFAULT false,
  "position" INTEGER NOT NULL DEFAULT 0,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  CONSTRAINT "ProjectPlanDependency_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ProjectPlanDependency_tenantId_space_projectPlanId_idx"
  ON "ProjectPlanDependency"("tenantId", "space", "projectPlanId");

ALTER TABLE "ProjectPlanDependency" DROP CONSTRAINT IF EXISTS "ProjectPlanDependency_projectPlanId_fkey";
ALTER TABLE "ProjectPlanDependency"
  ADD CONSTRAINT "ProjectPlanDependency_projectPlanId_fkey"
  FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

-- Aprovações do planejamento
CREATE TABLE IF NOT EXISTS "ProjectPlanningApproval" (
  "id" TEXT NOT NULL,
  "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
  "space" TEXT NOT NULL,
  "projectPlanId" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "status" "ProjectPlanningApprovalStatus" NOT NULL DEFAULT 'PENDING',
  "snapshot" JSONB,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "requestedById" TEXT,
  "respondedAt" TIMESTAMP(3),
  "clientComment" TEXT,
  "internalRelease" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "ProjectPlanningApproval_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "ProjectPlanningApproval_tenantId_space_projectPlanId_idx"
  ON "ProjectPlanningApproval"("tenantId", "space", "projectPlanId");
CREATE INDEX IF NOT EXISTS "ProjectPlanningApproval_projectPlanId_revision_idx"
  ON "ProjectPlanningApproval"("projectPlanId", "revision");

ALTER TABLE "ProjectPlanningApproval" DROP CONSTRAINT IF EXISTS "ProjectPlanningApproval_projectPlanId_fkey";
ALTER TABLE "ProjectPlanningApproval"
  ADD CONSTRAINT "ProjectPlanningApproval_projectPlanId_fkey"
  FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE IF NOT EXISTS "ProjectPlanningApprovalToken" (
  "id" TEXT NOT NULL,
  "approvalId" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "usedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProjectPlanningApprovalToken_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectPlanningApprovalToken_tokenHash_key"
  ON "ProjectPlanningApprovalToken"("tokenHash");
CREATE INDEX IF NOT EXISTS "ProjectPlanningApprovalToken_approvalId_idx"
  ON "ProjectPlanningApprovalToken"("approvalId");

ALTER TABLE "ProjectPlanningApprovalToken" DROP CONSTRAINT IF EXISTS "ProjectPlanningApprovalToken_approvalId_fkey";
ALTER TABLE "ProjectPlanningApprovalToken"
  ADD CONSTRAINT "ProjectPlanningApprovalToken_approvalId_fkey"
  FOREIGN KEY ("approvalId") REFERENCES "ProjectPlanningApproval"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;
