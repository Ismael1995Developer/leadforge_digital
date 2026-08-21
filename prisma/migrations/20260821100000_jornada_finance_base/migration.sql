-- Fase 9.3B — base financeira da Jornada (custo/hora interno + valor
-- faturável/hora, versionados por vigência). Dinheiro em CENTAVOS inteiros
-- (Int) — desvio deliberado do padrão Decimal-reais do resto do schema, só
-- pra esta base financeira nova. Ver comentário no schema.prisma acima dos
-- models LaborCostRate/BillableRate.

-- CreateEnum
CREATE TYPE "BillableRateScope" AS ENUM ('TASK', 'CONTRACT', 'CLIENT', 'USER_SPACE');

-- CreateTable
CREATE TABLE "LaborCostRate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "costCentsPerHour" INTEGER NOT NULL,
    "overtimeMultiplierBasisPoints" INTEGER,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LaborCostRate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BillableRate" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "space" TEXT NOT NULL,
    "scope" "BillableRateScope" NOT NULL,
    "taskId" TEXT,
    "contractId" TEXT,
    "clientId" TEXT,
    "userId" TEXT,
    "billableCentsPerHour" INTEGER NOT NULL,
    "effectiveFrom" TIMESTAMP(3) NOT NULL,
    "effectiveTo" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BillableRate_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LaborCostRate_tenantId_space_userId_effectiveFrom_idx" ON "LaborCostRate"("tenantId", "space", "userId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "BillableRate_tenantId_space_scope_taskId_effectiveFrom_idx" ON "BillableRate"("tenantId", "space", "scope", "taskId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "BillableRate_tenantId_space_scope_contractId_effectiveFrom_idx" ON "BillableRate"("tenantId", "space", "scope", "contractId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "BillableRate_tenantId_space_scope_clientId_effectiveFrom_idx" ON "BillableRate"("tenantId", "space", "scope", "clientId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "BillableRate_tenantId_space_scope_userId_effectiveFrom_idx" ON "BillableRate"("tenantId", "space", "scope", "userId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "LaborCostRate" ADD CONSTRAINT "LaborCostRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_contractId_fkey" FOREIGN KEY ("contractId") REFERENCES "Contract"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BillableRate" ADD CONSTRAINT "BillableRate_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Índices únicos PARCIAIS (não expressáveis no schema.prisma — Prisma não
-- suporta índice único com WHERE na DSL): garantem no BANCO que nunca existe
-- mais de 1 vigência ABERTA (effectiveTo IS NULL) por escopo, além do
-- advisory lock transacional em setLaborCostRate/setBillableRate — defesa
-- em profundidade contra sobreposição de vigências, inclusive sob bug futuro
-- que pule o lock.
CREATE UNIQUE INDEX "LaborCostRate_open_scope_key" ON "LaborCostRate" ("tenantId", "space", "userId") WHERE "effectiveTo" IS NULL;

CREATE UNIQUE INDEX "BillableRate_open_task_key" ON "BillableRate" ("tenantId", "space", "taskId") WHERE "effectiveTo" IS NULL AND "scope" = 'TASK';

CREATE UNIQUE INDEX "BillableRate_open_contract_key" ON "BillableRate" ("tenantId", "space", "contractId") WHERE "effectiveTo" IS NULL AND "scope" = 'CONTRACT';

CREATE UNIQUE INDEX "BillableRate_open_client_key" ON "BillableRate" ("tenantId", "space", "clientId") WHERE "effectiveTo" IS NULL AND "scope" = 'CLIENT';

CREATE UNIQUE INDEX "BillableRate_open_user_key" ON "BillableRate" ("tenantId", "space", "userId") WHERE "effectiveTo" IS NULL AND "scope" = 'USER_SPACE';
