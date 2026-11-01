-- Feature-007: orçamento mensal por categoria dos Gastos Variáveis.
-- Aditiva: cria uma tabela só de configuração; nenhum lançamento muda e não
-- há backfill (mês sem linha = sem orçamento até alguém definir).
--
-- Rollback: DROP TABLE "FinanceBudget";

-- CreateTable
CREATE TABLE "FinanceBudget" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "space" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(10,2),
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FinanceBudget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "FinanceBudget_tenantId_space_category_idx" ON "FinanceBudget"("tenantId", "space", "category");

-- CreateIndex
CREATE UNIQUE INDEX "FinanceBudget_tenantId_space_year_month_category_key" ON "FinanceBudget"("tenantId", "space", "year", "month", "category");

-- CHECKs de faixa (Prisma não os modela; migrate diff não os remove).
ALTER TABLE "FinanceBudget"
  ADD CONSTRAINT "FinanceBudget_year_range"
  CHECK ("year" >= 2000 AND "year" <= 2100);

ALTER TABLE "FinanceBudget"
  ADD CONSTRAINT "FinanceBudget_month_range"
  CHECK ("month" >= 1 AND "month" <= 12);

ALTER TABLE "FinanceBudget"
  ADD CONSTRAINT "FinanceBudget_amount_nonnegative"
  CHECK ("amount" IS NULL OR "amount" >= 0);
