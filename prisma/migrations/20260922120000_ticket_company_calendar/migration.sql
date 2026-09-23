-- Tickets MyFamily 2C, etapa 3 (docs/tickets-2c-fila-sla.md).
--
-- Só aditiva, sem backfill:
--   * CompanyInfo ganha o horário de funcionamento da EMPRESA (correção
--     arquitetural de 2026-09-21) — referência única do SLA da fila daqui
--     em diante. Colunas novas com DEFAULT: toda linha existente (inclusive
--     a do leadforge, já em uso por telefone/e-mail/razão social/CNPJ)
--     recebe os mesmos defaults que TicketApproverConfig já usava, sem
--     nenhum valor de contato/legal tocado.
--   * CompanyCalendarException (nova): exceções do calendário da empresa
--     (D7) — recesso, feriado local, plantão. tenantId SEM default: toda
--     gravação é explícita (F2).
--   * TicketQueueSettings (nova): metas de SLA da fila (D1) e capacidade
--     (D12) — tabela isolada da Precifica de propósito (D21: não ampliar
--     PricingSettings).
--
-- Gerada com `prisma migrate diff` contra o leadforge_test já migrado (não
-- `prisma migrate dev`): uma migration histórica deste repo
-- (20260902170424_fix_proposal_expiration_backfill_cutoff) consulta
-- `_prisma_migrations` dentro do próprio SQL, o que quebra o replay no
-- shadow database efêmero que `migrate dev` cria do zero (erro P3006) —
-- não é um problema desta migration. O SQL abaixo foi conferido igual ao
-- que o diff produziu, sem edição manual.

-- CreateEnum
CREATE TYPE "CompanyCalendarExceptionKind" AS ENUM ('CLOSED', 'OPEN');

-- AlterTable
ALTER TABLE "CompanyInfo" ADD COLUMN     "businessDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
ADD COLUMN     "businessEnd" TEXT NOT NULL DEFAULT '18:00',
ADD COLUMN     "businessStart" TEXT NOT NULL DEFAULT '08:00',
ADD COLUMN     "timezone" TEXT NOT NULL DEFAULT 'America/Sao_Paulo';

-- CreateTable
CREATE TABLE "CompanyCalendarException" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "kind" "CompanyCalendarExceptionKind" NOT NULL,
    "start" TEXT,
    "end" TEXT,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyCalendarException_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TicketQueueSettings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL DEFAULT 'leadforge',
    "slaUrgentBusinessDays" INTEGER NOT NULL DEFAULT 1,
    "slaStandardBusinessDays" INTEGER NOT NULL DEFAULT 3,
    "queueParallelism" INTEGER NOT NULL DEFAULT 1,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TicketQueueSettings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyCalendarException_tenantId_idx" ON "CompanyCalendarException"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyCalendarException_tenantId_date_key" ON "CompanyCalendarException"("tenantId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "TicketQueueSettings_tenantId_key" ON "TicketQueueSettings"("tenantId");
