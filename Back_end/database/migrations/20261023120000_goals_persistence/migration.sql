-- GOALS.2: persistência das metas (docs/metas.md). Meta anual por tenant +
-- espaço + ano + métrica (`Goal`), 12 metas mensais originais (`GoalMonth`) e
-- a trilha autoritativa append-only (`GoalRevision`).
-- Aditiva: só cria tipos, tabelas, índices e chaves. Nenhuma tabela existente
-- é alterada; sem backfill (nenhuma meta nasce sozinha).
-- Os CHECKs de faixa no fim vivem só aqui: o Prisma não os representa no
-- schema, e o `migrate diff` não tenta removê-los.
--
-- Rollback: DROP TABLE "GoalRevision"; DROP TABLE "GoalMonth";
-- DROP TABLE "Goal"; DROP TYPE "GoalRevisionKind"; DROP TYPE "GoalDistribution";
-- DROP TYPE "GoalMetric"; (nenhum código anterior lê essas tabelas).

-- CreateEnum
CREATE TYPE "GoalMetric" AS ENUM ('REVENUE_RECEIVED', 'SALES_COUNT', 'NEW_LEADS', 'PROPOSALS_SENT', 'HOURS_BILLABLE', 'BILLABLE_VALUE');

-- CreateEnum
CREATE TYPE "GoalDistribution" AS ENUM ('UNIFORM', 'MANUAL');

-- CreateEnum
CREATE TYPE "GoalRevisionKind" AS ENUM ('CREATED', 'TARGET_CHANGED', 'DISTRIBUTION_CHANGED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "Goal" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "metric" "GoalMetric" NOT NULL,
    "annualTarget" INTEGER NOT NULL,
    "distribution" "GoalDistribution" NOT NULL DEFAULT 'UNIFORM',
    "version" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Goal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoalMonth" (
    "id" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "month" INTEGER NOT NULL,
    "weightBps" INTEGER NOT NULL,
    "target" INTEGER NOT NULL,
    "requiredTarget" INTEGER,
    "realizedAtClose" INTEGER,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "GoalMonth_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GoalRevision" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "goalId" TEXT NOT NULL,
    "changedById" TEXT,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "kind" "GoalRevisionKind" NOT NULL,
    "changes" JSONB NOT NULL,
    "reason" TEXT,

    CONSTRAINT "GoalRevision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Goal_tenantId_space_archivedAt_idx" ON "Goal"("tenantId", "space", "archivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "Goal_tenantId_space_year_metric_key" ON "Goal"("tenantId", "space", "year", "metric");

-- CreateIndex
CREATE UNIQUE INDEX "GoalMonth_goalId_month_key" ON "GoalMonth"("goalId", "month");

-- CreateIndex
CREATE INDEX "GoalRevision_goalId_changedAt_idx" ON "GoalRevision"("goalId", "changedAt");

-- CreateIndex
CREATE INDEX "GoalRevision_tenantId_space_changedAt_idx" ON "GoalRevision"("tenantId", "space", "changedAt");

-- AddForeignKey
ALTER TABLE "GoalMonth" ADD CONSTRAINT "GoalMonth_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GoalRevision" ADD CONSTRAINT "GoalRevision_goalId_fkey" FOREIGN KEY ("goalId") REFERENCES "Goal"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Faixas que o código já valida, garantidas também no banco.
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_year_range_check" CHECK ("year" BETWEEN 2000 AND 2100);
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_annualTarget_nonnegative_check" CHECK ("annualTarget" >= 0);
ALTER TABLE "Goal" ADD CONSTRAINT "Goal_version_positive_check" CHECK ("version" >= 1);
ALTER TABLE "GoalMonth" ADD CONSTRAINT "GoalMonth_month_range_check" CHECK ("month" BETWEEN 1 AND 12);
ALTER TABLE "GoalMonth" ADD CONSTRAINT "GoalMonth_weightBps_range_check" CHECK ("weightBps" BETWEEN 0 AND 10000);
ALTER TABLE "GoalMonth" ADD CONSTRAINT "GoalMonth_target_nonnegative_check" CHECK ("target" >= 0);
ALTER TABLE "GoalMonth" ADD CONSTRAINT "GoalMonth_requiredTarget_nonnegative_check" CHECK ("requiredTarget" IS NULL OR "requiredTarget" >= 0);
ALTER TABLE "GoalMonth" ADD CONSTRAINT "GoalMonth_realizedAtClose_nonnegative_check" CHECK ("realizedAtClose" IS NULL OR "realizedAtClose" >= 0);
