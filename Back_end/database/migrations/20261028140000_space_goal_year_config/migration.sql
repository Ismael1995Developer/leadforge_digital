-- Metas: início do ano operacional por espaço (`SpaceGoalYearConfig`) e
-- revisão `ACTIVE_FROM_CHANGED` quando o início redistribui metas existentes.
-- Aditiva: cria enum value + tabela; nenhum backfill (ausente = mês 1).
--
-- Rollback: DROP TABLE "SpaceGoalYearConfig";
-- ALTER TYPE "GoalRevisionKind" — valores de enum Postgres não removem fácil;
-- manter o valor órfão ou restaurar backup.

-- AlterEnum
ALTER TYPE "GoalRevisionKind" ADD VALUE 'ACTIVE_FROM_CHANGED';

-- CreateTable
CREATE TABLE "SpaceGoalYearConfig" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "activeFromMonth" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SpaceGoalYearConfig_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SpaceGoalYearConfig_tenantId_space_idx" ON "SpaceGoalYearConfig"("tenantId", "space");

-- CreateIndex
CREATE UNIQUE INDEX "SpaceGoalYearConfig_tenantId_space_year_key" ON "SpaceGoalYearConfig"("tenantId", "space", "year");

-- CHECKs de faixa (Prisma não os modela; migrate diff não os remove).
ALTER TABLE "SpaceGoalYearConfig"
  ADD CONSTRAINT "SpaceGoalYearConfig_year_range"
  CHECK ("year" >= 2000 AND "year" <= 2100);

ALTER TABLE "SpaceGoalYearConfig"
  ADD CONSTRAINT "SpaceGoalYearConfig_activeFromMonth_range"
  CHECK ("activeFromMonth" >= 1 AND "activeFromMonth" <= 12);
