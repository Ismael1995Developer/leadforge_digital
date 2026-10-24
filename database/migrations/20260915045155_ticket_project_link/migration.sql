-- CreateEnum
CREATE TYPE "TicketWorkKind" AS ENUM ('BUG', 'IMPROVEMENT');

-- CreateEnum
CREATE TYPE "TicketBillingKind" AS ENUM ('PENDING', 'BILLABLE', 'NON_BILLABLE_PROJECT', 'NON_BILLABLE_WARRANTY', 'NON_BILLABLE_OTHER');

-- CreateEnum
CREATE TYPE "TicketProjectLinkState" AS ENUM ('NONE', 'REQUESTED', 'APPROVED', 'REJECTED');

-- DropIndex
DROP INDEX "Ticket_tenantId_space_billable_triageState_idx";

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN     "billingKind" "TicketBillingKind" NOT NULL DEFAULT 'PENDING',
ADD COLUMN     "complementaryHoursRequired" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "projectLinkDecisionAt" TIMESTAMP(3),
ADD COLUMN     "projectLinkDecisionById" TEXT,
ADD COLUMN     "projectLinkReason" TEXT,
ADD COLUMN     "projectLinkRequestedAt" TIMESTAMP(3),
ADD COLUMN     "projectLinkState" "TicketProjectLinkState" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "projectPlanId" TEXT,
ADD COLUMN     "projectStageCodeAtLink" "ProjectPlanStageCode",
ADD COLUMN     "workKind" "TicketWorkKind";

-- CreateIndex
CREATE INDEX "Ticket_tenantId_space_billingKind_triageState_idx" ON "Ticket"("tenantId", "space", "billingKind", "triageState");

-- CreateIndex
CREATE INDEX "Ticket_projectPlanId_projectLinkState_workKind_idx" ON "Ticket"("projectPlanId", "projectLinkState", "workKind");

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_projectPlanId_fkey" FOREIGN KEY ("projectPlanId") REFERENCES "ProjectPlan"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill de `billingKind` a partir de `billable` (chamados já triados na
-- Fase B).
--
-- Sem isto, todo chamado JÁ DECIDIDO voltaria a valer como PENDING — e a
-- soma de exposição, que passa a ler `billingKind`, esqueceria os faturáveis
-- em aberto. Um chamado triado não pode virar "ainda não analisado" por
-- causa de um default.
--
-- `billable = false` vira NON_BILLABLE_OTHER, não NON_BILLABLE_PROJECT nem
-- _WARRANTY: essas duas classificações nem existiam quando essas linhas
-- foram decididas, então atribuí-las seria inventar um motivo que ninguém
-- registrou.
UPDATE "Ticket"
SET "billingKind" = CASE
  WHEN "billable" IS TRUE  THEN 'BILLABLE'::"TicketBillingKind"
  WHEN "billable" IS FALSE THEN 'NON_BILLABLE_OTHER'::"TicketBillingKind"
  ELSE 'PENDING'::"TicketBillingKind"
END
WHERE "billingKind" = 'PENDING';

-- Chamado antigo que trouxe referência de projeto digitada pelo solicitante
-- passa a constar como pedido de vínculo AGUARDANDO análise — nunca como
-- aprovado: ninguém validou aquele texto.
UPDATE "Ticket"
SET "projectLinkState" = 'REQUESTED'::"TicketProjectLinkState",
    "projectLinkRequestedAt" = "createdAt"
WHERE "projectReference" IS NOT NULL
  AND "projectLinkState" = 'NONE';
