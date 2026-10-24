-- Solicitação de aprovação SUPERADA (MyFamily Fase C1.2).
--
-- Aditiva: duas colunas anuláveis e um enum novo. Nenhum token existente
-- muda de estado — todos continuam valendo exatamente como antes.
--
-- Por que não reaproveitar `usedAt`: um link usado significa "o solicitante
-- respondeu". Marcar como usado um link que ninguém respondeu mentiria na
-- auditoria e mostraria "já respondido" a quem nunca clicou.

-- CreateEnum
CREATE TYPE "TicketApprovalSupersededReason" AS ENUM ('PROJECT_LINK_NON_BILLABLE');

-- AlterTable
ALTER TABLE "TicketApprovalToken" ADD COLUMN     "supersededAt" TIMESTAMP(3),
ADD COLUMN     "supersededReason" "TicketApprovalSupersededReason";
